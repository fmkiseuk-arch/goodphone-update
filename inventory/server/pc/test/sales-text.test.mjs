// 상담 화면 글 도우미(`sales-text.js`) 시험(노드 내장 `node:test`). DOM을 쓰지 않는 순수 함수만 봐요.
// 시험 값은 모두 지어낸 것이에요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  asofText,
  needCheck,
  salesErrorText,
  todayKst,
  wonText,
  cmpVerdict,
  csCell,
  estimateClip,
  planInfoRows,
  speedText,
  wiredSub,
  pickColor,
  cardFmt,
  tierText,
  favPut,
  favDrop,
  changedText,
  favPlanNote,
  estimateCash,
  estimateSides,
  estimateSup,
} from '../sales-text.js';
import * as calc from '../sales-calc.js';
import { FIELDS, PLAIN, GROUPS } from '../consult-fields.js';

const D = {
  v: '2026-12-16 09:15',
  cv: { SKT: '2026-12-16 09:15', KT: '2026-12-16 09:15', LGUPLUS: '2026-12-15 09:15' },
  notes: ['LG 단말 공시를 못 받아 …'],
};

test('asofText: 기준 줄과 통신사마다 다른 기준 · 자료 묶음의 notes', () => {
  assert.deepEqual(asofText(D), {
    line: '12월 16일 09:15 기준',
    notes: ['LG는 12월 15일 09:15 자료예요', 'LG 단말 공시를 못 받아 …'],
  });
});

test('asofText: 기준이 모두 같으면 notes는 자료 묶음 것만, 앞 0은 빼요', () => {
  const same = { v: '2027-01-05 09:15', cv: { SKT: '2027-01-05 09:15', KT: '2027-01-05 09:15', LGUPLUS: '2027-01-05 09:15' }, notes: [] };
  assert.deepEqual(asofText(same), { line: '1월 5일 09:15 기준', notes: [] });
  const skt = { v: '2027-01-05 09:15', cv: { SKT: '2027-01-04 09:15' } };
  assert.deepEqual(asofText(skt), { line: '1월 5일 09:15 기준', notes: ['SKT는 1월 4일 09:15 자료예요'] });
});

test('asofText: 자료가 없으면 빈 글', () => {
  assert.deepEqual(asofText(null), { line: '', notes: [] });
  assert.deepEqual(asofText({}), { line: '', notes: [] });
});

test('needCheck: 앞 확인에서 60초가 지나면 참', () => {
  assert.equal(needCheck(0, 60_000), true);
  assert.equal(needCheck(1_000, 60_000), false);
  assert.equal(needCheck(1_000, 61_000), true);
});

test('salesErrorText: 받은 자료가 없음 → 관리자 안내', () => {
  const e = { status: 404, code: 'sales_no_data', message: '없어요' };
  assert.equal(
    salesErrorText(e, false, null),
    '아직 받은 자료가 없어요. 관리자가 [자료] 탭에서 [지금 받기]를 눌러 주세요',
  );
});

test('salesErrorText: 서버에 닿지 않음 + 자료 있음 → 그 자료로 계산', () => {
  const want = '서버에 닿지 않아요 · 12월 16일 09:15 자료로 계산해요';
  assert.equal(salesErrorText({ status: 0, code: 'network', message: 'x' }, true, D), want);
  assert.equal(salesErrorText({ status: null, code: 'offline', message: 'x' }, true, D), want);
  assert.equal(salesErrorText({ code: 'not_json', message: 'x' }, true, D), want);
  assert.equal(salesErrorText({ status: 502, code: 'unknown', message: 'x' }, true, D), want);
});

test('salesErrorText: 그 밖에는 서버 글(자료가 없어도 닿지 않음은 까닭 글)', () => {
  assert.equal(salesErrorText({ status: 403, code: 'forbidden', message: '못 해요' }, true, D), '못 해요');
  assert.equal(salesErrorText({ status: 500, code: 'internal', message: '문제' }, true, D), '문제');
  assert.equal(
    salesErrorText({ status: 0, code: 'network', message: '서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요' }, false, null),
    '서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요',
  );
  assert.ok(salesErrorText({}, false, null).length > 0);
});

test('pc_files_have_no_urls: 판매 자료 · 글 파일에 바깥 주소가 없어요', () => {
  for (const f of ['sales-data.js', 'sales-text.js']) {
    const text = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.ok(!text.includes('http://'), f);
    assert.ok(!text.includes('https://'), f);
  }
});

test('todayKst: 브라우저 시각을 KST 날짜로(자정 넘음)', () => {
  assert.equal(todayKst(Date.UTC(2026, 11, 16, 15, 30)), '2026-12-17');
  assert.equal(todayKst(Date.UTC(2026, 11, 16, 14, 59)), '2026-12-16');
});

