// 판매 ③ 계획 B: 서식지 위치표 검사·고르기·조건·칸 글(forms-kit.js). 검사 정답은 서버와 함께 쓰는
// pc/test/forms-kit-check.json이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  checkKit, KIT_MSG, pickDocs, listDocs, cond, hitOf, textOf, ageOf, diffPrint, storeName, agencyForm,
} from '../forms-kit.js';

const KIT = fs.readFileSync(new URL('./forms-kit.json', import.meta.url), 'utf8');
const CASES = JSON.parse(fs.readFileSync(new URL('./forms-kit-check.json', import.meta.url), 'utf8'));

// 점 경로의 부모와 마지막 조각(숫자 조각은 배열 자리) — 서버 시험(t84)과 같은 방식.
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

function setPath(root, path, v) {
  const [p, last] = parent(root, path);
  if (Array.isArray(p)) p[Number(last)] = v;
  else p[last] = v;
}

function delPath(root, path) {
  const [p, last] = parent(root, path);
  if (Array.isArray(p)) p.splice(Number(last), 1);
  else delete p[last];
}

// raw 줄은 글 그대로 읽어 보고, 못 읽으면 서버처럼 ('', 모양)이에요.
function checkText(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return { field: '', msg: KIT_MSG.SHAPE };
  }
  return checkKit(obj);
}

function kitWith(set, del) {
  const v = JSON.parse(KIT);
  for (const [p, x] of Object.entries(set || {})) setPath(v, p, structuredClone(x));
  for (const p of del || []) delPath(v, p);
  return v;
}

test('check_matches_shared_cases', () => {
  const list = CASES.cases;
  assert.ok(list.length > 30, '정답 줄이 30개 넘게');
  let jsOnly = 0;
  for (const c of list) {
    const got = typeof c.raw === 'string' ? checkText(c.raw) : checkKit(kitWith(c.set, c.del));
    assert.deepEqual(got, c.fault, c.name);
    if (c.js_only) jsOnly += 1;
  }
  assert.ok(jsOnly >= 2, '화면만 보는 줄(정규식)도 봐요');
});

test('kit_msg_texts', () => {
  assert.equal(KIT_MSG.KIND, '위치표 파일이 아니에요');
  assert.equal(KIT_MSG.SHAPE, '모양이 틀렸어요');
  assert.equal(KIT_MSG.REGEX, '정규식을 열 수 없어요');
});

test('item_cond_bad_regex', () => {
  // 칸 조건·장 조건 안의 ins:·dev:·comb:도 열어 봐요(규칙과 같은 글).
  assert.deepEqual(
    checkKit(kitWith({ 'docs.SKT_NEW.p.1.2.if': 'minor&dev:(' })),
    { field: 'docs.SKT_NEW.p.1.2.if', msg: KIT_MSG.REGEX },
  );
  assert.deepEqual(
    checkKit(kitWith({ 'docs.SKT_NEW.p.0.1.2.5': '?mnp&!ins:[' })),
    { field: 'docs.SKT_NEW.p.0.1.2.5', msg: KIT_MSG.REGEX },
  );
  assert.deepEqual(
    checkKit(kitWith({ 'docs.SKT_NEW.p.0.1.4.6': 'comb:(a' })),
    { field: 'docs.SKT_NEW.p.0.1.4.6', msg: KIT_MSG.REGEX },
  );
  assert.deepEqual(
    checkKit(kitWith({ 'docs.SKT_NEW.p.0.1.8.5': 'dev:(>model,hal>=할부' })),
    { field: 'docs.SKT_NEW.p.0.1.8.5', msg: KIT_MSG.REGEX },
  );
  // 글자 칸의 b는 모양(굵게·줄바꿈)이라 정규식으로 보지 않아요.
  assert.equal(checkKit(kitWith({ 'docs.SKT_NEW.p.0.1.0.6': 'ins:(' })), null);
  // 열리는 정규식은 괜찮아요.
  assert.equal(checkKit(kitWith({ 'rules.2.4': 'ins:올케어|케어&!dev:^SM-' })), null);
});

