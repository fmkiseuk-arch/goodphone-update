// 접수의 손님 글 나누기(customer-split.js): PC와 앱이 같은 바이트로 쓰는 파일이에요. 나누는 규칙의 시험은 옮기기 전부터 있던
// paste-everywhere.test.mjs에 그대로 있고, 여기는 구분을 바꾸고 넣는 단추와 두 화면이 같은지를 봐요. 값은 모두 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as S from '../customer-split.js';
import * as E from '../paste-everywhere.js';
import * as calc from '../sales-calc.js';
import { fakePage } from './fake-page.mjs';

const read = rel => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

test('one_file: PC와 앱의 접수가 같은 규칙 파일을 써요(따로 짠 규칙이 없어요)', () => {
  for (const name of ['customerPlan', 'customerUndo', 'josa']) assert.equal(E[name], S[name], name);
  for (const file of ['../slip-paste.js', '../../../app/ui/inv/slip-paste.js', '../../../app/ui/inv/slip.js']) assert.match(read(file), /from '\.\/customer-split\.js'/, file);
  assert.ok(read('../../../app/ui/inv/customer-split.js') === read('../customer-split.js'), 'bash inventory/scripts/sync-sales-calc.sh를 돌려 주세요');
});

// ───────── 구분을 바꾸고 넣는 단추(4-4) ─────────

const NONE = { kind: '개인', name: '', phone: '', rrn: '', addr: '', agent: '', agent_rel: '', agent_phone: '', agent_rrn: '', bank: '', account: '', holder: '', serial: '', usim: '', today: '2026-12-23' };
/** 접수 칸 흉내: 붙이고, 단추를 누르고, 되돌려요. 화면이 할 일(구분 바꾸기 → 칸 쓰기 → 알림 들고 있기)도 두 화면과 같아요. */
function form(typed = {}) {
  const now = { ...NONE, ...typed };
  const room = key => (key.startsWith('agent') && now.kind === '개인' ? 0 : 200);
  let split = null;
  const take = got => {
    if (got.kind) now.kind = got.kind;
    for (const [key, value] of got.cells) now[key] = value;
    split = got.split;
    return f;
  };
  const f = {
    now,
    paste(text, at = 'name', over = false) {
      const got = S.customerPaste(text, at, { ...now }, room, over, split);
      if (got) take(got);
      return f;
    },
    press: () => take(S.customerSwitch(split, { ...now }, room)),
    /** 구분을 손으로 골라요. */
    pick(kind) {
      now.kind = kind;
      return S.customerPicked(split, kind) ? f.press() : f;
    },
    undo: () => take(S.customerBack(split, { ...now })),
    /** 적힌 칸들(구분까지). */
    get cells() { return Object.fromEntries(Object.entries(now).filter(([key, value]) => key !== 'today' && value !== '')); },
    get lines() { return S.customerNotice(split, now.kind).lines; },
    get button() { return S.customerNotice(split, now.kind).button; },
    get split() { return split; },
  };
  return f;
}
const COMPANY = '법인명: 가상법인\n법인번호: 110111-1234567\n연락처: 010-1234-5678\n대표자: 김가상';
const COMPANY_CELLS = { kind: '법인', name: '가상법인', phone: '010-1234-5678', rrn: '110111-1234567', agent: '김가상', agent_rel: '대표' };
const KID = '이름: 김아들\n주민번호: 100101-3234567\n대리인: 김가상(부) 010-1234-5678 800101-1234567';
const KID_CELLS = { kind: '미성년자', name: '김아들', rrn: '100101-3234567', agent: '김가상', agent_rel: '부', agent_phone: '010-1234-5678', agent_rrn: '800101-1234567' };

test('switch_corp: 법인번호가 있으면 구분은 그대로 두고 단추를 보여요. 누르면 법인으로 바꾸고 처음부터 다시 나눠 넣어요', () => {
  const f = form().paste(COMPANY);
  assert.deepEqual(f.cells, { kind: '개인', name: '가상법인', phone: '010-1234-5678' }, '저절로 안 바꿔요');
  assert.deepEqual(f.lines, ['이름 · 전화를 나눠 넣었어요', '이 글은 못 넣었어요: 법인번호 110111-1234567, 대리인 김가상', '법인번호가 있어요']);
  assert.equal(f.button, '법인으로 바꾸고 넣기');
  f.press();
  assert.deepEqual(f.cells, COMPANY_CELLS);
  assert.deepEqual([f.lines, f.button], [['구분을 법인으로 바꿨어요', '이름 · 전화 · 법인번호 · 대리인 · 관계를 나눠 넣었어요'], '']);
  f.undo();
  assert.deepEqual([f.cells, f.lines, f.button], [{ kind: '개인' }, ['넣은 칸을 비웠어요', '구분을 개인으로 되돌렸어요'], '']);
  assert.equal(f.split.undo, null);
});

test('switch_minor: 대리인이 있고 손님의 주민번호가 미성년이면 단추를 보여요. 누르면 대리인 칸까지 채워요', () => {
  const f = form().paste(KID);
  assert.deepEqual(f.cells, { kind: '개인', name: '김아들', rrn: '100101-3234567' });
  assert.deepEqual([f.lines[2], f.button], ['손님이 미성년자예요', '미성년자로 바꾸고 넣기']);
  f.press();
  assert.deepEqual(f.cells, KID_CELLS);
  assert.deepEqual([f.lines, f.button], [['구분을 미성년자로 바꿨어요', '이름 · 주민번호 · 대리인 · 관계 · 대리인 연락처 · 대리인 주민번호를 나눠 넣었어요'], '']);
  assert.deepEqual(f.undo().cells, { kind: '개인' });
  // 주민번호를 이미 적었으면 글에 없어도 돼요
  assert.deepEqual(form({ name: '김아들', rrn: '1001013234567' }).paste('대리인: 김가상(부) 010-1234-5678').press().cells, { kind: '미성년자', name: '김아들', rrn: '1001013234567', agent: '김가상', agent_rel: '부', agent_phone: '010-1234-5678' });
  // 부모가 먼저 적힌 글도 구분을 바꾸면 처음부터 다시 읽어요
  assert.deepEqual(form().paste('대리인: 김가상 010-1234-5678 800101-1234567\n이가상 100101-3234567 010-9876-5432').press().cells, { kind: '미성년자', name: '이가상', phone: '010-9876-5432', rrn: '100101-3234567', agent: '김가상', agent_phone: '010-1234-5678', agent_rrn: '800101-1234567' });
});

test('switch_needs_proof: 증거가 뚜렷하지 않으면 단추 없이 지금처럼 말해요', () => {
  const again = what => `구분이 개인이라 ${what} 칸이 없어요. 구분을 바꾸고 다시 붙여 주세요`;
  for (const [text, last, typed] of [
    ['이름: 김가상\n법인번호: 110111-1234567\n주민번호: 900101-1234567', again('법인번호')], // 손님의 주민번호가 따로 있어요
    ['이름: 김가상\n연락처: 010-1234-5678\n법인번호: 900101-1234567', again('법인번호')], // 사람의 번호예요
    [COMPANY, again('법인번호 · 대리인'), { rrn: '900101-1234567' }], // 이미 적은 주민번호가 있어요
    ['이름: 김가상\n주민번호: 900101-1234567\n대리인: 이가상(모) 010-9876-5432', again('대리인')], // 어른이에요
    ['이름: 김가상\n대리인: 이가상(모) 010-9876-5432', again('대리인')], // 나이를 몰라요
    [`${KID}\n법인번호: 110111-1234567`, again('법인번호 · 대리인')],
    [KID, again('대리인'), { agent: '이가상' }], // 안 보이는 대리인 칸에 다른 사람이 있어서, 눌러도 못 넣어요
    ['이름: 김아들\n주민번호: 100101-3234567', '이름 · 주민번호를 나눠 넣었어요'],
    ['이름: 김가상\n법인번호:\n주민번호: 900101-1234567', '이름 · 주민번호를 나눠 넣었어요'],
    ['이름: 김가상\n법인번호: 없음\n연락처: 010-1234-5678', '이 글은 못 넣었어요: 법인번호: 없음'],
    ['이름: 김가상\n주민번호(법인번호): 900101-1234567', '이름 · 주민번호를 나눠 넣었어요'],
    [KID, '적힌 손님과 이름이 달라요. 새 손님이면 칸을 비우고 다시 붙여 주세요', { name: '이가상' }],
  ]) {
    const f = form(typed).paste(text);
    assert.deepEqual([f.button, f.lines[f.lines.length - 1]], ['', last], text);
  }
  // 사람이 고른 구분은 단추로도 안 바꿔요
  for (const kind of ['미성년자', '법인']) for (const text of [KID, COMPANY]) assert.equal(form({ kind }).paste(text).button, '', `${kind} ${text}`);
  // 단추가 있을 때 말고는 customerPlan이 하는 말과 같아요
  const room = () => 200;
  assert.deepEqual(form({ kind: '법인' }).paste(KID).lines, S.customerPlan(KID, 'name', { ...NONE, kind: '법인' }, room).lines);
});

/** 법인번호(N)를 적는 여러 꼴: 이름표와 번호 사이에 무엇이 끼어 있어도 사람의 주민번호가 아니에요. */
const CORP_LINES = [
  '법인번호 N', '법인번호 - N', '법인번호-N', '법인번호(N)', '법인번호 (필수): N', '법인등록번호(13자리) : N', '등록번호(법인): N', '법인번호는 N', '법인번호는 N이에요', '법인 N', '법인: N', '법 인 등 록 번 호 : N', '법인 등록 번호 = N',
  '법인번호 → N', '법인번호 -> N', '법인번호 ▶ N', '법인번호 [N]', '[법인번호] N', '*법인번호* : N', '법인번호* N', '법인번호, N', '법인번호/N', '법인번호; N', '법인번호 "N"', '법인번호 No. N', '법인번호\tN', '법인번호(필수)\tN',
  '법인번호\nN', '법인번호:\n\nN', '[법인번호]\n\n\nN', '2. 법인번호\nN', '■ 법인번호 (필수)\n - N', 'N (법인번호)', 'N 법인번호',
];

test('corp_lines: 법인번호는 어떤 꼴로 적어도 개인의 주민번호 칸에 안 들어가고, 단추를 누르면 법인번호 칸에 들어가요', () => {
  const co = ({ kind, name, rrn, agent, agent_phone }) => ({ kind, name, rrn, agent, agent_phone });
  const all = { kind: '법인', name: '가상상사', rrn: '110111-1234567', agent: '김가상', agent_phone: '010-1234-5678' };
  for (const line of CORP_LINES) {
    const text = `법인명 - 가상상사\n${line.replace('N', '110111-1234567')}\n대표자 - 김가상\n연락처 - 010-1234-5678`;
    const f = form().paste(text);
    assert.deepEqual([f.now.rrn, f.lines[f.lines.length - 1], f.button], ['', '법인번호가 있어요', '법인으로 바꾸고 넣기'], line);
    assert.deepEqual(co(f.press().now), all, line);
    assert.deepEqual(co(form({ kind: '법인' }).paste(text).now), all, `${line}: 처음부터 법인`);
  }
  // 번호가 붙어 있거나 앞자리가 다른 등기소의 것이어도요. 시트의 머리줄에 꼬리말이 있어도요
  for (const [text, rrn] of [
    ['법인명: 가상상사\n법인번호 - 1101111234567', '110111-1234567'], ['법인명: 가상상사\n법인번호(220111-1234567)', '220111-1234567'],
    ['법인명\t법인등록번호(필수)\t연락처\n가상상사\t110111-1234567\t010-1234-5678', '110111-1234567'],
  ]) {
    const f = form().paste(text);
    assert.equal(f.now.rrn, '', text);
    assert.equal(f.press().now.rrn, rrn, text);
  }
  // 이름표만 있고 다른 말이 이어지면 그 번호는 법인번호가 아니에요
  for (const text of ['이름: 김가상\n법인번호 없음\n주민번호 900101-1234567', '김가상 (법인 아님) 900101-1234567', '이름\t법인번호\t주민번호\n김가상\t\t900101-1234567', '900101-1234567 김가상\n법인번호: 없음']) assert.deepEqual([form().paste(text).now.rrn, form().paste(text).button], ['900101-1234567', ''], text);
});

test('corp_bare: 이름표 없는 법인번호도 대표가 있는 글이면 사람의 주민번호가 아니에요. 미성년자라고도 안 해요', () => {
  const corp = (text, name) => {
    const f = form().paste(text);
    assert.deepEqual([f.now.rrn, f.button], ['', '법인으로 바꾸고 넣기'], text);
    const { now } = f.press();
    assert.deepEqual([now.kind, now.name, now.agent, now.agent_phone], ['법인', name, '김가상', '010-1234-5678'], text);
    return now;
  };
  assert.equal(corp('(주)가상상사\n110111-3234567\n대표 김가상 010-1234-5678', '').rrn, '110111-3234567');
  assert.equal(corp('주식회사 가상상사\n110111-1234567\n대표이사 김가상\n010-1234-5678', '').rrn, '110111-1234567');
  const now = corp('고객명: 가상상사\n주민번호(법인번호): 110111-3234567\n대표자: 김가상\n대표자 연락처: 010-1234-5678\n대표자 주민번호: 800101-1234567', '가상상사');
  assert.deepEqual([now.rrn, now.agent_rrn], ['110111-3234567', '800101-1234567']);
  // 대표를 안 적었어도 사람이면 백 살이 넘는 번호이거나, 이름은 없고 회사 이름만 적은 글이에요
  for (const [text, rrn] of [['(주)가상상사\n110111-1234567\n010-1234-5678', '110111-1234567'], ['김가상 010-1234-5678\n110111-6234567', '110111-6234567'], ['가상상사(주)\n110111-3234567\n010-1234-5678', '110111-3234567']]) {
    const f = form().paste(text);
    assert.deepEqual([f.now.rrn, f.button], ['', '법인으로 바꾸고 넣기'], text);
    assert.equal(f.press().now.rrn, rrn, text);
  }
  assert.deepEqual(form().paste('김가상 010-1234-5678\n가상은행 2101234567890 김가상').lines, ['이름 · 전화 · 은행 · 계좌 · 예금주를 나눠 넣었어요'], '계좌는 법인번호가 아니에요');
  // 대표라고만 적은 사람은 부모가 아니에요
  assert.equal(form().paste('김가상\n120101-3234567\n대표 010-1234-5678').button, '');
  // 아이의 글은 그대로예요: 부모 · 대리인이라는 말이 있거나, 주민번호라고 적었거나, 대표가 사람 이름과 같이 있지 않아요
  for (const text of [
    '박가상 110111-3234567\n법정대리인(대표): 이시험 010-3333-4444', '이름: 박가상\n주민번호: 110111-3234567\n대표 이시험 010-3333-4444', '박가상 110111-3234567 010-1111-2222\n사은품은 매장 대표님께 말씀드렸어요',
    '박가상 110111-3234567 010-1111-2222\n가족결합 대표 이시험 010-9999-8888', '박가상 110111-3234567 010-1111-2222\n가상대리점 대표번호 02-555-1234', '박가상 110111-3234567 010-1111-2222\n(주)가상통신',
  ]) {
    const f = form().paste(text);
    assert.deepEqual([f.now.name, f.now.rrn, /법인/.test(f.lines.join())], ['박가상', '110111-3234567', false], text);
  }
});

test('corp_zero: 뒷자리가 0 · 9로 시작하는 법인번호는 이름표가 없어도 사람의 것이 아니에요. 한 번만 보이고, 단추를 누르면 들어가요', () => {
  for (const id of ['110111-0123456', '134511-9123456']) for (const text of [
    `(주)가상상사\n${id}\n대표 김가상\n010-1234-5678`, `(주)가상상사 / ${id} / 대표 김가상 / 010-1234-5678`, `(주)가상상사 ${id} 대표 김가상 010-1234-5678`, `(주)가상상사\t${id}\t대표 김가상\t010-1234-5678`,
    `(주)가상상사\n${id.replace('-', '')}\n대표 김가상\n010-1234-5678`,
  ]) {
    const f = form().paste(text);
    assert.deepEqual([f.now.rrn, f.lines.join('\n').split(id.slice(7)).length, f.button], ['', 2, '법인으로 바꾸고 넣기'], text);
    const { now } = f.press();
    assert.deepEqual([now.kind, now.rrn, now.agent, now.agent_phone], ['법인', id, '김가상', '010-1234-5678'], text);
    assert.deepEqual(form({ kind: '법인' }).paste(text).cells, f.cells, `${text}: 처음부터 법인`);
  }
  // 대표의 주민번호가 따로 있어도요
  const two = form().paste('(주)가상상사 110111-0123456\n김가상 800101-1234567 010-1234-5678');
  assert.deepEqual([two.cells, two.button], [{ kind: '개인', name: '김가상', phone: '010-1234-5678', rrn: '800101-1234567' }, '']);
  assert.deepEqual(form({ kind: '법인' }).paste('(주)가상상사 110111-0123456\n김가상 800101-1234567 010-1234-5678').cells, { kind: '법인', rrn: '110111-0123456', agent: '김가상', agent_rel: '대표', agent_phone: '010-1234-5678', agent_rrn: '800101-1234567' });
  // 계좌이거나 주민번호라고 적은 번호는 그대로예요
  assert.deepEqual(form().paste('김가상 010-1234-5678\n가상은행 110111-0123456 김가상').cells, { kind: '개인', name: '김가상', phone: '010-1234-5678', bank: '가상은행', account: '110111-0123456', holder: '김가상' });
  for (const text of ['이름: 김가상\n주민번호: 110111-0123456', '김가상 010-1234-5678\n1101110123456']) assert.deepEqual([form().paste(text).button, /법인/.test(form().paste(text).lines.join())], ['', false], text);
});

test('corp_heads: 등록번호(법인) · 법인번호(13자리)처럼 말이 더 붙은 이름표도 법인번호예요. 시트의 머리줄이어도요', () => {
  for (const id of ['110111-1234567', '110111-0123456']) for (const label of ['법인번호(13자리)', '등록번호(법인)', '법인등록번호(필수)', '법인 등기번호', '법인번호 13자리', '등기번호(법인)', '■ 법인번호(13자리)']) {
    const all = { kind: '법인', name: '가상상사', rrn: id, agent: '김가상', agent_rel: '대표', agent_phone: '010-1234-5678' };
    for (const text of [
      sheetOf(['상호', label, '대표자', '연락처'], ['가상상사', id, '김가상', '010-1234-5678']), sheetOf(['상호', '가상상사'], [label, id], ['대표자', '김가상'], ['대표자 연락처', '010-1234-5678']),
      sheetOf(['상호', '가상상사', label, id], ['대표자', '김가상', '대표자 연락처', '010-1234-5678']), `상호: 가상상사\n${label}: ${id}\n대표자: 김가상\n대표자 연락처: 010-1234-5678`,
    ]) {
      const f = form().paste(text);
      assert.deepEqual([f.cells, f.button], [{ kind: '개인', name: '가상상사' }, '법인으로 바꾸고 넣기'], text);
      assert.deepEqual([f.press().cells, /못 넣/.test(f.lines.join())], [all, false], text);
      assert.deepEqual(form({ kind: '법인' }).paste(text).cells, all, `${text}: 처음부터 법인`);
    }
  }
});

test('either_label: 주민번호와 법인번호를 같이 적은 이름표는 어떤 차례 · 어떤 말로 이어도 번호를 보고 정해요', () => {
  for (const label of [
    '주민번호 또는 법인번호', '주민번호 혹은 법인번호', '주민번호 or 법인번호', '주민등록번호 및 법인등록번호', '주민번호 | 법인번호', '주민번호 - 법인번호', '주민번호 (법인은 법인번호)', '주민(법인)번호', '주민(법인)등록번호',
    '법인번호(주민번호)', '법인등록번호(주민등록번호)', '법인(주민)번호', '법인/주민번호', '법인번호 / 주민번호', '법인번호 또는 주민번호', '생년월일(법인번호)',
    '주민번호(개인/법인)', '주민등록번호 (개인 / 법인)', '주민번호(개인·법인)', '주민번호(개인,법인)', '주민번호[개인/법인]', '주민번호(개인 또는 법인)', '주민번호(법인/개인)', '등록번호(개인/법인)', '개인/법인 등록번호', '개인·법인번호', '개인(법인)번호',
  ]) {
    const kid = form().paste(`고객명: 박가상\n${label}: 150101-3234567\n법정대리인: 이시험(모) 010-3333-4444`);
    assert.deepEqual([kid.now.rrn, kid.button], ['150101-3234567', '미성년자로 바꾸고 넣기'], label);
    const adult = form().paste(`고객명: 김가상\n${label}: 900101-1234567\n연락처: 010-1234-5678`);
    assert.deepEqual([adult.cells, adult.lines], [{ kind: '개인', name: '김가상', phone: '010-1234-5678', rrn: '900101-1234567' }, ['이름 · 전화 · 주민번호를 나눠 넣었어요']], label);
    const corp = form({ kind: '법인' }).paste(`법인명: 가상상사\n${label}: 110111-1234567\n대표자: 김가상\n연락처: 010-1234-5678`);
    assert.deepEqual([corp.now.rrn, /못 넣|없어요/.test(corp.lines.join())], ['110111-1234567', false], label);
  }
});

test('corp_word: 법인이라고만 적은 말은 번호가 법인번호일 때만 이름표예요. 고객 유형일 수 있어요', () => {
  for (const [text, typed] of [
    ['법인\n800101-2234567\n김가상 010-1234-5678'], ['법인 / 800101-2234567 / 김가상 / 010-1234-5678'], ['800101-2234567 (법인)\n김가상 010-1234-5678'],
    ['고객유형\t법인\n이름\t김가상\n주민번호\t800101-2234567\n연락처\t010-1234-5678'],
  ]) {
    const f = form(typed).paste(text);
    assert.deepEqual([f.cells, f.button], [{ kind: '개인', name: '김가상', phone: '010-1234-5678', rrn: '800101-2234567' }, ''], text);
  }
  // 구분이 법인이면 대표의 주민번호가 법인번호 칸에 안 들어가요
  for (const line of ['법인\n800101-2234567', '법인: 800101-2234567', '800101-2234567 (법인)', '주민번호(개인/법인): 800101-2234567', '번호\t법인\n1\t800101-2234567']) assert.equal(form({ kind: '법인' }).paste(`상호: 가상상사\n연락처: 010-1234-5678\n${line}`).now.rrn, '', line);
  for (const line of ['법인\n110111-3234567', '법인: 110111-3234567', '110111-3234567 (법인)', '법인\t110111-3234567']) {
    const f = form().paste(`상호: 가상상사\n연락처: 010-1234-5678\n${line}`);
    assert.deepEqual([f.now.rrn, f.press().now.rrn], ['', '110111-3234567'], line);
  }
});

/** 시트에서 복사한 줄들. */
const sheetOf = (...rows) => rows.map(row => row.join('\t')).join('\n');

test('corp_sheet: 구분 칸이 번호 칸 바로 앞인 가로 시트에서도 칸이 안 밀려요', () => {
  const boss = { agent: '김가상', agent_rel: '대표', agent_phone: '010-1234-5678' };
  for (const id of ['110111-1234567', '110111-3234567', '110111-0123456']) for (const [heads, row, first, then] of [
    [['구분', '법인번호', '상호', '대표자', '연락처'], ['법인', id, '가상상사', '김가상', '010-1234-5678'], {}, boss],
    [['고객유형', '주민(법인)번호', '고객명', '연락처'], ['법인', id, '가상상사', '010-1234-5678'], { phone: '010-1234-5678' }, {}],
    [['상호', '구분', '법인번호', '대표자', '연락처'], ['가상상사', '법인', id, '김가상', '010-1234-5678'], {}, boss],
    [['상호', '법인번호', '구분', '대표자', '연락처'], ['가상상사', id, '법인', '김가상', '010-1234-5678'], {}, boss],
    [['법인번호', '구분', '상호', '연락처'], [id, '법인', '가상상사', '010-1234-5678'], { phone: '010-1234-5678' }, {}],
  ]) {
    const text = sheetOf(heads, row);
    const f = form().paste(text);
    assert.deepEqual([f.cells, f.button], [{ kind: '개인', name: '가상상사', ...first }, '법인으로 바꾸고 넣기'], text);
    assert.deepEqual(f.press().cells, { kind: '법인', name: '가상상사', rrn: id, ...first, ...then }, text);
    assert.deepEqual(form({ kind: '법인' }).paste(text).cells, f.cells, `${text}: 처음부터 법인`);
  }
  // 옆 칸의 '법인' · 빈 '법인번호'는 사람의 주민번호를 법인번호로 만들지 않아요
  for (const text of [
    sheetOf(['이름', '주민번호', '구분'], ['김가상', '900101-1234567', '법인']), sheetOf(['구분', '주민번호', '이름'], ['법인', '900101-1234567', '김가상']),
    sheetOf(['이름', '김가상', '주민번호', '900101-1234567', '법인번호', '']), sheetOf(['이름', '김가상'], ['주민번호', '900101-1234567', '법인번호']),
  ]) assert.deepEqual([form().paste(text).cells, form().paste(text).button], [{ kind: '개인', name: '김가상', rrn: '900101-1234567' }, ''], text);
  // 법인번호가 첫 칸이어도, 개인이라 그 번호를 빼고 읽을 때 뒤의 칸이 안 밀려요
  for (const head of ['법인번호', '등록번호(법인)']) for (const id of ['110111-3123456', '110111-0123456']) {
    const text = sheetOf([head, '대표자 주민번호', '연락처', '사업자번호', '업체명', '대표자'], [id, '800101-2234567', '010-2222-3333', '123-45-67890', '가상상사', '김가상']);
    const f = form().paste(text);
    assert.deepEqual([f.cells, f.button], [{ kind: '개인', name: '가상상사', phone: '010-2222-3333' }, '법인으로 바꾸고 넣기'], text);
    assert.equal(f.lines[1], `이 글은 못 넣었어요: 법인번호 ${id}, 대리인 김가상, 대리인 주민번호 800101-2234567, 사업자번호: 123-45-67890`, text);
    assert.deepEqual(f.press().cells, { kind: '법인', name: '가상상사', phone: '010-2222-3333', rrn: id, agent: '김가상', agent_rel: '대표', agent_rrn: '800101-2234567' }, text);
  }
});