// 약속 5-2 `form`의 칸 목록과 `choices`가 주는 고르기 칸.
const FORM_IDS = ['sk', 'car', 'wcar', 'wcarX', 'typ', 'devq', 'color', 'plan', 'benefit', 'pbenefit', 'chg', 'ins',
  'a1', 'a2', 'a3', 'inet', 'onestop', 'inetX', 'inetXFee', 'tvX', 'tvXFee', 'comb', 'combC', 'combX', 'tv', 'stb',
  'tv2', 'stb2', 'wx', 'card', 'cardSel', 'cardTier', 'cardAmt', 'dcT', 'supX', 'dcM', 'extOn', 'ext', 'pay', 'pre',
  'rest', 'mons', 'csComb', 'csLines', 'csCombC', 'csCombAmt', 'chPlan', 'chBen', 'chPlanD', 'chPlan2', 'chBen2',
  'chPlanD2', 'chInet', 'chWdI', 'chTv', 'chWdT', 'chTv2', 'chWdT2', 'chWxFee', 'chWx', 'chWdX', 'chComb', 'chCombC',
  'chWdC'];
const CHOICE_IDS = ['car', 'typ', 'plan', 'benefit', 'ins', 'a1', 'a2', 'card', 'cardSel', 'cardTier', 'pay', 'mons',
  'wcar', 'inet', 'tv', 'stb', 'tv2', 'stb2', 'comb', 'combC', 'csComb', 'csLines', 'csCombC', 'chPlan', 'chBen',
  'chPlan2', 'chBen2', 'chInet', 'chTv', 'chTv2', 'chComb', 'chCombC'];
const KINDS = ['select', 'text', 'money', 'date', 'check', 'toggle', 'search', 'readonly'];
const EVS = ['change', 'input', 'click'];

test('consult-fields: 칸은 약속 5-2 form의 칸만, 빠짐없이, 겹치지 않게', () => {
  const ids = FIELDS.map(f => f.id);
  assert.equal(new Set(ids).size, ids.length, '겹치는 id');
  for (const id of ids) assert.ok(FORM_IDS.includes(id), `form에 없는 칸 ${id}`);
  for (const id of FORM_IDS) assert.ok(ids.includes(id) || PLAIN.includes(id), `빠진 칸 ${id}`);
  assert.deepEqual(PLAIN, ['pbenefit', 'chg', 'wx', 'color', 'inetX', 'inetXFee', 'tvX', 'tvXFee', 'wcarX', 'combX']);
  assert.ok(!ids.includes('color'), 'color는 정보 칸의 색 단추가 넣어요');
});

test('consult-fields: 종류 · 이벤트 · 묶음 · 이름표', () => {
  for (const f of FIELDS) {
    assert.ok(KINDS.includes(f.kind), `${f.id} kind ${f.kind}`);
    assert.ok(GROUPS.includes(f.group), `${f.id} group ${f.group}`);
    assert.ok(typeof f.label === 'string' && f.label.length > 0, `${f.id} label`);
    if (f.kind === 'readonly') {
      assert.equal(f.ev, undefined, `${f.id} ev`);
    } else {
      assert.ok(EVS.includes(f.ev), `${f.id} ev ${f.ev}`);
    }
    if (PLAIN.includes(f.id)) assert.equal(f.ev, 'input', `${f.id}는 input`);
    if (f.kind === 'select') {
      assert.ok(CHOICE_IDS.includes(f.id) || (Array.isArray(f.opts) && f.opts.length > 0), `${f.id} 항목`);
    }
  }
  const rest = FIELDS.find(f => f.id === 'rest');
  assert.equal(rest.kind, 'readonly');
  assert.equal(FIELDS.find(f => f.id === 'devq').kind, 'search');
  assert.equal(FIELDS.find(f => f.id === 'extOn').kind, 'toggle');
  assert.deepEqual(FIELDS.find(f => f.id === 'sk').opts, [['m', '모바일'], ['s', '세컨'], ['w', '유선']]);
  assert.deepEqual(FIELDS.find(f => f.id === 'dcT').opts, [['공시', '공시'], ['선', '선약']]);
  assert.deepEqual(FIELDS.find(f => f.id === 'dcM').opts, [['24', '24개월'], ['12', '12개월']]);
  assert.deepEqual(GROUPS, ['판매 정보', '단말', '요금제·혜택·부가', '유선 상품', '카드', '단말 대금', '결합할인',
    '요금제 변경 시', '부가서비스 변경', '유선 변경 시']);
});