test('not_object_inputs', () => {
  for (const v of [null, 1, 'x', [], true]) {
    assert.deepEqual(checkKit(v), { field: '', msg: KIT_MSG.SHAPE });
  }
});

// ---- Task 2: 고르기·목록·조건·칸 글·연령·매장명·인쇄 바뀜 ----

const base = () => JSON.parse(KIT);
const ST = (o) => ({
  mode: 'm', car: 'SKT', wcar: '', typ: 'mnp', dc: 'gs', hal: true, apple: false, tablet: false,
  g5: true, youth: false, sec: false, ins: '', devCode: 'SM-X000', inet: false, tv: false, tv2: false,
  comb: '', wre: false, os: false, ...o,
});
const NOTE_FALLBACK = '청소년 서식지가 아직 없어서 성인 서식지로 나가요';
const NOTE_INS = '청소년 보험 서식지가 없어요';
const NOTE_AUTO = '연령은 손님 구분·주민번호로 골라 두었어요';

test('pick_mobile_rules_order', () => {
  assert.deepEqual(pickDocs(base(), ST({ ins: 'T 올케어' })), ['SKT_NEW', 'SKT_INS']);
});

test('pick_dedupes', () => {
  assert.deepEqual(pickDocs(base(), ST({ typ: 'new', dc: 'gs', hal: true })), ['SKT_NEW']);
});

test('pick_youth', () => {
  assert.deepEqual(pickDocs(base(), ST({ youth: true, ins: 'T 올케어' })), ['SKT_Y_NEW', 'SKT_INS']);
});

test('pick_wired', () => {
  assert.deepEqual(pickDocs(base(), ST({ mode: 'w', car: '', wcar: 'SKB', inet: true })), ['SKBW_SUB']);
});

test('pick_bad_regex_false', () => {
  const kit = base();
  kit.rules[2][4] = 'ins:(';
  assert.deepEqual(pickDocs(kit, ST({ ins: 'T 올케어' })), ['SKT_NEW']);
});

test('pick_names_blank', () => {
  for (const ins of ['미가입', '없음', '-', '.', '  ']) {
    assert.deepEqual(pickDocs(base(), ST({ ins })), ['SKT_NEW'], ins);
  }
});

test('pick_words', () => {
  const kit = base();
  const only = (c) => {
    kit.rules = [['SKT', '*', '*', 'SKT_INS', c]];
    return pickDocs(kit, ST({})).length === 1;
  };
  const st = ST({});
  kit.rules = [['SKT', '*', '*', 'SKT_INS', 'hyun']];
  assert.equal(pickDocs(kit, ST({ hal: false })).length, 1, 'hyun = 현금');
  assert.equal(pickDocs(kit, st).length, 0, 'hyun은 할부면 아님');
  assert.ok(only(''), '빈 조건은 늘 맞음');
  assert.ok(only('hal&g5'));
  assert.ok(!only('hal&!g5'));
  assert.ok(only('dev:^SM-X'));
  assert.ok(!only('dev:^sm-x'), '사본처럼 대소문자를 가려요');
  assert.ok(!only('apple'));
  assert.ok(!only('sec'));
  kit.rules = [['SKT', '*', '*', 'SKT_INS', 'sec']];
  assert.equal(pickDocs(kit, ST({ mode: 's' })).length, 1, '세컨');
  kit.rules = [['SKT', 'chg', 'sy', 'SKT_INS', '']];
  assert.equal(pickDocs(kit, ST({ typ: 'chg', dc: 'sy' })).length, 1);
  assert.equal(pickDocs(kit, ST({ typ: 'chg', dc: 'gs' })).length, 0);
  // 유선 낱말
  kit.rules = [['WSKB', '*', '*', 'SKBW_SUB', 'inet&!tv&wnew&comb:^가족']];
  const w = (o) => pickDocs(kit, ST({ mode: 'w', car: '', wcar: 'SKB', ...o })).length;
  assert.equal(w({ inet: true, comb: '가족결합' }), 1);
  assert.equal(w({ inet: true, comb: '미가입' }), 0, '결합 이름이 비면 comb: 안 맞음');
  assert.equal(w({ inet: true, comb: '가족결합', wre: true }), 0);
  assert.equal(w({ inet: true, tv: true, comb: '가족결합' }), 0);
});