test('tie_heads: 가로 시트의 머리줄에 관계 · 보호자가 나란히 있어도 이름표와 값으로 안 합쳐요', () => {
  const kid = { name: '이가상', agent: '김가상', agent_rel: '모', agent_phone: '010-1234-5678' };
  for (const [guest, parent] of [['가입자', '보호자'], ['개통자', '법정대리인'], ['명의자', '대리인'], ['신청인', '보호자']]) {
    const text = sheetOf([guest, parent, '관계', '연락처'], ['이가상', '김가상', '모', '010-1234-5678']);
    assert.deepEqual(form({ kind: '미성년자' }).paste(text).cells, { kind: '미성년자', ...kid }, text);
  }
  for (const parent of ['보호자', '법정대리인', '대리인']) {
    const text = sheetOf(['이름', '주민번호', '관계', parent, `${parent} 연락처`], ['이가상', '200101-3234567', '모', '김가상', '010-1234-5678']);
    const f = form().paste(text);
    assert.deepEqual([f.cells, f.button], [{ kind: '개인', name: '이가상', rrn: '200101-3234567' }, '미성년자로 바꾸고 넣기'], text);
    assert.deepEqual(f.press().cells, { kind: '미성년자', rrn: '200101-3234567', ...kid }, text);
  }
  const co = sheetOf(['상호', '법인번호', '신청인', '대표자', '연락처'], ['가상상사', '110111-1234567', '김가상', '김가상', '010-1234-5678']);
  assert.deepEqual([form({ kind: '법인' }).paste(co).now.rrn, form({ kind: '법인' }).paste(co).now.agent], ['110111-1234567', '김가상']);
  // 손님의 표 아래에 보호자의 표가 이어져도요
  const both = sheetOf(['이름', '주민번호', '연락처'], ['이가상', '200101-3234567', '010-1111-2222'], ['관계', '보호자', '보호자 연락처'], ['모', '김가상', '010-1234-5678']);
  assert.deepEqual(form({ kind: '미성년자' }).paste(both).cells, { kind: '미성년자', rrn: '200101-3234567', phone: '010-1111-2222', ...kid });
  // 칸이 둘뿐인 머리줄도요
  assert.deepEqual(form({ kind: '미성년자' }).paste(sheetOf(['관계', '보호자'], ['모', '김가상']), 'agent').cells, { kind: '미성년자', agent: '김가상', agent_rel: '모' });
});

test('tie_tabs: 대리인 칸에 시트를 붙여도 이름 옆 칸의 관계가 칸을 줄이지 않아요(아이의 전화가 대리인 연락처에 들어가면 안 돼요)', () => {
  const parent = { agent: '이시험', agent_rel: '모', agent_phone: '010-3333-4444' };
  const all = { name: '박가상', phone: '010-1111-2222', rrn: '200101-3234567', addr: '서울시 가상구 가상로 12', ...parent };
  const [heads, row] = [['이름', '주민번호', '법정대리인', '관계', '대리인연락처', '연락처', '주소'], ['박가상', '200101-3234567', '이시험', '모', '010-3333-4444', '010-1111-2222', '서울시 가상구 가상로 12']];
  const order = at => sheetOf(at.map(i => heads[i]), at.map(i => row[i]));
  const gapped = sheetOf(['이름', '주민번호', '법정대리인', '', '관계', '대리인연락처', '연락처', '주소'], ['박가상', '200101-3234567', '이시험', '', '모', '010-3333-4444', '010-1111-2222', '서울시 가상구 가상로 12']);
  for (const kind of ['미성년자', '법인']) for (const at of ['agent', 'agent_rel', 'agent_phone', 'agent_rrn']) {
    // 차례가 달라도, 사이에 빈 칸이 있어도, 칸에 빈칸이 붙어 있어도요
    for (const text of [order([0, 1, 2, 3, 4, 5, 6]), order([2, 3, 4, 0, 1, 5, 6]), order([0, 2, 3, 5, 4, 1, 6]), gapped, order([0, 1, 2, 3, 4, 5, 6]).replace('이시험\t모', '이시험 \t 모')]) {
      const f = form({ kind }).paste(text, at);
      assert.deepEqual([f.cells, /못 넣/.test(f.lines.join())], [{ kind, ...all }, false], `${kind} ${at} ${text}`);
    }
    // 머리줄 없이 부모의 줄만 붙였으면 네 값이 다 대리인의 것이에요. 고객 칸은 비어 있고요
    const mom = form({ kind }).paste(sheetOf(['이시험', '모', '010-3333-4444', '800101-2234567']), at);
    assert.deepEqual([mom.cells, mom.lines], [{ kind, ...parent, agent_rrn: '800101-2234567' }, ['대리인 · 관계 · 대리인 연락처 · 대리인 주민번호를 나눠 넣었어요']], `${kind} ${at}`);
    assert.deepEqual(form({ kind }).paste(sheetOf(['이시험', '모']), at).cells, { kind, agent: '이시험', agent_rel: '모' }, `${kind} ${at}`);
  }
});

test('vertical_sheet: 이름표와 값이 두 열로 내려오는 시트에서 관계 줄 뒤의 칸도 다 넣어요', () => {
  const rows = rel => [['이름', '박가상'], ['주민번호', '200101-3234567'], ['연락처', '010-1111-2222'], ['법정대리인', '이시험'], ['관계', rel], ['대리인 연락처', '010-3333-4444'], ['대리인 주민번호', '800101-2234567'], ['주소', '서울시 가상구 가상로 12']].map(row => row.join('\t')).join('\n');
  for (const rel of ['모', '부', '어머니', '아버지', '엄마', '친권자', '법정대리인']) {
    const f = form().paste(rows(rel)).press();
    assert.deepEqual(f.cells, { kind: '미성년자', name: '박가상', phone: '010-1111-2222', rrn: '200101-3234567', addr: '서울시 가상구 가상로 12', agent: '이시험', agent_rel: rel, agent_phone: '010-3333-4444', agent_rrn: '800101-2234567' }, rel);
    assert.equal(/못 넣/.test(f.lines.join()), false, rel);
  }
  for (const rel of ['대표', '대표이사']) {
    const f = form({ kind: '법인' }).paste(`법인명\t가상상사\n법인번호\t110111-1234567\n대표자\t김가상\n가입자와의 관계\t${rel}\n대표자 연락처\t010-1234-5678\n대표자 주민번호\t800101-1234567\n주소\t서울시 가상구 가상로 12`);
    assert.deepEqual(f.cells, { kind: '법인', name: '가상상사', rrn: '110111-1234567', addr: '서울시 가상구 가상로 12', agent: '김가상', agent_rel: rel, agent_phone: '010-1234-5678', agent_rrn: '800101-1234567' }, rel);
  }
  // 네 칸짜리 신청서(이름표 ⇥ 값 ⇥ 이름표 ⇥ 값)와 빈 칸 · 메모 칸이 더 있는 시트의 관계도요
  const [guest, tel] = [['이름', '박가상', '주민번호', '200101-3234567'], ['대리인 연락처', '010-3333-4444', '대리인 주민번호', '800101-2234567']];
  for (const rel of ['모', '보호자', '법정대리인', '친권자']) for (const text of [
    sheetOf(guest, ['법정대리인', '이시험', '관계', rel], tel), sheetOf(guest, ['관계', rel, '법정대리인', '이시험'], tel), sheetOf(guest, ['법정대리인', '', '이시험', '', '관계', '', rel, ''], tel),
    sheetOf(['이름', '박가상', '확인'], ['주민번호', '200101-3234567', ''], ['법정대리인', '이시험', ''], ['관계', rel, ''], ['대리인 연락처', '010-3333-4444', ''], ['대리인 주민번호', '800101-2234567', '']),
  ]) assert.deepEqual(form({ kind: '미성년자' }).paste(text).cells, { kind: '미성년자', name: '박가상', rrn: '200101-3234567', agent: '이시험', agent_rel: rel, agent_phone: '010-3333-4444', agent_rrn: '800101-2234567' }, text);
  // 신청한 사람이 본인이라는 줄도 머리줄이 아니에요
  assert.deepEqual(form().paste('이름\t김가상\n신청인\t본인\n연락처\t010-1234-5678\n주민번호\t900101-1234567\n주소\t서울시 가상구 가상로 12').cells, { kind: '개인', name: '김가상', phone: '010-1234-5678', rrn: '900101-1234567', addr: '서울시 가상구 가상로 12' });
  // 진짜 머리줄은 그대로예요
  assert.deepEqual(form({ kind: '미성년자' }).paste('관계\t이름\t연락처\n모\t이시험\t010-3333-4444', 'agent').cells, { kind: '미성년자', agent: '이시험', agent_rel: '모', agent_phone: '010-3333-4444' });
});

test('corp_name: 회사 이름을 어떤 이름표로 적어도 이름표가 아니라 회사 이름이 이름 칸에 들어가요', () => {
  for (const label of ['법인명(단체명)', '법인명 (단체명)', '상호명', '기업명', '단체명', '회사명', '상호(명칭)', '상호(법인명)', '상 호 명']) for (const name of ['가상상사', '가상상사 주식회사']) {
    const f = form().paste(`${label} : ${name}\n대표자 : 김가상\n법인등록번호 : 110111-1234567\n사업장 소재지 : 서울시 가상구 가상로 12`);
    assert.equal(f.now.name, name, label);
    assert.deepEqual([f.press().now.name, f.now.addr, f.now.rrn, f.now.agent, /못 넣/.test(f.lines.join())], [name, '서울시 가상구 가상로 12', '110111-1234567', '김가상', false], label);
  }
  assert.equal(form().paste('사업장 소재지 : 서울시 가상구 가상로 12\n연락처 : 010-1234-5678').now.name, '', '사업장은 사람 이름이 아니에요');
  // 이름이 따로 있으면 다니는 회사예요
  for (const text of ['이름: 김가상\n회사명: 가상전자\n연락처: 010-1234-5678\n주민번호: 900101-1234567', '김가상 010-1234-5678 900101-1234567\n기업명: 가상전자']) {
    const f = form().paste(text);
    assert.deepEqual(f.cells, { kind: '개인', name: '김가상', phone: '010-1234-5678', rrn: '900101-1234567' }, text);
    assert.match(f.lines[1], /^이 글은 못 넣었어요: .*가상전자$/, text);
  }
});

test('solo_owner: 개인사업자의 글은 회사 이름을 적었어도 대표가 손님이에요. 법인번호가 있으면 회사가 손님이고요', () => {
  for (const [label, left] of [['회사명', '회사명'], ['상호명', '회사 이름'], ['기업명', '회사 이름'], ['단체명', '회사 이름'], ['상호(명칭)', '회사 이름']]) for (const text of [
    `${label}: 가상분식\n대표자: 김가상\n주민번호: 800101-1234567\n연락처: 010-1234-5678`, `대표자 성함: 김가상\n대표자 주민번호: 800101-1234567\n대표자 연락처: 010-1234-5678\n${label}: 가상분식`,
    sheetOf([label, '대표자', '주민번호', '연락처'], ['가상분식', '김가상', '800101-1234567', '010-1234-5678']), sheetOf([label, '가상분식'], ['대표자', '김가상'], ['주민번호', '800101-1234567'], ['연락처', '010-1234-5678']),
  ]) {
    const f = form().paste(text);
    assert.deepEqual(f.cells, { kind: '개인', name: '김가상', phone: '010-1234-5678', rrn: '800101-1234567' }, text);
    assert.deepEqual([f.lines, f.button], [['이름 · 전화 · 주민번호를 나눠 넣었어요', `이 글은 못 넣었어요: ${left}: 가상분식`], ''], text);
  }
  for (const id of ['110111-1234567', '110111-0123456']) for (const text of [
    `회사명: 가상상사\n법인번호: ${id}\n대표자: 김가상\n대표자 주민번호: 800101-1234567`, `회사명: 가상상사\n${id}\n대표자: 김가상\n대표자 주민번호: 800101-1234567`,
    sheetOf(['회사명', '법인번호', '대표자', '대표자 주민번호'], ['가상상사', id, '김가상', '800101-1234567']),
  ]) {
    const f = form().paste(text);
    assert.deepEqual([f.now.name, f.button], ['가상상사', '법인으로 바꾸고 넣기'], text);
    assert.deepEqual(f.press().cells, { kind: '법인', name: '가상상사', rrn: id, agent: '김가상', agent_rel: '대표', agent_rrn: '800101-1234567' }, text);
  }
  // 사람의 것이 하나도 없으면 회사가 손님이에요(소재지 같은 이름표를 사람의 이름으로 안 봐요)
  for (const label of ['회사명', '상호명']) for (const place of ['소재지', '사업장 소재지', '본사 주소']) for (const text of [sheetOf([label, '가상상사'], [place, '가상시 회사로 2']), `${label}: 가상상사\n${place}: 가상시 회사로 2`]) {
    assert.deepEqual(form().paste(text).cells, { kind: '개인', name: '가상상사', addr: '가상시 회사로 2' }, text);
  }
  // 그 회사가 이미 손님으로 적혀 있으면 회사가 손님이에요. 다른 손님의 글이라고 하지 않아요
  const known = form({ name: '가상상사' }).paste('회사명: (주)가상상사\n대표자: 김가상\n주민번호: 800101-1234567');
  assert.deepEqual([known.now.name, known.lines.slice(0, 2)], ['가상상사', ['이름은 이미 적혀 있어서 그대로 뒀어요', '이 글은 못 넣었어요: 대리인 김가상, 대리인 주민번호 800101-1234567']]);
  // 구분이 미성년자면 부모의 회사예요
  assert.equal(form({ kind: '미성년자' }).paste('학생: 이가상 200101-3234567\n엄마 김가상 010-1234-5678\n회사명: 가상분식').now.name, '이가상');
});

test('home_addr: 개인의 글에 주소가 따로 있으면 사업장 주소 · 소재지는 손님의 주소가 아니에요', () => {
  const [work, home] = ['가상시 회사로 2', '가상시 집로 1'];
  for (const label of ['사업장 주소', '사업장 주소지', '사업장 소재지', '본점 소재지', '소재지', '직장 소재지', '매장 소재지', '회사 주소']) for (const text of [
    sheetOf(['이름', '주민번호', label, '주소', '연락처'], ['김가상', '900101-1234567', work, home, '010-1234-5678']), sheetOf(['이름', '김가상'], [label, work], ['주소', home], ['주민번호', '900101-1234567'], ['연락처', '010-1234-5678']),
    sheetOf(['이름', '김가상', label, work], ['주민번호', '900101-1234567', '주소', home], ['연락처', '010-1234-5678', '', '']),
    `이름: 김가상\n${label}: ${work}\n주소: ${home}\n주민번호: 900101-1234567\n연락처: 010-1234-5678`, `${label}: ${work}\n김가상 900101-1234567 010-1234-5678\n${home}`,
  ]) {
    const f = form().paste(text);
    assert.deepEqual(f.cells, { kind: '개인', name: '김가상', phone: '010-1234-5678', rrn: '900101-1234567', addr: home }, text);
    assert.equal(f.lines[1], `이 글은 못 넣었어요: ${label}: ${work}`, text);
  }
  assert.equal(form().paste(`이름: 김가상\n연락처: 010-1234-5678\n집주소: ${home}\n사업장 주소 ${work}`).lines[1], `이 글은 못 넣었어요: 사업장 주소 ${work}`);
  // 비워 둔 칸은 못 넣은 글이 아니에요
  for (const line of ['사업장 주소:', '회사 주소 :', '본점 소재지\t']) assert.deepEqual(form().paste(`이름: 김가상\n${line}\n주소: ${home}`).lines, ['이름 · 주소를 나눠 넣었어요'], line);
  // 그 주소뿐이거나 회사의 글이면 손님의 주소예요. 이름표는 이름이 아니고요
  for (const line of [`사업장 주소: ${work}`, `사업장 소재지 ${work}`, `소재지\t${work}`, `회사 주소\t${work}`]) for (const [who, name] of [['이름: 김가상\n연락처: 010-1234-5678', '김가상'], ['연락처: 010-1234-5678', '']]) {
    const f = form().paste(`${who}\n${line}`);
    assert.deepEqual([f.now.name, f.now.addr, f.lines.length], [name, work, 1], line);
  }
  assert.equal(form({ kind: '법인' }).paste(`상호: 가상상사\n본점 소재지: ${work}\n택배 주소: ${home}`).now.addr, work);
  assert.equal(form().paste(`상호: 가상상사\n법인번호: 110111-1234567\n본점 소재지: ${work}\n택배 주소: ${home}`).press().now.addr, work);
  const boss = form().paste(`소재지\t${work}\n대표 김가상 010-1234-5678 800101-1234567`);
  assert.deepEqual(boss.cells, { kind: '개인', name: '김가상', phone: '010-1234-5678', rrn: '800101-1234567', addr: work });
});

test('corp_main_line: 회사의 대표번호는 대표의 전화가 아니에요. 휴대폰이면 대표의 것이에요', () => {
  const text = '법인명: 가상상사\n법인번호: 110111-1234567\n대표자: 김가상\n대표번호: 02-555-1234\n휴대폰: 010-1234-5678';
  const { now } = form().paste(text).press();
  assert.deepEqual([now.phone, now.agent_phone], ['02-555-1234', '010-1234-5678']);
  const f = form({ kind: '법인' }).paste('법인명: 가상상사\n연락처: 010-9876-5432\n대표자: 김가상\n대표전화: 02-555-1234');
  assert.deepEqual([f.now.phone, f.now.agent_phone, f.lines[1]], ['010-9876-5432', '', '이 글은 못 넣었어요: 대표전화 02-555-1234']);
  assert.equal(form({ kind: '법인' }).paste('법인명: 가상상사\n대표자: 김가상\n대표번호: 010-1234-5678').now.agent_phone, '010-1234-5678');
  // 대표의 전화가 따로 있으면 휴대폰이어도 회사의 대표번호예요
  const two = form({ kind: '법인' }).paste('법인명: 가상상사\n대표번호: 010-1234-5678\n대표자: 김가상\n대표자 연락처: 010-9876-5432').now;
  assert.deepEqual([two.phone, two.agent_phone], ['010-1234-5678', '010-9876-5432']);
  // 매장의 번호가 손님이나 부모의 것이 되면 안 돼요
  for (const kind of ['개인', '미성년자']) {
    const g = form({ kind }).paste('박가상 120101-3234567\n가상대리점 대표번호 02-555-1234');
    assert.deepEqual([g.now.phone, g.now.agent_phone, g.button, g.lines[1]], ['', '', '', '이 글은 못 넣었어요: 대표번호 02-555-1234, 가상대리점'], kind);
  }
});

test('corp_relation: 대표라고 적은 사람이 대리인이면 관계도 대표예요. 대리인이라고만 적은 글이면 관계를 적으라고 해요', () => {
  const co = '법인명: 가상상사\n법인번호: 110111-1234567\n';
  for (const who of ['대표자: 김가상', '대표 김가상', '대표이사 김가상', '대표자 성명: 김가상', '대표자명:\n김가상', '대표님: 김가상', '대리인: 김가상(대표)', '대리인: 김가상 (대표이사)']) {
    const f = form().paste(co + who).press();
    assert.deepEqual([f.now.agent, f.now.agent_rel, f.lines], ['김가상', '대표', ['구분을 법인으로 바꿨어요', '이름 · 법인번호 · 대리인 · 관계를 나눠 넣었어요']], who);
    assert.deepEqual(form({ kind: '법인' }).paste(co + who).cells, f.cells, `${who}: 처음부터 법인`);
    assert.deepEqual(f.undo().cells, { kind: '개인' }, who);
  }
  assert.equal(form({ kind: '법인' }).paste('법인명\t법인번호\t대표자\n가상상사\t110111-1234567\t김가상').now.agent_rel, '대표');
  assert.equal(form({ kind: '법인' }).paste('대표 김가상 010-1234-5678', 'agent').now.agent_rel, '대표');
  // 대리인이 대표인지 모르는 글이에요
  for (const [who, at] of [[`${co}대리인: 이시험 010-9876-5432`], [`${co}대표자: 김가상\n대리인: 이시험 010-9876-5432`], [`${co}대리인: 이시험\n대표자: 김가상`], ['이시험 010-9876-5432', 'agent']]) {
    const f = form({ kind: '법인' }).paste(who, at);
    assert.deepEqual([f.now.agent, f.now.agent_rel, f.lines[f.lines.length - 1]], ['이시험', '', '관계를 적어 주세요'], who);
  }
  // 글이나 칸에 이미 있으면 그대로예요
  for (const [who, typed] of [[`${co}대리인: 이시험\n관계: 직원`], [`${co}대표자: 이시험`, { agent_rel: '직원' }]]) {
    const f = form({ kind: '법인', ...typed }).paste(who);
    assert.deepEqual([f.now.agent, f.now.agent_rel, f.lines.includes('관계를 적어 주세요')], ['이시험', '직원', false], who);
  }
});

test('switch_kid: 부모라는 말이 없거나 학부모 · 할머니라고 적은 글도, 아이와 어른의 글이면 [미성년자로 바꾸고 넣기]를 보여요', () => {
  const kid = { name: '이가상', phone: '010-1234-5678', rrn: '200101-3234567' };
  const mom = { agent: '김가상', agent_phone: '010-9876-5432', agent_rrn: '800101-2234567' };
  const KID1 = '이가상 200101-3234567 010-1234-5678';
  for (const [text, agent] of [
    [`${KID1}\n김가상 800101-2234567 010-9876-5432`, mom],
    [`아이: ${KID1}\n엄마: 김가상 800101-2234567 010-9876-5432`, { ...mom, agent_rel: '엄마' }],
    [`아이 ${KID1}\n아빠 김가상 010-9876-5432`, { agent: '김가상', agent_phone: '010-9876-5432', agent_rel: '아빠' }],
    [`${KID1}\n학부모 김가상 800101-2234567 010-9876-5432`, mom],
    [`${KID1}\n학부모님 김가상 010-9876-5432`, { agent: '김가상', agent_phone: '010-9876-5432' }],
    [`${KID1}\n할머니 김가상 500101-2234567 010-9876-5432`, { ...mom, agent_rrn: '500101-2234567', agent_rel: '할머니' }],
    [`${KID1}\n외할아버지: 김가상 010-9876-5432`, { agent: '김가상', agent_phone: '010-9876-5432', agent_rel: '외할아버지' }],
    [`학생: ${KID1}\n학부모: 김가상 800101-2234567 010-9876-5432`, mom],
    ['학생이름: 이가상\n학생 주민번호: 200101-3234567\n학생 연락처: 010-1234-5678\n학부모 성함: 김가상\n학부모 연락처: 010-9876-5432\n학부모 주민번호: 800101-2234567', mom],
  ]) {
    const f = form().paste(text);
    assert.deepEqual(f.cells, { kind: '개인', ...kid }, `${text}: 구분은 그대로 두고 손님 것만 넣어요`);
    assert.deepEqual([f.lines[f.lines.length - 1], f.button], ['손님이 미성년자예요', '미성년자로 바꾸고 넣기'], text);
    assert.match(f.lines[1], /^이 글은 못 넣었어요: 대리인 김가상/, text);
    assert.deepEqual(f.press().cells, { kind: '미성년자', ...kid, ...agent }, text);
    assert.equal(/못 넣/.test(f.lines.join()), false, text);
    assert.deepEqual(form({ kind: '미성년자' }).paste(text).cells, f.cells, `${text}: 처음부터 미성년자`);
    assert.deepEqual(f.undo().cells, { kind: '개인' }, text);
  }
  // 아이의 전화 없이 어른의 전화만 줄을 바꿔 적었어요
  assert.deepEqual(form().paste('박가상 120101-3234567\n이시험 800101-2234567\n010-3333-4444').press().cells, { kind: '미성년자', name: '박가상', rrn: '120101-3234567', agent: '이시험', agent_phone: '010-3333-4444', agent_rrn: '800101-2234567' });
  // 어른이 손님이거나, 어른의 글인지 모르거나, 회사의 글이면 없어요
  for (const text of [
    '김가상 800101-2234567 010-9876-5432', '김가상 800101-2234567 010-9876-5432\n이시험 810101-1234567 010-1111-2222', '김가상 800101-2234567 010-9876-5432\n배우자 이시험 810101-1234567',
    `명의자 김가상 800101-2234567 010-9876-5432\n사용자 ${KID1}`, `김가상 800101-2234567 010-9876-5432\n아들 ${KID1}`, `김가상 800101-2234567 010-9876-5432\n${KID1}`,
    KID1, `${KID1}\n010-9876-5432`, `${KID1}\n친구 박시험 010-9876-5432`, '가상상사 주식회사\n110111-3234567\n김가상 800101-1234567 010-1234-5678',
  ]) assert.notEqual(form().paste(text).button, '미성년자로 바꾸고 넣기', text);
  // 손님 것만 적은 뒤에 붙인 부모의 글도 같아요. 다른 어른이 손님으로 적혀 있으면 안 넣어요
  assert.equal(form({ name: '이가상', rrn: '200101-3234567' }).paste('할머니 김가상 010-9876-5432').button, '미성년자로 바꾸고 넣기');
  assert.equal(form({ name: '박시험', rrn: '900101-1234567' }).paste(`${KID1}\n김가상 800101-2234567`).button, '');
});

test('kid_label: 구분이 미성년자면 학생 · 학부모라고 적은 글도 두 사람으로 나눠요. 빈 글을 못 넣었다고 하지 않아요', () => {
  const f = form({ kind: '미성년자' }).paste('학생: 이가상 200101-3234567 010-1234-5678\n학부모: 김가상 800101-2234567 010-9876-5432');
  assert.deepEqual(f.lines, ['이름 · 전화 · 주민번호 · 대리인 · 대리인 연락처 · 대리인 주민번호를 나눠 넣었어요']);
  // 이름도 전화도 없는 것을 '못 넣었다'고 하면 쉼표만 보여요
  for (const text of ['학생: 이가상 200101-3234567 010-1234-5678\n삼촌: 김가상 800101-2234567 010-9876-5432', '학생: 이가상 200101-3234567\n김가상 010-9876-5432']) assert.equal(/: ,|, ,/.test(form({ kind: '미성년자' }).paste(text).lines.join()), false, text);
  // 부모가 따로 있으면 할머니는 대리인이 아니에요
  const two = form({ kind: '미성년자' }).paste('이가상 200101-3234567\n엄마 김가상 010-9876-5432\n할머니 박시험 010-1111-2222');
  assert.deepEqual([two.now.agent, two.now.agent_rel, two.lines[1]], ['김가상', '엄마', '이 글은 못 넣었어요: 할머니 박시험 010-1111-2222']);
  assert.deepEqual([form({ kind: '미성년자' }).paste('박나상 200101-3234567\n할머니 전용수 010-1234-5678').now.agent, form({ kind: '미성년자' }).paste('박나상 200101-3234567\n할머니 전용수 010-1234-5678').now.agent_rel], ['전용수', '할머니']);
  // 사람 이름이 아닌 말이 뒤에 오면 이름표가 아니에요: 적힌 말 그대로 보이고, 할머니의 집을 관계로 안 읽어요
  for (const [line, left] of [['학생 할인 010-1234-5678', '학생 할인'], ['아이 명의 010-1234-5678', '아이'], ['할머니 댁으로 010-1234-5678', '할머니 댁으로'], ['할머니 명의로 010-1234-5678', '할머니 명의로'], ['학생 명의로 010-1234-5678', '학생 명의로'],
    ['할아버지 명의의 010-1234-5678', '할아버지'], ['학생 전용으로 010-1234-5678', '학생 전용으로'], ['할머니 폰으로 010-1234-5678', '할머니 폰으로']]) {
    const f = form({ kind: '미성년자' }).paste(`박나상 200101-3234567\n${line}`);
    assert.deepEqual([f.cells, f.lines.pop()], [{ kind: '미성년자', name: '박나상', phone: '010-1234-5678', rrn: '200101-3234567' }, `이 글은 못 넣었어요: ${left}`], line);
  }
});