test('consult-fields: 순수 파일(DOM·window·localStorage·바깥 주소 없음)', () => {
  const text = readFileSync(new URL('../consult-fields.js', import.meta.url), 'utf8');
  for (const bad of ['document', 'window', 'localStorage', 'http://', 'https://']) {
    assert.ok(!text.includes(bad), bad);
  }
});

test('wonText: 사본 won 꼴(쉼표, 음수는 앞에 -)', () => {
  assert.equal(wonText(0), '0');
  assert.equal(wonText(1234567), '1,234,567');
  assert.equal(wonText(-5500), '-5,500');
  assert.equal(wonText(1234.6), '1,235');
  assert.equal(wonText(undefined), '0');
});

test('cmpVerdict: 3사 비교 유리 칸 글(사본 tables)', () => {
  assert.equal(cmpVerdict({ w: '공시', dd: 12000 }), '공시 유리 12,000원');
  assert.equal(cmpVerdict({ w: '선약', dd: 3000 }), '선약 유리 3,000원');
  assert.equal(cmpVerdict({ w: '비슷' }), '비슷');
  assert.equal(cmpVerdict({ w: '비슷', dd: 0 }), '비슷');
});

test('csCell: 월 납부 표 칸(정수는 금액, 글은 그대로, 빈 글은 없음)', () => {
  assert.equal(csCell(66750), '66,750');
  assert.equal(csCell(-3000), '-3,000');
  assert.equal(csCell(0), '0');
  assert.equal(csCell(''), '없음');
  assert.equal(csCell(null), '없음');
  assert.equal(csCell('5GX 프라임'), '5GX 프라임');
});

test('estimateClip: 빈 줄 빼고 줄바꿈으로 이어요(사본 copyText)', () => {
  assert.equal(estimateClip(['a', '', 'b']), 'a\nb');
  assert.equal(estimateClip([]), '');
  assert.equal(estimateClip(['a', null, undefined, 'c']), 'a\nc');
});

test('planInfoRows: 요금제 정보 줄(사본 piOf, 빈 것 빼고)', () => {
  assert.deepEqual(planInfoRows({ voice: '무제한', sms: '', data_text: '110GB', video: '', txt: 'x' }), [
    ['통화', '무제한'],
    ['데이터', '110GB'],
  ]);
  assert.deepEqual(planInfoRows({ voice: 'a', sms: 'b', data_text: 'c', video: 'd' }), [
    ['통화', 'a'],
    ['문자', 'b'],
    ['데이터', 'c'],
    ['영상/부가', 'd'],
  ]);
  assert.deepEqual(planInfoRows(null), []);
});

test('speedText: 인터넷 속도(사본 sp)', () => {
  assert.equal(speedText(1000), '1G');
  assert.equal(speedText(2500), '2.5G');
  assert.equal(speedText(100), '100M');
  assert.equal(speedText(500), '500M');
  assert.equal(speedText(0), '');
  assert.equal(speedText(undefined), '');
});

test('wiredSub: 유선 상품 작은 글(사본 it)', () => {
  assert.equal(wiredSub(['k', '기가 1G', 38500, 36000, 1000]), '속도 1G · 월 38,500원 · 설치비 36,000원');
  assert.equal(wiredSub(['k', '셋톱', 4400, 0, 0]), '월 4,400원');
  assert.equal(wiredSub(null), '');
});

test('pickColor: 이름이 같은 색, 없으면 첫째(사본 pk)', () => {
  assert.deepEqual(pickColor([['블루', 'a'], ['실버', null]], '실버'), ['실버', null]);
  assert.deepEqual(pickColor([['블루', 'a'], ['실버', null]], '없는 색'), ['블루', 'a']);
  assert.deepEqual(pickColor([['블루', 'a']], ''), ['블루', 'a']);
  assert.equal(pickColor([], '블루'), null);
  assert.equal(pickColor(undefined, '블루'), null);
});

test('cardFmt: 카드 혜택 글 줄 나누기(사본 cardFmt, 글자 그대로)', () => {
  assert.equal(cardFmt('혜택 ■ 하나 ■ 둘 ※ 주의'), '혜택\n■ 하나\n■ 둘\n※ 주의');
  assert.equal(cardFmt('■ 첫줄'), '■ 첫줄');
  assert.equal(cardFmt('a - b 1) c 전월 실적 30만'), 'a\n- b\n1) c\n전월 실적 30만');
  assert.equal(cardFmt('<img src=x>'), '<img src=x>');
  assert.equal(cardFmt(null), '');
});

test('tierText: 실적 구간 한 줄([만 원, 기본, 추가])', () => {
  assert.equal(tierText([30, 10000, 5000]), '전월 실적 30만 원 이상 · 월 15,000원 (기본 10,000 + 추가 5,000)');
  assert.equal(tierText([70, 18000, 0]), '전월 실적 70만 원 이상 · 월 18,000원');
});