const rowsOf = (r) => r.rows.map((x) => [x.key, x.picked]);

test('list_extra_rows', () => {
  const r = listDocs(base(), ST({}));
  // 성인·보험 없음: 고른 것(SKT_NEW) 다음 '(추가)'. 청소년 서식과 only: ['ins'] 서식은 없어요.
  assert.deepEqual(rowsOf(r), [['SKT_NEW', true]]);
  assert.deepEqual(r.rows[0], { key: 'SKT_NEW', name: '가입신청서 (시험)', picked: true, extra: false, pages: 2 });
  assert.deepEqual(r.notes, []);
  const kit = base();
  kit.docs.SKT_AGREE = { n: '동의서 (시험)', car: 'SKT', p: [['t/a.jpg', []]] };
  kit.docs.SKT_MNP = { n: '이동 (시험)', car: 'SKT', only: ['mnp'], p: [['t/a.jpg', []]] };
  kit.docs.SKT_CHG = { n: '기변 (시험)', car: 'SKT', only: ['chg'], p: [['t/a.jpg', []]] };
  kit.docs.KT_NEW = { n: 'KT (시험)', car: 'KT', p: [['t/a.jpg', []]] };
  const r2 = listDocs(kit, ST({}));
  assert.deepEqual(rowsOf(r2), [['SKT_NEW', true], ['SKT_AGREE', false], ['SKT_MNP', false]]);
  assert.equal(r2.rows[1].extra, true);
});

test('youth_extra_keeps_ins', () => {
  const kit = base();
  kit.rules.splice(3, 1); // SKT_NEW를 고르는 규칙이 모두 '!youth' → 성인 전용
  kit.rules[2][4] = 'ins:.&!youth'; // 청소년 보험 서식은 없음
  const r = listDocs(kit, ST({ youth: true, ins: 'T 올케어' }));
  assert.deepEqual(rowsOf(r), [['SKT_Y_NEW', true], ['SKT_INS', false]]);
  assert.deepEqual(r.notes, [NOTE_INS]);
  // 보험이 없으면 보험 서식은 안 보여요.
  assert.deepEqual(rowsOf(listDocs(kit, ST({ youth: true }))), [['SKT_Y_NEW', true]]);
  // 청소년이어도 성인 전용이 아닌 서식은 '(추가)'에 보여요.
  kit.docs.SKT_AGREE = { n: '동의서 (시험)', car: 'SKT', p: [['t/a.jpg', []]] };
  assert.deepEqual(rowsOf(listDocs(kit, ST({ youth: true }))), [['SKT_Y_NEW', true], ['SKT_AGREE', false]]);
});

test('youth_fallback_note', () => {
  const kit = base();
  kit.docs.KT_NEW = { n: 'KT 가입 (시험)', car: 'KT', p: [['t/a.jpg', []]] };
  kit.docs.KT_AD = { n: 'KT 성인만 (시험)', car: 'KT', p: [['t/a.jpg', []]] };
  kit.rules.push(['KT', '*', '*', 'KT_NEW', '']);
  kit.rules.push(['KT', '*', '*', 'KT_AD', '!youth']);
  const r = listDocs(kit, ST({ car: 'KT', youth: true }));
  assert.deepEqual(rowsOf(r), [['KT_NEW', true], ['KT_AD', true]]);
  assert.equal(r.notes[0], NOTE_FALLBACK);
  assert.deepEqual(pickDocs(kit, ST({ car: 'KT', youth: true })), ['KT_NEW', 'KT_AD']);
  const auto = listDocs(base(), ST({ youth: true, ageAuto: '청소년' }));
  assert.deepEqual(auto.notes, [NOTE_AUTO]);
  assert.deepEqual(listDocs(base(), ST({ youth: false, ageAuto: '청소년' })).notes, []);
});