test('kid_typed: 적힌 손님이 아이인데 이름표 없이 어른의 글을 붙이면, 부모님 글을 붙이는 길을 알려 줘요', () => {
  const DIFF = '적힌 손님과 이름이 달라요. 새 손님이면 칸을 비우고 다시 붙여 주세요';
  const f = form({ name: '이가상', rrn: '200101-3234567' }).paste('김가상 800101-2234567 010-9876-5432');
  assert.deepEqual([f.lines, f.button], [[DIFF, '부모님 글이면 구분을 미성년자로 바꾸고 대리인 칸에 붙여 주세요'], '']);
  assert.deepEqual(f.cells, { kind: '개인', name: '이가상', rrn: '200101-3234567' });
  // 적힌 손님이 어른이거나, 다른 아이의 글이면 그 말이 없어요
  assert.deepEqual(form({ name: '이가상', rrn: '900101-1234567' }).paste('김가상 800101-2234567 010-9876-5432').lines, [DIFF]);
  assert.deepEqual(form({ name: '이가상', rrn: '200101-3234567' }).paste('박시험 150303-4234567 010-9876-5432').lines, [DIFF]);
});

test('short_name: 두 글자 이름의 부모 · 대표를 쌍점 없이 한 줄에 적어도 그 사람의 전화가 손님의 전화 칸에 안 들어가요', () => {
  const kid = { name: '김새봄', rrn: '200101-4234567' };
  const lines = (...rows) => rows.join('\n');
  for (const [who, rel] of [['법정대리인', ''], ['대리인', ''], ['보호자', ''], ['부모', ''], ['친권자', ''], ['엄마', '엄마'], ['아빠', '아빠'], ['어머니', '어머니'], ['모친', '모친'], ['- 보호자', ''], ['1. 법정대리인', '']]) {
    const parent = { agent: '이준', ...(rel && { agent_rel: rel }), agent_phone: '010-3333-4444', agent_rrn: '800101-1234567' };
    for (const text of [
      lines('이름 김새봄', '주민번호 200101-4234567', `${who} 이준`, '주민번호 800101-1234567', '연락처 010-3333-4444'),
      lines('김새봄 200101-4234567', `${who}  이준 `, '연락처 010-3333-4444', '주민번호 800101-1234567'),
      lines('김새봄 200101-4234567', `${who} 이준`, '010-3333-4444', '800101-1234567'),
    ]) {
      const first = form().paste(text);
      assert.deepEqual([first.cells, first.button], [{ kind: '개인', ...kid }, '미성년자로 바꾸고 넣기'], text);
      assert.deepEqual([first.press().cells, first.lines.some(line => /못 넣/.test(line))], [{ kind: '미성년자', ...kid, ...parent }, false], text);
      assert.deepEqual(form({ kind: '미성년자' }).paste(text).cells, { kind: '미성년자', ...kid, ...parent }, text);
    }
  }
  // 회사의 대표와 이름 칸도 같아요
  for (const who of ['대표자', '대표', '대표이사']) {
    const firm = form().paste(lines('상호: 가상상사', '법인번호 110111-1234567', `${who} 이준`, '주민번호 800101-1234567', '연락처 010-3333-4444'));
    assert.deepEqual([firm.cells.phone, firm.button], [undefined, '법인으로 바꾸고 넣기'], who);
    assert.deepEqual(firm.press().cells, { kind: '법인', name: '가상상사', rrn: '110111-1234567', agent: '이준', agent_rel: '대표', agent_phone: '010-3333-4444', agent_rrn: '800101-1234567' }, who);
  }
  for (const who of ['이름', '성함', '고객명']) assert.deepEqual(form().paste(lines(`${who} 이준`, '주민번호 900101-1234567', '연락처 010-3333-4444')).cells, { kind: '개인', name: '이준', rrn: '900101-1234567', phone: '010-3333-4444' }, who);
  // 이름이 아닌 말이면 그 다음 줄의 전화는 지금처럼 손님의 것이에요
  for (const memo of [
    '법정대리인 동의', '보호자 필요', '대리인 방문', '보호자 동반', '보호자 동석', '대리인 상동', '대리인 위탁', '대리인 지참', '부모 허락', '보호자 부재', '엄마 오심', '아빠 오실', '대리인 없음', '대리인 안됨', '보호자 엄마', '대리인 조부', '부모 이혼', '부모 모두', '대리인 신분',
    '대표 사원', '보호자 한분', '대리인 서류', '보호자 사인', '대리인 구두', '이름 상동', '이름 공란', '엄마 명의', '보호자 통화', '대리인 나중',
  ]) {
    const f = form({ kind: '미성년자' }).paste(lines('김새봄 200101-4234567', memo, '010-3333-4444'));
    assert.deepEqual([f.cells, f.lines.some(line => line.includes(memo))], [{ kind: '미성년자', ...kid, phone: '010-3333-4444' }, true], memo);
  }
  // '대표 번호'는 다음 줄의 전화를 말하는 이름표예요(번호라는 이름의 사람이 아니에요)
  assert.deepEqual(form({ kind: '미성년자' }).paste(lines('김새봄 200101-4234567', '대표 번호', '010-3333-4444')).cells, { kind: '미성년자', ...kid, agent_phone: '010-3333-4444' });
  // 그 줄에 다른 말이 더 있거나 다음 줄이 번호가 아니면 그대로예요
  for (const text of [lines('김새봄 200101-4234567 010-1111-2222', '보호자 이준', '내일 방문'), lines('김새봄 200101-4234567', '보호자 이준 예정', '010-3333-4444')]) assert.equal(form({ kind: '미성년자' }).paste(text).cells.agent, undefined, text);
});

test('short_name_more: 두 글자 이름의 부모를 어떤 이름표 · 관계 · 다음 줄로 적어도 그 전화가 아이의 칸에 안 들어가요', () => {
  const lines = (...rows) => rows.join('\n');
  const HEADS = [['이름 김새봄', '주민번호 200101-4234567'], ['김새봄 200101-4234567']];
  const kid = { kind: '미성년자', name: '김새봄', rrn: '200101-4234567' }, parent = { ...kid, agent: '이준', agent_phone: '010-3333-4444' };
  const got = (...rows) => { const f = form({ kind: '미성년자' }).paste(lines(...rows)); return [f.cells, f.lines.some(line => /못 넣/.test(line))]; };
  for (const head of HEADS) {
    for (const who of ['법정대리인', '보호자', '법대', '학부모', '법정대리인 성명', '법정대리인 성함', '보호자 이름', '보호자 성함', '대리인명', '3. 법정대리인']) assert.deepEqual(got(...head, `${who} 이준`, '연락처 010-3333-4444'), [parent, false], who);
    for (const [who, rel] of [['어머님', '어머님'], ['아버님', '아버님']]) assert.deepEqual(got(...head, `${who} 이준`, '연락처 010-3333-4444'), [{ ...parent, agent_rel: rel }, false], who);
    for (const [name, rel] of [['이준님', ''], ['이준(모)', '모'], ['이준 (부)', '부'], ['이준 모', '모'], ['이준 엄마', '엄마'], ['이준님(모)', '모']]) assert.deepEqual(got(...head, `법정대리인 ${name}`, '연락처 010-3333-4444'), [{ ...parent, ...(rel && { agent_rel: rel }) }, false], name);
    assert.deepEqual(got(...head, '보호자(모) 이준', '연락처 010-3333-4444'), [{ ...parent, agent_rel: '모' }, false]);
    for (const next of ['HP 010-3333-4444', 'H.P 010-3333-4444', '폰 010-3333-4444', '번호 010-3333-4444', '휴대전화 010-3333-4444', '전번 010-3333-4444', '모바일 010-3333-4444', 'TEL 010-3333-4444', 'tel) 010-3333-4444', '☎ 010-3333-4444', '4. 연락처 010-3333-4444', '4) 010-3333-4444']) assert.deepEqual(got(...head, '법정대리인 이준', next)[0], parent, next);
    assert.deepEqual(got(...head, '법정대리인 이준', '', '연락처 010-3333-4444'), [parent, false], '빈 줄');
    assert.deepEqual(got(...head, '법정대리인 이준', '관계 모', '연락처 010-3333-4444'), [{ ...parent, agent_rel: '모' }, false], '관계');
    assert.deepEqual(got(...head, '법정대리인 이준', '주소 서울시 가상구 가상로 12', '연락처 010-3333-4444'), [{ ...parent, addr: '서울시 가상구 가상로 12' }, false], '주소');
    // 이름 같지 않은 말이면 전화는 대리인의 것으로 넣고, 이름은 비워 둔 채 말해요
    for (const word of '하단 상기 선임 위촉 인솔 동거 시모 시부 원장 전입 임원 고문'.split(' ')) for (const next of ['연락처 010-3333-4444', '010-3333-4444', 'HP: 010-3333-4444']) {
      const f = form({ kind: '미성년자' }).paste(lines(...head, `보호자 ${word}`, next));
      assert.deepEqual([f.cells, f.lines.some(line => line.includes(`보호자 ${word}`))], [{ ...kid, agent_phone: '010-3333-4444' }, true], `${word} ${next}`);
    }
  }
  // 부모의 주민번호까지 있어도요
  const rows = ['주민번호 800101-2234567', '연락처 010-3333-4444'];
  assert.deepEqual(got(...HEADS[0], '연락처 010-1111-2222', '보호자 이준(모)', ...rows), [{ ...parent, phone: '010-1111-2222', agent_rel: '모', agent_rrn: '800101-2234567' }, false]);
  assert.deepEqual(got(...HEADS[0], '연락처 010-1111-2222', '보호자 하단', ...rows)[0], { ...kid, phone: '010-1111-2222', agent_phone: '010-3333-4444', agent_rrn: '800101-2234567' });
});

test('short_name_inline: 한 줄에 이어 적은 글도 줄마다 적은 글처럼 두 글자 이름의 부모와 아이를 갈라 넣어요', () => {
  const kid = { kind: '미성년자', name: '김새봄', rrn: '200101-4234567' }, parent = { ...kid, agent: '이준', agent_phone: '010-3333-4444' };
  const got = text => { const f = form({ kind: '미성년자' }).paste(text); return [f.cells, f.lines.some(line => /못 넣/.test(line))]; };
  for (const j of [', ', ',', ' / ', '/', ' | ', ' · ', '; ', '\t', '  ', ' ']) {
    for (const mark of ['', '- ', 'ㅇ ', '○ ', '1. ']) {
      const row = (...cells) => cells.map(cell => mark + cell).join(j);
      if (mark && !j.trim()) continue;
      for (const who of ['엄마', '법정대리인', '보호자 성함']) assert.deepEqual(got(row('이름 김새봄', '주민번호 200101-4234567', `${who} 이준`, '연락처 010-3333-4444')), [{ ...parent, ...(who === '엄마' && { agent_rel: who }) }, false], JSON.stringify([j, mark, who]));
      assert.deepEqual(got(row('이름 정온', '생년월일 200101-4234567', '연락처 010-1111-2222', '엄마 이준(모)', '주민번호 800101-2234567', '연락처 010-3333-4444')),
        [{ ...parent, name: '정온', phone: '010-1111-2222', agent_rel: '모', agent_rrn: '800101-2234567' }, false], JSON.stringify([j, mark]));
      // 두 사람의 이름을 바로 이어 적은 것
      assert.deepEqual(got(row('성함 정온', '보호자 이준(모)', '주민번호 800101-2234567', '연락처 010-3333-4444')), [{ kind: '미성년자', name: '정온', agent: '이준', agent_rel: '모', agent_phone: '010-3333-4444', agent_rrn: '800101-2234567' }, false], JSON.stringify([j, mark]));
      // 줄을 섞어 적은 것
      assert.deepEqual(got(`${row('이름 김새봄', '주민번호 200101-4234567', '보호자 이준')}\n연락처 010-3333-4444`), [parent, false], JSON.stringify([j, mark]));
      // 이름 같지 않은 말이면 전화만 대리인의 것이에요
      assert.deepEqual(got(row('이름 김새봄', '주민번호 200101-4234567', '보호자 하단', '연락처 010-3333-4444')), [{ ...kid, agent_phone: '010-3333-4444' }, true], JSON.stringify([j, mark]));
      assert.deepEqual(got(row('이름 김새봄', '주민번호 200101-4234567', '보호자 하단', '주민번호 800101-2234567', '연락처 010-3333-4444')), [{ ...kid, agent_phone: '010-3333-4444', agent_rrn: '800101-2234567' }, true], JSON.stringify([j, mark]));
    }
  }
  assert.deepEqual(got('이름 김새봄\n주민번호 200101-4234567\n엄마 이준(모)\n택배주소 서울시 가상구 가상로 12\n연락처 010-3333-4444'), [{ ...parent, agent_rel: '모', addr: '서울시 가상구 가상로 12' }, false]);
  // 주소 속의 은행동 · 폰마트 · 엄마손빌라는 다음 칸의 이름표가 아니에요
  for (const addr of ['가상로 12 은행동 101호', '가상로 12, 은행빌라 101호', '가상로 12 은행나무아파트 101동 1202호', '가상로 12, 폰마트 2층', '가상로 12 엄마손빌라 101호', '가상로 12, 대표빌딩 3층', '가상로 12, 번호빌라 2층', '가상로 12, 주민센터 2층', '가상로 12 HP빌딩 3층', '가상로 12, 82-3']) {
    for (const j of [', ', ' / ', '\t', '  ', ' ']) {
      for (const cells of [['이름 이준', `주소 서울시 가상구 ${addr}`, '연락처 010-1234-5678'], ['이름 이준', '연락처 010-1234-5678', `주소 서울시 가상구 ${addr}`]]) {
        const f = form().paste(cells.join(j)).cells;
        assert.deepEqual([f.name, f.phone, f.addr], ['이준', '010-1234-5678', `서울시 가상구 ${addr}`], cells.join(j));
      }
    }
  }
  // 예금주의 이름은 손님의 이름이 아니에요
  for (const text of ['예금주 이름 이준 연락처 010-1234-5678', '김가상 900101-1234567 예금주 이름 이준 연락처 010-1234-5678']) assert.notEqual(form().paste(text).cells.name, '이준', text);
  // 손님과 같은 사람의 예금주 번호는 손님의 것이에요
  const me = form().paste('고객명 이준, 휴대폰 010-1234-5678, 환불계좌 카뱅 3333-01-2345678 이준, 예금주 이준, 예금주 주민번호 900101-1234567');
  assert.deepEqual([me.cells.name, me.cells.phone, me.cells.rrn], ['이준', '010-1234-5678', '900101-1234567']);
});

test('short_name_parent_first: 부모나 대표를 먼저 적은 한 줄 글도 부모의 전화 · 주민번호가 아이의 칸에 안 들어가요', () => {
  const kid = { kind: '미성년자', name: '김새봄', phone: '010-1111-2222', rrn: '200101-4234567' }, parent = { agent: '이준', agent_phone: '010-3333-4444', agent_rrn: '800101-2234567' };
  const got = (text, kind = '미성년자', at = 'name') => { const f = form({ kind }).paste(text, at); return [f.cells, f.lines.some(line => /못 넣/.test(line))]; };
  for (const j of [', ', ',', ' / ', ' | ', ' · ', '\t', '  ', ' ']) {
    for (const [who, rel] of [['엄마', '엄마'], ['모', '모'], ['법정대리인', ''], ['보호자 성함', '']]) {
      const tie = rel && { agent_rel: rel };
      for (const own of ['', '이름 ', '고객명 ', '미성년자 ', '아이 ']) {
        for (const [id, tel] of own === '아이 ' ? [['', '']] : [['', ''], ['주민번호 ', '연락처 ']]) {
          // 주민번호를 먼저 적은 것과 전화를 먼저 적은 것, 부모의 전화만 적은 것
          for (const [his, its] of [[[id + parent.agent_rrn, tel + parent.agent_phone], [id + kid.rrn, tel + kid.phone]], [[tel + parent.agent_phone, id + parent.agent_rrn], [tel + kid.phone, id + kid.rrn]], [[tel + parent.agent_phone], [id + kid.rrn, tel + kid.phone]]]) {
            const text = [`${who} 이준`, ...his, `${own}김새봄`, ...its].join(j);
            const { agent_rrn, ...bare } = parent;
            assert.deepEqual(got(text), [{ ...kid, ...(his.length > 1 ? parent : bare), ...tie }, false], text);
          }
        }
      }
    }
  }
  // 두 사람 다 두 글자 이름이어도, 한 줄에 한 사람씩 적어도 같아요
  for (const text of ['엄마 이준, 010-3333-4444, 이름 정온, 200101-4234567, 010-1111-2222', '엄마 이준 010-3333-4444 정온 200101-4234567 010-1111-2222', '엄마 이준 010-3333-4444\n정온 200101-4234567 010-1111-2222']) {
    assert.deepEqual(got(text), [{ ...kid, name: '정온', agent: '이준', agent_rel: '엄마', agent_phone: '010-3333-4444' }, false], text);
  }
  // 이름표 없는 두 글자 이름의 아이도, 사이에 다른 말이 끼어도, 사람마다 번호를 먼저 적은 줄이어도요
  for (const [text, mark] of [
    ['법정대리인 이준/010-3333-4444/정온/200101-4234567/010-1111-2222', ''], ['정온  200101-4234567  010-1111-2222  엄마 이준  010-3333-4444', '엄마'], ['정온, 200101-4234567, 010-1111-2222, 모 이준, 010-3333-4444', '모'],
    ['엄마 이준, 010-3333-4444, KT, 정온, 200101-4234567, 010-1111-2222', '엄마'], ['1. 엄마 이준 / 1. 연락처: 010-3333-4444 / 1. 이름: 정온 / 1. 주민번호: 200101-4234567 / 1. 연락처: 010-1111-2222', '엄마'],
    ['010-3333-4444 엄마 이준\n010-1111-2222 정온 200101-4234567', '엄마'],
  ]) assert.deepEqual(got(text)[0], { ...kid, name: '정온', agent: '이준', ...(mark && { agent_rel: mark }), agent_phone: '010-3333-4444' }, text);
  assert.deepEqual(got('010-3333-4444 엄마 이준\n주민번호 800101-2234567\n김새봄 200101-4234567'), [{ kind: '미성년자', name: '김새봄', rrn: '200101-4234567', ...parent, agent_rel: '엄마' }, false]);
  // 회사와 대표도 같아요
  const firm = { kind: '법인', name: '가상상사', phone: '02-123-4567', rrn: '110111-1234567', agent: '이준', agent_rel: '대표', agent_phone: '010-3333-4444' };
  for (const text of ['대표 이준, 010-3333-4444, 상호: 가상상사, 법인번호: 110111-1234567, 대표번호: 02-123-4567', '대표자 이준 010-3333-4444 / 상호: 가상상사 / 법인번호 110111-1234567 / 연락처 02-123-4567']) assert.deepEqual(got(text, '법인'), [firm, false], text);
  assert.deepEqual(got('대표 이준, 010-3333-4444, 상호: 가상상사, 사업자번호: 123-45-67890, 대표번호: 010-1111-2222', '법인')[0], { kind: '법인', name: '가상상사', agent: '이준', agent_rel: '대표', agent_phone: '010-3333-4444' });
});

test('short_name_sheet: 머리줄이 있는 시트는 칸 속에 엄마 이준이라고 적었어도 칸이 안 밀려요', () => {
  const kid = { kind: '미성년자', name: '김새봄', phone: '010-1111-2222', rrn: '200101-4234567' };
  const heads = '법정대리인\t대리인연락처\t고객명\t주민번호\t연락처\t모델\t일련번호', heads2 = '고객명\t주민번호\t연락처\t법정대리인\t대리인연락처\t일련번호';
  for (const [cell, rel] of [['엄마 이준', '엄마'], ['보호자 이준', ''], ['어머니 이준님', '어머니'], ['법정대리인 이준(모)', '모']]) {
    const both = { ...kid, agent: '이준', ...(rel && { agent_rel: rel }), agent_phone: '010-3333-4444', serial: '7654321' };
    const [a, b] = [`${cell}\t010-3333-4444\t김새봄\t200101-4234567\t010-1111-2222\tS26 256 블랙\t7654321`, `김새봄\t200101-4234567\t010-1111-2222\t${cell}\t010-3333-4444\t7654321`];
    assert.deepEqual(form({ kind: '미성년자' }).paste(`${heads}\n${a}`).cells, both, a);
    assert.deepEqual(form({ kind: '미성년자' }).paste(`${heads2}\n${b}`).cells, both, b);
    // 아랫줄은 다른 손님이에요
    assert.deepEqual(form({ kind: '미성년자' }).paste(`${heads2}\n김새봄\t200101-4234567\t\t이가온\t010-3333-4444\t7654321\n박하늘\t210101-3234567\t010-5555-6666\t${cell}\t010-7777-8888\t7654322`).cells, { kind: '미성년자', name: '김새봄', rrn: '200101-4234567', agent: '이가온', agent_phone: '010-3333-4444', serial: '7654321' }, cell);
  }
});

test('bullet_same: 글머리만 다른 글은 답도 같아요. 두 글자 이름의 부모 · 대표를 먼저 적은 글도요', () => {
  const texts = [
    ['미성년자', '엄마 이준', '연락처 010-3333-4444', '이름 김새봄', '연락처 010-1111-2222'],
    ['미성년자', '엄마 이준', '주민번호 800101-2234567', '연락처 010-3333-4444', '이름 김새봄', '주민번호 200101-4234567', '연락처 010-1111-2222'],
    ['미성년자', '이름 김새봄', '주민번호 200101-4234567', '연락처 010-1111-2222', '엄마 이준', '주민번호 800101-2234567', '연락처 010-3333-4444'],
    ['미성년자', '이름: 김새봄', '생년월일: 200101-4234567', '연락처: 010-1111-2222', '법정대리인: 이준', '생년월일: 800101-2234567', '연락처: 010-3333-4444'],
    ['미성년자', '김새봄 200101-4234567 010-1111-2222', '엄마 이준 010-3333-4444'],
    ['미성년자', '이름 김새봄', '보호자 하단', '연락처 010-3333-4444'],
    ['법인', '대표 이준', '연락처 010-3333-4444', '상호 가상상사', '연락처 010-1111-2222'],
    ['개인', '이름: 김가상', '연락처: 010-1234-5678', '예금주: 박보람', '생년월일: 700101-2234567'],
    ['개인', '이름: 김가상', '연락처: 010-1234-5678', '예금주: 김가상', '생년월일: 900101-1234567'],
  ];
  assert.deepEqual(form({ kind: '미성년자' }).paste(texts[0].slice(1).join('\n')).cells, { kind: '미성년자', name: '김새봄', phone: '010-1111-2222', agent: '이준', agent_rel: '엄마', agent_phone: '010-3333-4444' }, '글머리가 없는 글');
  const marks = [...['ㅇ ', 'ㅇ', 'ㅁ ', 'o ', 'O ', 'ㆍ', 'ㅡ ', '- ', '-', '• ', '· ', '○ ', '● ', '■ ', '▶ ', '※ ', '* ', '> ', '★ '].map(m => () => m), i => `${'가나다라마바사'[i]}. `, i => `${'가나다라마바사'[i]}) `, i => `${i + 1}. `, i => `${i + 1}) `, i => `${i + 1})`, i => `${'①②③④⑤⑥⑦'[i]} `, i => `(${i + 1}) `, i => `[${i + 1}] `];
  for (const [kind, ...rows] of texts) {
    const want = form({ kind }).paste(rows.join('\n')).cells;
    for (const mark of marks) assert.deepEqual(form({ kind }).paste(rows.map((row, i) => mark(i) + row).join('\n')).cells, want, mark(0) + rows[0]);
  }
});

test('birth_twice: 읽개가 못 알아본 두 글자 손님이 예금주로 한 번 더 적혀 있으면 그 아래 생년월일은 손님의 것이에요', () => {
  const ID = '900101-1234567', ACC = '국민은행 123456-78-901234 예금주';
  for (const text of [
    `카뱅 123456-78-901234 예금주 이준 / 주민등록번호 ${ID} / 이름 이준`, `고객명 최윤\t연락처: 010-1234-5678\t${ACC} 최윤\tS26 256 블랙\t생년월일 ${ID}`, `- 최윤\n- 기존 통신사 KT\n- ${ACC} 최윤\n- 생년월일 ${ID}`,
    `${ACC} 한솔\n주민번호: ${ID}\n연락처: 010-1234-5678\n한솔`, `고객명 박찬 / ${ACC} 박찬 / 연락처: 010-1234-5678 / 생년월일 ${ID}`, `고객명 박찬 전화번호 010-1234-5678 현금완납 생년월일 ${ID}`,
  ]) assert.equal(form().paste(text).cells.rrn, ID, text);
  // 한 번만 적혔거나, 다른 자리에 적힌 사람이면 누구의 것인지 몰라요
  for (const text of [
    `연락처: 010-1234-5678\n${ACC} 최윤\n생년월일 ${ID}`, `이름: 김가상\n연락처: 010-1234-5678\n결합가족 이준\n${ACC} 이준\n생년월일: ${ID}`, `이름 박찬\t연락처 010-1234-5678\t${ACC} 최윤\t생년월일 ${ID}`, `연락처: 010-1234-5678\n양도인 최윤\n예금주\t최윤\n생년월일\t${ID}`,
  ]) assert.equal(form().paste(text).cells.rrn, undefined, text);
});

test('family_three: 어른 손님의 글에 식구(엄마 · 아이)를 같이 적어도 손님은 그 어른이에요', () => {
  const mom = '엄마 이가온 600606-2234567', kid = '아이 김새봄 200101-4234567';
  for (const name of ['김가상', '최윤']) for (const sep of ['\n', ' / ', '\t']) for (const own of [[`이름 ${name}`, '주민번호 850505-1234567', '연락처 010-1234-5678'], ['850505-1234567', '김가상', '010-1234-5678']]) {
    for (const text of [[...own, mom, kid], [...own, kid, mom], [...own, '엄마 이가온', kid]].map(list => list.join(sep))) {
      const { cells } = form().paste(text);
      assert.notEqual(cells.name, '김새봄', text);
      assert.notEqual(cells.rrn, '200101-4234567', text);
    }
  }
  const { cells } = form().paste(`이름: 김가상\n주민번호: 850505-1234567\n연락처: 010-1234-5678\n${mom}\n${kid}`);
  assert.deepEqual([cells.name, cells.rrn, cells.phone], ['김가상', '850505-1234567', '010-1234-5678']);
});