test('favPut: 같은 이름이면 그 자리 바꿈(id 그대로), 아니면 끝에 더함', () => {
  const a = favPut([], '갤럭시 기본', { car: 'SKT' }, 'a');
  assert.deepEqual(a, [{ id: 'a', name: '갤럭시 기본', o: { car: 'SKT' } }]);
  const b = favPut(a, '갤럭시 기본', { car: 'KT' }, 'b');
  assert.equal(b.length, 1);
  assert.equal(b[0].id, 'a');
  assert.deepEqual(b[0].o, { car: 'KT' });
  assert.equal(a[0].o.car, 'SKT', '받은 목록은 고치지 않아요');
  const c = favPut(b, '아이폰', { car: 'LGUPLUS' }, 'c');
  assert.deepEqual(c.map(x => x.id), ['a', 'c']);
  assert.equal(favPut(null, 'x', {}, 'z').length, 1);
});

test('favDrop: id로 빼요(받은 목록은 그대로)', () => {
  const L = [{ id: 'a', name: 'A', o: {} }, { id: 'b', name: 'B', o: {} }];
  assert.deepEqual(favDrop(L, 'a').map(x => x.id), ['b']);
  assert.equal(L.length, 2);
  assert.deepEqual(favDrop(L, 'zz').map(x => x.id), ['a', 'b']);
});

const oldD = { v: '2026-12-16 09:15', car: { SKT: { list: [{ code: 'SM-A' }, { code: 'SM-B' }] } } };
const newD = { v: '2026-12-17 09:15', car: { SKT: { list: [{ code: 'SM-B' }] } } };

test('changedText: 새 자료 기준으로 다시 계산했다는 글', () => {
  assert.equal(
    changedText(oldD, newD, { mode: 'm', car: 'SKT', devc: 'SM-B' }),
    '새 자료가 들어왔어요 · 12월 17일 09:15 기준으로 다시 계산했어요',
  );
  assert.equal(
    changedText(oldD, newD, { mode: 'w', car: 'SKT', devc: '' }),
    '새 자료가 들어왔어요 · 12월 17일 09:15 기준으로 다시 계산했어요',
  );
});

test('changedText: selected_device_removed — 고른 단말이 새 자료에서 빠졌어요', () => {
  const t = changedText(oldD, newD, { mode: 'm', car: 'SKT', devc: 'SM-A' });
  assert.ok(t.endsWith(' · 고른 단말이 자료에서 빠졌어요'), t);
  const none = { v: '2026-12-17 09:15', car: {} };
  assert.ok(changedText(oldD, none, { mode: 's', car: 'SKT', devc: 'SM-B' }).endsWith('빠졌어요'));
});

// 설치 전 점검 PCCONSULT-4: 손으로 고른(또는 즐겨찾기에 저장한) 요금제가 오늘 자료에 없으면 기본 요금제로 바뀌는데(계산은 그대로), 그 말이
// 없어 판매사가 고르지 않은 요금제로 상담을 이어 갔어요. 글로만 알려요.
test('changedText: selected_plan_removed — 손으로 고른 요금제가 새 자료에서 빠지면 끝에 알려요', async () => {
  const calc = await import('../sales-calc.js');
  const fx = JSON.parse(readFileSync(new URL('./sales-fixture.json', import.meta.url), 'utf8'));
  const D = calc.prepare(fx.snap, fx.admin);
  // 레귤러(2917 · 2906 · 2918)를 신규 가입이 안 되는 요금제('N')로 바꾼 새 자료.
  const snap = JSON.parse(JSON.stringify(fx.snap));
  for (const p of snap.car.SKT.plans) if ([2917, 2906, 2918].includes(p[0])) p[5] = 'N';
  const D2 = calc.prepare(snap, fx.admin);
  const plain = changedText(D, D2, { mode: 'w', car: 'SKT', devc: '' });
  const picked = plan => {
    const S = calc.settle(D, calc.newState());
    calc.apply(D, S, 'devq', 'SM-S931N');
    if (plan) Object.assign(S, { plan, planAuto: false });
    return calc.settle(D, S);
  };
  const run = (S, next) => {
    const before = { ...S };
    const after = calc.settle(next, S);
    return [changedText(D, next, before, after), before.plan, after.plan];
  };
  const [gone, was, now] = run(picked(2917), D2);
  assert.equal(was, 2917);
  assert.notEqual(now, 2917, '계산은 전처럼 기본 요금제로 바뀌어요');
  assert.equal(gone, `${plain} · 고른 요금제가 자료에서 빠져 기본 요금제로 바뀌었어요`);
  // 그 요금제가 새 자료에도 있으면 글은 그대로예요.
  assert.equal(run(picked(2901), D2)[0], plain);
  assert.equal(run(picked(2917), calc.prepare(fx.snap, fx.admin))[0], plain);
  // 저절로 고른 요금제(planAuto)가 바뀐 것은 고른 요금제가 빠진 것이 아니에요.
  const auto = { ...picked(null), plan: 2917 };
  assert.equal(auto.planAuto, true);
  assert.equal(run(auto, D2)[0], plain);
  // 단말이 같이 빠졌으면 단말 글만, settle 뒤 상태를 안 주면(3개 인자) 전과 같아요.
  const noDev = JSON.parse(JSON.stringify(snap));
  noDev.car.SKT.devs = noDev.car.SKT.devs.filter(d => d[0] !== 'SM-S931N');
  assert.equal(run(picked(2917), calc.prepare(noDev, fx.admin))[0], `${plain} · 고른 단말이 자료에서 빠졌어요`);
  assert.equal(changedText(D, D2, picked(2917)), plain);
  // 넣을 기본 요금제가 없는 단말(태블릿 등)은 요금제 칸이 비어요: 기본 요금제로 바뀌었다고 하지 않아요.
  assert.equal(changedText(D, D2, picked(2917), { ...picked(2917), plan: null }), `${plain} · 고른 요금제가 자료에서 빠졌어요`);
});