test('list_wired_all_of_car', () => {
  const kit = base();
  kit.docs.SKBW_OS = { n: '전환 (시험)', car: 'WSKB', p: [['t/a.jpg', []]] };
  kit.docs.KTW_SUB = { n: 'KT 유선 (시험)', car: 'WKT', p: [['t/a.jpg', []]] };
  kit.rules.push(['WSKB', '*', '*', 'SKBW_OS', 'os']);
  const r = listDocs(kit, ST({ mode: 'w', car: '', wcar: 'SKB', youth: true }));
  assert.deepEqual(rowsOf(r), [['SKBW_SUB', true], ['SKBW_OS', false]]);
  assert.deepEqual(r.notes, []);
  assert.deepEqual(listDocs(null, ST({})), { rows: [], notes: [] });
});

test('cond_cases', () => {
  const c = { a: true, b: false, c: true, me: true };
  const n = { ins: 't올케어', tv: '' };
  const vals = { plan: '5G 요금', model: '' };
  assert.equal(cond('a&b,c', vals, c, n, {}), true);
  assert.equal(cond('a&b', vals, c, n, {}), false);
  assert.equal(cond('b,never', vals, c, n, {}), false);
  assert.equal(cond('ins=x|t올케어', vals, c, n, {}), true);
  assert.equal(cond('ins=x|y', vals, c, n, {}), false);
  assert.equal(cond('ins*=케어', vals, c, n, {}), true);
  assert.equal(cond('ins*=폰', vals, c, n, {}), false);
  assert.equal(cond('ins!=폰', vals, c, n, {}), true);
  assert.equal(cond('ins!=케어', vals, c, n, {}), false);
  for (const s of ['tv=', 'tv*=a', 'tv!=a', 'none=a', 'none!=a']) assert.equal(cond(s, vals, c, n, {}), false, s);
  assert.equal(cond('plan~', vals, c, n, {}), true);
  assert.equal(cond('plan~', vals, c, n, { plan: 1 }), false);
  assert.equal(cond('model~', vals, c, n, {}), false, '값이 비면 기타 칸 아님');
  assert.equal(cond('never', vals, c, n, {}), false);
  assert.equal(cond('', vals, c, n, {}), false, '빈 조건 글은 맞지 않아요(부르는 쪽이 먼저 봐요)');
});

test('hit_marks_names', () => {
  const items = [
    [0, 0, 18, 0, '', '?ins=a|b'],
    [0, 0, 18, 0, '', '?me&tv=x,ins=zz'],
    [0, 0, 18, 0, '', '?ins*=a'],
    [0, 0, 18, 0, '', '?plan~'],
    [0, 0, 10, 13, '', 'ins=a'],
  ];
  const hit = hitOf(items, {}, { me: true }, { ins: 'a', tv: 'x' });
  assert.deepEqual(hit, { ins: 1, tv: 1 });
  assert.deepEqual(hitOf(items, {}, { me: false }, { ins: 'q', tv: 'x' }), {});
});