test('swapped_pair: 번호를 이름보다 먼저 적어 부모와 아이의 번호가 바뀌어 읽힌 글은 넣지 않고 한 사람씩 붙이라고 말해요', () => {
  const twin = '두 사람의 번호가 나란히 있어요. 한 사람씩 붙여 주세요';
  for (const [text, kind] of [
    ['주민등록번호 800101-2234567\nHP 010-3333-4444\n대리인 고은\n주민번호 200101-4234567\n전화번호 010-1111-2222\n학생 김새봄', '미성년자'],
    ['연락처 010-3333-4444\n주민등록번호 800101-2234567\n모 이준\n생년월일 200101-4234567\n이름 박찬', '미성년자'],
    ['번호 : 010-3333-4444  생년월일 : 800101-2234567  학부모 남궁민  HP : 010-1111-2222  주민번호 : 200101-4234567  고객명 : 최하나', '개인'],
  ]) {
    const f = form({ kind }).paste(text);
    assert.deepEqual([f.cells.phone, f.cells.rrn, f.cells.agent_phone, f.cells.agent_rrn], [undefined, undefined, undefined, undefined], text);
    assert.deepEqual(f.lines, [twin], text);
  }
  // 어른 손님의 글에 결합할 식구의 번호를 같이 적은 것은 손님의 것 그대로예요
  for (const family of ['결합가족 김새봄 200101-4234567', '가족결합\n아이 김새봄 200101-4234567\n엄마 이가온 600606-2234567', '서울시 가상구 가상로 12 부모님댁\n자녀 김새봄 200101-4234567 결합', '대리인 이가온 010-3333-4444\n자녀 김새봄 200101-4234567']) {
    const { cells } = form().paste(`이름: 김가상\n주민번호: 900101-1234567\n연락처: 010-1234-5678\n${family}`);
    assert.deepEqual([cells.name, cells.rrn, cells.phone], ['김가상', '900101-1234567', '010-1234-5678'], family);
  }
  // 손님의 이름보다 먼저 적은 부모의 주민번호가 손님 칸에 가지도 않아요
  const late = form().paste('주민번호:800101-2234567 / HP:010-3333-4444 / 어머니 이준 모 / 확인 부탁드려요\n생년월일:200101-4234567 / 연락처:010-1111-2222 / 성명:남궁솔');
  assert.notEqual(late.cells.rrn, '800101-2234567');
  // 바르게 읽은 글은 그대로예요
  const ok = form({ kind: '미성년자' }).paste('이름: 김새봄\n주민번호: 200101-4234567\n연락처: 010-1111-2222\n엄마 이가온\n주민번호: 800101-2234567\n연락처: 010-3333-4444').cells;
  assert.deepEqual([ok.rrn, ok.phone, ok.agent_rrn, ok.agent_phone], ['200101-4234567', '010-1111-2222', '800101-2234567', '010-3333-4444']);
});

test('pupil_adult: 구분이 개인이어도 부모와 같이 적은 아이 · 학생은 손님이고, 학부모의 번호는 손님 칸에 안 들어가요', () => {
  const kid = { name: '김새봄', phone: '010-1111-2222', rrn: '200101-4234567' };
  for (const parent of ['엄마', '학부모', '보호자']) for (const who of ['이가온', '이준']) for (const child of ['아이', '학생', '자녀']) for (const sep of [', ', '\n', '  ', ' / ']) {
    const mine = [`${child} 김새봄`, kid.rrn, kid.phone], his = [`${parent} ${who}`, '850505-2234567', '010-3333-4444'];
    for (const text of [[...his, ...mine], [...mine, ...his]].map(all => all.join(sep))) {
      const f = form().paste(text);
      assert.deepEqual([f.cells, f.button], [{ kind: '개인', ...kid }, '미성년자로 바꾸고 넣기'], text);
      f.press();
      assert.deepEqual([f.cells.name, f.cells.agent, f.cells.agent_phone, f.cells.agent_rrn], ['김새봄', who, '010-3333-4444', '850505-2234567'], text);
    }
  }
  // 이름표를 붙인 번호도요. 학부모의 '생년월일'도 그 사람의 것이에요
  for (const [a, b] of [['주민번호 ', '전화번호 '], ['생년월일: ', '연락처: '], ['주민등록번호 ', '']]) for (const parent of ['학부모', '모']) for (const child of ['이름: ', '학생 ']) for (const sep of [', ', '\n', '\n\n']) for (const kind of ['개인', '미성년자']) {
    const text = [`${parent} 이가온`, `${a}850505-2234567`, `${b}010-3333-4444`, `${child}김새봄`, `${a}200101-4234567`, `${b}010-1111-2222`].join(sep), f = form({ kind }).paste(text);
    if (kind === '개인') f.press();
    assert.deepEqual([f.cells.name, f.cells.phone, f.cells.rrn, f.cells.agent, f.cells.agent_phone, f.cells.agent_rrn], ['김새봄', kid.phone, kid.rrn, '이가온', '010-3333-4444', '850505-2234567'], text);
  }
  assert.equal(form().paste('이름: 김가상\n연락처: 010-1234-5678\n학생 할인 신청').cells.name, '김가상');
});

test('split_id_name: 이름 뒤의 괄호에 적은 24 ~ 29년 생일은 주민번호의 앞자리예요. 모델이나 색 뒤면 폰이 들어온 날이에요', () => {
  const kid = { kind: '미성년자', name: '김새봄', phone: '010-1111-2222' };
  for (const [text, rrn] of [
    ['김새봄(250315) 3234567 010-1111-2222', '250315-3234567'], ['김새봄 (25.03.15) 3234567\n연락처 010-1111-2222', '250315-3234567'], ['김새봄(250315)3234567\n010-1111-2222', '250315-3234567'], ['이름 김새봄 (250315)\n3234567\n연락처 010-1111-2222', '250315-3234567'],
    ['김새봄 25년 3월 15일(여) 4234567 010-1111-2222', '250315-4234567'], ['김새봄 25.03.15(남) 3234567 010-1111-2222', '250315-3234567'], ['1. 김새봄(240101) 4234567\n2. 010-1111-2222', '240101-4234567'],
  ]) {
    assert.deepEqual(form({ kind: '미성년자' }).paste(text).cells, { ...kid, rrn }, text);
    // 부모도 같이 적은 글이면 구분이 개인이어도 바꾸는 단추가 나와요
    const f = form().paste(`${text}\n법정대리인 이가온\n연락처 010-3333-4444`);
    assert.deepEqual([f.cells.rrn, f.button], [rrn, '미성년자로 바꾸고 넣기'], text);
  }
  assert.equal(form({ kind: '미성년자' }).paste('이준(250315) 3234567 010-1111-2222').cells.rrn, '250315-3234567');
  for (const text of ['(25.12.01) 3234567', '25.12.01(월) 3234567', 'S26 256 블랙 (251201) 3234567', 'S26 256 하늘(25.12.01) 3234567', '갤럭시 S26 하늘 (251201) 3234567', 'S26 256 블랙 홍대 (25.12.01) 3234567\nS26 256 블랙 홍대 (25.12.01) 7654321', '김실장 (25.12.01) 3234567']) assert.equal(S.joinIds(text, 2026), text);
});

test('birth_label: 생년월일 자리에 주민번호를 다 적어도 주민번호 칸에 들어가고, 아이의 것이면 미성년자 단추도 나와요', () => {
  const lines = (...rows) => rows.join('\n');
  const guest = { kind: '개인', name: '김가상', rrn: '900101-1234567', phone: '010-1234-5678' };
  for (const label of ['생년월일: ', '생년월일 : ', '생년월일:', '생년월일/성별: ', '생년월일 / 성별 : ', '생년월일(성별): ', '- 생년월일: ', '1. 생년월일: ', '가입자 생년월일: ', '고객님 생년월일: ', '명의자의 생년월일: ']) {
    for (const rrn of ['900101-1234567', '9001011234567', '900101 1234567', '900101 - 1234567']) {
      const f = form().paste(lines('이름: 김가상', `${label}${rrn}`, '연락처: 010-1234-5678'));
      assert.deepEqual([f.cells, f.lines], [guest, ['이름 · 전화 · 주민번호를 나눠 넣었어요']], label + rrn);
    }
    const kid = lines('이름: 박가상', `${label}200101-3234567`, '연락처: 010-1111-2222', '법정대리인: 이가온(모)', '연락처: 010-3333-4444');
    const cells = { name: '박가상', rrn: '200101-3234567', phone: '010-1111-2222' };
    const f = form().paste(kid);
    assert.deepEqual([f.cells, f.button], [{ kind: '개인', ...cells }, '미성년자로 바꾸고 넣기'], label);
    assert.deepEqual([f.press().cells, f.lines.some(line => /못 넣/.test(line))], [{ kind: '미성년자', ...cells, agent: '이가온', agent_rel: '모', agent_phone: '010-3333-4444' }, false], label);
  }
  // 부모의 이름 아래에 적은 것은 부모의 칸이에요. 바꾸기 전처럼 그 아래의 전화도 부모의 것이고요
  const kid = { kind: '미성년자', name: '김새봄', rrn: '200101-4234567' }, parent = { agent: '이가온', agent_rel: '모', agent_phone: '010-3333-4444' };
  for (const text of [lines('김새봄 200101-4234567', '법정대리인: 이가온(모)', '생년월일: 800101-2234567', '연락처: 010-3333-4444'), '김새봄 200101-4234567\n법정대리인: 이가온(모) 생년월일: 800101-2234567 연락처: 010-3333-4444',
    lines('김새봄 200101-4234567', '법정대리인: 이가온(모)', '법정대리인  생년월일: 800101-2234567', '연락처: 010-3333-4444')]) {
    assert.deepEqual(form({ kind: '미성년자' }).paste(text).cells, { ...kid, ...parent, agent_rrn: '800101-2234567' }, text);
  }
  // 부모 · 대표의 것이라고 적은 생년월일도 같아요. 전화마다 누구의 것인지 적은 양식이에요
  const both = lines('자녀이름: 김새봄', '자녀 생년월일: 200101-4234567', '자녀 연락처: 010-1111-2222', '보호자 성함: 이가온', '보호자 연락처: 010-3333-4444', '보호자 생년월일: 800101-2234567');
  assert.deepEqual([form().paste(both).press().cells, form({ kind: '미성년자' }).paste(both).lines], [{ ...kid, phone: '010-1111-2222', agent: '이가온', agent_phone: '010-3333-4444', agent_rrn: '800101-2234567' }, ['이름 · 전화 · 주민번호 · 대리인 · 대리인 연락처 · 대리인 주민번호를 나눠 넣었어요']]);
  assert.deepEqual(form().paste(lines('상호: 가상상사', '법인번호: 110111-1234567', '대표자: 김가상', '대표자 생년월일: 800101-1234567', '대표자 연락처: 010-1234-5678')).press().cells,
    { kind: '법인', name: '가상상사', rrn: '110111-1234567', agent: '김가상', agent_rel: '대표', agent_rrn: '800101-1234567', agent_phone: '010-1234-5678' });
  // 바꾸면 그 아래 부모의 전화가 아이의 전화 칸으로 가는 글은 지금처럼 그 줄만 못 넣었다고 말해요. 식구 · 직원의 것도요
  for (const who of ['법정대리인 ', '법정대리인의 ', '법정대리인(모) ', '보호자 ', '부모님 ', '모 ', '- 대리인 ']) {
    const f = form({ kind: '미성년자' }).paste(lines('김새봄 200101-4234567', '법정대리인: 이가온(모)', `${who}생년월일: 800101-2234567`, '연락처: 010-3333-4444'));
    assert.deepEqual([f.cells, f.lines.some(line => /못 넣.*생년월일: 800101-2234567/.test(line))], [{ ...kid, ...parent }, true], who);
  }
  for (const who of ['남편', '배우자', '판매사']) {
    const f = form().paste(lines('이름: 김가상', `${who} 생년월일: 880101-1234567`, '연락처: 010-1234-5678'));
    assert.deepEqual([f.cells, f.lines.some(line => line.includes(`못 넣었어요: ${who} 생년월일: 880101-1234567`))], [{ kind: '개인', name: '김가상', phone: '010-1234-5678' }, true], who);
  }
  // 사람일 수 없는 번호(법인번호 · 백 살이 넘는 번호)는 어느 이름표에 적혔어도 주민번호 칸에 안 넣어요
  for (const id of ['110111-1234567', '110111-0123456', '251301-1234567']) assert.equal(form().paste(lines('상호: 가상상사', `생년월일: ${id}`, '대표자: 김가상')).cells.rrn, undefined, id);
  // 생일만 적은 것 · 뒤를 가린 것은 주민번호가 아니라 지금처럼 못 넣었다고 말해요
  for (const day of ['900101', '19900101', '1990-01-01', '90.01.01', '1990년 1월 1일', '900101-1', '900101 (남)', '900101-1******', '900101 010-1234-5678', '19900101 1234']) {
    for (const label of ['생년월일: ', '생년월일/성별: ']) {
      const f = form().paste(lines('이름: 김가상', `${label}${day}`, '연락처: 010-1234-5678'));
      assert.deepEqual([f.cells.name, f.cells.rrn, f.lines.some(line => /못 넣/.test(line) && /생년월일/.test(line))], ['김가상', undefined, true], label + day);
    }
  }
});

test('birth_payer: 예금주 · 납부자 · 보증인의 생년월일 자리에 적은 주민번호는 손님의 칸에 안 넣고 말해요', () => {
  const lines = (...rows) => rows.join('\n');
  const BANK = '국민은행 123456-78-901234', ID = '800101-2234567';
  const money = { bank: '국민은행', account: '123456-78-901234', holder: '이가온' };
  const people = { 개인: { kind: '개인', name: '김가상', phone: '010-1234-5678' }, 미성년자: { kind: '미성년자', name: '김새봄', phone: '010-1111-2222' } };
  const left = (f, text) => f.lines.some(line => line.includes('못 넣었어요') && line.includes(text));
  for (const [kind, who] of Object.entries(people)) {
    const mine = [`이름: ${who.name}`, `연락처: ${who.phone}`];
    // 예금주의 것이라고 적었거나, 예금주의 이름 뒤 · 바로 아랫줄(은행 · 계좌 줄은 건너뛰어요)에 적은 것
    for (const rows of [['예금주: 이가온', `예금주 생년월일: ${ID}`, BANK], ['예금주: 이가온', `생년월일: ${ID}`, BANK], ['예금주: 이가온', BANK, `생년월일: ${ID}`], [BANK, `예금주 이가온, 생년월일: ${ID}`], [BANK, `예금주 이가온 생년월일: ${ID}`]]) {
      const f = form({ kind }).paste(lines(...mine, ...rows));
      assert.deepEqual([f.cells, left(f, `생년월일: ${ID}`)], [{ ...who, ...money }, true], `${kind} ${rows}`);
    }
    for (const word of '예금주 계좌주 통장주 계좌명의자 입금자 송금인 납부자 납입자 대납자 결제자 카드주 카드명의자 보증인 피보험자 세대주 추천인 방문인 위임자 수임인 결합대상 가족 자동이체'.split(' ')) {
      const f = form({ kind }).paste(lines(...mine, `${word} 생년월일: ${ID}`));
      assert.deepEqual([f.cells, left(f, `생년월일: ${ID}`)], [who, true], `${kind} ${word}`);
    }
    for (const word of ['납부자', '납입자', '결제자', '카드주', '보증인', '세대주']) {
      const f = form({ kind }).paste(lines(...mine, `${word}: 이가온`, `생년월일: ${ID}`));
      assert.deepEqual([f.cells, left(f, `생년월일: ${ID}`)], [who, true], `${kind} ${word}: 이가온`);
    }
  }
  // 예금주가 손님이거나, 예금주 뒤에 다시 손님 · 대리인을 적었으면 그 사람의 것이에요. 누구의 것이라는 말이 아닌 것이 붙어도요
  const own = { ...people.개인, rrn: '900101-1234567' };
  const guest = ['이름: 김가상', '연락처: 010-1234-5678'];
  assert.deepEqual(form().paste(lines(...guest, '예금주: 김가상', '생년월일: 900101-1234567', BANK)).cells, { ...own, ...money, holder: '김가상' });
  assert.deepEqual(form().paste(`예금주: 이가온 ${BANK} / 고객명: 김가상 / 생년월일: 900101-1234567 / 연락처: 010-1234-5678`).cells, { ...own, ...money });
  for (const label of ['(필수) 생년월일: ', '[필수] 생년월일: ', '고객 정보 생년월일: ', '학생 생년월일: ', 'S26 256 블랙 생년월일: ']) assert.equal(form().paste(lines(...guest, `${label}900101-1234567`)).cells.rrn, '900101-1234567', label);
  // 예금주가 부모면 부모의 것이에요. '예금주 주민번호'라고 적은 것도 같아요
  const kid = ['이름: 김새봄', '연락처: 010-1111-2222', '법정대리인: 이가온(모)', '연락처: 010-3333-4444'], parent = { ...people.미성년자, agent: '이가온', agent_rel: '모', agent_phone: '010-3333-4444', agent_rrn: ID, holder: '이가온' };
  for (const label of ['예금주 생년월일: ', '예금주 주민번호: ', '예금주 생년월일 ', '예금주 주민번호 ']) {
    const f = form({ kind: '미성년자' }).paste(lines(...kid, '예금주: 이가온', `${label}${ID}`));
    assert.deepEqual([f.cells, f.lines.some(line => line.includes('못 넣었어요'))], [parent, false], label);
    const other = form().paste(lines(...guest, '예금주: 이가온', `${label}${ID}`));
    assert.deepEqual([other.cells, left(other, ID)], [{ ...people.개인, holder: '이가온' }, true], label);
    assert.deepEqual(form().paste(lines(...guest, '예금주: 김가상', `${label}900101-1234567`)).cells, { ...own, holder: '김가상' }, label);
    // 부모의 번호를 두 번 적었으면 한 번은 부모의 칸에, 한 번은 버려요. 아이의 칸에는 안 들어가요
    const twice = form({ kind: '미성년자' }).paste(lines(...kid, `주민번호: ${ID}`, '예금주: 이가온', `${label}${ID}`));
    assert.deepEqual([twice.cells, twice.lines.some(line => line.includes('못 넣었어요'))], [parent, false], label);
  }
  // 두 글자 이름의 부모를 쌍점 없이 적은 글도 같아요
  assert.deepEqual(form({ kind: '미성년자' }).paste(lines('이름 김새봄', '연락처 010-1111-2222', '엄마 이준', '주민번호 800101 2234567', '전화번호 010-3333-4444', '예금주: 이준', '예금주 주민번호 800101 2234567')).cells, { ...parent, agent: '이준', agent_rel: '엄마', holder: '이준' });
});

/** 손님(이름 · 전화 · 주민번호)의 칸에 들어간 것. */
const guestOf = f => [f.cells.name, f.cells.phone, f.cells.rrn];

test('payer_tel: 카드주 · 납부자 · 양도인의 주민번호 뒤에 적은 휴대폰은 손님의 전화 칸에 안 들어가요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', I = '850505-2345678', H = '010-2222-3333', guest = ['김가상', TEL, ID], label = `이름: 김가상\n주민번호: ${ID}`;
  for (const word of '예금주 카드주 납부자 납입자 결제자 세대주 보증인 양도인 배우자 결합가족'.split(' ')) {
    const his = `${word} 박나무 주민번호 ${I} 연락처 ${H}`;
    // 손님을 이름표 없이 적은 글, 이름표로 적은 글, 남을 먼저 적은 글
    for (const text of [`김가상\n${ID}\n${TEL}\n${his}`, `김가상 ${ID} ${TEL}\n${his}`, `${label}\n연락처: ${TEL}\n${his}`, `${his}\n${label}\n연락처: ${TEL}`]) assert.deepEqual(guestOf(form().paste(text)), guest, text);
    // 손님의 전화가 없는 글(신규)이면 전화 칸은 비고, 못 넣었다고 말해요
    for (const text of [`${label}\n신규가입\n${his}`, `${label}\n${word}: 박나무\n생년월일: ${I}\n연락처: ${H}`, `${label}\n${word}: 박나무\n주민번호: ${I}\n연락처: ${H}`]) {
      const f = form().paste(text);
      assert.deepEqual([...guestOf(f), f.lines.some(line => line.includes('못 넣었어요') && line.includes(H))], ['김가상', undefined, ID, true], text);
    }
  }
  // 이름 없이 '예금주 생년월일'만 적은 줄의 아랫줄 연락처는, 휴대폰이 하나뿐이면 손님의 것이에요
  assert.deepEqual(guestOf(form().paste(`${label}\n예금주 생년월일: ${I}\n연락처: ${TEL}`)), guest);
  assert.deepEqual(guestOf(form().paste(`${label}\n연락처: ${TEL}\n예금주 생년월일: ${I}\n연락처: ${H}`)), guest);
});

test('payer_labels: 손님은 이름표 없이 적고 예금주 · 카드주만 이름표로 적어도, 손님의 이름과 이어 적은 번호가 손님의 것이에요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', I = '850505-2345678', H = '010-2222-3333', guest = ['김가상', TEL, ID];
  for (const mine of [`김가상\n${ID}\n${TEL}`, `김가상 ${ID} ${TEL}`, `김가상\n${TEL}\n${ID}`]) {
    for (const word of '예금주 카드주 납부자 세대주 배우자 남편 결합가족 비상연락처'.split(' ')) {
      for (const his of [`${word}: 박나무\n주민번호: ${I}\n연락처: ${H}`, `${word} 박나무\n연락처 ${H}`, `${word} 박나무\n주민번호 ${I}`]) {
        const f = form().paste(`${mine}\n${his}`);
        assert.deepEqual([...guestOf(f), f.lines.some(line => line.includes('못 넣었어요') && line.includes(his.includes(H) ? H : I))], [...guest, true], `${mine}\n${his}`);
      }
    }
    assert.deepEqual(guestOf(form().paste(`${mine}\n국민 123456-04-123456 박나무\n주민번호 ${I}`)), guest);
    // 사람을 안 적은 줄(비상연락처 없음)이나, 손님의 것이라고 적은 번호(개통번호)는 그대로예요
    assert.deepEqual(guestOf(form().paste(`${mine}\n비상연락처 없음\n개통번호: ${H}`)), ['김가상', H, ID]);
    assert.deepEqual(guestOf(form().paste(`${mine}\n예금주 박나무\n개통번호: ${H}`)), ['김가상', H, ID]);
  }
});

test('kid_second: 구분이 미성년자이고 부모를 이름 칸에 먼저 적은 글도, 아이 · 학생이라고 적은 사람이 손님이에요', () => {
  const P = ['박나무', '010-2222-3333', '800202-2345678'], K = ['김새봄', '010-1234-5678', '120101-3234567'];
  for (const word of ['학생', '아이', '아이 이름', '자녀', '자녀이름', '아들', '딸']) for (const birth of ['생년월일', '주민번호']) {
    const f = form({ kind: '미성년자' }).paste(`이름: ${P[0]}\n${birth}: ${P[2]}\n연락처: ${P[1]}\n${word}: ${K[0]}\n${birth}: ${K[2]}\n연락처: ${K[1]}`);
    assert.deepEqual([...guestOf(f), f.cells.agent, f.cells.agent_phone, f.cells.agent_rrn], [...K, ...P], `${word} ${birth}`);
  }
  // '모델: 아이폰'은 아이가 아니에요
  assert.deepEqual(guestOf(form().paste(`이름: 김새봄\n주민번호: ${K[2]}\n양도인: 박나무\n모델: 아이폰\n생년월일: 130101-3234567`)), ['김새봄', undefined, K[2]]);
});

test('short_parent_first: 부모의 번호로 시작하는 줄에 관계를 한 글자(모 · 부)로 적고 부모의 이름이 두 글자여도, 부모의 것이 아이의 칸에 안 들어가요', () => {
  const minor = form({ kind: '미성년자' }).paste('800202-2345678 모 최윤 010-2222-3333\n개통자 김새봄\n010-1234-5678\n120101-3234567');
  assert.deepEqual([minor.cells.phone, minor.cells.agent_phone], ['010-1234-5678', '010-2222-3333']);
  assert.equal(form().paste('010-2222-3333 부 최윤 800202-2345678\n딸\n김새봄\n120101-3234567\n010-1234-5678').cells.rrn, '120101-3234567');
});

test('staff_between: 이름과 생년월일 사이에 판매자 · 상담사 · 담당자의 이름이나 지역이 있어도 손님의 주민번호가 들어가요', () => {
  for (const row of ['판매자: 최하늘', '판매사: 최하늘', '상담사: 최하늘', '상담원: 최하늘', '상담직원: 최하늘', '판매직원: 최하늘', '직원: 최하늘', '직원명: 최하늘', '담당자: 최하늘', '담당자명: 최하늘', '담당: 최하늘', '접수자: 최하늘', '작성자: 최하늘', '개통사: 최하늘', '지역: 안산', '거주지: 남양주', '상담일: 금일', '접수일시: 금일']) {
    assert.deepEqual(guestOf(form().paste(`고객명: 김가상\n${row}\n생년월일: 900101-1234567\n연락처: 010-1234-5678`)), ['김가상', '010-1234-5678', '900101-1234567'], row);
  }
  // 손님이 아닌 사람(추천인 · 소개)의 것인지 모르면 안 넣고 말해요
  assert.equal(form().paste('고객명: 김가상\n추천인: 최하늘\n생년월일: 850505-2345678\n연락처: 010-1234-5678').cells.rrn, undefined);
});

test('other_rows: 예금주 · 카드주 · 식구를 어떻게 적어도 그 사람의 이름 · 주민번호 · 휴대폰이 손님의 칸에 안 들어가요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', I = '850505-2345678', H = '010-2222-3333', guest = ['김가상', TEL, ID];
  const mine = [`김가상\n${ID}\n${TEL}`, `김가상 ${ID} ${TEL}`, `이름: 김가상\n주민번호: ${ID}\n연락처: ${TEL}`, `이름 김가상\n주민번호 ${ID}\n전화번호 ${TEL}`, `신청자: 최하늘\n가입자: 김가상\n생년월일: ${ID}\n연락처: ${TEL}`];
  const loose = [w => `${w} 박나무 ${I} ${H}`, w => `${w} 박나무\n${I}\n${H}`, w => `${w}(박나무) ${I} ${H}`, w => `${I} ${w} 박나무 ${H}`, w => `${w}: 박나무\n주민번호: ${I}\n연락처: ${H}`, w => `${w}: 박나무\n생년월일: ${I}\n연락처: ${H}`, w => `${w} 박나무\n연락처 ${H}`];
  const tied = [w => `${w} 박나무 주민번호 ${I} 연락처 ${H}`, w => `${w}: 박나무\n${w} 주민번호: ${I}\n${w} 연락처: ${H}`, w => `${w} 이름: 박나무\n${w} 주민번호: ${I}\n${w} 연락처: ${H}`];
  for (const word of '예금주 카드주 납부자 입금자 세대주 배우자 남편 와이프 결합가족 비상연락처'.split(' ')) for (const a of mine) {
    for (const his of [...loose, ...tied]) assert.deepEqual(guestOf(form().paste(`${a}\n${his(word)}`)), guest, `${a}\n${his(word)}`);
    for (const his of loose) assert.deepEqual(guestOf(form().paste(`${his(word)}\n${a}`)), guest, `${his(word)}\n${a}`);
  }
  // 한 줄에 이어 적은 글과, 손님의 번호 뒤에 띄어 적은 글도요
  for (const text of [`카드주 박나무 ${I} ${H} / 가입자 김가상 ${ID} ${TEL}`, `김가상 ${ID} ${TEL} / 카드주 박나무 ${I} ${H}`, `${ID} 김가상 ${TEL}\n${I} 카드주 박나무 ${H}`, `김가상\n${ID}\n${TEL}  아내 박나무 ${I} ${H}`]) assert.deepEqual(guestOf(form().paste(text)), guest, text);
  // 손님의 번호를 안 적은 글에서 직원 · 식구의 번호를 손님의 것으로 읽지 않아요
  for (const word of ['담당자', '상담사', '판매자', '직원', '아내', '카드주']) assert.deepEqual(guestOf(form().paste(`김가상 ${ID}\n${word} 박나무 ${H}`)), ['김가상', undefined, ID], word);
});