test('요금제가 빠졌다는 글은 sales-text.js 한 곳에서만 만들어요(PC · 앱이 같은 글)', () => {
  for (const [f, banner] of [['../view-consult.js', 'changedText(oldD, newD, before, S)'], ['../../../app/ui/inv/consult.js', 'changedText(old, D, before, S)']]) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.ok(src.includes(banner), `${f}: 새 자료 띠`);
    assert.ok(src.includes('${favPlanNote(f.o, S, lastQW && lastQW.cur.plan)}'), `${f}: 즐겨찾기`);
    assert.doesNotMatch(src, /고른 요금제가 자료에서|저장한 요금제가 오늘 자료에 없어 \$/, `${f}: 같은 글을 따로 만들지 않아요`);
  }
});

test('favPlanNote: 즐겨찾기에 저장한 요금제가 오늘 자료에 없어 바뀌었으면 덧붙일 글', () => {
  const o = { mode: 'm', car: 'SKT', devc: 'SM-A', plan: 2917 };
  assert.equal(favPlanNote(o, { plan: 2901 }, '5GX 프라임'), ' · 저장한 요금제가 오늘 자료에 없어 5GX 프라임(으)로 바뀌었어요');
  assert.equal(favPlanNote({ ...o, mode: 's' }, { plan: 2901 }, '가상 워치'), ' · 저장한 요금제가 오늘 자료에 없어 가상 워치(으)로 바뀌었어요');
  assert.equal(favPlanNote(o, { plan: 2917 }, '5GX 레귤러'), '', '그대로 있으면 빈 글');
  assert.equal(favPlanNote({ ...o, plan: '2917' }, { plan: 2917 }, '5GX 레귤러'), '', '글로 저장된 번호도 같은 요금제예요');
  assert.equal(favPlanNote(o, { plan: 2901 }, ''), '', '견적이 없으면(단말이 없음) 요금제 말은 하지 않아요');
  assert.equal(favPlanNote({ ...o, mode: 'w' }, { plan: null }, '가상 인터넷'), '', '유선은 요금제가 없어요');
  assert.equal(favPlanNote({ mode: 'm' }, { plan: 2901 }, '5GX 프라임'), '', '요금제가 없는 옛 저장 값');
  assert.equal(favPlanNote(null, { plan: 2901 }, '5GX 프라임'), '');
});

test('consult-fields: 공시 고친 값 안내(supNote)는 공시지원금 칸(supX) 바로 아래 — 추가지원금 칸 아래가 아니에요', async () => {
  const { NOTES } = await import('../consult-fields.js');
  assert.equal(NOTES.supX, 'supNote');
  // 추가지원금 칸 아래에는 출고가 넘김 안내(extNote)만 붙어요(사장님 기본 검사). 공시 안내는 아니에요.
  assert.equal(NOTES.ext, 'extNote');
  assert.ok(!Object.entries(NOTES).some(([k, v]) => v === 'supNote' && k !== 'supX'));
});

// 설치 전 점검 HANDSELL-5: 결합 안내가 '기타' 통신사에서만 보이는 직접 적기 칸(combX) 아래에 붙어 있어 아무도 못 봤어요.
test('consult-fields: 결합 안내(combNote)는 결합 종류 칸(comb) 바로 아래 — 기타 통신사의 직접 적기 칸 아래가 아니에요', async () => {
  const { NOTES } = await import('../consult-fields.js');
  assert.deepEqual(Object.keys(NOTES).filter(k => NOTES[k] === 'combNote'), ['comb']);
  assert.ok(FIELDS.some(f => f.id === 'comb'), '화면에 있는 칸이어야 해요');
});