test('text_cases', () => {
  const vals = { plan: '5G 요금', model: 'SM-X000', price: '' };
  const c = { mnp: true, chg: false };
  assert.equal(textOf('=고정 글', vals, c, {}, {}), '고정 글');
  assert.equal(textOf('=', vals, c, {}, {}), null);
  assert.equal(textOf('plan', vals, c, {}, {}), '5G 요금');
  assert.equal(textOf('price', vals, c, {}, {}), null);
  assert.equal(textOf('nope', vals, c, {}, {}), null);
  assert.equal(textOf('mnp>model,chg>=기변', vals, c, {}, {}), 'SM-X000');
  assert.equal(textOf('mnp>model,mnp>=이동,chg>=기변', vals, c, {}, {}), 'SM-X000 / 이동');
  assert.equal(textOf('chg>model', vals, c, {}, {}), null);
  assert.equal(textOf('mnp>price,mnp>=이동', vals, c, {}, {}), '이동', '빈 값은 빼요');
  assert.equal(textOf('plan~', vals, c, {}, {}), '5G 요금');
  assert.equal(textOf('plan~', vals, c, {}, { plan: 1 }), null);
  assert.equal(textOf('#box', vals, c, {}, {}), null);
  assert.equal(textOf('?mnp', vals, c, {}, {}), null);
});

test('age_cases', () => {
  assert.equal(ageOf('미성년자', '', '2026-12-18'), '청소년');
  assert.equal(ageOf('법인', '0901013', '2026-12-18'), '성인');
  assert.equal(ageOf('개인', '090101-3000000', '2026-12-18'), '청소년');
  assert.equal(ageOf('개인', '9001011', '2026-12-18'), '성인');
  assert.equal(ageOf('개인', '081231-3', '2027-12-30'), '청소년');
  assert.equal(ageOf('개인', '081231-3', '2027-12-31'), '성인');
  assert.equal(ageOf('개인', '', '2026-12-18'), '성인');
  assert.equal(ageOf('개인', '081231', '2026-12-18'), '성인', '7자리가 안 되면 못 읽음');
  assert.equal(ageOf('개인', '0901019', '2026-12-18'), '성인', '9·0은 1800년대');
  assert.equal(ageOf('', '1001014', '2026-12-18'), '청소년', '구분이 비어도 주민번호로');
});

const CONF = {
  stores: [
    { place_id: 3, name: '창동', form_name: '', phone: '02-000-0000' },
    { place_id: 4, name: '쌍문', form_name: '굳폰 쌍문역점', phone: '' },
  ],
  agencies: { SK: [{ name: 'AB', form: '에이비대리점' }, { name: 'CD', form: '' }], KT: [], LG: [] },
};

test('store_name_rules', () => {
  assert.equal(storeName(CONF, '굳폰 {매장}', 4), '굳폰 쌍문역점');
  assert.equal(storeName(CONF, '굳폰 {매장}', 3), '굳폰 창동');
  assert.equal(storeName(CONF, '굳폰', 3), '굳폰');
  assert.equal(storeName(CONF, '굳폰 {매장}', 99), '');
  assert.equal(storeName(CONF, '굳폰 {매장}', null), '');
  assert.equal(storeName(null, '굳폰 {매장}', 3), '');
});

test('agency_form_rules', () => {
  assert.equal(agencyForm(CONF, 'SK', 'AB'), '에이비대리점');
  assert.equal(agencyForm(CONF, 'SK', 'CD'), '');
  assert.equal(agencyForm(CONF, 'SK', 'ZZ'), '');
  assert.equal(agencyForm(CONF, 'KT', 'AB'), '');
  assert.equal(agencyForm(CONF, 'XX', 'AB'), '');
  assert.equal(agencyForm(null, 'SK', 'AB'), '');
});

test('diff_ignores_filled_blanks', () => {
  assert.deepEqual(diffPrint({ 대리점: '', 요금제: 'A' }, { 대리점: 'AB', 요금제: 'A' }), []);
  assert.deepEqual(
    diffPrint({ 요금제: 'A', '월 요금': '1' }, { 요금제: 'B', '월 요금': '' }),
    ['요금제', '월 요금'],
  );
  assert.deepEqual(diffPrint({ 단말: 'X' }, {}), ['단말']);
  assert.deepEqual(diffPrint({}, { 단말: 'X' }), []);
});