test('other_said: 예금주의 이름은 예금주 칸에 넣고, 안 넣은 번호는 적은 그대로 말해요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', I = '850505-2345678', H = '010-2222-3333';
  for (const name of ['박나무', '박솔']) for (const his of [`예금주 ${name} ${H}`, `예금주 ${name}(${I}) ${H}`, `계좌주 ${name}, ${I}, ${H}`, `입금자 ${name}\n${I}\n${H}`]) assert.equal(form().paste(`김가상 ${ID} ${TEL}\n${his}`).cells.holder, name, his);
  const said = text => form().paste(text).lines.find(line => line.includes('못 넣었어요'));
  assert.equal(said(`김가상 ${ID} ${TEL}\n배우자 박나무 ${I} ${H}`), `이 글은 못 넣었어요: 배우자 박나무 ${I} ${H}`);
  assert.equal(said(`김가상 ${ID} ${TEL}\n배우자 박나무\n연락처 ${H}`), `이 글은 못 넣었어요: 배우자 박나무 ${H}`);
  assert.equal(said(`김가상 ${ID} ${TEL}\n아내 연락처 ${H}`), `이 글은 못 넣었어요: 아내 연락처: ${H}`);
  // 예금주가 손님 본인이면 그 번호는 손님의 것이에요
  for (const his of [`예금주 본인\n연락처 ${TEL}`, `예금주 김가상 ${TEL}`, `예금주 연락처 ${TEL}\n예금주 본인`]) assert.deepEqual(guestOf(form().paste(`김가상 ${ID}\n${his}`)), ['김가상', TEL, ID], his);
});

test('one_set: 이름과 연락처 사이에 추천인 · 예금주 · 식구의 이름이 있어도, 번호가 한 벌뿐인 글의 연락처는 손님의 것이에요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678';
  for (const word of ['추천인', '실사용자', '비상연락처', '배우자', '결합가족', '예금주', '카드주']) for (const birth of ['생년월일', '주민번호']) {
    const text = `이름: 김가상\n${word}: 박나무\n${birth}: ${ID}\n연락처: ${TEL}`, f = form().paste(text);
    assert.deepEqual([f.cells.name, f.cells.phone], ['김가상', TEL], text);
    // 주민번호는 그 사람의 것일 수도 있어서, 안 넣으면 말해요
    assert.ok(f.cells.rrn === ID || f.lines.some(line => line.includes('못 넣었어요') && line.includes(ID)), text);
  }
});

test('kin_word: 예금주 · 식구 자리에 적은 남편 · 엄마 · 변경 · 카드는 사람의 이름이 아니에요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', I = '850505-2345678', H = '010-2222-3333', ME = `김가상\n${ID}\n${TEL}\n국민 123456-04-123456`;
  for (const word of '남편 엄마 부모 아들 언니 장모 변경 확인 예정 신청 카드 이체 신한'.split(' ')) for (const no of [H, I]) {
    const f = form().paste(`${ME}\n예금주 ${word} ${no}`);
    assert.deepEqual([...guestOf(f), f.cells.holder, f.cells.account], ['김가상', TEL, ID, undefined, '123456-04-123456'], word);
  }
  assert.ok(form().paste(`${ME}\n예금주 남편 ${H}`).lines.includes(`이 글은 못 넣었어요: 예금주 남편 ${H}`));
  // 메모로 적은 말 뒤의 번호는 손님의 것이에요
  for (const memo of ['남편 카드 결제', '가족결합 예정', '카드주 확인', '직원 추천', '직원 가족', '배우자 동의', '남편 카드로 결제 예정']) for (const cut of [' ', ' / ', '\t', '\n']) {
    const text = ['김가상', TEL, memo, ID, '국민 123456-04-123456'].join(cut), f = form().paste(text);
    assert.deepEqual([...guestOf(f), f.cells.account], ['김가상', TEL, ID, '123456-04-123456'], text);
  }
});

test('his_own_tel: 추천인 · 직원 · 식구의 전화가 이미 적혀 있으면 그 아래의 전화는 손님의 것이에요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', H = '010-2222-3333', guest = ['김가상', TEL, ID];
  for (const text of [`이름: 김가상\n생년월일: ${ID}\n추천인: 박나무 ${H}\n연락처: ${TEL}`, `이름: 김가상\n주민번호: ${ID}\n배우자: 박나무 ${H}\n연락처: ${TEL}`, `김가상\n${ID}\n직원 최하늘 ${H}\n${TEL}`,
    `이름: 김가상\n주민번호: ${ID}\n남편 카드\n연락처: ${TEL}\n비상연락처: ${H}`]) assert.deepEqual(guestOf(form().paste(text)), guest, text);
  // 직원을 먼저 적고 손님을 개통번호부터 적은 양식이에요
  for (const word of ['담당자', '판매자', '상담사', '접수자', '매니저', '배우자', '추천인']) for (const tel of ['개통번호', '연락처']) for (const mid of ['', '모델: S26 256 블랙\n']) {
    const text = `${word}: 최하늘 ${H}\n${mid}${tel}: ${TEL}\n고객명: 김가상\n주민번호: ${ID}`;
    assert.deepEqual(guestOf(form().paste(text)), guest, text);
  }
  // 직원의 이름과 번호 뒤에 적은 계좌도 들어가요
  for (const text of [`김가상 ${TEL} ${ID} 직원 최하늘 ${H} 국민 123456-04-123456`, `김가상 / ${ID} / ${TEL} / 상담사 최하늘 ${H} / 국민은행 123456-04-123456`]) {
    const { cells } = form().paste(text);
    assert.deepEqual([cells.phone, cells.rrn, cells.bank, cells.account], [TEL, ID, '국민은행', '123456-04-123456'], text);
  }
});

test('one_row: 한 줄에 칸마다 나눠 적은 글도, 번호가 한 벌뿐이면 추천인 · 예금주 뒤의 연락처는 손님의 것이에요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678';
  for (const text of [`가입자: 김가상 / 추천인: 박나무 / 주민번호: ${ID} / 전화: ${TEL}`, `이름: 김가상 / 예금주: 박나무 / 생년월일: ${ID} / 연락처: ${TEL}`, `이름 김가상 / 추천인 없음 / 생년월일 ${ID} / 연락처 ${TEL}`,
    `이름: 김가상, 예금주: 박나무, 생년월일: ${ID}, 연락처: ${TEL}`, `고객명\t김가상\t예금주\t박나무\t생년월일\t${ID}\t연락처\t${TEL}`]) {
    const { cells } = form().paste(text);
    assert.deepEqual([cells.name, cells.phone], ['김가상', TEL], text);
  }
  // 바로 붙여 적은 번호는 그 사람의 것이에요
  assert.deepEqual(guestOf(form().paste(`이름: 김가상\n주민번호: ${ID}\n카드주 박나무 주민번호 850505-2345678 연락처 010-2222-3333`)), ['김가상', undefined, ID]);
});

test('his_id: 손님의 번호를 안 적은 글에서도 카드주 · 결합가족의 주민번호 · 휴대폰이 손님 칸에 안 들어가요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', I = '850505-2345678', H = '010-2222-3333';
  for (const word of ['예금주', '카드주', '납부자', '결합가족', '세대주', '비상연락처', '배우자', '추천인']) for (const label of [`${word} 이름`, word]) for (const id of ['주민번호', '주번']) {
    const his = `${label}: 박나무\n${word} ${id}: ${I}`;
    for (const text of [`이름: 김가상\n생년월일: 900101\n연락처: ${TEL}\n${his}\n${word} 연락처: ${H}`, `고객명: 김가상\n개통번호: ${TEL}\n${his}`]) assert.deepEqual(guestOf(form().paste(text)), ['김가상', TEL, undefined], text);
  }
  for (const word of ['카드주', '결합가족', '납부자']) for (const id of ['주번', '주민', '주민번호']) for (const tel of ['폰', '연락처']) {
    for (const me of [`이름: 김가상\n주민번호: ${ID}\n개통번호: 신규`, `김가상\n${ID}\n신규`]) {
      const text = `${me}\n${word} 박나무 ${id} ${I} ${tel} ${H}`;
      assert.deepEqual(guestOf(form().paste(text)), ['김가상', undefined, ID], text);
    }
  }
});

test('owner_words: 자동이체 명의자 · 카드 명의자는 손님이 아니라 예금주 · 카드주예요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', I = '850505-2345678', H = '010-2222-3333', guest = ['김가상', TEL, ID];
  for (const word of ['자동이체 명의자', '계좌 명의자', '통장 명의자', '자동이체명의자', '통장명의']) for (const his of [`박나무 ${I}`, `박나무 ${I} ${H}`, `박나무 ${H}`, `: 박나무 ${I}`]) for (const bank of ['', '\n국민은행 123456-04-123456']) {
    const text = `김가상\n${ID}\n${TEL}\n${word} ${his}${bank}`, f = form().paste(text);
    assert.deepEqual([...guestOf(f), f.cells.holder], [...guest, '박나무'], text);
  }
  for (const word of ['카드 명의자', '카드명의자', '카드 명의']) for (const his of [`박나무 ${I}`, `박나무 ${I} ${H}`]) assert.deepEqual(guestOf(form().paste(`김가상\n${ID}\n${TEL}\n${word} ${his}`)), guest, `${word} ${his}`);
  // 그냥 명의자는 손님이에요
  assert.deepEqual(guestOf(form().paste(`명의자 김가상\n${ID}\n${TEL}`)), guest);
});

test('after_him: 카드주 · 예금주의 번호까지 먼저 적은 글의 뒤에 적은 외국인 · 띄어 쓴 이름의 손님도 읽어요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', his = '박나무 850505-2345678 010-2222-3333';
  for (const word of ['카드주', '예금주', '배우자']) for (const name of ['NGUYEN VAN GASANG', '응우옌가상']) {
    const text = `${word} ${his}\n이름: ${name}\n주민번호: ${ID}\n연락처: ${TEL}`;
    assert.deepEqual(guestOf(form().paste(text)), [name, TEL, ID], text);
  }
  assert.deepEqual(guestOf(form().paste(`배우자 ${his}\n주민번호: ${ID}\n이름: 김가상\n연락처: ${TEL}`)), ['김가상', TEL, ID]);
});

test('short_words: 이름표를 주민 · 주번 · 모바일로 짧게 적거나 줄표로 이어 적은 예금주 · 카드주의 번호도 손님의 칸에 안 넣어요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', HIS = '850505-2345678', HER = '010-2222-3333';
  for (const label of ['주민', '주번', '주민번호']) for (const [sep, mark] of [[' ', ' '], [': ', ': '], [' - ', ' - ']]) {
    for (const text of [
      `예금주${sep}박나무\n${label}${mark}${HIS}\n김가상\n${ID}\n${TEL}`,
      `이름${sep}김가상\n${label}${mark}${ID}\n연락처${mark}${TEL}\n카드주 박나무 ${label}${mark}${HIS} 연락처${mark}${HER}`,
      `고객명${sep}김가상\n연락처${mark}${TEL}\n${label}${mark}${ID}\n추천인${sep}박나무\n${label}${mark}${HIS}\n모바일${mark}${HER}`,
    ]) assert.deepEqual(guestOf(form().paste(text)), ['김가상', TEL, ID], text);
  }
  // 손님의 전화가 없어도 '카드주 번호 - …'는 카드주의 것이에요
  for (const word of ['번호', 'HP', '모바일', '연락 번호']) assert.equal(form().paste(`이름 - 김가상\n주민번호 - ${ID}\n카드주 - 박나무\n카드주 ${word} - ${HER}`).now.phone, '', word);
});

test('one_id_each: 보증인 · 계좌 줄 아래에 손님의 번호를 이름보다 먼저 적어도 손님의 것이에요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', HIS = '850505-2345678', HER = '010-2222-3333';
  for (const label of ['주민', '주번', '주민번호', '생년월일']) {
    const text = `보증인 박나무\n${label} ${HIS}\n연락처 ${HER}\n${label}: ${ID}\n성명: 김가상\n연락처: ${TEL}`;
    assert.deepEqual(guestOf(form().paste(text)), ['김가상', TEL, ID], text);
  }
  const text = `국민은행 123456-04-123456 주민 ${ID}\n폰 ${TEL}\n성명 김가상\n카드주 박나무\n폰 ${HER}`;
  assert.deepEqual(guestOf(form().paste(text)), ['김가상', TEL, ID], text);
});

test('same_row_id: 손님의 주민번호를 안 적은 글에서 결합가족 · 배우자와 같은 줄에 적은 주민번호는 손님 칸에 안 들어가요', () => {
  const TEL = '010-1234-5678', I = '850505-2345678', KID = '120101-3234567';
  for (const label of ['주민', '주번', '주민번호']) {
    for (const word of ['결합가족', '비상연락처', '배우자', '예금주']) for (const me of [`이름: 김가상\n연락처: ${TEL}`, `김가상\n${TEL}`]) {
      const text = `${me}\n${word}: 박나무 ${label} ${I}`;
      assert.deepEqual(guestOf(form().paste(text)), ['김가상', TEL, undefined], text);
    }
    // 식구 둘을 한 줄에 적은 글의 둘째도 같아요
    const text = `김가상 ${TEL}\n결합가족: 박나무 ${label} ${I}, 김새봄 ${label} ${KID}`;
    assert.deepEqual(guestOf(form().paste(text)), ['김가상', TEL, undefined], text);
  }
});

test('below_him: 카드주 · 결합가족 줄 아래에 적은 계좌 · 주소 · 일련번호와, 한 줄 끝에 적은 카드주 앞의 손님 전화도 넣어요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', me = `이름: 김가상\n주민번호: ${ID}\n연락처: ${TEL}`;
  for (const his of ['카드주 박나무 010-2222-3333', '결합가족 박나무 850505-2345678', '배우자 박나무 850505-2345678 010-2222-3333']) {
    const at = (tail, key) => form().paste(`${me}\n${his}\n${tail}`).cells[key];
    assert.deepEqual([at('국민 123456-04-123456', 'bank'), at('국민 123456-04-123456', 'account')], ['국민은행', '123456-04-123456'], his);
    assert.equal(at('서울시 가상구 가상로 12', 'addr'), '서울시 가상구 가상로 12', his);
    assert.equal(at('일련번호 GPTEST0001', 'serial'), 'GPTEST0001', his);
    assert.deepEqual(guestOf(form().paste(`${me}\n${his}\n국민 123456-04-123456`)), ['김가상', TEL, ID], his);
  }
  for (const gap of [' / ', '\t', ', ']) assert.deepEqual(guestOf(form().paste([`주민 ${ID}`, '이름 김가상', `폰 ${TEL}`, '카드주 박나무 010-2222-3333'].join(gap))), ['김가상', TEL, ID], gap);
});

test('parent_label: 예금주 아래에 엄마 · 보호자의 것이라고 적은 주민번호와 전화는 대리인의 것이에요', () => {
  const kid = '이름: 김새봄\n주민: 120101-3234567\n번호: 010-1234-5678';
  for (const [payer, who] of [['예금주: 박나무(엄마)', '엄마'], ['자동이체 명의자: 박나무', '보호자'], ['예금주: 박나무', '대리인']]) for (const label of ['주민', '주민번호']) {
    const { cells } = form({ kind: '미성년자' }).paste(`${kid}\n${payer}\n${who} ${label}: 850505-2345678\n${who} 연락처: 010-2222-3333`);
    assert.deepEqual([cells.rrn, cells.agent_rrn, cells.agent_phone], ['120101-3234567', '850505-2345678', '010-2222-3333'], `${payer} ${who} ${label}`);
  }
});

test('payer_parent: 예금주 · 카드주가 부모라고 적은 글에서도 그 줄의 주민번호와 전화는 손님 칸에 안 들어가요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', I = '850505-2345678', H = '010-2222-3333';
  for (const word of ['예금주', '카드주', '납부자', '계좌주']) for (const label of ['주민번호', '주민', '생년월일']) for (const his of [`${word}: 박나무(엄마) ${label} ${I}`, `${word}: 박나무 (아버지) ${label}: ${I}`, `${word} 엄마 ${label} ${I}`, `${word}: 엄마 박나무 ${label} ${I}`]) {
    assert.deepEqual(guestOf(form().paste(`이름: 김가상\n연락처: ${TEL}\n${his}`)), ['김가상', TEL, undefined], his);
    assert.deepEqual(guestOf(form().paste(`${his}\n이름: 김가상\n주민번호: ${ID}\n연락처: ${TEL}`)), ['김가상', TEL, ID], his);
    assert.deepEqual(guestOf(form().paste(`이름: 김가상\n주민번호: ${ID}\n연락처: ${TEL}\n${his} 연락처 ${H}`)), ['김가상', TEL, ID], his);
  }
  // 예금주라고 안 적고 계좌 뒤에 이름만 적은 글도 같아요
  assert.deepEqual(guestOf(form().paste(`이름: 김가상\n연락처: ${TEL}\n국민 123456-04-123456 박나무 주민번호 ${I}`)), ['김가상', TEL, undefined]);
  // 미성년자 글: 아이의 것은 아이 칸에 그대로 있어요
  const { cells } = form({ kind: '미성년자' }).paste(`예금주: 박나무(엄마) 주민번호 ${I}\n이름: 김새봄\n주민번호: 120101-3234567\n연락처: ${TEL}`);
  assert.deepEqual([cells.name, cells.rrn, cells.phone], ['김새봄', '120101-3234567', TEL]);
});

test("family_plan: 요금 할인 메모로 적은 '가족결합' 뒤의 개통번호는 손님의 전화예요", () => {
  const ID = '900101-1234567', TEL = '010-1234-5678';
  for (const text of [`이름 김가상 주민번호 ${ID} SK 번호이동 가족결합 개통번호 ${TEL}`, `김가상\t${ID}\t가족결합\t개통번호\t${TEL}`, `가족결합 연락처 ${TEL} 김가상 주민번호 ${ID}`]) assert.deepEqual(guestOf(form().paste(text)), ['김가상', TEL, ID], text);
});

test("own_row: 같은 줄에 다른 사람의 이름이 있어도, 이름을 띄어 적었거나 '고객 · 본인'이라고 적은 주민번호는 손님의 것이에요", () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', F = '900101-5234567', I = '850505-2345678', H = '010-2222-3333';
  // 이름에 빈칸이 있는 손님(외국인 · 띄어 적은 이름)
  assert.deepEqual(guestOf(form({ kind: '외국인' }).paste(`LI WEI / 배우자 박나무 / 주민번호 ${F} / ${TEL}`)), ['LI WEI', TEL, F]);
  assert.deepEqual(guestOf(form({ kind: '외국인' }).paste(`이름: LI WEI, 결합가족: 박나무, 주민번호: ${F}, 연락처: ${TEL}`)), ['LI WEI', TEL, F]);
  assert.deepEqual(guestOf(form().paste(`김 가상, 배우자 박나무, 주민번호 ${ID}, ${TEL}`)), ['김 가상', TEL, ID]);
  assert.deepEqual(guestOf(form().paste(`김 가상 ${TEL} 국민 123456-04-123456 박나무 주민번호 ${ID}`)), ['김 가상', TEL, ID]);
  // 이름표가 손님의 것이라고 해요. '예금주: 박나무 / 본인 주민번호'의 본인은 누구인지 몰라서 비워 둬요
  for (const own of ['고객', '고객님', '본인', '가입자', '명의자', '손님']) for (const row of ['예금주: 박나무 /', '결합가족 박나무 /', '배우자 박나무,', '국민 123456-04-123456 박나무 /'].slice(own === '본인' ? 1 : 0)) assert.deepEqual(guestOf(form().paste(`이름: 김가상\n연락처: ${TEL}\n${row} ${own} 주민번호: ${ID}`)), ['김가상', TEL, ID], `${row} ${own}`);
  // 카드 명의자는 손님이 아니에요
  assert.deepEqual(guestOf(form().paste(`이름: 김가상\n연락처: ${TEL}\n카드 명의자: 박나무 카드 명의자 주민번호: ${I}`)), ['김가상', TEL, undefined]);
  // 부모가 예금주이기도 한 미성년자 글: 부모라고 적은 줄은 대리인의 것이에요
  const kid = `이름: 김새봄\n주민번호: 120101-3234567\n연락처: ${TEL}`;
  for (const text of [`엄마 / 박나무 / 주민번호 ${I} / ${H}\n${kid}\n예금주: 박나무`, `${kid}\n국민 123456-04-123456 예금주 박나무\n엄마 / 박나무 / 주민번호 ${I} / ${H}`, `${kid}\n국민 123456-04-123456 예금주 박나무\n모 / 박나무 / 주민번호 ${I} / ${H}`]) {
    const { cells } = form({ kind: '미성년자' }).paste(text);
    assert.deepEqual([cells.name, cells.rrn, cells.phone, cells.agent, cells.agent_rrn, cells.agent_phone], ['김새봄', '120101-3234567', TEL, '박나무', I, H], text);
  }
});

test("payer_mom: 부모 통장 · 카드로 내는 글의 '엄마 통장 박나무 주민번호'와 '기존 가입자 주민번호'는 손님 칸에 안 들어가요", () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', I = '850505-2345678', bank = '국민 123456-04-123456 예금주 박나무';
  for (const word of ['엄마 통장', '엄마 카드', '아빠꺼', '엄마 신분증']) {
    assert.deepEqual(guestOf(form().paste(`김가상\n${ID}\n${TEL}\n${bank}\n${word} 박나무 주민번호 ${I}`)), ['김가상', TEL, ID], word);
    assert.deepEqual(guestOf(form().paste(`${bank}\n${word} 박나무 주민번호 ${I}\n이름: 김가상\n주민번호: ${ID}\n연락처: ${TEL}`)), ['김가상', TEL, ID], word);
  }
  const { cells } = form({ kind: '미성년자' }).paste(`엄마 카드 박나무 주민번호 ${I}\n이름: 김새봄\n주민번호: 120101-3234567\n연락처: ${TEL}\n예금주: 박나무`);
  assert.deepEqual([cells.name, cells.rrn, cells.phone], ['김새봄', '120101-3234567', TEL]);
  // 앞에 꾸미는 말이 붙은 가입자 · 명의자는 손님이 아니에요
  for (const row of ['가족결합 박나무 기존 가입자', '양도인: 박나무 / 기존 명의자', '결합가족 박나무 / 결합 가입자']) assert.deepEqual(guestOf(form().paste(`이름: 김가상\n연락처: ${TEL}\n${row} 주민번호 ${I}`)), ['김가상', TEL, undefined], row);
});

test('other_tel_words: 손님이 예금주 본인이거나 개통번호라고 적었어도 비상연락처 · 결합가족의 번호는 손님의 전화가 아니에요', () => {
  const ID = '900101-1234567', TEL = '010-1234-5678', me = `김가상\n${ID}\n${TEL}`;
  for (const word of ['비상연락처', '결합가족', '추천인', '배우자']) assert.deepEqual(guestOf(form().paste(`${me}\n국민 123456-04-123456 김가상\n${word} 번호: 010-2222-3333`)), ['김가상', TEL, ID], word);
  for (const word of ['결합가족', '카드주', '예금주', '추천인']) assert.deepEqual(guestOf(form().paste(`${me}\n${word} 개통번호: 010-2222-3333`)), ['김가상', TEL, ID], word);
});

test('visitor_only: 손님을 방문자라고만 적은 글도 나눠요', () => {
  assert.deepEqual(guestOf(form().paste('방문자 김가상\n주민번호 900101-1234567\n연락처 010-1234-5678')).slice(1), ['010-1234-5678', '900101-1234567']);
});

test('birth_other: 예금주명 · 납부자명 · 양도인이나 계좌 뒤에 적은 사람의 생년월일도 손님의 칸에 안 넣고 말해요', () => {
  const BANK = '국민은행 123456-78-901234', ID = '800101-2234567';
  const people = { 개인: { name: '김가상', phone: '010-1234-5678' }, 미성년자: { name: '김새봄', phone: '010-1111-2222' } };
  const seen = (f, id) => [f.cells.name, f.cells.phone, f.cells.rrn, f.cells.agent, f.cells.agent_phone, f.cells.agent_rrn, f.lines.some(line => line.includes('못 넣었어요') && line.includes(id))];
  const words = '예금주명 예금주성명 예금자 예금자명 계좌주명 통장주명 납부자명 납입자명 입금자명 카드주명 카드명의자명 결제자명 보증인명 세대주명 추천인명 납부고객 납부고객명 명의인 양도인 결합가족 전명의자 피보험자 배우자'.split(' ');
  for (const [kind, who] of Object.entries(people)) {
    const want = [who.name, who.phone, undefined, undefined, undefined, undefined, true];
    for (const c of [': ', ' ', '\t']) {
      const mine = `이름${c}${who.name}\n연락처${c}${who.phone}`;
      for (const word of words) assert.deepEqual(seen(form({ kind }).paste(`${mine}\n${word}${c}박보람\n생년월일${c}${ID}`), ID), want, `${kind} ${word}${c}`);
      // 예금주라는 말 없이 계좌 뒤에 이름만 적은 줄도 같아요
      for (const row of [`계좌${c}${BANK} 박보람`, `계좌번호${c}${BANK} 박보람`, `${BANK} 박보람`, `환불계좌${c}${BANK} (박보람)`, `은행${c}국민은행\n계좌번호${c}123456-78-901234\n예금주명${c}박보람`]) {
        const f = form({ kind }).paste(`${mine}\n${row}\n생년월일${c}${ID}`);
        assert.deepEqual([...seen(f, ID), f.cells.holder], [...want, '박보람'], `${kind} ${row}`);
      }
    }
    // 글머리가 붙거나 '생년월일(성별)'이라고 적어도요
    for (const label of ['생년월일: ', '- 생년월일: ', '4. 생년월일: ', '가. 생년월일: ', '라) 생년월일: ', 'ㅇ생년월일: ', 'ㅇ 생년월일: ', 'o 생년월일: ', '생년월일(성별): ', '생년월일/성별: ', '가. 생년월일(성별): ']) {
      for (const row of ['예금주: 박보람', '예금주명: 박보람', '납부자명: 박보람', '양도인: 박보람', `계좌: ${BANK} 박보람`]) {
        assert.deepEqual(seen(form({ kind }).paste(`이름: ${who.name}\n연락처: ${who.phone}\n${row}\n${label}${ID}`), ID), want, `${kind} ${row} ${label}`);
      }
    }
  }
  // 사람을 적는 자리가 아닌 줄(색상 · 비고) 뒤에 적은 것은 손님의 것이에요. 신청인은 부모일 때가 많아서 전처럼 읽어요
  for (const row of ['색상: 하늘', '비고: 유심', '통신사: 유플러스', '모델: S26 256 블랙', '담당: 김실장', '매장: 홍대', '배송: 택배', '결합: 유무선', '성별: 남', '신청인: 김가상', '국적: 대한민국']) {
    for (const label of ['생년월일: ', '생년월일(성별): ', '4. 생년월일: ']) assert.equal(form().paste(`이름: 김가상\n연락처: 010-1234-5678\n${row}\n${label}900101-1234567`).cells.rrn, '900101-1234567', row + label);
  }
});