test('consult-fields: 부가3은 60자까지 · 목록에서 고르라는 안내 칸(a3Note), 공시지원금 칸은 10자까지(전체 점검 PAPER-3 · CALC-5)', async () => {
  const { NOTES, ERR_NOTES } = await import('../consult-fields.js');
  const f = id => FIELDS.find(x => x.id === id);
  assert.equal(f('a3').max, 60, '부가 이름은 60자까지예요');
  assert.equal(NOTES.a3, 'a3Note');
  assert.ok(ERR_NOTES.has('a3Note'), '안 받은 글 안내라 빨갛게');
  assert.equal(f('supX').max, 10, "여덟 자리 금액 + 쉼표 둘('99,999,999')");
});

test('[자료] 받기 기록 안내는 실제 받는 시각(매일 09:15, 약속 0-3)을 말해요', () => {
  const src = readFileSync(new URL('../view-salesdata.js', import.meta.url), 'utf8');
  assert.match(src, /매일 오전 9시 15분에 자동으로 받아요/);
  assert.doesNotMatch(src, /새벽/);
});

/* ---------- 화면 U2: 현금이면 견적 문구 ①·② 줄에 현금가(사본과 다른 점 ⑤) ---------- */
const FX = JSON.parse(readFileSync(new URL('./sales-fixture.json', import.meta.url), 'utf8'));
const quoteFor = o => {
  const D2 = calc.prepare(structuredClone(FX.snap), structuredClone(FX.admin));
  const S = calc.settle(D2, Object.assign(calc.newState(), o));
  const Q = S.mode === 'w' ? calc.quoteWired(D2, S) : calc.quote(D2, S);
  return { D2, S, Q, lines: calc.estimateText(D2, S, Q) };
};

test('estimateCash: 현금이면 ①·② 줄의 할부원금 0원 대신 현금가, 다른 줄은 그대로', () => {
  const { S, Q, lines } = quoteFor({ devc: 'SM-S931N' });
  assert.equal(Q.n, 0);
  assert.ok(Q.A.cash > 0 && Q.B.cash > 0, '현금가가 0이면 이 시험이 뭔가를 못 봐요');
  const before = lines.slice();
  const out = estimateCash(lines, Q, S.mode);
  assert.deepEqual(lines, before, '받은 배열은 그대로');
  assert.equal(out.length, lines.length);
  const i1 = lines.findIndex(l => l.startsWith('①')), i2 = lines.findIndex(l => l.startsWith('②'));
  assert.ok(lines[i1].includes('할부원금 0원'), lines[i1]);
  assert.equal(out[i1], `① 공시지원금: 현금가 ${wonText(Q.A.cash)}원, 월 ${wonText(Q.tA)}원`);
  assert.equal(out[i2], `② 선택약정: 현금가 ${wonText(Q.B.cash)}원, 월 ${wonText(Q.tB)}원`);
  for (let i = 0; i < lines.length; i++) if (i !== i1 && i !== i2) assert.equal(out[i], lines[i], i);
});

test('estimateCash: 할부·유선·견적 없음은 그대로(복사본)', () => {
  const inst = quoteFor({ devc: 'SM-S931N', pay: '할부', mon: 24, mons: 24 });
  assert.ok(inst.Q.n > 0);
  const out = estimateCash(inst.lines, inst.Q, inst.S.mode);
  assert.deepEqual(out, inst.lines);
  assert.notEqual(out, inst.lines, '복사본');
  const w = quoteFor({ mode: 'w', wcar: 'SKB', wtyp: '번들', inet: 'skb-i500', tv: 'skb-t3', stb: 'skb-s1' });
  assert.ok(w.lines.length > 0);
  assert.deepEqual(estimateCash(w.lines, w.Q, 'w'), w.lines);
  assert.deepEqual(estimateCash([], null, 'm'), []);
});

/* ---------- 설치 전 점검 MONEY-3: ①·②에서 빼고 계산한 카드가 · 선납금이 다르면 둘 다 적어요 ---------- */
// 카드가 · 선납은 쪽마다 남은 금액까지만 들어가요(calc의 min). 선택약정 + 자동 카드가면 공시 쪽은 공시지원금만큼 적게 들어가는데, 견적 문구는
// 고른 쪽 금액 하나만 적어 손님이 두 쪽이 같은 줄 알았어요.
test('estimateSides: 제휴카드 카드가가 ①·②에서 다르면 어느 견적의 것인지 둘 다 적어요(현금 · 할부)', () => {
  for (const pay of [{}, { pay: '할부', mon: 24, mons: 24 }]) {
    const { S, Q, lines } = quoteFor({ devc: 'SM-S931N', dc: '선24', card: '제휴카드', ...pay });
    assert.equal(S.cardAuto, true, '카드가는 저절로 채운 값이에요');
    assert.ok(Q.A.card > 0 && Q.A.card < Q.B.card, '두 쪽 카드가가 같으면 이 시험이 뭔가를 못 봐요');
    const before = lines.slice();
    const at = lines.findIndex(l => l.startsWith('제휴카드 '));
    assert.equal(lines[at], `제휴카드 ${Q.card[1]} 카드가 ${wonText(Q.B.card)}원 빼고 계산`, '계산 파일 글은 고른 쪽 하나만 적어요');
    const out = estimateSides(lines, Q, S.mode);
    assert.deepEqual(lines, before, '받은 배열은 그대로');
    assert.equal(out.length, lines.length, '줄 수는 그대로예요');
    assert.equal(out[at], `제휴카드 ${Q.card[1]} 카드가 ① ${wonText(Q.A.card)}원 · ② ${wonText(Q.B.card)}원 빼고 계산`);
    for (let i = 0; i < lines.length; i++) if (i !== at) assert.equal(out[i], lines[i], i);
    // 화면이 쓰는 차례(현금가 → 두 쪽 → 공시 고침)대로 이어도 카드 줄은 그대로예요.
    assert.equal(estimateSup(estimateSides(estimateCash(lines, Q, S.mode), Q, S.mode), { auto: 1, now: 2 })[at], out[at]);
    assert.equal(estimateClip(out).split('\n').length, estimateClip(lines).split('\n').length);
  }
});

test('estimateSides: 할부 선납금이 ①·②에서 다르면 둘 다 적어요', () => {
  const { D2, S } = quoteFor({ devc: 'SM-S931N', dc: '선24', pay: '할부', mon: 24, mons: 24 });
  calc.apply(D2, S, 'pre', '700,000');
  const Q = calc.quote(D2, S), lines = calc.estimateText(D2, S, Q);
  assert.ok(Q.n > 0 && Q.A.cash > 0 && Q.A.cash < Q.B.cash, '두 쪽 선납금이 같으면 이 시험이 뭔가를 못 봐요');
  assert.equal(Q.B.cash, 700000);
  const at = lines.findIndex(l => l.startsWith('선납금 '));
  assert.equal(lines[at], '선납금 700,000원 빼고 계산');
  const out = estimateSides(lines, Q, S.mode);
  assert.equal(out[at], `선납금 ① ${wonText(Q.A.cash)}원 · ② 700,000원 빼고 계산`);
  assert.equal(out.length, lines.length);
  for (let i = 0; i < lines.length; i++) if (i !== at) assert.equal(out[i], lines[i], i);
});

test('estimateSides: 고른 쪽에는 카드가가 안 들어가도 다른 쪽에 들어갔으면 적어요', () => {
  // 공시 쪽은 남은 금액이 없어(0원) 계산 파일이 카드 줄을 비우지만, ② 할부원금은 카드가를 뺀 금액이에요.
  const { S, Q, lines } = quoteFor({ devc: 'SM-S931N', card: '제휴카드', pay: '할부', mon: 24, mons: 24 });
  const zero = lines.slice(), at = lines.findIndex(l => l.startsWith('제휴카드 '));
  zero[at] = '';
  const out = estimateSides(zero, { ...Q, A: { ...Q.A, card: 0 }, B: { ...Q.B, card: 300000 } }, S.mode);
  assert.equal(out[at], `제휴카드 ${Q.card[1]} 카드가 ① 0원 · ② 300,000원 빼고 계산`);
  assert.equal(out.length, lines.length);
});

test('estimateSides: 싼 단말은 추가지원금도 ①·②에 들어간 금액이 달라요 — 출고가 줄에 둘 다 적어요', () => {
  // KT 출고가 319,000원 · 공시 200,000원: ①에는 추가지원금이 119,000원까지만, ②에는 다 들어가요. 고른 쪽 하나만 적으면 다른 쪽 셈이 안 맞아요.
  for (const [dc, typed] of [['선', null], ['공시', '200,000']]) {
    const { D2, S } = quoteFor({ car: 'KT', devc: 'SM-A165N' });
    calc.apply(D2, S, 'dcT', dc);
    if (typed) calc.apply(D2, S, 'ext', typed);
    const Q = calc.quote(D2, S), lines = calc.estimateText(D2, S, Q);
    assert.deepEqual([Q.dev.price, Q.A.s, Q.A.base, Q.B.base], [319000, 200000, 0, 119000]);
    assert.match(lines[2], / \/ 추가지원금 (119|200),000원$/, '계산 파일 글은 고른 쪽 하나만 적어요');
    const out = estimateSides(lines, Q, S.mode);
    assert.equal(out[2], '출고가 319,000원 / 공시지원금 200,000원 / 추가지원금 ① 119,000원 · ② 200,000원', dc);
    assert.equal(out.length, lines.length);
    for (let i = 0; i < lines.length; i++) if (i !== 2) assert.equal(out[i], lines[i], i);
    // 공시를 고친 견적의 '(직접 입력)'도 그대로 붙어요.
    assert.equal(estimateSup(out, { auto: 1, now: 2 })[2], out[2].replace('공시지원금 200,000원', '공시지원금 200,000원(직접 입력)'));
  }
});