test('birth_self: 예금주가 손님 본인이면(님 · 동일 · 상동 · 본인명의 · 은행 이름) 그 아래 생년월일은 손님의 칸에 넣어요', () => {
  const ACC = '123456-78-901234', ID = '900101-1234567';
  for (const c of [': ', ' ', ' : ']) for (const n of ['', '4. ']) {
    for (const row of [`은행/계좌/예금주${c}국민은행 ${ACC} 김가상`, `은행/계좌번호/예금주${c}국민 ${ACC} 김가상`, `환불계좌(은행/예금주)${c}국민 ${ACC} 김가상`, `계좌번호(예금주명)${c}국민은행 ${ACC} 김가상`, `예금주/은행/계좌${c}김가상 / 국민은행 / ${ACC}`, `예금주명${c}김가상`, `예금주 성함${c}김가상`,
      `예금주${c}김가상님`, `예금주${c}김가상 님`, `예금주${c}김가상 고객님`, `예금주${c}본인`, `예금주${c}본인(김가상)`, `예금주${c}동일`, `예금주${c}상동`, `예금주${c}위와 동일`, `예금주${c}본인명의`, `예금주명${c}동일`, `납부자명${c}본인`, `카드 명의자${c}본인`, `결제자${c}김가상`,
      `국민은행 ${ACC} (예금주 김가상)`, `국민은행 ${ACC} 김가상`, `계좌주${c}김가상 국민은행 ${ACC}`]) {
      const f = form().paste(`이름${c}김가상\n연락처${c}010-1234-5678\n${n}${row}\n${n}생년월일${c}${ID}`);
      assert.deepEqual([f.cells.name, f.cells.phone, f.cells.rrn], ['김가상', '010-1234-5678', ID], row);
    }
  }
  // 이름을 띄어 적은 쪽이 있어도 같은 사람이에요
  for (const [name, holder] of [['김 가상', '김가상'], ['김가상', '김 가상'], ['김 가상', '김 가상']]) assert.equal(form().paste(`이름: ${name}\n연락처: 010-1234-5678\n예금주: ${holder}\n생년월일: ${ID}`).cells.rrn, ID, `${name} · ${holder}`);
});

test('birth_no_colon: 쌍점 없이 띄어쓰기나 탭으로 적은 생년월일도 같아요. 남의 것은 안 넣고, 손님의 것은 말없이 넣어요', () => {
  const lines = (...rows) => rows.join('\n');
  const guest = { kind: '개인', name: '김가상', phone: '010-1234-5678', rrn: '900101-1234567' };
  const got = (text, at, kind = '개인') => { const f = form({ kind }).paste(text, at); return [f.cells, f.lines.some(line => line.includes('못 넣었어요'))]; };
  for (const label of ['생년월일 ', '생년월일\t', '생년월일/성별 ', '생년월일(성별)\t', '1. 생년월일 ', '- 생년월일  ']) {
    for (const rrn of ['900101-1234567', '9001011234567', '900101 1234567']) assert.deepEqual(got(lines(`이름${label.includes('\t') ? '\t' : ' '}김가상`, `${label}${rrn}`, `연락처${label.includes('\t') ? '\t' : ' '}010-1234-5678`)), [guest, false], label + rrn);
  }
  // 이름 칸에 한 줄로 붙인 것
  for (const text of ['김가상 생년월일 900101-1234567 010-1234-5678', '김가상 생년월일 900101-1234567 연락처 010-1234-5678', '김가상(생년월일 900101-1234567) 010-1234-5678', '김가상\t생년월일 900101-1234567\t010-1234-5678']) assert.deepEqual(got(text), [guest, false], text);
  assert.deepEqual(form().paste('김가상 생년월일 900101-1234567').cells, { kind: '개인', name: '김가상', rrn: '900101-1234567' });
  // 예금주의 주민번호가 같이 있어도 손님의 것이 손님의 칸에 들어가요
  assert.deepEqual(got(lines('이름 김가상', '생년월일 900101-1234567', '연락처 010-1234-5678', '예금주 이가온', '예금주 주민번호 800101-2234567')), [{ ...guest, holder: '이가온' }, true]);
  // 남의 것이면 쌍점이 없어도 안 넣고 말해요
  for (const word of '예금주 납부자 결제자 카드주 보증인 세대주 추천인 가족 남편 배우자 판매사'.split(' ')) {
    for (const gap of [' ', '\t']) assert.deepEqual(got(lines('이름: 김가상', '연락처: 010-1234-5678', `${word} 생년월일${gap}800101-2234567`)), [{ kind: '개인', name: '김가상', phone: '010-1234-5678' }, true], word + gap);
  }
});

test('side_by_side: 손님과 대리인을 두 쪽에 나란히 적은 양식을 붙여도 두 사람의 전화 · 주민번호가 안 섞여요', () => {
  const both = { kind: '미성년자', name: '김새봄', phone: '010-1111-2222', rrn: '200101-4234567', agent: '이가온', agent_phone: '010-3333-4444', agent_rrn: '800101-2234567' };
  const pick = (...keys) => Object.fromEntries(Object.entries(both).filter(([key]) => ['kind', 'name', 'agent', ...keys].includes(key)));
  const got = (text, typed = { kind: '미성년자' }) => { const f = form(typed).paste(text); return [f.cells, f.lines.some(line => line.includes('못 넣었어요'))]; };
  const rows = [['이름', '김새봄', '법정대리인', '이가온'], ['주민번호', '200101-4234567', '주민번호', '800101-2234567'], ['연락처', '010-1111-2222', '연락처', '010-3333-4444']];
  const ways = {
    탭: r => r.join('\t'), '쌍점과 탭': ([a, b, c, d]) => `${a}: ${b}\t${c}: ${d}`, '빈칸 둘': ([a, b, c, d]) => `${a}: ${b}  ${c}: ${d}`, 빗금: ([a, b, c, d]) => `${a}: ${b} / ${c}: ${d}`,
    '빈칸 하나': ([a, b, c, d]) => `${a}: ${b} ${c}: ${d}`, '가운데 빈 칸': ([a, b, c, d]) => `${a}\t${b}\t\t${c}\t${d}\t`,
  };
  for (const [way, put] of Object.entries(ways)) {
    const text = list => list.map(put).join('\n');
    assert.deepEqual(got(text(rows)), [both, false], way);
    assert.deepEqual(got(text([rows[0], rows[2]])), [pick('phone', 'agent_phone'), false], `${way}: 전화만`);
    assert.deepEqual(got(text([rows[0], rows[2], rows[1]])), [both, false], `${way}: 전화 먼저`);
    assert.deepEqual(got(text(rows.map(([a, b, c, d]) => [c, d, a, b]))), [both, false], `${way}: 대리인이 왼쪽`);
    assert.deepEqual(got(text([rows[0], ['생년월일', '200101-4234567', '생년월일', '800101-2234567'], ['전화번호', '010-1111-2222', '휴대폰', '010-3333-4444']])), [both, false], `${way}: 다른 이름표`);
    assert.deepEqual(got(`${text(rows)}\n주소: 서울시 가상구 가상로 12`), [{ ...both, addr: '서울시 가상구 가상로 12' }, false], `${way}: 뒤에 주소`);
  }
  // 아이의 전화 칸이 비어 있어도 부모의 전화가 아이의 칸에 안 들어가요. 머리글로 누구의 쪽인지 적은 양식도요
  assert.deepEqual(got('이름\t김새봄\t법정대리인\t이가온\n연락처\t\t연락처\t010-3333-4444'), [pick('agent_phone'), false]);
  assert.deepEqual(got('가입자 정보\t\t법정대리인 정보\t\n이름\t김새봄\t이름\t이가온\n연락처\t010-1111-2222\t연락처\t010-3333-4444\n주민번호\t200101-4234567\t주민번호\t800101-2234567'), [both, false]);
  // 회사와 대표도 같아요
  assert.deepEqual(got('상호\t(주)가상상사\t대표자\t이가온\n연락처\t02-123-4567\t연락처\t010-3333-4444', { kind: '법인' })[0].agent_phone, '010-3333-4444');
  // 대리인이라는 말이 없어도 한쪽은 아이, 한쪽은 어른의 주민번호면 알아요. 그것도 없으면 하나도 안 넣고 말해요
  assert.deepEqual(got('이름\t김새봄\t이름\t이가온\n주민번호\t200101-4234567\t주민번호\t800101-2234567\n연락처\t010-1111-2222\t연락처\t010-3333-4444'), [both, false]);
  for (const kind of ['개인', '미성년자']) {
    const f = form({ kind }).paste('이름\t김가상\t이름\t이가온\n연락처\t010-1111-2222\t연락처\t010-3333-4444');
    assert.deepEqual([f.cells, f.lines, f.button], [{ kind }, ['두 사람의 번호가 나란히 있어요. 한 사람씩 붙여 주세요'], ''], kind);
  }
  // 나란한 것이 아니라 두 값씩 이어 적은 글은 그대로예요. 한 사람의 전화를 둘 적은 줄이 있어도요
  assert.deepEqual(got('이름\t김새봄\t생년월일\t200101\n휴대폰\t010-1111-2222\t전화\t02-123-4567\n법정대리인\t이가온\t연락처\t010-3333-4444')[0], pick('phone', 'agent_phone'));
  assert.deepEqual(got('이름: 김가상 / 주민번호: 900101-1234567\n휴대폰: 010-1234-5678 / 전화: 02-123-4567', { kind: '개인' })[0], { kind: '개인', name: '김가상', rrn: '900101-1234567', phone: '010-1234-5678' });
  assert.deepEqual(got('이름: 김새봄 / 연락처: 010-1111-2222\n주소: 서울시 가상구 가상로 12 / 보호자: 이가온\n연락처: 010-3333-4444 / 주민번호: 800101-2234567')[0], { ...pick('phone', 'agent_phone', 'agent_rrn'), addr: '서울시 가상구 가상로 12' });
});

test('side_labels: 나란한 양식의 이름표를 어떻게 적어도 두 사람의 것이 저마다 제 칸에 들어가요', () => {
  const [KP, PP, KR, PR] = ['010-1111-2222', '010-3333-4444', '200101-4234567', '800101-2234567'];
  const ways = [r => r.join('\t'), ([a, b, c, d]) => `${a}: ${b}\t${c}: ${d}`, ([a, b, c, d]) => `${a}: ${b} / ${c}: ${d}`, ([a, b, c, d]) => `${a}: ${b}  ${c}: ${d}`];
  const both = { kind: '미성년자', name: '김새봄', phone: KP, agent: '이가온', agent_phone: PP };
  const seen = f => [f.cells, f.lines.some(line => line.includes('못 넣었어요'))];
  for (const mine of ['이름', '고객명', '고객 성명', '가입자', '가입자명', '명의자', '손님', '신청인', '자녀', '자녀 이름', '아이', '학생', '미성년자']) {
    for (const his of ['법정대리인', '법정대리인 성명', '법정대리인명', '법정대리인(모)', '법정대리인 (모)', '대리인명', '보호자명', '보호자(모)', '보호자 성함', '엄마', '어머니 성함', '부모님', '부모님 성함', '모', '부', '학부모']) {
      for (const put of ways) {
        // 관계를 적은 이름표(법정대리인(모) · 엄마)면 관계 칸도 차요
        const got = text => { const f = form({ kind: '미성년자' }).paste(text), { agent_rel, ...cells } = f.cells; return [cells, f.lines.some(line => line.includes('못 넣었어요'))]; };
        const text = rows => [[mine, '김새봄', his, '이가온'], ...rows].map(put).join('\n');
        assert.deepEqual(got(text([['연락처', KP, '연락처', PP]])), [both, false], text([['연락처', KP, '연락처', PP]]));
        assert.deepEqual(got(text([['주민번호', KR, '주민번호', PR], ['연락처', KP, '연락처', PP]])), [{ ...both, rrn: KR, agent_rrn: PR }, false], `${mine} ${his} 주민번호`);
      }
    }
  }
  // 회사와 대표도 같아요
  for (const firm of ['상호', '상호명', '회사명', '법인명', '업체명', '회사', '법인', '고객명']) {
    for (const boss of ['대표', '대표자', '대표자명', '대표이사', '대표 성함', '대표자 성함', '대표님', '대리인', '법정대리인']) {
      for (const put of ways) {
        const text = [[firm, '가상상사', boss, '이가온'], ['연락처', KP, '연락처', PP]].map(put).join('\n');
        const { name, phone, agent, agent_phone } = form({ kind: '법인' }).paste(text).cells;
        assert.deepEqual([name, phone, agent, agent_phone], ['가상상사', KP, '이가온', PP], text);
      }
    }
  }
  // 대리인이라는 말이 이름 줄이 아니라 관계 줄 · 연락처 줄에만 있어도 알아요
  const T = rows => rows.map(row => row.join('\t')).join('\n');
  const { agent_rel, ...near } = form({ kind: '미성년자' }).paste(T([['이름', '김새봄', '이름', '이가온'], ['연락처', KP, '연락처', PP], ['주소', '서울시 가상구 가상로 12', '보호자 관계', '모']])).cells;
  assert.deepEqual(near, { ...both, addr: '서울시 가상구 가상로 12' });
  assert.deepEqual(seen(form({ kind: '미성년자' }).paste(T([['이름', '김새봄', '이름', '이가온'], ['연락처', KP, '보호자 연락처', PP]]))), [both, false]);
  // 누가 누구인지 모르는 두 사람이면 하나도 안 넣고 말해요: 이름 줄이 없거나 못 알아본 것
  for (const top of ['가입하실분\t김새봄\t같이 오실분\t이가온', '김새봄\t\t이가온\t']) {
    const f = form({ kind: '미성년자' }).paste(`${top}\n연락처\t${KP}\t연락처\t${PP}\n주민번호\t900101-1234567\t주민번호\t${PR}`);
    assert.deepEqual([f.cells, f.lines], [{ kind: '미성년자' }, ['두 사람의 번호가 나란히 있어요. 한 사람씩 붙여 주세요']], top);
  }
});

test('side_one_man: 한 사람의 것을 두 칸에 적은 양식(휴대폰과 집 전화 · 주민번호와 생년월일)은 거절하지 않아요', () => {
  const T = (...rows) => rows.map(row => row.join('\t')).join('\n');
  const [ID, HP, HOME] = ['900101-1234567', '010-1234-5678', '02-333-4444'], guest = { kind: '개인', name: '김가상', phone: HP, rrn: ID };
  for (const text of [
    T(['이름', '김가상', '통신사', 'SKT'], ['휴대폰', HP, '전화번호', HOME], ['주민번호', ID, '생년월일', '900101']), T(['휴대폰', HP, '전화번호', HOME], ['주민번호', ID, '생년월일', '900101'], ['이름', '김가상']),
    T(['이름', '김가상'], ['휴대폰', HP, '전화번호', HOME], ['주민번호', ID, '생년월일', '90.01.01']), T(['성명', '김가상', '주민번호', ID], ['휴대폰', HP, '전화', HOME], ['생년월일', '19900101', '주민번호', ID]),
  ]) assert.deepEqual(form().paste(text).cells, guest, text);
  assert.deepEqual(form().paste(T(['고객명', '김가상', '성명', '김가상'], ['휴대폰', HP, '연락처', HP])).cells, { kind: '개인', name: '김가상', phone: HP });
  assert.equal(form().paste(`고객명: 김가상  상호: 가상상사\n휴대폰: ${HP}  전화: ${HOME}`).cells.phone, HP);
  // 휴대폰이 서로 다르거나 주민번호가 서로 다르면 두 사람이에요
  for (const row of [['연락처', HP, '연락처', '010-5555-6666'], ['주민번호', ID, '주민번호', '850505-2234567'], ['생년월일', '900101', '주민번호', '850505-2234567']]) {
    const f = form().paste(T(['이름', '김가상', '이름', '이가온'], row));
    assert.deepEqual([f.cells, f.lines], [{ kind: '개인' }, ['두 사람의 번호가 나란히 있어요. 한 사람씩 붙여 주세요']], row[2]);
  }
});

test('switch_by_hand: 단추가 바꾸려던 구분을 손으로 고르면 단추를 누른 것처럼 넣어요. 되돌려도 고른 구분은 그대로예요', () => {
  for (const [text, kind, cells] of [[KID, '미성년자', KID_CELLS], [COMPANY, '법인', COMPANY_CELLS]]) {
    const f = form().paste(text).pick(kind);
    assert.deepEqual(f.cells, cells);
    assert.deepEqual([f.lines.length, f.lines[0].endsWith('나눠 넣었어요'), f.button], [1, true, ''], '손으로 바꾼 구분을 바꿨다고 하지 않아요');
    assert.deepEqual([f.undo().cells, f.lines], [{ kind }, ['넣은 칸을 비웠어요']]);
  }
  // 그 사이에 다른 손님의 것으로 고쳤으면 안 넣어요
  const g = form().paste(KID);
  Object.assign(g.now, { name: '박나상', rrn: '150303-4234567' });
  g.pick('미성년자');
  assert.deepEqual(g.cells, { kind: '미성년자', name: '박나상', rrn: '150303-4234567' });
  assert.equal(g.lines[2], '적힌 손님과 주민번호가 달라요. 새 손님이면 칸을 비우고 다시 붙여 주세요');
  assert.equal(g.pick('개인').button, '미성년자로 바꾸고 넣기', '구분을 돌리면 단추가 다시 보여요');
});

/** 두 손님의 글: 앞 손님(FIRST)을 넣다 말고 다른 손님(SECOND)을 받아요. */
const [FIRST, SECOND] = ['이가상 200101-3234567\n엄마 김가상 010-1234-5678', '박시험 210101-4234567\n엄마 최가상 010-2222-3333'];
const SECOND_CELLS = { kind: '미성년자', name: '박시험', rrn: '210101-4234567', agent: '최가상', agent_rel: '엄마', agent_phone: '010-2222-3333' };

test('switch_cleared: 앞 손님의 칸을 비우고 구분을 손으로 고르면 구분만 바뀌어요. 새 손님의 글을 다시 붙이면 다 들어가요', () => {
  const f = form().paste(FIRST).paste(SECOND, 'phone');
  Object.assign(f.now, { name: '', rrn: '' });
  f.pick('미성년자');
  assert.deepEqual([f.cells, f.button], [{ kind: '미성년자' }, '']);
  assert.deepEqual(f.lines, ['적힌 손님과 이름이 달라요. 새 손님이면 칸을 비우고 다시 붙여 주세요', '구분을 바꿨어요. 같은 글을 다시 붙여 주세요']);
  assert.equal(JSON.stringify(f.split).includes('김가상'), false, '앞 손님의 글을 들고 있어요');
  assert.deepEqual(f.paste(SECOND, 'phone').cells, SECOND_CELLS);
  // 구분을 돌려도 앞 글의 단추가 되살아나지 않아요
  const g = form().paste(FIRST);
  Object.assign(g.now, { name: '', rrn: '' });
  assert.equal(g.pick('미성년자').pick('개인').button, '');
  // 하나라도 남았거나 손님 칸에 넣은 것이 없던 글이면 단추를 누른 것과 같아요
  const h = form().paste(FIRST);
  h.now.name = '';
  assert.deepEqual([h.pick('미성년자').now.name, h.now.agent], ['이가상', '김가상']);
  assert.equal(form().paste('법인번호: 110111-1234567\n대표자: 김가상').pick('법인').now.rrn, '110111-1234567');
});

test('kind_changed: 붙인 뒤에 구분을 바꿨으면, 바꾸라고 하지 않고 같은 글을 다시 붙이라고 해요', () => {
  const again = '구분을 바꿨어요. 같은 글을 다시 붙여 주세요';
  const f = form().paste('이름: 김가상\n주민번호: 900101-1234567\n대리인: 이가상(모) 010-9876-5432');
  assert.equal(f.lines[2], '구분이 개인이라 대리인 칸이 없어요. 구분을 바꾸고 다시 붙여 주세요');
  for (const kind of ['미성년자', '법인']) assert.equal(f.pick(kind).lines[2], again, kind);
  assert.equal(f.pick('개인').lines[2], '구분이 개인이라 대리인 칸이 없어요. 구분을 바꾸고 다시 붙여 주세요');
  assert.deepEqual([form().paste(KID).pick('법인').lines[2], form({ kind: '미성년자' }).paste(COMPANY).pick('법인').lines.pop()], [again, again]);
  assert.deepEqual(form().paste('이름: 김가상\n연락처: 010-1234-5678').pick('법인').lines, ['이름 · 전화를 나눠 넣었어요'], '없는 칸이 없던 글이면 그대로예요');
});

test('switch_after_edit: 붙인 뒤에 손으로 고친 칸은 단추를 눌러도 그대로예요', () => {
  const f = form().paste('이름: 이가상\n연락처: 010-9876-5432\n주민번호: 100101-3234567\n국민은행 110-123-456789 이가상\n대리인: 김가상(부) 010-1234-5678 800101-1234567');
  // 틀린 글자를 고친 것이에요: 다른 손님이라고 안 하고, 같은 묶음의 은행 · 예금주도 안 빼요
  Object.assign(f.now, { name: '이가산', phone: '010-9876-5430', account: '110-123-456780' });
  f.press();
  assert.deepEqual(f.cells, { ...KID_CELLS, name: '이가산', phone: '010-9876-5430', bank: '국민은행', account: '110-123-456780', holder: '이가상' });
  assert.equal(f.lines[2], '이름 · 전화 · 계좌는 이미 적혀 있어서 그대로 뒀어요');
  assert.deepEqual(f.undo().cells, { kind: '개인', name: '이가산', phone: '010-9876-5430', account: '110-123-456780' }, '고친 것은 되돌려도 그대로예요');
  // 지운 칸은 고친 칸이 아니에요: 다시 채워요
  const g = form().paste(KID);
  g.now.name = '';
  assert.deepEqual(g.press().cells, KID_CELLS);
});

test('switch_refused: 그 사이에 다른 번호를 적었으면 아무것도 안 바꾸고 까닭을 말해요. 고치고 다시 누를 수 있어요', () => {
  const f = form().paste(COMPANY);
  f.now.rrn = '900101-1234567';
  f.press();
  assert.deepEqual(f.cells, { kind: '개인', name: '가상법인', phone: '010-1234-5678', rrn: '900101-1234567' });
  assert.deepEqual(f.lines, ['이름 · 전화를 나눠 넣었어요', '이 글은 못 넣었어요: 법인번호 110111-1234567, 대리인 김가상', '적힌 손님과 주민번호가 달라요. 같은 손님이면 주민번호 칸을 비우고 [법인으로 바꾸고 넣기]를 다시 눌러 주세요']);
  f.now.rrn = '';
  assert.deepEqual([f.button, f.press().cells], ['법인으로 바꾸고 넣기', COMPANY_CELLS]);
});

test('switch_other_guest: 붙인 뒤에 다른 손님의 것으로 고쳤으면, 단추를 눌러도 앞 손님의 대리인 · 주소를 안 넣어요', () => {
  const why = (what, button) => `적힌 손님과 ${what}${S.josa(what, '이', '가')} 달라요. 같은 손님이면 ${what} 칸을 비우고 [${button}]를 다시 눌러 주세요`;
  const minor = '미성년자로 바꾸고 넣기';
  const company = '법인으로 바꾸고 넣기';
  const child = '이름: 이가상\n연락처: 010-1234-5678\n주민번호: 200101-3234567\n주소: 서울시 가상구 가상로 12\n엄마: 김가상 010-9876-5432 800101-2234567';
  for (const [text, typed, fix, what, button] of [
    [child, {}, { name: '박나상', phone: '010-1111-2222', rrn: '150303-4234567', addr: '' }, '주민번호', minor],
    [child, {}, { rrn: '150303-4234567' }, '주민번호', minor],
    ['엄마: 김가상 010-9876-5432', { name: '이가상', rrn: '200101-3234567' }, { name: '박나상', rrn: '150303-4234567' }, '주민번호', minor], // 손님은 손으로 적었어요
    [COMPANY, {}, { name: '시험물산', phone: '010-9876-5432' }, '이름', company],
  ]) {
    const f = form(typed).paste(text);
    Object.assign(f.now, fix);
    const before = f.cells;
    f.press();
    assert.deepEqual([f.cells, f.lines[f.lines.length - 1], f.button], [before, why(what, button), button], JSON.stringify(fix));
  }
  // 틀린 글자를 고쳤거나 이름 · 전화 하나만 고쳤으면 같은 손님이에요. 칸을 비웠으면 다시 넣어요
  for (const [text, fix] of [
    [child, { rrn: '200101-3234568' }], [child, { name: '박나상', phone: '010-1111-2222' }], [child, { name: '', phone: '', rrn: '' }],
    [COMPANY, { name: '시험물산' }], [COMPANY, { phone: '010-9876-5432' }], [COMPANY, { name: '가상법인 서울지점', phone: '010-9876-5432' }], [COMPANY, { name: '가산법인', phone: '010-9876-5432' }],
  ]) {
    const f = form().paste(text);
    Object.assign(f.now, fix);
    assert.deepEqual([f.press().now.agent, f.button], ['김가상', ''], JSON.stringify(fix));
  }
});

test('switch_second_paste: 단추를 누르기 전에 계좌 같은 글을 더 붙여도 단추와 못 넣은 대리인이 남아요', () => {
  const bank = '가상은행 110-222-3334 김가상';
  const left = '앞에 붙인 글은 못 넣었어요: 대리인 김가상, 관계 부, 대리인 연락처 010-1234-5678, 대리인 주민번호 800101-1234567';
  const put = { bank: '가상은행', account: '110-222-3334', holder: '김가상' };
  const f = form().paste(KID).paste(bank, 'account');
  assert.deepEqual([f.lines, f.button], [['은행 · 계좌 · 예금주를 나눠 넣었어요', left, '손님이 미성년자예요'], '미성년자로 바꾸고 넣기']);
  // 뒤에 붙인 것만 되돌려도 남고, 누르면 앞의 글을 나눠요
  assert.deepEqual([f.undo().cells, f.lines, f.button], [{ kind: '개인', name: '김아들', rrn: '100101-3234567' }, ['넣은 칸을 비웠어요', left, '손님이 미성년자예요'], '미성년자로 바꾸고 넣기']);
  assert.deepEqual(f.press().cells, KID_CELLS);
  const home = { phone: '010-5555-6666', addr: '서울시 가상구 가상로 12' };
  const g = form().paste(KID).paste(bank, 'account').paste('연락처: 010-5555-6666\n주소: 서울시 가상구 가상로 12', 'addr').press();
  assert.deepEqual([g.cells, g.lines.length], [{ ...KID_CELLS, ...put, ...home }, 2]);
  assert.deepEqual(g.undo().cells, { kind: '개인', ...put, ...home });
  // 구분을 손으로 골라도 같아요
  assert.deepEqual(form().paste(KID).paste(bank, 'account').pick('미성년자').cells, { ...KID_CELLS, ...put });
  // 다른 손님의 글이라 하나도 안 넣었어도 앞의 것은 그대로 할 수 있어요
  const no = form().paste(KID).paste('이름: 박가상\n연락처: 010-2345-6789');
  assert.deepEqual([no.lines[0], no.lines[1], no.button], ['적힌 손님과 이름이 달라요. 새 손님이면 칸을 비우고 다시 붙여 주세요', left, '미성년자로 바꾸고 넣기']);
  // 앞의 손님이 접수 칸에 없으면 버려요: 비웠거나 다른 손님으로 고쳤어요
  const fresh = '이름: 박나상\n연락처: 010-2345-6789';
  for (const [gone, text] of [[{ name: '', rrn: '' }, fresh], [{ name: '', rrn: '' }, '가상은행 110-222-3334 이시험'], [{ name: '박나상', rrn: '900101-1234567' }, fresh]]) {
    const h = form().paste(KID);
    Object.assign(h.now, gone);
    h.paste(text);
    assert.deepEqual([h.button, JSON.stringify(h.split).includes('김가상')], ['', false], JSON.stringify([gone, text]));
  }
  // 새 글에도 단추가 있으면 새 글의 것이에요. 구분이 개인이 아니면 안 들고 있어요
  assert.equal(form().paste(KID).paste(`${KID}\n연락처: 010-5555-6666`).split.offer.text.includes('5555'), true);
  const held = form().paste(KID);
  held.now.kind = '법인';
  assert.equal(held.paste(bank, 'account').split.offer, null);
});

test('switch_two_texts: 단추를 누르기 전에 같은 손님의 글을 더 붙이면, 누를 때 둘을 같이 넣어요', () => {
  const more = '엄마 김가상 800101-2234567';
  const all = { kind: '미성년자', name: '이가상', rrn: '200101-3234567', agent: '김가상', agent_rel: '엄마', agent_phone: '010-1234-5678', agent_rrn: '800101-2234567' };
  const left = '앞에 붙인 글은 못 넣었어요: 대리인 김가상, 관계 엄마, 대리인 연락처 010-1234-5678';
  const f = form().paste(FIRST).paste(more);
  assert.deepEqual([f.lines, f.button], [['이 글은 못 넣었어요: 대리인 김가상, 관계 엄마, 대리인 주민번호 800101-2234567', left, '손님이 미성년자예요'], '미성년자로 바꾸고 넣기']);
  assert.deepEqual([f.press().cells, f.lines], [all, ['구분을 미성년자로 바꿨어요', '이름 · 주민번호 · 대리인 · 관계 · 대리인 연락처 · 대리인 주민번호를 나눠 넣었어요']]);
  assert.deepEqual(f.undo().cells, { kind: '개인' });
  // 구분을 손으로 골라도, 사이에 계좌를 붙여도, 같은 글을 두 번 붙여도 같아요. 구분부터 고르고 차례로 붙인 것과도요
  assert.deepEqual(form().paste(FIRST).paste(more).pick('미성년자').cells, all);
  assert.deepEqual(form().paste(FIRST).paste('가상은행 110-222-3334 김가상', 'account').paste(more).press().cells, { ...all, bank: '가상은행', account: '110-222-3334', holder: '김가상' });
  const twice = form().paste(FIRST).paste(FIRST).paste(more);
  assert.equal(twice.lines.join().split('010-1234-5678').length, 2, '같은 글을 두 번 말해요');
  assert.deepEqual([twice.press().cells, twice.lines.length], [all, 2]);
  assert.deepEqual(form({ kind: '미성년자' }).paste(FIRST).paste(more).cells, all);
  // 법인도요. 뒤의 글에 법인번호가 없고 대표만 있어도 같이 넣어요
  const firm = form().paste('상호: 가상상사\n법인번호: 110111-1234567\n대표자: 김가상 010-1234-5678').paste('상호: 가상상사\n대표자: 김가상 800101-1234567');
  assert.deepEqual([firm.lines, firm.button], [['이름은 이미 적혀 있어서 그대로 뒀어요', '이 글은 못 넣었어요: 대리인 김가상, 대리인 주민번호 800101-1234567', '앞에 붙인 글은 못 넣었어요: 법인번호 110111-1234567, 대리인 김가상, 대리인 연락처 010-1234-5678', '법인번호가 있어요'], '법인으로 바꾸고 넣기']);
  assert.deepEqual(firm.press().cells, { kind: '법인', name: '가상상사', rrn: '110111-1234567', agent: '김가상', agent_rel: '대표', agent_phone: '010-1234-5678', agent_rrn: '800101-1234567' });
  const [corp, boss] = ['110111-1234567', { agent: '김가상', agent_rel: '대표', agent_phone: '010-1234-5678', agent_rrn: '800101-1234567' }];
  for (const [first, second, name] of [
    [`상호: 가상상사\n법인번호: ${corp}`, '회사명: 가상상사\n대표자: 김가상\n대표자 연락처: 010-1234-5678\n대표자 주민번호: 800101-1234567', { name: '가상상사' }],
    // 개인으로는 다 들어가서 대표가 손님 칸에 적힌 글도, 누르면 대리인 칸으로 가요
    [`법인번호: ${corp}\n대표자: 김가상 800101-1234567`, '사업장 주소: 가상시 회사로 2\n대표자: 김가상 010-1234-5678', { addr: '가상시 회사로 2' }],
  ]) assert.deepEqual(form().paste(first).paste(second).press().cells, { kind: '법인', rrn: corp, ...name, ...boss }, second);
  // 다 들어간 글이 사이에 있어도 못 넣은 것만 말해요
  const three = form().paste(`법인번호: ${corp}\n대표자: 김가상 800101-1234567`).paste('사업장 주소: 가상시 회사로 2\n대표자: 김가상 010-1234-5678').paste('대표자: 김가상 010-1234-5678\n가상 메모예요');
  assert.deepEqual(three.lines.slice(1), ['이 글은 못 넣었어요: 가상 메모예요', `앞에 붙인 글은 못 넣었어요: 법인번호 ${corp}, 대리인 김가상, 대리인 주민번호 800101-1234567`, '법인번호가 있어요']);
  // 뒤의 글의 대표가 앞의 글의 대리인과 다른 사람이면, 그 대리인을 대표라고 하지 않아요
  const two = form().paste(`상호: 가상상사\n법인번호: ${corp}\n대리인: 이시험 010-2222-3333`).paste('상호: 가상상사\n대표자: 김가상 010-1234-5678').press();
  assert.deepEqual(two.cells, { kind: '법인', name: '가상상사', rrn: corp, agent: '이시험', agent_phone: '010-2222-3333' });
  assert.deepEqual(two.lines.slice(2), ['이 글은 못 넣었어요: 대리인 김가상, 대리인 연락처 010-1234-5678', '관계를 적어 주세요']);
  // 뒤에 붙인 것만 되돌리면 앞의 글이 남고, 앞의 것까지 되돌리면 그 글은 버려요
  const back = form().paste(FIRST).paste(`이가상 010-5555-6666\n${more}`);
  assert.equal(back.now.phone, '010-5555-6666');
  assert.deepEqual([back.undo().cells, back.lines, back.button], [{ kind: '개인', name: '이가상', rrn: '200101-3234567' }, ['넣은 칸을 비웠어요', left, '손님이 미성년자예요'], '미성년자로 바꾸고 넣기']);
  const { agent_rrn, ...first } = all;
  assert.deepEqual(back.press().cells, first);
  assert.equal(JSON.stringify(form().paste(FIRST).paste(more).undo().split).includes('010-1234-5678'), false, '되돌린 글을 들고 있어요');
  // 뒤의 글이 다른 보호자의 것이면 섞지 않고, 못 넣었다고 말해요
  const dad = form().paste(FIRST).paste('아빠 박시험 010-9876-5432').press();
  assert.deepEqual(dad.cells, first);
  assert.equal(dad.lines[2], '이 글은 못 넣었어요: 대리인 박시험, 관계 아빠, 대리인 연락처 010-9876-5432');
  // 손으로 고친 칸은 두 글을 넣어도 그대로예요
  const fixed = form().paste(FIRST).paste(more);
  fixed.now.name = '이가산';
  assert.deepEqual(fixed.press().cells, { ...all, name: '이가산' });
});

test('switch_undo: 되돌리기는 구분까지 되돌려요. 그 뒤에 그 구분의 칸을 적었거나 구분을 바꿨으면 구분은 그대로예요', () => {
  const stay = '구분은 그 뒤에 적은 칸이 있어서 그대로 뒀어요';
  for (const [text, typed, left, line] of [
    [KID, { agent: '이가상' }, { kind: '미성년자', agent: '이가상' }, stay], // 넣은 것을 고쳤어요
    [KID, { phone: '010-9876-5432' }, { kind: '개인', phone: '010-9876-5432' }, '구분을 개인으로 되돌렸어요'], // 어느 구분에나 있는 칸
    [KID, { agent: '', agent_rel: '', agent_phone: '', agent_rrn: '' }, { kind: '개인' }, '구분을 개인으로 되돌렸어요'],
    [COMPANY, { agent_rrn: '800101-1234567' }, { kind: '법인', agent_rrn: '800101-1234567' }, stay], // 새로 적었어요
    [COMPANY, { rrn: '110111-7654321' }, { kind: '법인', rrn: '110111-7654321' }, stay],
    [KID, { kind: '법인' }, { kind: '법인' }, '넣은 칸을 비웠어요'],
  ]) {
    const f = form().paste(text).press();
    Object.assign(f.now, typed);
    f.undo();
    assert.deepEqual([f.cells, f.lines[f.lines.length - 1].split('. ').pop()], [left, line], JSON.stringify(typed));
  }
  // 누르기 전부터 적혀 있던 대리인(구분이 개인이라 안 보였어요)은 그 뒤에 적은 칸이 아니에요
  assert.deepEqual(form({ agent: '김가상' }).paste(KID).press().undo().cells, { kind: '개인', agent: '김가상' });
});

test('switch_over: 칸을 통째로 골라 덮어 붙였으면 되돌릴 때 앞 글이 돌아와요', () => {
  const f = form({ name: '이가상' }).paste(KID, 'name', true);
  assert.equal(f.now.name, '김아들');
  assert.deepEqual(f.press().cells, KID_CELLS);
  assert.deepEqual([f.undo().cells, f.lines], [{ kind: '개인', name: '이가상' }, ['넣기 전으로 되돌렸어요', '구분을 개인으로 되돌렸어요']]);
  // 덮어 붙인 칸을 그 뒤에 고쳤으면 고친 글이 남아요
  const g = form({ name: '이가상' }).paste(KID, 'name', true);
  g.now.name = '김아둘';
  assert.equal(g.press().now.name, '김아둘');
  assert.equal(g.undo().now.name, '김아둘');
  // 지웠으면 다시 채우고, 되돌려도 앞 글이 되살아나지 않아요
  const h = form({ name: '이가상' }).paste(KID, 'name', true);
  h.now.name = '';
  assert.deepEqual([h.press().cells, h.undo().cells], [KID_CELLS, { kind: '개인' }]);
});

test('switch_nothing_put: 하나도 안 넣은 붙이기는 앞의 [되돌리기]를 안 지워요. 단추는 앞에 넣은 것을 안 거둬요', () => {
  const f = form().paste('이름: 가상법인\n연락처: 010-1234-5678').paste('법인번호: 110111-1234567\n대표자: 김가상');
  assert.deepEqual([f.cells, f.lines[0], f.button], [{ kind: '개인', name: '가상법인', phone: '010-1234-5678' }, '이 글은 못 넣었어요: 법인번호 110111-1234567, 대리인 김가상', '법인으로 바꾸고 넣기']);
  assert.deepEqual(form().paste('이름: 가상법인\n연락처: 010-1234-5678').paste('법인번호: 110111-1234567\n대표자: 김가상').undo().cells, { kind: '개인' }, '앞에 넣은 것을 되돌려요');
  assert.deepEqual(f.press().cells, COMPANY_CELLS);
  assert.deepEqual(f.undo().cells, { kind: '개인', name: '가상법인', phone: '010-1234-5678' });
  // 다른 손님의 글이면 하나도 안 넣고, 앞의 것을 되돌릴 수 있어요
  const g = form().paste(KID).press().paste('이름: 박가상\n연락처: 010-2345-6789');
  assert.deepEqual([g.cells, g.undo().cells], [KID_CELLS, { kind: '개인' }]);
});

test('switch_text: 붙인 글은 단추가 있을 때만 들고 있어요. 누르거나 되돌리면 버려요', () => {
  const memo = '가상 메모 한 줄';
  const has = f => JSON.stringify(f.split).includes(memo);
  const text = `${KID}\n${memo}`;
  assert.equal(form().paste(text).split.offer.text, text);
  const f = form().paste(text).press();
  assert.equal(f.split.offer, null);
  f.undo();
  assert.equal(has(f), false);
  assert.equal(form().paste(`이름: 김가상\n연락처: 010-1234-5678\n${memo}`).split.offer, null);
  assert.equal(has(form().paste(text).undo()), false);
});

test('switch_moved: 알림을 다른 칸으로 옮겨도(앱의 긴 글) 단추는 글을 붙인 칸의 글로 나눠요', () => {
  const text = '이름: 이가상\n주민번호: 100101-3234567\n대리인: 김가상(부) 010-1234-5678';
  const [here, there] = [form({ kind: '개인' }).paste(text), form({ kind: '개인' }).paste(text)];
  there.split.at = 'agent';
  assert.deepEqual([there.press().cells, there.split.at], [here.press().cells, 'name']);
});

test('switch_all_back: 되돌린 뒤에 남은 것이 있는지 알려요(앱은 다 되돌렸으면 알림을 치워요)', () => {
  const all = (text, typed, pressed) => {
    const f = form().paste(text);
    if (pressed) f.press();
    Object.assign(f.now, typed);
    return S.customerBack(f.split, f.now).all;
  };
  const plain = '이름: 김가상\n연락처: 010-1234-5678';
  assert.deepEqual([all(plain, {}), all(plain, { phone: '010-9876-5432' }), all(KID, {}, true), all(COMPANY, { agent_rrn: '800101-1234567' }, true), all(COMPANY, { agent: '이가상' }, true)], [true, false, true, false, false]);
});

test('notice_place: 구분이 개인이라 대리인 칸이 없어졌으면 알림은 이름 칸 아래에 둬요', () => {
  const f = form({ kind: '미성년자' }).paste('김가상 010-9876-5432 800101-1234567', 'agent_phone');
  assert.equal(S.customerNotice(f.split, '미성년자').at, 'agent_phone');
  assert.equal(S.customerNotice(f.split, '개인').at, 'name');
});

test('grown_as_minor: 구분은 미성년자인데 손님의 주민번호가 어른의 것이면 [접수] 때 물어요', () => {
  const today = '2026-12-23';
  assert.equal(S.grownAsMinor({ kind: '미성년자', rrn: '800101-1234567' }, today), true);
  assert.equal(S.grownAsMinor({ kind: '미성년자', rrn: '100101-3234567' }, today), false);
  for (const kind of ['개인', '법인']) assert.equal(S.grownAsMinor({ kind, rrn: '800101-1234567' }, today), false);
  assert.match(S.GROWN_ASK, /^주민번호로 보면 어른이에요\. /);
});

// ───────── PC와 앱의 진짜 접수 화면(가짜 브라우저) ─────────

const CHECK = JSON.parse(read('./slip-check.json'));
const page = fakePage();
const place = page.doc.createElement('div');
page.body.append(place);
// 앱의 물음 시트(index.html)
for (const [tag, id] of [['div', 'confirm-sheet'], ['p', 'confirm-text'], ['button', 'btn-confirm-ok'], ['button', 'btn-confirm-cancel']]) {
  const el = page.doc.createElement(tag);
  el.id = id;
  (page.$('#confirm-sheet') || page.body).append(el);
}
page.$('#confirm-sheet').hidden = true;
/** 시험마다 바꾸는 답: 'GET /forms/kit' → 답. 없으면 '없어요'. 앱의 명령(inv_slip_post)도 여기서 답해요. */
let answers = {};
const LISTS = { agencies: { SK: ['가상대리점'], KT: [], LG: [] }, routes: [], as: null };
const serialAnswer = n => ({ n, stock: { state: 'stock', place_name: '가상1호점', here: true }, out: null, dup: null, shape: null });
page.server = (method, path, body) => {
  const key = `${method} ${path.split('?')[0]}`;
  const data = key === 'GET /slips/lists' ? LISTS : key === 'GET /slips/serial' ? serialAnswer(path.split('n=')[1]) : answers[key];
  return data ? { status: 200, data: typeof data === 'function' ? data(body) : data } : { status: 404, data: { error: { code: 'not_found', message: '없어요' } } };
};
page.win.__TAURI__ = { core: { invoke: async (name, args) => {
  page.calls.push({ name, args });
  if (name === 'inv_slip_lists') return LISTS;
  if (name === 'inv_slip_serial') return serialAnswer(args.n);
  if (answers[name]) return answers[name];
  throw { code: 'not_found', message: '없어요' };
} } };
const PC = await import('../view-slip.js');
const { splitNote } = await import('../slip-paste.js');
const APP = await import('../../../app/ui/inv/slip.js');

/** 두 화면: 접수 칸 만들기와 붙이기만 달라요. 칸의 id · 알림의 모양 · 단추 글은 같아요. */
const SIDES = {
  PC: {
    clear: PC.slipClear,
    panel: (sale, hooks) => PC.slipPanel({ session: { role: 'staff', name: '박가상' } }, sale, hooks),
    paste: (text, el) => page.paste(text, el),
  },
  앱: {
    clear: APP.slipClear,
    panel: (sale, hooks) => APP.slipPanel(sale, { ...hooks, me: () => ({ person: { role: 'staff', name: '박가상' } }) }),
    // 폰은 글이 들어가기 전에 beforeinput으로 와요. 안 막으면 칸에 그대로 들어가요
    paste: async (text, el) => {
      const ev = page.fire(el, 'beforeinput', { inputType: 'insertFromPaste', data: text });
      if (!ev.defaultPrevented) {
        el.put(text.replace(/[\r\n]/g, ''));
        page.fire(el, 'input', { inputType: 'insertFromPaste' });
      }
      await page.settle();
    },
  },
};
const box = key => page.$(`#slip-${['agency', 'prev_car', 'bank', 'account', 'holder', 'serial', 'usim', 'note', 'memo'].includes(key) ? 'deal' : 'cust'}-${key}`);
/** 칸에 보이는 글. 앱은 고른 것을 속성으로 적어요. */
const seen = el => (!el ? '' : el.tag === 'select' ? (el.options.find(o => o.selected || o.hasAttribute('selected')) || el.options[0]).value : el.value);
/** 화면에 적힌 칸들(구분까지. 빈 칸 · 없는 칸은 빼요). */
const shown = () => Object.fromEntries(['kind', ...S.CUST_BOXES, 'serial', 'usim'].map(key => [key, seen(box(key))]).filter(([, value]) => value));
const told = () => page.$$('.slip-split p').map(p => p.textContent);
const buttons = () => page.$$('.slip-split button').map(b => b.textContent);
const press = name => page.click(page.button(name));
const SALE = { ...CHECK.base.sale, typ: '기변' };
/** 접수 칸을 새로 펼쳐요. */
async function open(side, sale = SALE, hooks = {}) {
  SIDES[side].clear('all');
  place.replaceChildren(SIDES[side].panel(() => sale, hooks));
  await press('접수');
  page.calls.length = 0;
}
/** 칸에 붙여요. all = 칸의 글을 통째로 골라서. */
async function pasteIn(side, key, text, all = false) {
  box(key).focus();
  if (all) box(key).select();
  await SIDES[side].paste(text, box(key));
}
const later = async (ms, work) => {
  const now = Date.now;
  Date.now = () => now() + ms;
  try {
    return await work();
  } finally {
    Date.now = now;
  }
};
// 해가 바뀌어도 어린 손님이게 2020년생으로 해요(오늘은 이 컴퓨터의 시계예요)
const CHILD = KID.replace('100101', '200101');
const CHILD_CELLS = { ...KID_CELLS, rrn: '200101-3234567' };
/** 다 되돌린 뒤의 알림: PC는 무엇을 했는지 말하고, 폰은 좁아서 알림을 치워요. */
const after = (side, ...lines) => (side === 'PC' ? lines : []);