test('estimateSides: 두 쪽이 같거나 유선 · 견적 없음이면 그대로(복사본)', () => {
  for (const o of [
    { devc: 'SM-S931N' },
    { devc: 'SM-S931N', card: '제휴카드' },
    { devc: 'SM-S931N', card: '제휴카드', pay: '할부', mon: 24, mons: 24 },
    { devc: 'SM-S931N', dc: '선24', card: '청구할인' },
    { devc: 'SM-S931N', dc: '선24', pay: '할부', mon: 24, mons: 24 },
  ]) {
    const { S, Q, lines } = quoteFor(o);
    assert.equal(Q.A.card, Q.B.card, JSON.stringify(o));
    if (Q.n) assert.equal(Q.A.cash, Q.B.cash, JSON.stringify(o));
    const out = estimateSides(lines, Q, S.mode);
    assert.deepEqual(out, lines, JSON.stringify(o));
    assert.notEqual(out, lines, '복사본');
  }
  const w = quoteFor({ mode: 'w', wcar: 'SKB', wtyp: '번들', inet: 'skb-i500', tv: 'skb-t3', stb: 'skb-s1' });
  assert.deepEqual(estimateSides(w.lines, w.Q, 'w'), w.lines);
  assert.deepEqual(estimateSides([], null, 'm'), []);
  assert.deepEqual(estimateSides(null, null), []);
});

test('견적 문구: PC와 앱이 같은 도우미 넷을 같은 차례로 써요(현금가 · 두 쪽 금액 · 공시 고침 · 빈 줄 빼기)', () => {
  for (const f of ['../view-consult.js', '../../../app/ui/inv/consult.js']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.ok(src.includes('return estimateClip(estimateSup(estimateSides(estimateCash(calc.estimateText(D, S, lastQW), lastQW, S.mode), lastQW, S.mode), supEdit(S, lastQW)));'), f);
  }
});

/* ---------- 전체 점검 CONSULT-15: 손으로 고친 공시지원금은 견적 문구에 '직접 입력'이라고 적어요 ---------- */
test('estimateSup: 공시를 고친 견적은 금액 뒤에 (직접 입력), 끝 줄은 공시 기준이라고 하지 않아요', () => {
  for (const o of [{ devc: 'SM-S931N' }, { devc: 'SM-S931N', pay: '할부', mon: 24, mons: 24 }]) {
    const D2 = calc.prepare(structuredClone(FX.snap), structuredClone(FX.admin));
    const S = calc.settle(D2, Object.assign(calc.newState(), o));
    calc.apply(D2, S, 'supX', '600,000');
    const Q = calc.quote(D2, S);
    const lines = calc.estimateText(D2, S, Q);
    const before = lines.slice();
    assert.ok(lines[2].includes(' / 공시지원금 600,000원 / '), lines[2]);
    assert.ok(/ \/ 공시 .+ 기준$/.test(lines[lines.length - 1]), '사본 글은 공시 기준이라고 해요');
    const out = estimateSup(lines, { auto: 500000, now: 600000 });
    assert.deepEqual(lines, before, '받은 배열은 그대로');
    assert.equal(out.length, lines.length);
    assert.equal(out[2], lines[2].replace('공시지원금 600,000원', '공시지원금 600,000원(직접 입력)'));
    const last = out[out.length - 1];
    assert.ok(last.endsWith(` / ${D2.v} 자료 기준 · 공시지원금은 직접 입력`), last);
    assert.ok(!out.some(l => /공시 .+ 기준/.test(l)), '공시 ○ 기준이라는 글이 남으면 안 돼요');
    for (let i = 0; i < lines.length - 1; i++) if (i !== 2) assert.equal(out[i], lines[i], i);
    // 고치지 않았으면 그대로(복사본)
    const same = estimateSup(lines, null);
    assert.deepEqual(same, lines);
    assert.notEqual(same, lines, '복사본');
  }
  assert.deepEqual(estimateSup([], { auto: 1, now: 2 }), []);
  assert.deepEqual(estimateSup(null, null), []);
});