for (const side of ['PC', '앱']) {
  test(`${side} 접수: [미성년자로 바꾸고 넣기]를 누르면 구분이 바뀌고 대리인 칸까지 채워져요. 되돌리면 구분도 돌아와요`, async () => {
    await open(side);
    await pasteIn(side, 'phone', CHILD);
    assert.deepEqual([shown(), told()[2], buttons()], [{ kind: '개인', name: '김아들', rrn: '200101-3234567' }, '손님이 미성년자예요', ['미성년자로 바꾸고 넣기', '되돌리기']]);
    await press('미성년자로 바꾸고 넣기');
    assert.deepEqual([shown(), told(), buttons()], [CHILD_CELLS, ['구분을 미성년자로 바꿨어요', '이름 · 주민번호 · 대리인 · 관계 · 대리인 연락처 · 대리인 주민번호를 나눠 넣었어요'], ['되돌리기']]);
    assert.equal(page.doc.activeElement, box('phone'), '커서가 붙인 칸에 없어요');
    await press('되돌리기');
    assert.deepEqual([shown(), told(), buttons()], [{ kind: '개인' }, after(side, '넣은 칸을 비웠어요', '구분을 개인으로 되돌렸어요'), []]);
    assert.equal(page.doc.activeElement, box('phone'));
    assert.deepEqual(page.calls, [], '손님 글을 서버로 보내지 않아요');
  });

  test(`${side} 접수: [법인으로 바꾸고 넣기]를 누르면 법인번호 칸이 돼요. 그 뒤에 대표의 것을 더 적었으면 되돌려도 구분은 법인이에요`, async () => {
    await open(side);
    await pasteIn(side, 'name', COMPANY);
    assert.deepEqual([shown(), told()[2], buttons()], [{ kind: '개인', name: '가상법인', phone: '010-1234-5678' }, '법인번호가 있어요', ['법인으로 바꾸고 넣기', '되돌리기']]);
    await press('법인으로 바꾸고 넣기');
    assert.deepEqual([shown(), box('rrn').parent.children[0].textContent.startsWith('법인번호')], [COMPANY_CELLS, true]);
    await page.write(box('agent_rrn'), '800101-1234567');
    await press('되돌리기');
    assert.deepEqual([shown(), told()], [{ kind: '법인', agent_rrn: '800101-1234567' }, ['넣은 칸을 비웠어요', '구분은 그 뒤에 적은 칸이 있어서 그대로 뒀어요']]);
  });

  test(`${side} 접수: 단추가 바꾸려던 구분을 손으로 골라도 대리인 칸까지 채워요. 다른 구분을 고르면 같은 글을 다시 붙이라고 해요`, async () => {
    const put = ['이름 · 주민번호 · 대리인 · 관계 · 대리인 연락처 · 대리인 주민번호를 나눠 넣었어요'];
    await open(side);
    await pasteIn(side, 'name', CHILD);
    box('kind').focus();
    await page.choose(box('kind'), '미성년자');
    assert.deepEqual([shown(), told(), buttons()], [CHILD_CELLS, put, ['되돌리기']]);
    assert.equal(page.doc.activeElement, box('kind'), '고르던 칸에 커서가 없어요');
    await press('되돌리기');
    assert.deepEqual(shown(), { kind: '미성년자' });
    await open(side);
    await pasteIn(side, 'name', CHILD);
    await page.choose(box('kind'), '법인');
    assert.deepEqual([told()[2], buttons()], ['구분을 바꿨어요. 같은 글을 다시 붙여 주세요', ['되돌리기']]);
    // [접수]를 눌러서 나온 물음에서 구분을 바꿔도 같아요
    await open(side, CHECK.wired);
    await pasteIn(side, 'name', `${CHILD}\n연락처: 010-9876-5432`);
    await page.click(side === 'PC' ? page.$('.slip-go') : page.button('접수'));
    await press('구분 바꾸기');
    assert.deepEqual([shown(), told().length], [{ ...CHILD_CELLS, phone: '010-9876-5432' }, 1]);
    assert.equal(page.doc.activeElement, box('agent'));
  });

  test(`${side} 접수: 단추를 누르기 전에 계좌를 더 붙여도 단추가 남아요. 뒤에 붙인 것만 되돌려도요`, async () => {
    const bank = '가상은행 110-222-3334 김가상';
    const left = '앞에 붙인 글은 못 넣었어요: 대리인 김가상, 관계 부, 대리인 연락처 010-1234-5678, 대리인 주민번호 800101-1234567';
    await open(side);
    await pasteIn(side, 'name', CHILD);
    await pasteIn(side, 'account', bank);
    assert.deepEqual([told(), buttons()], [['은행 · 계좌 · 예금주를 나눠 넣었어요', left, '손님이 미성년자예요'], ['미성년자로 바꾸고 넣기', '되돌리기']]);
    await press('되돌리기');
    assert.deepEqual([told(), buttons()], [['넣은 칸을 비웠어요', left, '손님이 미성년자예요'], ['미성년자로 바꾸고 넣기']]);
    await page.write(box('memo'), '가상 메모');
    assert.equal(buttons().length, 1, '다른 칸을 적었다고 단추가 없어졌어요');
    await pasteIn(side, 'account', bank);
    await press('미성년자로 바꾸고 넣기');
    assert.deepEqual([shown(), buttons()], [{ ...CHILD_CELLS, bank: '가상은행', account: '110-222-3334', holder: '김가상' }, ['되돌리기']]);
  });

  test(`${side} 접수: 붙인 뒤에 다른 손님의 것으로 고쳤으면 단추를 눌러도 앞 손님의 대리인을 안 넣어요`, async () => {
    await open(side);
    await pasteIn(side, 'name', CHILD);
    await page.write(box('name'), '박나상');
    await page.write(box('rrn'), '210303-4234567');
    await press('미성년자로 바꾸고 넣기');
    assert.deepEqual([shown(), told()[2]], [{ kind: '개인', name: '박나상', rrn: '210303-4234567' }, '적힌 손님과 주민번호가 달라요. 같은 손님이면 주민번호 칸을 비우고 [미성년자로 바꾸고 넣기]를 다시 눌러 주세요']);
    for (const key of ['name', 'rrn']) await page.write(box(key), '');
    await press('미성년자로 바꾸고 넣기');
    assert.deepEqual(shown(), CHILD_CELLS, '칸을 비우면 같은 글을 다시 넣어요');
  });

  test(`${side} 접수: 앞 손님의 칸을 비우고 구분을 고르면 앞 손님의 것이 되살아나지 않아요. 새 손님의 글을 다시 붙이면 다 들어가요`, async () => {
    await open(side);
    await pasteIn(side, 'name', FIRST);
    await pasteIn(side, 'phone', SECOND);
    assert.deepEqual([shown(), told()[0]], [{ kind: '개인', name: '이가상', rrn: '200101-3234567' }, '적힌 손님과 이름이 달라요. 새 손님이면 칸을 비우고 다시 붙여 주세요']);
    for (const key of ['name', 'rrn']) await page.write(box(key), '');
    await page.choose(box('kind'), '미성년자');
    assert.deepEqual([shown(), told()[1]], [{ kind: '미성년자' }, '구분을 바꿨어요. 같은 글을 다시 붙여 주세요']);
    await pasteIn(side, 'phone', SECOND);
    assert.deepEqual([shown(), told()], [SECOND_CELLS, ['이름 · 주민번호 · 대리인 · 관계 · 대리인 연락처를 나눠 넣었어요']]);
  });

  test(`${side} 접수: 단추를 누르기 전에 부모의 글을 더 붙여도 앞 글의 연락처까지 다 들어가요`, async () => {
    await open(side);
    await pasteIn(side, 'name', FIRST);
    await pasteIn(side, 'name', '엄마 김가상 800101-2234567');
    assert.equal(told()[1], '앞에 붙인 글은 못 넣었어요: 대리인 김가상, 관계 엄마, 대리인 연락처 010-1234-5678');
    await press('미성년자로 바꾸고 넣기');
    assert.deepEqual(shown(), { kind: '미성년자', name: '이가상', rrn: '200101-3234567', agent: '김가상', agent_rel: '엄마', agent_phone: '010-1234-5678', agent_rrn: '800101-2234567' });
    await press('되돌리기');
    assert.deepEqual(shown(), { kind: '개인' });
  });

  test(`${side} 접수: 대리인 칸에 붙인 글의 알림은 구분을 개인으로 바꾸면 이름 칸 아래로 가요`, async () => {
    await open(side);
    await page.choose(box('kind'), '미성년자');
    await pasteIn(side, 'agent_phone', '김가상 010-9876-5432 800101-1234567');
    const under = () => (page.$('.slip-split').closest('.slip-f') || page.$('.slip-split').previousSibling).dataset.f;
    assert.equal(under(), 'cust.agent_phone');
    await page.choose(box('kind'), '개인');
    assert.equal(under(), 'cust.name');
    await press('되돌리기');
    assert.deepEqual(shown(), { kind: '개인' });
    await page.choose(box('kind'), '미성년자');
    assert.deepEqual(shown(), { kind: '미성년자' }, '안 보이는 대리인 칸이 안 비었어요');
  });

  test(`${side} 접수: 일련번호 칸에 손님 글을 붙이면 주민번호의 뒤 일곱 자리를 안 넣고, 서버에 묻지도 않아요. 진짜 일련번호가 있으면 그것만 넣어요`, async () => {
    for (const rrn of ['90.01.01 1234567', '90년 1월 1일 1234567', '900101생 1234567', '900101 뒷자리 1234567', '900101\n1234567']) {
      const text = `이름: 김가상\n주민번호: ${rrn}\n연락처: 010-1234-5678`;
      await open(side);
      await pasteIn(side, 'serial', text);
      assert.deepEqual([box('serial').value, page.calls], ['', []], rrn);
      assert.ok(page.$('.slip-serial-note').textContent, `${rrn}: 까닭을 안 말해요`);
      await pasteIn(side, 'serial', `${text}\n일련번호: 7654321`);
      assert.deepEqual([box('serial').value, page.calls.length], ['7654321', 1], `${rrn} + 일련번호`);
    }
  });

  test(`${side} 접수: 30분 넘게 둔 접수에서 단추 · 되돌리기를 누르면 지우기만 해요(앞 손님 것이 되살아나지 않아요)`, async () => {
    for (const name of ['미성년자로 바꾸고 넣기', '되돌리기']) {
      await open(side);
      await page.write(box('name'), '이가상');
      await pasteIn(side, 'name', CHILD, true);
      assert.equal(box('name').value, '김아들');
      await later(31 * 60_000, () => press(name));
      assert.deepEqual([shown(), told()], [{ kind: '개인' }, []], name);
    }
  });

  test(`${side} 접수: 30분 넘게 둔 접수에 새 손님의 글을 붙이면 앞 손님 것만 지우고 넣어요`, async () => {
    await open(side);
    await page.choose(box('kind'), '미성년자');
    await page.write(box('name'), '이가상');
    await page.write(box('addr'), '가상시 가상구 가상로 12');
    const next = () => pasteIn(side, 'name', '이름: 김가상\n연락처: 010-1234-5678', true);
    await later(31 * 60_000, next);
    assert.deepEqual([shown(), told(), buttons()], [{ kind: '개인', name: '김가상', phone: '010-1234-5678' }, ['이름 · 전화를 나눠 넣었어요'], ['되돌리기']]);
    // 붙인 때부터 다시 30분이에요
    await later(62 * 60_000, () => page.write(box('memo'), '가상 메모'));
    assert.deepEqual(shown(), { kind: '개인' }, '붙인 손님의 것이 30분 뒤에 안 지워졌어요');
    await page.write(box('name'), '이가상');
    await later(31 * 60_000, async () => { await next(); await press('되돌리기'); });
    assert.deepEqual(shown(), { kind: '개인' }, '앞 손님의 이름이 되살아났어요');
  });
}

test('PC 접수: 단추를 두 번 딸깍해도 그 자리에 온 [되돌리기]가 안 눌려요(앱은 dom.js dropSecondTap이 화면 전체에서 막아요)', async () => {
  await open('PC');
  await pasteIn('PC', 'name', CHILD);
  page.fire(page.button('미성년자로 바꾸고 넣기'), 'click', { detail: 1 });
  page.fire(page.button('되돌리기'), 'click', { detail: 2 });
  assert.deepEqual([shown(), buttons()], [CHILD_CELLS, ['되돌리기']]);
});

test('PC 접수: 단추로 바꾼 구분이 확인 한 장 · 인쇄 · 보내는 접수까지 이어지고, 접수가 되면 붙인 글을 버려요', async () => {
  // 유선 서식지는 구분만 봐요: 미성년자면 법정대리인 종이가 한 장 더 나와요
  const kit = JSON.parse(read('./forms-kit.json'));
  kit.docs.SKBW_SUB.p.push(['t/skb/w_01.jpg?260101', [[100, 100, 400, 13, '', '=법정대리인 동의서 (시험)']], { if: 'minor' }]);
  answers = {
    'GET /forms/kit': { v: 't-1', tag: '1-1', kit_text: JSON.stringify(kit), fps: {}, bgs: {} }, 'GET /forms/conf': { stores: [], agencies: {}, here: null }, 'GET /forms/checks': { rows: [] },
    'POST /slips': { slip: { no: '20261223-01', ledger: { state: 'sent' }, warn: [] } },
  };
  const cur = { sk: '유선', car: 'SKT', typ: '단품', dev: '인터넷', code: '', plan: '시험인터넷', fee: 33000, benefit: '', benefitFee: 0, chg: '', ins: '', insFee: 0, a1: '', a1Fee: 0, a2: '', a2Fee: 0, a3: '', a3Fee: 0, addSum: 0, wextra: '', install: 36000, bunI: 0, bunT: 0, instDc: 0, price: 0, dc: '유선', pay: '유선', total: 33000 };
  const quote = { mode: 'w', cur, S: { mode: 'w', wcar: 'SKB', wtyp: '단품', car: 'SKT' }, D: {}, planRow: null, dev: null, card: null };
  const papers = async () => {
    await press('서식지 인쇄');
    const text = page.$$('.fp-doc').map(li => li.textContent).join();
    await page.click(page.button('닫기', page.dialog()));
    return text.match(/\((\d)장\)/)[1];
  };
  try {
    await open('PC', CHECK.wired, { formsInput: () => quote });
    await pasteIn('PC', 'name', `${CHILD}\n연락처: 010-9876-5432`);
    assert.equal(await papers(), '1');
    await press('미성년자로 바꾸고 넣기');
    assert.equal(await papers(), '2', '법정대리인 종이가 안 나와요');
    await page.click(page.$('.slip-go'));
    assert.deepEqual(sheet(), SHEET, page.text('.slip-err') || '');
    await press('접수 확정');
    const [{ body }] = page.posts('/slips');
    assert.deepEqual([body.cust.kind, body.cust.agent, body.form.c.minor], ['미성년자', '김가상', true]);
    assert.ok(page.$('.slip-done'));
    assert.deepEqual(splitNote('cust.name', '개인'), [], '접수가 끝난 손님의 글이 남아 있어요');
  } finally {
    answers = {};
  }
});

test('PC 접수: 성인으로 인쇄한 뒤에 미성년자로 바꿨으면 다시 인쇄도, 접수에 붙는 서식도 청소년이에요', async () => {
  const kit = JSON.parse(read('./forms-kit.json'));
  for (const doc of Object.values(kit.docs)) doc.p = doc.p.map(([bg]) => [bg, []]); // 글 너비는 진짜 브라우저만 재요
  const FX = JSON.parse(read('./sales-fixture.json'));
  const D = calc.prepare(FX.snap, FX.admin);
  const picked = calc.settle(D, Object.assign(calc.newState(), { devc: 'SM-S931N' }));
  const quote = { mode: 'm', cur: calc.quote(D, picked).cur, S: picked, D, planRow: null, dev: null, card: null };
  answers = {
    'GET /forms/kit': { v: 't-1', tag: '1-1', kit_text: JSON.stringify(kit), fps: {}, bgs: {} }, 'GET /forms/conf': { stores: [], agencies: {}, here: null }, 'GET /forms/checks': { rows: [] },
    'POST /slips': { slip: { no: '20261223-01', ledger: { state: 'sent' }, warn: [] } },
  };
  page.doc.createElementNS = (_, tag) => page.doc.createElement(tag);
  page.win.print = () => {};
  /** 열린 인쇄 창의 [연령, 골라 둔 첫 서식]. 보고 나서 인쇄해요. */
  const print = async () => {
    const first = page.$$('.fp-doc').find(li => li.all().some(n => n.checked));
    const got = [seen(page.$('#fp-age')), first.textContent.split(' (')[0]];
    await page.click(page.dialog().all().find(n => n.tag === 'button' && n.textContent.startsWith('인쇄 (')));
    return got;
  };
  try {
    for (const choice of ['서식지 다시 인쇄', '그대로 접수']) {
      await open('PC', SALE, { formsInput: () => quote });
      await press('서식지 인쇄');
      assert.deepEqual(await print(), ['성인', '가입신청서']);
      await pasteIn('PC', 'name', `${CHILD}\n연락처: 010-9876-5432`);
      await press('미성년자로 바꾸고 넣기');
      await press('일련번호는 개통실이 채워요');
      await page.click(page.$('.slip-go'));
      assert.match(page.dialog().textContent, /인쇄한 서식지와 달라요: 연령/);
      await page.click(page.button(choice, page.dialog()));
      if (choice === '서식지 다시 인쇄') {
        assert.deepEqual(await print(), ['청소년', '청소년 가입신청서']);
        await page.click(page.$('.slip-go'));
      }
      assert.equal(page.dialog(), null, '새로 인쇄했는데 또 물어요');
      await press('접수 확정');
      const { form } = page.posts('/slips')[0].body;
      assert.deepEqual([form.age, form.docs[0], form.docs.includes('SKT_NEW')], ['청소년', 'SKT_Y_NEW', false], choice);
    }
  } finally {
    answers = {};
  }
});

/** 확인 한 장에서 손님 줄들. */
const sheet = () => {
  const sum = Object.fromEntries(page.$$('.slip-sum-t tr').map(tr => tr.children.map(td => td.textContent)));
  return ['구분', '고객명', '전화번호', '주민번호', '대리인', '대리인 연락처', '대리인 주민번호'].map(name => sum[name]);
};
const SHEET = ['미성년자', '김아들', '010-9876-5432', '200101-3234567', '김가상(부)', '010-1234-5678', '800101-1234567'];

test('앱 접수: 단추로 바꾼 구분이 확인 한 장 · 보내는 접수까지 이어지고, 접수가 되면 붙인 글을 버려요', async () => {
  answers = { inv_slip_post: { slip: { no: '20261223-01', ledger: { state: 'sent' }, warn: [] } } };
  try {
    await open('앱', CHECK.wired);
    await pasteIn('앱', 'name', `${CHILD}\n연락처: 010-9876-5432`);
    await press('미성년자로 바꾸고 넣기');
    await press('접수');
    assert.deepEqual(sheet(), SHEET, page.text('.slip-err') || '');
    await press('접수 확정');
    const [{ args }] = page.calls.filter(c => c.name === 'inv_slip_post');
    assert.deepEqual([args.body.cust.kind, args.body.cust.agent], ['미성년자', '김가상']);
    assert.ok(page.$('.slip-done'));
    // 접수가 끝난 화면에는 알림이 안 보여서, 글을 버리는 것은 코드로 봐요
    assert.match(read('../../../app/ui/inv/slip.js'), /SL\.stage = 'done';[^}]*SL\.split = null;/);
    // 같은 손님으로 이어서 적어도 앞의 알림이 없어요
    APP.slipNext();
    assert.deepEqual([told(), shown()], [[], { ...CHILD_CELLS, phone: '010-9876-5432' }]);
  } finally {
    answers = {};
  }
});

test('앱 접수: 구분은 미성년자인데 손님의 주민번호가 어른의 것이면 물어요(PC와 같은 말이에요)', async () => {
  const fill = async () => {
    await open('앱', CHECK.wired);
    await page.choose(box('kind'), '미성년자');
    for (const [key, value] of Object.entries({ name: '김아들', phone: '010-9876-5432', rrn: '800101-1234567', agent: '김가상', agent_rel: '부', agent_phone: '010-1234-5678', agent_rrn: '800101-1234567' })) await page.write(box(key), value);
    await press('접수');
    const asked = page.$('#confirm-sheet');
    assert.deepEqual([asked.hidden, asked.children.map(el => el.textContent)], [false, [S.GROWN_ASK, '고치기', '그대로 접수']], page.text('.slip-err') || '');
  };
  await fill();
  await press('고치기');
  assert.deepEqual([page.$('.slip-sum'), page.doc.activeElement], [null, box('rrn')]);
  await fill();
  await press('그대로 접수');
  assert.equal(sheet()[3], '800101-1234567');
  // 뒤로 가기로 닫으면 아무것도 안 해요
  await fill();
  const { dismissAsk } = await import('../../../app/ui/inv/dom.js');
  dismissAsk();
  await page.settle();
  assert.equal(page.$('.slip-sum'), null);
});

test('앱 접수: 아주 긴 글은 안 읽고 말해요. 앞에 넣은 것의 알림 · 단추 · 되돌리기는 그대로예요', async () => {
  const LONG = '글이 너무 길어요. 필요한 곳만 복사해서 붙여 주세요';
  await open('앱');
  await pasteIn('앱', 'name', CHILD);
  const [lines, both] = [told(), buttons()];
  await pasteIn('앱', 'addr', '가상 메모예요 '.repeat(6000));
  await pasteIn('앱', 'addr', '가상 메모예요 '.repeat(6000));
  assert.deepEqual([told(), buttons()], [[LONG, ...lines], both]);
  await press('미성년자로 바꾸고 넣기');
  assert.deepEqual(shown(), CHILD_CELLS);
});

test('앱 접수: 알림은 그릴 때마다 화면 안으로 데려와요(자판이 올라온 폰에서는 아래 띠 뒤에 있어요)', async () => {
  const brought = () => page.$('.slip-split').scrolled > 0;
  await open('앱');
  await pasteIn('앱', 'name', CHILD);
  assert.ok(brought(), '붙인 뒤');
  await pasteIn('앱', 'addr', '가상 메모예요 '.repeat(6000));
  assert.ok(brought(), '긴 글이라고 말할 때');
  await press('미성년자로 바꾸고 넣기');
  assert.ok(brought(), '단추를 누른 뒤');
});

test('앱 접수: 덜 되돌렸으면 그대로 둔 칸을 말하고, 다음에 손대면 그 알림을 치워요', async () => {
  await open('앱');
  await pasteIn('앱', 'name', '이름: 김가상\n연락처: 010-1234-5678');
  await page.write(box('phone'), '010-9999-0000');
  await press('되돌리기');
  assert.deepEqual([shown(), told(), buttons()], [{ kind: '개인', phone: '010-9999-0000' }, ['넣은 칸을 비웠어요. 전화는 그 뒤에 고쳐서 그대로 뒀어요'], []]);
  await page.write(box('memo'), '가상 메모');
  assert.deepEqual(told(), []);
});

// ───────── 같은 글을 PC와 앱에 ─────────

/** [무엇을 보는지, 붙일 칸, 글, {kind: 고를 구분, typed: 먼저 적을 칸, all: 통째로 골라서, sale, flag: 먼저 누를 단추}]. 값은 모두 지어낸 것이에요. */
const BOTH = [
  ['이름표가 있는 글', 'name', '이름: 김가상\n연락처: 010-1234-5678\n주민번호: 900101-1234567\n주소: 가상시 가상구 가상로 12, 101동 202호'],
  ['이름표가 없는 글과 남는 줄', 'name', '김가상\n010-1234-5678 900101-1234567\n가상시 가상구 가상로 12\n내일 오전에 와요'],
  ['전화 칸에 붙인 두 가지', 'phone', '김가상 01012345678'],
  ['한 가지뿐인 글은 그 칸에 그대로', 'name', '김가상'],
  ['전화 하나', 'phone', '010-1234-5678'],
  ['손님 것이 아닌 글', 'addr', '안녕하세요 가상폰이에요'],
  ['나라 번호 · ㈜ · 안 보이는 글자', 'name', '성함: ㈜가상상사\u200b\n연락처: +82 10-1234-5678'],
  ['같은 손님의 글을 더', 'name', '김가상 010-1234-5678 900101-1234567', { typed: { name: '김가상', addr: '가상동 1' } }],
  ['다른 손님의 글', 'phone', '이름: 김가상\n연락처: 010-1234-5678', { typed: { name: '이가상' } }],
  ['이름이 없고 전화가 다른 글', 'addr', '연락처: 010-1234-5678\n주소: 가상시 가상구 가상로 12', { typed: { phone: '010-9876-5432' } }],
  ['통째로 골라 붙인 칸은 빈 칸', 'name', '이름: 김가상\n연락처: 010-1234-5678', { typed: { name: '이가상' }, all: true }],
  ['통째로 골라 붙였어도 앞 손님의 전화가 남아 있음', 'name', '이름: 김가상\n주민번호: 900101-1234567', { typed: { name: '이가상', phone: '010-9876-5432' }, all: true }],
  ['은행이 다른 계좌', 'account', '신한은행 110-123-456789 김가상', { typed: { bank: '국민은행', holder: '김가상' } }],
  ['은행 이름을 짧게 적음', 'account', '신한은행 110-123-456789 김가상', { typed: { bank: '신한' } }],
  ['전화번호를 계좌로 쓰는 은행', 'bank', '기업은행 010-1234-5678 김가상'],
  ['계좌까지 한 번에', 'name', '김가상 010-1234-5678\n국민은행 123456-78-901234 김가상\n일련번호 1234567\n유심 eSIM'],
  ['유선은 일련번호 칸이 없음', 'name', '김가상 010-1234-5678\n일련번호 1234567', { sale: CHECK.wired }],
  ['일련번호를 개통실이 채움', 'name', '김가상 010-1234-5678\n일련번호 1234567', { flag: '일련번호는 개통실이 채워요' }],
  ['대리인 칸에 붙인 부모의 글', 'agent', '김가상 010-1234-5678 800101-1234567', { kind: '미성년자', typed: { name: '김아들' } }],
  ['대리인 칸에 붙인 아이와 부모의 시트', 'agent_phone', '이름\t주민번호\t법정대리인\t관계\t대리인연락처\t연락처\n이가상\t200101-3234567\t김가상\t모\t010-1234-5678\t010-9876-5432', { kind: '미성년자' }],
  ['쌍점 없이 적은 두 글자 이름의 부모', 'name', '이름 김새봄\n주민번호 200101-4234567\n법정대리인 이준\n주민번호 800101-1234567\n연락처 010-3333-4444'],
  ['줄표 뒤에서 줄이 바뀐 주민번호', 'name', '김가상\n900101-\n1234567\n010-1234-5678'],
  ['생년월일 자리에 적은 주민번호', 'name', '이름: 박가상\n생년월일: 200101-3234567\n연락처: 010-9876-5432\n법정대리인: 이가온(모)\n연락처: 010-3333-4444'],
  ['이름 칸에 붙인 부모의 글', 'name', '김가상 010-1234-5678 800101-1234567', { kind: '미성년자' }],
  ['부모와 아이를 같이 적은 글', 'name', '김가상 010-1234-5678 800101-1234567\n이가상 200101-3234567', { kind: '미성년자' }],
  ['대리인이 다른 사람', 'agent', '대리인: 김가상(부) 010-1234-5678', { kind: '미성년자', typed: { agent: '이가상' } }],
  ['아이의 주민번호를 대리인 주민번호 칸에', 'agent_rrn', '이가상 200101-3234567', { kind: '미성년자' }],
  ['미성년자의 주민번호 칸에 법인번호', 'rrn', '김아들\n법인번호 110111-1234567', { kind: '미성년자' }],
  ['법인', 'name', COMPANY, { kind: '법인' }],
  ['법인번호 칸에 대표의 주민번호', 'rrn', '대표 김가상 800101-1234567', { kind: '법인' }],
  ['개인인데 법인의 글', 'name', COMPANY],
  ['개인인데 미성년자의 글', 'name', CHILD],
  ['개인인데 부모가 먼저 적힌 글', 'addr', '대리인: 김가상 010-1234-5678 800101-1234567\n이가상 200101-3234567 010-9876-5432'],
  ['주민번호를 먼저 적고 부모의 글', 'phone', '대리인: 김가상(모) 010-1234-5678', { typed: { name: '김아들', rrn: '2001013234567' } }],
  ['값이 없는 법인번호 줄', 'name', '이름: 김가상\n법인번호:\n주민번호: 900101-1234567'],
  ['법인번호: 없음', 'name', '이름: 김가상\n연락처: 010-1234-5678\n법인번호: 없음'],
  ['주민번호(법인번호)', 'name', '이름: 김가상\n주민번호(법인번호): 900101-1234567'],
  ['어른의 대리인', 'name', '이름: 김가상\n주민번호: 900101-1234567\n대리인: 이가상(모) 010-9876-5432'],
  ['구분 칸이 번호 칸 앞인 시트', 'name', '구분\t법인번호\t상호\t대표자\t연락처\n법인\t110111-1234567\t가상상사\t김가상\t010-1234-5678'],
  ['뒷자리가 0인 법인번호', 'name', '(주)가상상사\n110111-0123456\n대표 김가상\n010-1234-5678'],
  ['주민번호(개인/법인)인 아이의 글', 'name', '고객명: 남가상\n주민번호(개인/법인): 120305-3123456\n법정대리인: 김가상(모) 010-1234-5678'],
  ['개인사업자의 글', 'name', '회사명: 가상분식\n대표자: 김가상\n주민번호: 800101-1234567\n연락처: 010-1234-5678'],
  ['집과 사업장의 주소', 'addr', '이름\t주민번호\t사업장 주소\t주소\n김가상\t900101-1234567\t가상시 회사로 2\t가상시 집로 1'],
  ['할머니 명의의 전화', 'name', '이가상 200101-3234567\n할머니 명의로 010-1234-5678', { kind: '미성년자' }],
  ['택배를 받는 사람', 'addr', '받는 사람: 이가상\n010-9876-5432\n가상시 가상구 가상로 12', { typed: { name: '김가상' } }],
  ['남는 글이 긴 글', 'name', `김가상 010-1234-5678\n${'가상 메모예요 '.repeat(60)}`],
];

test('two_screens: 같은 글을 PC와 앱에 붙이면 넣은 칸 · 그대로 둔 칸 · 못 넣은 글 · 단추가 같아요(단추를 누른 뒤와 되돌린 뒤도요)', async () => {
  const snap = () => ({ cells: shown(), lines: told(), buttons: buttons() });
  const count = { put: 0, kept: 0, lost: 0, button: 0, refused: 0 };
  for (const [what, at, text, { kind, typed = {}, all, sale, flag } = {}] of BOTH) {
    const got = {};
    for (const side of ['PC', '앱']) {
      await open(side, sale);
      if (flag) await press(flag);
      if (kind) await page.choose(box('kind'), kind);
      for (const [key, value] of Object.entries(typed)) await page.write(box(key), value);
      await pasteIn(side, at, text, all);
      const steps = [snap()];
      const swap = buttons().find(name => name !== '되돌리기');
      if (swap) {
        await press(swap);
        steps.push(snap());
      }
      if (buttons().includes('되돌리기')) {
        await press('되돌리기');
        steps.push({ cells: shown() });
        assert.deepEqual(shown(), { kind: kind || '개인', ...typed }, `${side} ${what}: 되돌리면 붙이기 전이에요`);
      }
      got[side] = steps;
    }
    assert.deepEqual(got.앱, got.PC, what);
    const said = got.PC[0].lines.join('\n');
    if (/넣었어요$/m.test(said)) count.put += 1;
    if (/이미 적혀 있어서/.test(said)) count.kept += 1;
    if (/못 넣었어요/.test(said)) count.lost += 1;
    if (/적힌 손님과/.test(said)) count.refused += 1;
    if (got.PC[0].buttons.some(name => name !== '되돌리기')) count.button += 1;
  }
  assert.ok(BOTH.length >= 30 && count.put >= 15 && count.kept >= 2 && count.lost >= 5 && count.button >= 4 && count.refused >= 2, JSON.stringify(count));
});
