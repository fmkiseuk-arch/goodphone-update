// 상담 계산 파일 시험(노드 내장 `node:test`). 정답은 사본 코드를 직접 돌려 만든 `sales-golden.json`이에요.
// 자료는 모두 지어낸 것이에요(`sales-fixture.json`). 정답 다시 만들기는 `inventory/scripts/sales-oracle/README.md`를 봐요.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as calc from '../sales-calc.js';
import { NOTES } from '../consult-fields.js';

const G = JSON.parse(fs.readFileSync(new URL('./sales-golden.json', import.meta.url), 'utf8'));
const FX = JSON.parse(fs.readFileSync(new URL('./sales-fixture.json', import.meta.url), 'utf8'));
const caseIn = name => FX.cases.find(x => x.name === name);
/* 예시마다 정답 도구와 같은 자료: 관리 값은 예시 adminPatch를 얕게 덮고, drop 통신사는 자료에서 빼요 */
function dataFor(c) {
  const admin = Object.assign({}, FX.admin, c.adminPatch || {});
  const snap = structuredClone(FX.snap);
  for (const k of c.drop || []) delete snap.car[k];
  return { snap, admin };
}
/* 정답 도구가 화면에 넣던 순서 그대로: 새 상태 → 예시 S → 화면 칸 → 앞 모바일 상담 값 */
const MONEY_DOM = new Set(['inetXFee', 'tvXFee']);
function startS(c) {
  const S = Object.assign(calc.newState(), structuredClone(c.S || {}));
  for (const [k, v] of Object.entries(c.dom || {})) S[k] = MONEY_DOM.has(k) ? calc.unum(v) : v;
  S.mob = c.mob || '';
  S.mobFee = c.mobFee || 0;
  return S;
}
const one = name => {
  const c = G.cases.find(x => x.name === name);
  assert.ok(c, `예시 ${name}이 정답에 없어요`);
  return c;
};

/* 정답 파일 자체가 사본을 바르게 돌렸는지 손 계산으로 봐요 */
describe('golden sanity', () => {
  test('m_cash_gongsi: 현금 · 공시면 할부원금 0, 현금가 = 출고가 − 공시 − 추가', () => {
    const { cur, read } = one('m_cash_gongsi');
    assert.equal(cur.P, 0);
    assert.equal(cur.cash, Math.max(0, cur.price - cur.sup - cur.ext));
    assert.ok(cur.sup > 0, '공시가 0이면 이 예시가 아무것도 보지 않아요');
    assert.equal(read.tA, cur.fee + cur.a1Fee + cur.a2Fee + cur.a3Fee + cur.insFee);
  });

  test('m_inst24_gongsi: 월 할부금 = 원리금균등(연 5.9%) 10원 반올림', () => {
    const { cur } = one('m_inst24_gongsi');
    const P = cur.P, i = 0.059 / 12;
    assert.ok(P > 0);
    assert.equal(cur.m, Math.round(P * i / (1 - (1 + i) ** -24) / 10) * 10);
  });

  test('m_cash_sun24: 선약 25%는 10원 아래 버림, 공시는 0', () => {
    const { cur } = one('m_cash_sun24');
    assert.equal(cur.disc, Math.floor(cur.fee * 0.25 / 10) * 10);
    assert.equal(cur.sup, 0);
    assert.equal(cur.dc, '선약24');
  });

  test('boot.ins: 자동 분류 · 같은 이름은 정렬상 첫 줄 · 고친 칸만 덮기', () => {
    const ins = G.boot.ins;
    assert.deepEqual(ins.find(r => r[0] === 'KT'), ['KT', '365 폰케어', '일반', '분실·파손', '전체', '', 599999, 6100]);
    const dup = ins.filter(r => r[0] === 'SK' && r[2] === 'T 올케어플러스 6 일반');
    assert.equal(dup.length, 1);
    assert.equal(dup[0][7], 9900);
    assert.deepEqual(ins.find(r => r[0] === 'LG' && r[2] === '폰교체 패스 프리미엄'),
      ['LG', '폰교체 패스', '폰교체 패스 프리미엄', '분실·파손', '갤럭시', 800000, 1500000, 13200]);
    assert.equal(ins.some(r => r[2] === '중고폰 보상 i'), false, 'hide.보험 줄은 빠져요');
  });

  test('boot.adds: 관리 줄(자료 월요금) + 새 부가는 A_KEY 칸 · 숨김 빼기', () => {
    const adds = G.boot.adds;
    assert.deepEqual(adds.filter(r => r[0] === 'LG'), [
      ['LG', '부가1', '교보문고 eBook', 5500, true],
      ['LG', '부가2', 'V컬러링 음악감상', 4400, true],
      ['LG', '부가1', 'SAM 무제한', 7700, false],
      ['LG', '부가3', '관리만 있는 부가', 2200, false],
      ['LG', '부가3', '유튜브 프리미엄 팩', 13900, false],
    ]);
    assert.ok(adds.some(r => r[0] === 'SK' && r[1] === '부가1' && /우주패스/.test(r[2])));
    assert.ok(adds.some(r => r[0] === 'SK' && r[1] === '부가2' && r[2] === '스마트콜Pick'));
    assert.ok(adds.some(r => r[0] === 'SK' && r[1] === '부가3' && r[2] === 'V 컬러링'));
    assert.equal(adds.some(r => r[2] === 'U+ 모바일tv' || r[2] === 'FLO 앤 데이터'), false);
    assert.deepEqual(adds.filter(r => r[2] === '지니뮤직').map(r => r[3]), [5500], '관리 줄이 아닌 새 부가는 자료의 첫 값');
  });

  test('st_car_keep_dev: 통신사를 바꿔도 같은 단말을 다시 잡아요', () => {
    const { S } = one('st_car_keep_dev');
    assert.equal(S.car, 'LGUPLUS');
    assert.equal(S.devc, 'SM-S931N512');
  });

  test('st_pre_cap: 출고가 넘는 선납 현금은 안 받고 안내', () => {
    const c = one('st_pre_cap');
    assert.ok(c.says[0].startsWith('현금가는 출고가 '), c.says[0]);
    assert.equal(c.says[1], '');
    assert.equal(c.S.pre, 200000);
  });

  test('예시와 도우미가 다 있어요', () => {
    assert.ok(G.cases.length >= 75, `예시 ${G.cases.length}개`);
    assert.equal(new Set(G.cases.map(c => c.name)).size, G.cases.length, '이름이 겹쳐요');
    for (const k of ['splitPlan', 'famOf', 'capOf', 'kindOf', 'insFam_', 'insCov_', 'insKind_', 'insPrice_',
      'cardTxt_', 'cardTiers_', 'cardPm_', 'combPick', 'linesOk', 'inst', 'planMatch', 'benOk', 'badM']) {
      assert.ok(Array.isArray(G.helpers[k]) && G.helpers[k].length >= 8, `도우미 ${k}`);
    }
  });
});

/* 도우미: 정답 파일의 입력마다 사본 함수의 답과 같아야 해요(입력이 배열이면 인자로 펼쳐요) */
describe('helpers', () => {
  for (const [name, list] of Object.entries(G.helpers)) {
    test(name, () => {
      assert.equal(typeof calc[name], 'function', `${name}이 계산 파일에 없어요`);
      for (const [input, want] of list) assert.deepEqual(calc[name](...[].concat(input)), want, JSON.stringify(input));
    });
  }

  test('addDays: 날짜만 세요(해 넘김 · 윤년)', () => {
    assert.equal(calc.addDays('2026-12-16', 185), '2027-06-19');
    assert.equal(calc.addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(calc.addDays('2028-02-28', 1), '2028-02-29');
    assert.equal(calc.addDays('2027-08-28', 185), '2028-02-29');
  });

  test('금액 글 읽기: won · unum · wonSet', () => {
    assert.equal(calc.won(1234.5), '1,235');
    assert.equal(calc.won('x'), '0');
    assert.equal(calc.unum('1,234원'), 1234);
    assert.equal(calc.unum(''), 0);
    assert.equal(calc.wonSet('15만'), 150000);
    assert.equal(calc.wonSet('1.5만원'), 15000);
    assert.equal(calc.wonSet('20,000'), 20000);
    assert.equal(calc.wonSet(''), 0);
  });

  test('글 도우미: ymdS · devNz · hasLines · kidMob · baseOf', () => {
    assert.equal(calc.ymdS('2027-06-19'), '2027년 6월 19일');
    assert.equal(calc.ymdS(''), '');
    assert.equal(calc.devNz('아이폰 16 [Pro]'), 'iphone16pro');
    assert.equal(calc.devNz('갤럭시 워치'), 'galaxywatch');
    assert.equal(calc.hasLines([['SK', 'x', '2회선'], ['SK', 'x', '']]), true);
    assert.equal(calc.hasLines([['SK', 'x', '모바일 월 22,000 미만']]), false);
    assert.equal(calc.kidMob('ZEM플랜 스마트'), true);
    assert.equal(calc.kidMob('ZEM플랜 워치'), false);
    assert.equal(calc.baseOf('베스트 109(T 우주)(청년)'), '베스트 109');
  });

  test('단말 이름: shortPet · modelLabel · devLabel', () => {
    assert.equal(calc.shortPet('갤럭시 S25 256GB 5G (NEW)'), '갤럭시 S25 256G');
    assert.equal(calc.modelLabel({ code: 'SM-S931N', cap: '256GB' }), 'SM-S931N 256GB');
    assert.equal(calc.modelLabel({ code: 'SM-S931N_256G', cap: '256GB' }), 'SM-S931N_256G');
    assert.equal(calc.modelLabel({ code: 'SM-S931N256', cap: '256GB' }), 'SM-S931N256');
    assert.equal(calc.modelLabel({ code: 'SM-S931N', cap: '' }), 'SM-S931N');
    assert.equal(calc.devLabel({ code: 'SM-S931N', name: '갤럭시 S25 256GB', cap: '256GB' }), 'SM-S931N 256GB [갤럭시 S25 256G]');
    assert.equal(calc.devLabel({ code: '아이폰 16', name: '아이폰 16', cap: '' }), '아이폰 16');
  });

  test('사본 목록 몇 개', () => {
    assert.deepEqual(calc.DEF_PLAN, { SKT: 2901, KT: 2578, LGUPLUS: 1097 });
    assert.equal(calc.RATE, 0.059);
    assert.deepEqual(calc.CARS, [['SKT', 'SK'], ['KT', 'KT'], ['LGUPLUS', 'LG']]);
    assert.equal(calc.BADM.test('키즈 39'), false);
    assert.equal(calc.BAD.test('키즈 39'), true);
    assert.equal(calc.insOrd('파손'), 1);
    assert.equal(calc.insOrd('없는 보장'), 9);
  });
});

describe('prepare', () => {
  const c = caseIn('m_cash_gongsi');
  test('순수: 두 번 불러도 같고 받은 값을 고치지 않아요', () => {
    const { snap, admin } = dataFor(c);
    const s0 = structuredClone(snap), a0 = structuredClone(admin);
    const D1 = calc.prepare(snap, admin), D2 = calc.prepare(snap, admin);
    assert.deepEqual(D1, D2);
    assert.deepEqual(snap, s0);
    assert.deepEqual(admin, a0);
    assert.notEqual(D1.car.SKT.cards.pre[0], snap.car.SKT.cards.pre[0], '카드 줄은 새 배열');
  });
  test('관리 값 → 사본 boot 꼴(보험·부가·결합)', () => {
    const { snap, admin } = dataFor(c);
    const D = calc.prepare(snap, admin);
    assert.deepEqual(D.adm.ins, G.boot.ins);
    assert.deepEqual(D.adm.adds, G.boot.adds);
    assert.deepEqual(D.adm.combos, G.boot.combos);
  });
  test('prepare_keeps_snap_head', () => {
    const { snap, admin } = dataFor(c);
    const D = calc.prepare(snap, admin);
    for (const k of ['id', 'v', 'cv', 'notes']) assert.deepEqual(D[k], snap[k], k);
  });
  test('색상: 이름 목록과 그림 붙은 원래 목록', () => {
    const { snap, admin } = dataFor(c);
    const D = calc.prepare(snap, admin);
    assert.deepEqual(D.colorImg, snap.colors);
    for (const [k, v] of Object.entries(snap.colors)) assert.deepEqual(D.adm.colors[k], v.map(x => x[0]));
  });
  test('카드 줄 [5]·[6]은 사본 cardTiers_·cardPm_ 꼴', () => {
    const { snap, admin } = dataFor(c);
    const D = calc.prepare(snap, admin);
    const raw = snap.car.SKT.cards.pre[0], got = D.car.SKT.cards.pre[0];
    assert.deepEqual(got[5], calc.cardTiers_(raw[5][0], raw[5][1]));
    assert.equal(got[6], calc.cardPm_(raw[6], raw[5][1]));
  });
});

describe('newState', () => {
  test('정답 S의 칸 이름을 모두 가져요', () => {
    const have = new Set(Object.keys(calc.newState()));
    for (const g of G.cases) for (const k of Object.keys(g.S)) assert.ok(have.has(k), `${g.name}: ${k}`);
  });
  test('새 상태끼리 공유하지 않아요', () => {
    const a = calc.newState(), b = calc.newState();
    a.chOff.push('x');
    assert.deepEqual(b.chOff, []);
  });
});

/* steps 없는 예시: 사본이 자료를 받은 뒤 하는 일(fillAll의 S 부분)과 같은 자동 값 */
const SETTLE_KEYS = ['plan', 'ins', 'a1', 'a2', 'a3', 'cardIdx', 'cardTier', 'inet', 'tv', 'stb', 'tv2', 'stb2', 'comb', 'wcar', 'devc', 'car', 'mode'];
describe('settle', () => {
  for (const c of FX.cases.filter(x => !x.steps)) {
    test(c.name, () => {
      const { snap, admin } = dataFor(c);
      const D = calc.prepare(snap, admin);
      const S = calc.settle(D, startS(c));
      const want = one(c.name).S;
      for (const k of SETTLE_KEYS) assert.deepEqual(S[k], want[k], k);
    });
  }
  test('empty_car_kt: 빈 통신사로도 멈추지 않아요', () => {
    for (const name of ['empty_car_kt', 'empty_car_kt_wired']) {
      const c = caseIn(name);
      const { snap, admin } = dataFor(c);
      const D = calc.prepare(snap, admin);
      const S = startS(c);
      S.car = 'KT';
      assert.doesNotThrow(() => calc.settle(D, S));
      assert.equal(S.car, 'SKT', '자료에 없는 통신사면 사본처럼 SKT로');
    }
  });
});

describe('findDevices', () => {
  for (const g of G.cases.filter(x => x.find && !caseIn(x.name).steps)) {
    test(g.name, () => {
      const c = caseIn(g.name);
      const { snap, admin } = dataFor(c);
      const D = calc.prepare(snap, admin);
      const S = calc.settle(D, startS(c));
      for (const [q, want] of g.find) assert.deepEqual(calc.findDevices(D, S, q), want, q);
    });
  }
});

/* 모바일·세컨 금액: steps 없는 예시마다 settle → quote가 사본 render0과 같아요 */
describe('quote', () => {
  for (const c of FX.cases.filter(x => !x.steps)) {
    const g = one(c.name);
    if (g.S.mode === 'w') continue;
    test(c.name, () => {
      const { snap, admin } = dataFor(c);
      const D = calc.prepare(snap, admin);
      const S = calc.settle(D, startS(c));
      const Q = calc.quote(D, S);
      if (!g.cur) { assert.equal(Q, null); return; }
      assert.deepEqual(Q.cur, g.cur);
      const { tA, tB, bw, diff, H, cardM } = Q;
      assert.deepEqual({ tA, tB, bw, diff, H, cardM }, g.read);
      for (const k of ['ext', 'cardAmt', 'supOv']) assert.deepEqual(S[k], g.S[k], k);
      assert.deepEqual(calc.estimateText(D, S, Q), g.copy);
    });
  }
  test('empty_car_kt: 자료에 없는 통신사로도 던지지 않고 null', () => {
    const c = caseIn('empty_car_kt');
    const { snap, admin } = dataFor(c);
    const D = calc.prepare(snap, admin);
    const S = startS(c);
    S.car = 'KT';
    assert.equal(calc.quote(D, S), null);
    calc.settle(D, S);
    assert.doesNotThrow(() => calc.quote(D, S));
  });
  test('카드 도우미: cardRow · cardTierNow · cardDiscNow · cardMeta', () => {
    const c = caseIn('m_card_post_tier');
    const { snap, admin } = dataFor(c);
    const D = calc.prepare(snap, admin);
    const S = calc.settle(D, startS(c));
    const r = calc.cardRow(D, S);
    assert.ok(r, 'DC카드 줄');
    const t = calc.cardTierNow(S, r);
    assert.deepEqual(t, r[5][Math.min(S.cardTier, r[5].length - 1)]);
    assert.equal(calc.cardDiscNow(D, S), t[1] + t[2]);
    const m = calc.cardMeta(D, S, r);
    assert.equal(typeof m.url, 'string');
    assert.ok(m.url === '' || m.url.startsWith('https://example.com/'), m.url);
    assert.equal(calc.supKey(S), [S.car, S.devc, S.plan, S.typ].join('|'));
    assert.equal(calc.supOk(S), false);
  });
});

/* ---------- Task 5: 칸 바뀜(apply) · 고르기 목록(choices) · 즐겨찾기 (모바일·세컨) ---------- */
/* 화면이 apply 뒤에 부르는 것(사본 render의 상태 부분). 유선 quoteWired·변경 계획 consult는 Task 7·8이 더해요 */
function renderLike(D, S, today, cs) {
  if (S.mode === 'w') {
    const W = calc.quoteWired(D, S);
    return { Q: W, C: cs ? calc.consultWired(D, S, W, today) : null };
  }
  const Q = calc.quote(D, S);
  return { Q, C: cs ? calc.consult(D, S, Q, today) : null };
}
const T5_IDS = new Set(['csClr', 'sk', 'car', 'typ', 'devq', 'plan', 'benefit', 'ins', 'a1', 'a2', 'a3', 'supX', 'dcT', 'dcM',
  'pay', 'mons', 'ext', 'extOn', 'pre', 'cardAmt', 'card', 'cardSel', 'cardTier']);
const APPLY_KEYS = ['car', 'wcar', 'typ', 'devc', 'plan', 'planAuto', 'dc', 'pay', 'mon', 'mons', 'pre', 'ext', 'extAuto', 'extOff',
  'extMan', 'card', 'cardIdx', 'cardTier', 'cardAmt', 'cardAuto', 'ins', 'insAuto', 'a1', 'a2', 'a3', 'addAuto', 'supOv', 'supK', 'mode'];
/* 사본처럼: 자료를 받고(settle) 한 번 그린 뒤 걸음마다 처리기 → 다시 그리기 */
function play(c) {
  const g = one(c.name);
  const { snap, admin } = dataFor(c);
  const D = calc.prepare(snap, admin);
  const S = calc.settle(D, startS(c));
  let { Q, C } = renderLike(D, S, g.today, c.cs);
  const says = [];
  for (const [id, v] of c.steps || []) {
    const r = calc.apply(D, S, id, v);
    assert.equal(r.S, S, 'apply는 받은 S를 고쳐 돌려줘요');
    says.push(r.say);
    ({ Q, C } = renderLike(D, S, g.today, c.cs));
  }
  return { D, S, Q, C, says, g };
}
/* 변경 계획 무리(Task 7) */
const T7_IDS = new Set(['csComb', 'csLines', 'csCombC', 'csCombAmt', 'chPlan', 'chBen', 'chPlan2', 'chBen2', 'chPlanD', 'chPlanD2', 'chOff', 'chOffD']);
/* 유선 무리(Task 8) */
const T8_IDS = new Set(['wcar', 'inet', 'tv', 'stb', 'tv2', 'stb2', 'comb', 'combC', 'onestop', 'chInet', 'chTv', 'chTv2', 'chComb', 'chCombC',
  'chWx', 'chWxFee', 'chWdI', 'chWdT', 'chWdT2', 'chWdX', 'chWdC']);
const STEP_IDS = new Set([...T5_IDS, ...T7_IDS, ...T8_IDS]);
const t5Cases = FX.cases.filter(c => (c.steps || []).length && c.steps.every(([id]) => STEP_IDS.has(id)));

describe('apply', () => {
  for (const c of t5Cases) {
    test(c.name, () => {
      const { S, Q, says, g } = play(c);
      for (const k of APPLY_KEYS) assert.deepEqual(S[k], g.S[k], k);
      assert.deepEqual(says, g.says);
      if (!g.cur) assert.equal(Q, null);
      else assert.deepEqual(Q.cur, g.cur);
    });
  }
  test('Task 5 걸음 예시가 다 있어요', () => {
    const names = t5Cases.map(c => c.name);
    for (const n of ['m_sup_override_other_dev', 'st_new_consult', 'st_clear_mob', 'st_car_keep_dev', 'st_plan_only', 'st_typ_after_ext', 'st_dc_sun_reset', 'st_cardsel_tier', 'st_devq_fuzzy', 'st_pre_cap', 'st_card', 'st_mode', 'empty_car_kt'])
      assert.ok(names.includes(n), n);
  });
  for (const name of ['st_new_consult', 'st_clear_mob']) test(`csClr: 사본 비우기 뒤 S 칸 전부 (${name})`, () => {
    const { S, g } = play(caseIn(name));
    for (const k of Object.keys(g.S)) assert.deepEqual(S[k], g.S[k], k);
  });
  test('csClr: 사본 PER_SALE 화면 칸도 비워요(돈 칸은 0)', () => {
    const { S } = play(caseIn('st_clear_mob'));
    for (const k of ['color', 'pbenefit', 'chg', 'wx', 'inetX', 'tvX', 'wcarX', 'combX']) assert.equal(S[k], '', k);
    for (const k of ['inetXFee', 'tvXFee']) assert.equal(S[k], 0, k);
  });
  test('모르는 칸은 S를 그대로 두고 안내 글도 없어요', () => {
    const { D, S } = play(caseIn('m_cash_gongsi'));
    const before = structuredClone(S);
    const r = calc.apply(D, S, 'zzz', '1');
    assert.deepEqual(S, before);
    assert.equal(r.S, S);
    assert.equal(r.say, '');
  });
  test('pre: 출고가를 넘으면 S를 바꾸지 않아요', () => {
    const { D, S } = play(caseIn('m_cash_gongsi'));
    const before = structuredClone(S);
    const r = calc.apply(D, S, 'pre', '99,999,999');
    assert.deepEqual(S, before);
    assert.match(r.say, /^현금가는 출고가 [\d,]+원까지예요$/);
  });
  // 사장님 기본 검사: 금액 칸은 출고가를 넘을 수 없어요(오타 막기). 공시지원금은 출고가보다 큰 단말이 있어 막지 않아요.
  for (const [id, name] of [['ext', '추가지원금은'], ['cardAmt', '카드가는']]) {
    test(`${id}_cap: 출고가를 넘으면 S를 바꾸지 않고 안내, 딱 출고가는 받아요`, () => {
      const { D, S } = play(caseIn('m_cash_gongsi'));
      const before = structuredClone(S);
      const price = calc.quote(D, S).cur.price;
      const r = calc.apply(D, S, id, String(price + 1));
      assert.deepEqual(S, before);
      assert.equal(r.say, `${name} 출고가 ${calc.won(price)}원까지예요`);
      const ok = calc.apply(D, S, id, String(price));
      assert.equal(ok.say, '');
      assert.equal(ok.S[id], price);
    });
  }
  test('cash_floor10: 현금은 10원 아래를 버려요(사장님 기본 검사), 할부면 나머지가 할부원금으로', () => {
    const { D, S } = play(caseIn('m_cash_gongsi'));
    const c = calc.quote(D, calc.apply(D, S, 'ext', '123,457').S).cur;
    assert.equal(c.pay, '현금');
    assert.equal(c.cash % 10, 0, `현금 ${c.cash}`);
    const left = Math.max(0, c.price - c.sup - c.ext) - c.cardAmt - c.cash;
    assert.ok(left > 0 && left <= 9, `버린 돈 ${left}원(시험 값은 1원 단위가 생겨야 해요)`);
    let S2 = calc.apply(D, S, 'pay', '할부').S;
    S2 = calc.apply(D, S2, 'pre', '55,555').S;
    const q = calc.quote(D, S2);
    assert.equal(q.cur.cash, 55550);
    assert.equal(Math.max(0, q.cur.price - q.cur.sup - q.cur.ext) - q.cur.cardAmt - q.cur.cash, q.cur.P, '할부원금이 나머지를 가져요');
    for (const x of [q.A, q.B]) assert.equal(x.cash % 10, 0, '비교 줄도 10원 단위');
  });
  test('capOf: 출고가를 넘으면 안 받는 칸', () => {
    assert.deepEqual([...calc.CAPPED].sort(), ['cardAmt', 'ext', 'pre']);
  });
  // 전체 점검 CALC-3: 공시지원금 + 추가지원금이 출고가를 넘는 숫자가 견적 문구 · 종이 · 접수로 나가지 않게요.
  test('ext_over_rest: 손으로 넣은 추가지원금은 출고가 − 공시지원금까지만 들어가요(친 값은 그대로 남아요)', () => {
    const { D, S } = play(caseIn('m_cash_gongsi'));
    const price = calc.quote(D, S).cur.price;
    assert.equal(calc.apply(D, S, 'ext', String(price)).say, '');
    const Q = calc.quote(D, S);
    const cur = Q.cur;
    assert.ok(cur.sup > 0 && cur.sup < price, '공시가 있어야 이 시험이 뭔가를 봐요');
    assert.equal(cur.ext, price - cur.sup);
    assert.ok(cur.sup + cur.ext <= cur.price);
    assert.equal(cur.cash, 0);
    assert.equal(S.ext, price, '친 값');
    assert.equal(calc.estimateText(D, S, Q)[2],
      `출고가 ${calc.won(price)}원 / 공시지원금 ${calc.won(cur.sup)}원 / 추가지원금 ${calc.won(cur.ext)}원`);
    calc.apply(D, S, 'dcT', '선');
    assert.equal(calc.quote(D, S).cur.ext, price, '선택약정이면 공시를 빼지 않아 친 값이 다 들어가요');
    // 나머지보다 작은 값은 그대로예요.
    calc.apply(D, S, 'dcT', '공시');
    calc.apply(D, S, 'ext', '123,000');
    assert.equal(calc.quote(D, S).cur.ext, 123000);
  });
  // 전체 점검 CALC-5: 아홉 자리 금액은 서버가 받지 않아 접수 끝에서 막혀요. 칸에서부터 받지 않아요.
  // 2차 점검 MFLOWSALE-6: 받지 않을 때는 말없이 넘기지 않고 '8자리까지'라고 알려요(붙여 넣은 아홉 자리가 칸에만 남지 않게).
  test('supX_digits: 여덟 자리를 넘는 공시지원금은 받지 않고 앞 값 그대로, 까닭을 알려요', () => {
    const { D, S } = play(caseIn('m_cash_gongsi'));
    const cur0 = structuredClone(calc.quote(D, S).cur);
    const r = calc.apply(D, S, 'supX', '999999999');
    assert.equal(r.say, '공시지원금은 8자리까지예요');
    assert.equal(S.supOv, null);
    assert.deepEqual(calc.quote(D, S).cur, cur0);
    assert.equal(calc.apply(D, S, 'supX', '123456789').say, '공시지원금은 8자리까지예요');
    assert.equal(S.supOv, null);
    assert.equal(calc.apply(D, S, 'supX', '420,000').say, '');
    assert.equal(calc.apply(D, S, 'supX', '4,200,000,000').say, '공시지원금은 8자리까지예요');
    assert.equal(S.supOv, 420000);
    assert.equal(calc.quote(D, S).cur.sup, 420000);
    calc.apply(D, S, 'supX', '99,999,999');
    assert.equal(S.supOv, 99999999, '여덟 자리는 받아요(출고가보다 큰 공시가 있는 단말이 있어 막지 않아요)');
  });
  // 전체 점검 2차 CONSULT-5: 추가지원금 칸을 지우면 0원으로 굳지 않고 바로 자동 값으로 돌아가요(0원은 [추가지원금]을 끄면 돼요).
  test('ext_clear_auto: 추가지원금 칸을 비우면 자동 값으로 돌아가요', () => {
    const { D, S, g } = play(caseIn('m_cash_gongsi'));
    const auto = calc.quote(D, S).cur.ext;
    assert.ok(auto > 0, '자동 추가지원금이 있어야 이 시험이 뭔가를 봐요');
    calc.apply(D, S, 'ext', '50000');
    assert.equal(calc.quote(D, S).cur.ext, 50000);
    assert.equal(S.extMan, true);
    assert.equal(calc.apply(D, S, 'ext', '').say, '');
    const Q = calc.quote(D, S);
    assert.equal(S.extMan, false);
    assert.equal(S.extOff, false);
    assert.equal(S.ext, auto);
    assert.equal(Q.cur.ext, auto);
    assert.equal(calc.form(D, S, Q, g.today).value.ext, calc.won(auto));
    // 손으로 넣은 값은 유형을 바꿔도 그대로예요(st_typ_after_ext와 같은 약속).
    calc.apply(D, S, 'ext', '70000');
    calc.apply(D, S, 'typ', 'chg');
    assert.equal(calc.quote(D, S).cur.ext, 70000);
  });
  // 설치 전 점검 PCCONSULT-12: 돈 칸에 '20만'을 치면 말없이 20원이 됐어요(관리자 설정의 추가지원금 기본값은 '20만'을 읽어요).
  test('man_won: 상담 돈 칸은 20만 · 12.5만처럼 숫자와 만만 적은 글을 그 금액으로 읽어요', () => {
    const { snap, admin } = dataFor({});
    const D = calc.prepare(snap, admin);
    const start = (...steps) => {
      const S = calc.settle(D, calc.newState());
      for (const [id, v] of [['devq', 'SM-S931N'], ...steps]) calc.apply(D, S, id, v);
      return S;
    };
    // [칸, 상태 이름, 앞 걸음]
    const F = {
      ext: ['ext', []],
      pre: ['pre', [['pay', '할부']]],
      cardAmt: ['cardAmt', [['card', '제휴카드']]],
      supX: ['supOv', []],
      csCombAmt: ['csCombMan', []],
      // 셋째 점검 MONEYDIFF-1: 유선의 돈 칸 셋도 같아요('3만'이 3원이 됐어요).
      inetXFee: ['inetXFee', []],
      tvXFee: ['tvXFee', []],
      chWxFee: ['chWxFee', []],
    };
    const read = (id, v) => {
      const S = start(...F[id][1]);
      const { say } = calc.apply(D, S, id, v);
      return [S[F[id][0]], say, S];
    };
    for (const id of Object.keys(F)) {
      for (const [v, won] of [['20만', 200000], ['12.5만', 125000], ['1만', 10000], ['20만원', 200000], [' 20 만', 200000]]) {
        assert.deepEqual(read(id, v).slice(0, 2), [won, ''], `${id} ${v}`);
      }
      // 한글을 치는 중간 글과 그 밖의 글은 지금까지처럼 숫자만 읽고, 안내로 막지 않아요(막으면 '만'을 칠 수 없어요).
      for (const [v, won] of [['20', 20], ['20ㅁ', 20], ['20마', 20], ['12.5마', 125], ['200,000', 200000], ['200,000원', 200000], ['30만5천', 305], ['만', 0]]) {
        if (id === 'supX' && v === '만') continue; // 숫자가 없는 공시지원금 글은 빈칸과 같아요(자동 값)
        assert.deepEqual(read(id, v).slice(0, 2), [won, ''], `${id} ${v}`);
      }
    }
    assert.equal(calc.quote(D, read('pre', '20만')[2]).cur.cash, 200000, '할부 선납에 그대로 들어가요');
    // 빈칸은 그대로 자동 값이에요.
    assert.deepEqual([read('ext', '')[2].extAuto, read('ext', '')[2].extMan], [true, false]);
    assert.equal(read('supX', '')[0], null);
    // 출고가 · 여덟 자리 끝은 바꾼 금액으로 봐요: 넘으면 앞 값 그대로, 까닭을 알려요.
    const price = calc.won(calc.quote(D, start()).cur.price);
    for (const [id, what] of [['ext', '추가지원금은'], ['pre', '현금가는'], ['cardAmt', '카드가는']]) {
      const S = start(...F[id][1], [id, '50,000']);
      assert.equal(calc.apply(D, S, id, '999만').say, `${what} 출고가 ${price}원까지예요`);
      assert.equal(S[id], 50000, id);
    }
    const S = start(['supX', '50만']);
    assert.equal(calc.apply(D, S, 'supX', '99999만').say, '공시지원금은 8자리까지예요');
    assert.equal(S.supOv, 500000);
    // 터무니없이 긴 숫자에 '만'을 붙여도 앞 숫자 몇 개만 남아 작은 금액이 되지 않아요.
    assert.equal(calc.apply(D, S, 'ext', `${'9'.repeat(24)}만`).say, `추가지원금은 출고가 ${price}원까지예요`);
  });
  // 전체 점검 2차 CONSULT-8: 연도가 다섯·여섯 자리인 날짜는 종이가 못 읽어 기본 날짜로 찍혀요. 칸에서부터 받지 않아요.
  test('date_shape: 변경일 · 해지일은 빈 글이나 YYYY-MM-DD만 받고, 아니면 앞 값 그대로예요', () => {
    const { D, S } = play(caseIn('cs_plan1'));
    assert.equal(S.chPlanD, '2027-07-01');
    for (const bad of ['20270-07-01', '202707-01-05', '2027-7-1', '내일']) {
      assert.equal(calc.apply(D, S, 'chPlanD', bad).say, '', bad);
      assert.equal(S.chPlanD, '2027-07-01', bad);
    }
    calc.apply(D, S, 'chPlanD', '2027-08-15');
    assert.equal(S.chPlanD, '2027-08-15');
    calc.apply(D, S, 'chPlanD', '');
    assert.equal(S.chPlanD, '', '비우면 기본 날짜로 돌아가요');
    calc.apply(D, S, 'chPlanD2', '20271-01-05');
    assert.equal(S.chPlanD2, '');
    calc.apply(D, S, 'chPlanD2', '2027-12-01');
    assert.equal(S.chPlanD2, '2027-12-01');
    calc.apply(D, S, 'chOffD', ['ins', '20270-03-20']);
    assert.equal((S.chOffD || {}).ins, undefined);
    calc.apply(D, S, 'chOffD', ['ins', '2027-03-20']);
    calc.apply(D, S, 'chOffD', ['ins', '202703-20-01']);
    assert.equal(S.chOffD.ins, '2027-03-20');
    calc.apply(D, S, 'chOffD', ['ins', '']);
    assert.equal(S.chOffD.ins, '');
    for (const id of ['chWdI', 'chWdT', 'chWdT2', 'chWdX', 'chWdC']) {
      calc.apply(D, S, id, '2028-01-05');
      calc.apply(D, S, id, '20280-01-05');
      assert.equal(S[id], '2028-01-05', id);
      calc.apply(D, S, id, '');
      assert.equal(S[id], '', id);
    }
  });
  // 전체 점검 2차 CALC-9: 자동 카드가가 10원 아래를 버리기 전 선납을 빼면 할부원금 1~9원(월 할부금 0원)이 남아요.
  test('pre_floor_card: 제휴카드 자동 카드가는 10원 아래를 버린 선납을 빼요', () => {
    const { D, S } = play(caseIn('m_cash_gongsi'));
    calc.apply(D, S, 'pay', '할부');
    calc.apply(D, S, 'card', '제휴카드');
    calc.apply(D, S, 'pre', '55,555');
    const c = calc.quote(D, S).cur;
    assert.equal(c.pay, '할부24');
    assert.equal(c.cash, 55550);
    assert.equal(c.cardAmt, 449450);
    assert.equal(c.P, 0);
    assert.equal(c.price - c.sup - c.ext, c.cash + c.cardAmt, '선납 + 카드가 = 남은 기기값');
  });
  // 전체 점검 2차 CALC-10: 할부 선납이 남은 금액보다 크면 칸(친 값)과 내역(들어간 값)이 달라요. 받되 알려요.
  test('pre_over_rest: 할부 선납이 남은 금액보다 크면 받고 알려요(친 값은 그대로)', () => {
    const { D, S } = play(caseIn('st_pre_cap'));
    const r = calc.apply(D, S, 'pre', '1,000,000');
    assert.match(r.say, /^선납은 남은 금액 [\d,]+원까지만 들어가요$/);
    assert.equal(S.pre, 1000000);
    const Q = calc.quote(D, S);
    assert.equal(Q.cur.cash, Q.sel.base - Q.sel.card);
    assert.equal(r.say, `선납은 남은 금액 ${calc.won(Q.cur.cash)}원까지만 들어가요`);
    assert.equal(calc.preSay(D, S, Q), r.say, '화면이 그릴 때마다 다시 보는 글도 같아요');
    // 선택약정으로 바꿔 남은 금액이 커지면 친 값이 다 들어가고 안내도 없어요.
    calc.apply(D, S, 'dcT', '선');
    const Q2 = calc.quote(D, S);
    assert.equal(Q2.cur.cash, 1000000);
    assert.equal(calc.preSay(D, S, Q2), '');
    calc.apply(D, S, 'dcT', '공시');
    assert.equal(calc.apply(D, S, 'pre', '200,000').say, '');
    assert.equal(calc.preSay(D, S, calc.quote(D, S)), '');
    // 현금 결제면 선납 칸을 쓰지 않아 안내가 없어요. 견적이 없어도 던지지 않아요.
    calc.apply(D, S, 'pre', '1,000,000');
    calc.apply(D, S, 'pay', '현금');
    assert.equal(calc.preSay(D, S, calc.quote(D, S)), '');
    assert.equal(calc.preSay(D, S, null), '');
  });
});

/* 고르기 목록: 사본이 숨기는 칸·빈 칸 안내(값 '' 하나뿐)는 [] */
const CH5 = ['car', 'typ', 'plan', 'benefit', 'ins', 'a1', 'a2', 'a3', 'card', 'cardSel', 'cardTier', 'pay', 'mons'];
function want5(g, k) {
  const S = g.S, m = S.mode, ms = m === 'm' || m === 's', mw = m === 'm' || m === 'w';
  const hidden = { car: !ms, typ: m === 'x', plan: !ms, benefit: m !== 'm', ins: !ms, a1: !ms, a2: !ms, a3: !ms, card: !mw,
    cardSel: !mw || S.card === '없음', cardTier: !mw || S.card === '없음', pay: !ms, mons: !ms || S.pay !== '할부' }[k];
  if (hidden) return [];
  const o = g.opts[k];
  if (['plan', 'benefit', 'cardSel'].includes(k) && o.length === 1 && o[0][0] === '') return [];
  return o;
}
describe('choices', () => {
  for (const c of FX.cases.filter(x => !(x.steps || []).length || t5Cases.includes(x))) {
    const g = one(c.name);
    if (g.S.mode === 'w') continue;
    test(c.name, () => {
      const { D, S } = play(c);
      const ch = calc.choices(D, S);
      for (const k of CH5) assert.deepEqual(ch[k], want5(g, k), k);
    });
  }
});

describe('즐겨찾기', () => {
  for (const c of FX.cases.filter(x => x.fav && one(x.name).S.mode !== 'w')) test(`${c.name}: 꺼내기 · 기본 이름 · 새 상담에 불러오기`, () => {
    const { D, S, g } = play(c);
    const o = calc.favPick(S);
    assert.deepEqual(o, g.fav.o);
    assert.equal(calc.prodLabel(D, S), g.fav.label);
    const S2 = calc.newState();
    assert.equal(calc.favApply(D, S2, structuredClone(o)), S2);
    renderLike(D, S2, g.today, c.cs);
    for (const k of new Set([...Object.keys(o), ...APPLY_KEYS, 'combAuto'])) assert.deepEqual(S2[k], g.fav.S[k], k);
  });
  test('모바일 즐겨찾기 예시가 다 있어요', () => {
    for (const n of ['fav_mobile', 'fav_lg_noadds']) assert.ok(FX.cases.some(c => c.name === n && c.fav), n);
  });
});

/* ---------- Task 6: 통신사 3곳 비교 ---------- */
/* 정답(사본)에 없는 칸은 빼고 비교해요: own(Task 6) · PA·PB·cashA·cashB(화면 U2 기기값 칸, 아래 따로 시험) */
const noOwn = rows => rows.map(({ own, PA, PB, cashA, cashB, ...r }) => r);
describe('compare3', () => {
  for (const c of FX.cases.filter(x => !(x.steps || []).length || t5Cases.includes(x))) {
    const g = one(c.name);
    if (g.S.mode !== 'm' || g.S.typ === 'chg') continue;
    test(c.name, () => {
      const { D, S, Q } = play(c);
      const before = structuredClone(S);
      const rows = calc.compare3(D, S, Q);
      assert.deepEqual(S, before, 'S를 고치지 않아요');
      if (!g.cmp) { assert.deepEqual(rows, []); return; }
      assert.deepEqual(noOwn(rows), g.cmp);
      for (const r of rows) if (!r.none) assert.equal(r.own, r.car === S.car, r.car);
    });
  }
  test('모바일이 아니거나 금액이 없으면 []', () => {
    const { D, S, Q } = play(caseIn('s_tablet'));
    assert.deepEqual(calc.compare3(D, S, Q), []);
    const e = play(caseIn('empty_car_kt'));
    assert.deepEqual(calc.compare3(e.D, e.S, e.Q), []);
  });
  test('3사 비교 기기값 칸(화면 U2): 지금 통신사 줄은 위쪽 계산 그대로, 다른 줄도 넷 다 숫자', () => {
    for (const [name, paid] of [['m_cash_gongsi', 'cashA'], ['m_inst24_gongsi', 'PA']]) {
      const { D, S, Q } = play(caseIn(name));
      const rows = calc.compare3(D, S, Q);
      const own = rows.find(r => r.own);
      assert.equal(own.PA, Q.A.P, `${name} PA`);
      assert.equal(own.PB, Q.B.P, `${name} PB`);
      assert.equal(own.cashA, Q.A.cash, `${name} cashA`);
      assert.equal(own.cashB, Q.B.cash, `${name} cashB`);
      assert.ok(own[paid] > 0, `${name}: ${paid}가 0이면 이 예시가 뭔가를 못 봐요`);
      const other = rows.filter(r => !r.none && !r.own);
      assert.ok(other.length >= 1, name);
      for (const r of other) for (const k of ['PA', 'PB', 'cashA', 'cashB']) assert.ok(Number.isFinite(r[k]), `${name} ${r.car} ${k}`);
      for (const r of rows.filter(x => x.none)) assert.equal(r.PA, undefined, '없는 기종 줄은 칸이 없어요');
    }
  });
  test('일부러 다른 것 1: 기변이면 다른 통신사 줄은 번호이동 요금제·공시', () => {
    const c = caseIn('m_type_chg');
    const { D, S, Q, g } = play(c);
    assert.equal(S.typ, 'chg');
    const before = structuredClone(S);
    const rows = calc.compare3(D, S, Q);
    assert.deepEqual(S, before);
    const own = rows.filter(r => r.own), other = rows.filter(r => !r.own && !r.none);
    assert.deepEqual(noOwn(own), g.cmp.filter(r => r.car === S.car), '지금 통신사 줄은 사본 그대로');
    const want = calc.compare3(D, Object.assign({}, S, { typ: 'mnp' }), Q).filter(r => !r.own);
    assert.deepEqual(other, want);
    assert.ok(other.length >= 1);
    for (const r of other) {
      const K = D.car[r.car], d = K.list.find(x => x.code === r.dev);
      const qi = calc.closestPlan(D, S, K, Q.pl[2], d, r.car, 'mnp');
      assert.equal(r.plan, K.plans[qi][0], r.car);
      assert.equal(r.sup, calc.sup(d, qi, 'mnp') || 0, r.car);
    }
    assert.notDeepEqual(noOwn(other), g.cmp.filter(r => r.car !== S.car), '사본(기변 그대로)과 달라야 이 예시가 뭔가를 봐요');
  });
});
describe('plan3', () => {
  test('m_cmp_tie의 KT 줄을 누르면 KT · 그 요금제 · KT 기본 보험', () => {
    const { D, S, Q } = play(caseIn('m_cmp_tie'));
    const insSk = S.ins;
    calc.apply(D, S, 'ins', insSk);
    assert.equal(S.insAuto, false, '손님이 보험을 고른 뒤에 눌러도');
    const row = calc.compare3(D, S, Q).find(r => r.car === 'KT');
    assert.equal(calc.plan3(D, S, row), S);
    assert.equal(S.car, 'KT');
    assert.equal(S.wcar, 'KT');
    assert.equal(S.devc, row.dev);
    assert.equal(S.plan, row.plan);
    assert.equal(S.planAuto, false);
    const kins = calc.insDefault(D, S, calc.insList(D, S));
    assert.ok(kins, 'KT 기본 보험이 있어야 이 시험이 뭔가를 봐요');
    assert.equal(S.ins, kins);
    assert.notEqual(S.ins, insSk);
  });
  // 전체 점검 CONSULT-3: 다른 통신사 줄은 번호이동으로 계산한 줄이라, 기기변경 상담에서 누르면 유형도 번호이동이 돼요.
  test('m_type_chg(기기변경)의 KT 줄을 누르면 번호이동 · 금액이 누른 줄과 같아요', () => {
    const { D, S, Q } = play(caseIn('m_type_chg'));
    assert.equal(S.typ, 'chg');
    const row = calc.compare3(D, S, Q).find(r => r.car === 'KT');
    assert.ok(row && row.sup > 0, 'KT 줄이 있어야 이 시험이 뭔가를 봐요');
    calc.plan3(D, S, row);
    assert.equal(S.car, 'KT');
    assert.equal(S.typ, 'mnp');
    const q = calc.quote(D, S);
    assert.equal(q.A.s, row.sup);
    assert.equal(q.A.m + q.A.f, row.mA);
    assert.equal(q.B.m + q.B.f, row.mB);
  });
  test('번호이동 · 신규 상담은 다른 통신사 줄을 눌러도 유형이 그대로예요', () => {
    for (const typ of ['mnp', 'new']) {
      const { D, S, Q } = play({ ...caseIn('m_cmp_tie'), S: { ...caseIn('m_cmp_tie').S, typ } });
      const row = calc.compare3(D, S, Q).find(r => r.car === 'KT');
      calc.plan3(D, S, row);
      assert.deepEqual([S.car, S.typ], ['KT', typ]);
    }
  });
  test('지금 통신사 줄을 누르면 아무것도 바뀌지 않아요(손으로 고른 보험 · 부가가 기본값으로 돌아가지 않게)', () => {
    const { D, S } = play(caseIn('m_type_chg'));
    calc.apply(D, S, 'ins', '');
    calc.apply(D, S, 'a1', 'T 우주패스 mini');
    const Q = calc.quote(D, S);
    const own = calc.compare3(D, S, Q).find(r => r.own);
    assert.ok(own && own.car === S.car);
    const before = structuredClone(S);
    assert.equal(calc.plan3(D, S, own), S);
    assert.deepEqual(S, before);
  });
});

/* ---------- Task 7: 요금 변경 계획(모바일) ---------- */
const CS_KEYS = ['csComb', 'csLines', 'csCombC', 'csCombMan', 'chPlan', 'chBen', 'chPlan2', 'chBen2', 'chPlanD', 'chPlanD2', 'chOff', 'chOffD'];
const CH7 = ['csComb', 'csLines', 'csCombC', 'chPlan', 'chBen', 'chPlan2', 'chBen2'];
/* 사본이 숨기는 칸(2차 줄은 1차를 고를 때만, 회선 칸은 회선 조건이 있는 결합만)과 혜택 '-' 자리는 [] */
function want7(D, g, k) {
  const S = g.S, o = g.opts[k];
  if ((k === 'chPlan2' || k === 'chBen2') && !S.chPlan) return [];
  if ((k === 'chBen' || k === 'chBen2') && o.length === 1 && o[0][0] === '') return [];
  if (k === 'csLines') {
    const R0 = D.adm.combos.filter(x => x[0] === calc.CAR_GRP[S.car] && x[1] === S.csComb);
    if (!calc.hasLines(R0)) return [];
  }
  if (k === 'chPlan' || k === 'chPlan2') {
    assert.deepEqual(o.slice(1), g.opts.plan, '사본은 요금제 칸 항목을 그대로 붙여요');
    return [o[0], ...want5(g, 'plan')];
  }
  return o;
}
const csCases = FX.cases.filter(c => c.cs && (!(c.steps || []).length || t5Cases.includes(c)) && one(c.name).S.mode !== 'w');
/* 일부러 다른 것 3(사장님 2026-12-19): 요금제 변경일 기본 = 개통일 + 요금제 유지일 + 1 (종이 안내장 D+186과 같게).
 * 사본은 + 유지일이라, 변경일을 안 고른 예시만 그 날짜를 하루 뒤로 밀어 견줘요 */
function plan186(g) {
  if (g.S.chPlanD || !g.cs || !g.cs.dates) return g.cs;
  const pd = 185, from = calc.addDays(g.today, pd), to = calc.addDays(g.today, pd + 1);
  const yy = d => d.slice(2).replace(/-/g, '.');
  return {
    ...g.cs,
    head: g.cs.head.map(h => h.startsWith(yy(from) + ' ') ? yy(to) + h.slice(8) : h),
    dates: g.cs.dates.map(([k, v]) => [k === calc.ymdS(from) ? calc.ymdS(to) : k, v]),
  };
}
describe('consult', () => {
  for (const c of csCases) {
    test(c.name, () => {
      const { D, S, C, g } = play(c);
      if (g.cs.tot === null && !g.cs.rows.length) assert.equal(C, null);
      else {
        const { head, rows, tot, dates } = C;
        assert.deepEqual({ head, rows, tot, dates }, plan186(g));
        assert.ok(Array.isArray(C.warn));
      }
      for (const k of CS_KEYS) assert.deepEqual(S[k], g.S[k], k);
      const ch = calc.choices(D, S);
      for (const k of CH7) assert.deepEqual(ch[k], want7(D, g, k), k);
    });
  }
  test('변경 계획 예시가 다 있어요', () => {
    const names = csCases.map(c => c.name);
    for (const n of ['cs_plan1', 'cs_plan2', 'cs_plan2_before_1', 'cs_off', 'cs_sun_plan', 'cs_month_end', 'cs_leap', 'cs_comb_gone', 'm_comb_amt_lines', 'm_comb_manual', 'st_new_consult', 'cs_plan_gone', 'cs_plan_reset_ben'])
      assert.ok(names.includes(n), n);
  });
  test('cs_comb_gone: 관리 값에서 사라진 결합은 비워요', () => {
    assert.equal(play(caseIn('cs_comb_gone')).S.csComb, '');
  });
  test('해지일 묶음이 없으면 상담 계산 때 빈 묶음으로 채워요', () => {
    const c = caseIn('cs_off'), g = one(c.name);
    const { snap, admin } = dataFor(c);
    const D = calc.prepare(snap, admin);
    const S = calc.settle(D, startS(c));
    delete S.chOffD;
    renderLike(D, S, g.today, true);
    assert.deepEqual(S.chOffD, {});
  });
  test('cs_plan2_before_1: 2차가 1차보다 빠르면 알림', () => {
    assert.ok(play(caseIn('cs_plan2_before_1')).C.warn.includes('2차 변경일이 1차 변경일보다 빠르거나 같아요'));
    assert.ok(!play(caseIn('cs_plan2')).C.warn.includes('2차 변경일이 1차 변경일보다 빠르거나 같아요'));
  });
  // 전체 점검 2차 CONSULT-10: 1차 변경일을 고르지 않으면 기본 날짜(D+186)가 1차 날짜예요. 2차는 그 날짜와 견줘요.
  test('plan2_before_default: 1차 변경일이 기본 날짜여도 2차가 그보다 빠르거나 같으면 알림(칸 아래 글도)', () => {
    const W2 = '2차 변경일이 1차 변경일보다 빠르거나 같아요';
    const { D, S, g } = play(caseIn('cs_plan2'));
    calc.apply(D, S, 'chPlanD', '');
    for (const [n, want] of [[156, true], [186, true], [187, false]]) {
      calc.apply(D, S, 'chPlanD2', calc.addDays(g.today, n));
      const Q = calc.quote(D, S), C = calc.consult(D, S, Q, g.today);
      assert.equal(C.warn.includes(W2), want, `D+${n} ${JSON.stringify(C.warn)}`);
      assert.equal(calc.form(D, S, Q, g.today).note.chPlanNote2, want ? W2 : '', `D+${n}`);
    }
  });
  // 전체 점검 2차 CONSULT-9 · CALC-6: 해지를 체크한 부가 · 보험을 지우거나 바꾸면 그 체크와 해지일도 같이 지워요.
  test('off_gone: 해지 체크한 보험을 미가입으로 바꾸면 해지 칸 · 날짜 줄 · 체크가 없어지고, 다시 넣어도 체크가 돌아오지 않아요', () => {
    const { D, S, g } = play(caseIn('m_cash_gongsi'));
    const ins = S.ins;
    assert.ok(ins, '보험이 있어야 이 시험이 뭔가를 봐요');
    calc.apply(D, S, 'chOff', ['ins', true]);
    calc.apply(D, S, 'chOffD', ['ins', calc.addDays(g.today, 120)]);
    assert.equal(calc.consult(D, S, calc.quote(D, S), g.today).head.length, 2);
    assert.ok(calc.consult(D, S, calc.quote(D, S), g.today).head[1].endsWith(' 보험 해지'));
    calc.apply(D, S, 'ins', '');
    let Q = calc.quote(D, S), C = calc.consult(D, S, Q, g.today);
    assert.deepEqual(C.head, ['개통 시', '변경 후']);
    assert.deepEqual(C.dates, []);
    assert.deepEqual(S.chOff, []);
    assert.deepEqual(S.chOffD, {});
    calc.apply(D, S, 'ins', ins);
    Q = calc.quote(D, S);
    C = calc.consult(D, S, Q, g.today);
    assert.deepEqual(S.chOff, []);
    assert.deepEqual(C.head, ['개통 시', '변경 후']);
    const row = C.rows.find(r => r[0] === '보험');
    assert.deepEqual(row[1], [Q.cur.insFee, Q.cur.insFee]);
    assert.deepEqual(calc.form(D, S, Q, g.today).chAdd.find(r => r[0] === 'ins').slice(4, 5), [false]);
  });
  test('off_gone: 해지 체크한 부가1을 비우면 해지 칸이 없어지고, 다른 부가1을 골라도 해지로 치지 않아요', () => {
    const { D, S, g } = play(caseIn('cs_off_undo'));
    const old = S.a1;
    calc.apply(D, S, 'chOff', ['a1', true]);
    calc.apply(D, S, 'a1', '');
    let Q = calc.quote(D, S), C = calc.consult(D, S, Q, g.today);
    assert.deepEqual(C.head, ['개통 시', '변경 후']);
    assert.deepEqual(C.dates, []);
    assert.deepEqual(S.chOff, []);
    const other = calc.addRows(D, S).find(x => x[1] === '부가1' && x[2] !== old && x[3] > 0);
    calc.apply(D, S, 'a1', other[2]);
    Q = calc.quote(D, S);
    C = calc.consult(D, S, Q, g.today);
    const row = C.rows.find(r => r[0] === '부가1');
    assert.deepEqual(row[1], [other[3], other[3]]);
    assert.ok(!row[2].includes('해지'), JSON.stringify(row));
    assert.deepEqual(C.head, ['개통 시', '변경 후']);
    // 해지를 체크한 채 다른 부가1로 바꿔도(값이 바뀌면) 체크는 따라가지 않아요. 같은 값을 다시 고르면 그대로예요.
    calc.apply(D, S, 'chOff', ['a1', true]);
    calc.apply(D, S, 'chOffD', ['a1', calc.addDays(g.today, 100)]);
    calc.apply(D, S, 'a1', other[2]);
    assert.deepEqual(S.chOff, ['a1'], '같은 값이면 체크 그대로');
    calc.apply(D, S, 'a1', old);
    assert.deepEqual(S.chOff, []);
    assert.deepEqual(S.chOffD, {});
  });
  test('off_gone: 자동으로 비워진 부가(체크만 남은 것)는 표 · 날짜 줄 · 칸 아래 글에 나오지 않아요', () => {
    const { D, S, g } = play(caseIn('cs_off'));
    S.a1 = '';
    const Q = calc.quote(D, S), C = calc.consult(D, S, Q, g.today);
    assert.deepEqual(C.head.map(x => x.replace(/^\S+ /, '')), ['시', '보험 해지']);
    assert.deepEqual(C.dates.map(x => x[1]), [['보험 해지']]);
    S.chOffD.a1 = calc.addDays(g.today, 5);
    assert.ok(!calc.consult(D, S, Q, g.today).warn.includes(W_ADD));
    assert.ok(!calc.form(D, S, Q, g.today).note.chAddNote.includes('빠른 날짜'));
  });
  // 설치 전 점검 PCCONSULT-9: 통신사를 바꾸거나 3사 비교의 다른 통신사 줄을 누르면 보험 · 부가가 그 통신사 것으로 바뀌는데, 앞 보험에 건
  // 해지 체크와 날짜가 새 보험에 붙어 아무도 정하지 않은 해지가 표와 종이에 나왔어요.
  test('off_gone: 통신사를 바꾸거나 3사 비교 줄을 눌러 보험 · 부가가 바뀌면 해지 체크 · 해지일도 지워요', () => {
    const { snap, admin } = dataFor({});
    const D = calc.prepare(snap, admin);
    const today = '2026-12-16';
    const start = () => {
      const S = calc.settle(D, calc.newState());
      calc.apply(D, S, 'devq', 'SM-S931N');
      calc.apply(D, S, 'a1', 'T 우주패스 mini');
      for (const k of ['ins', 'a1']) {
        calc.apply(D, S, 'chOff', [k, true]);
        calc.apply(D, S, 'chOffD', [k, '2027-06-01']);
      }
      assert.ok(S.ins && S.a1, '보험 · 부가가 있어야 이 시험이 뭔가를 봐요');
      assert.deepEqual(calc.consult(D, S, calc.quote(D, S), today).head.length, 2);
      return S;
    };
    const none = S => {
      assert.equal(S.ins, 'VVIP');
      assert.deepEqual([S.chOff, S.chOffD], [[], {}]);
      const C = calc.consult(D, S, calc.quote(D, S), today);
      assert.deepEqual(C.head, ['개통 시', '변경 후']);
      assert.deepEqual(C.dates, []);
    };
    const S = start();
    calc.apply(D, S, 'car', 'KT');
    none(S);
    const S3 = start();
    const row = calc.compare3(D, S3, calc.quote(D, S3)).find(r => r.car === 'KT');
    calc.plan3(D, S3, row);
    none(S3);
    // 이름이 그대로인 것(다른 통신사에도 같은 이름)은 체크도 그대로예요.
    const same = start();
    calc.apply(D, same, 'car', 'SKT');
    assert.deepEqual([same.ins, same.chOff.includes('ins'), same.chOffD.ins], [start().ins, true, '2027-06-01']);
  });
  // 새 눈 검토(PCCONSULT-9): 통신사는 그대로 두고 단말 검색으로 다른 단말을 골라도, 판매구분을 다녀와도 기본 보험이 바뀌어요.
  test('off_gone: 단말 검색 · 판매구분으로 보험이 바뀌어도 해지 체크 · 해지일을 지워요(이름이 그대로인 줄은 그대로)', () => {
    const { snap, admin } = dataFor({});
    snap.car.SKT.ins.push(['가상 케어', 5000, '갤럭시 S25', '가상']);
    const D = calc.prepare(snap, admin);
    const today = '2026-12-16', day = '2027-06-01';
    const S = calc.settle(D, calc.newState());
    calc.apply(D, S, 'devq', 'SM-S931N');
    calc.apply(D, S, 'a1', 'T 우주패스 mini');
    for (const k of ['ins', 'a1']) { calc.apply(D, S, 'chOff', [k, true]); calc.apply(D, S, 'chOffD', [k, day]); }
    // 같은 단말 · 못 찾은 글 · 지운 글 · 기본 보험이 같은 단말(용량만 다름)이면 그대로예요.
    const ins = S.ins;
    for (const v of ['SM-S931N', '없는단말', '', 'SM-S931N512']) {
      calc.apply(D, S, 'devq', v);
      assert.deepEqual([S.ins, S.chOff, S.chOffD], [ins, ['ins', 'a1'], { ins: day, a1: day }], `단말 칸 '${v}'`);
    }
    // 폴드7은 기본 보험이 달라요: 보험 줄의 체크 · 날짜만 지워지고, 그대로인 부가 줄은 남아요.
    calc.apply(D, S, 'devq', D.car.SKT.list.find(d => d.name.includes('폴드7')).code);
    assert.equal(S.ins, 'T 올케어플러스 6 폴드');
    assert.deepEqual([S.chOff, S.chOffD], [['a1'], { a1: day }]);
    assert.deepEqual(calc.consult(D, S, calc.quote(D, S), today).head, ['개통 시', '27.06.01 부가1 해지']);
    // 모바일 → 유선 → 모바일: 손으로 고른 보험이 기본 보험으로 돌아가요. 앞 보험의 해지가 따라오지 않아요.
    const W = calc.settle(D, calc.newState());
    calc.apply(D, W, 'devq', 'SM-S931N');
    calc.apply(D, W, 'ins', '가상 케어');
    calc.apply(D, W, 'chOff', ['ins', true]);
    calc.apply(D, W, 'chOffD', ['ins', day]);
    calc.apply(D, W, 'sk', 'w');
    calc.apply(D, W, 'sk', 'm');
    assert.deepEqual([W.ins, W.chOff, W.chOffD], [ins, [], {}]);
  });
  // 새 눈 검토 두 번째(PCCONSULT-9): 유선에는 보험 · 부가 칸이 없어 잠깐 비는 것이지 지운 것이 아니에요. 유선 상품을 보고 모바일로 돌아오면
  // 같은 보험이 다시 나오는데 해지 체크와 날짜만 말없이 사라져서, 요금 변경표와 종이에서 '보험 해지'가 빠졌어요.
  test('off_gone: 유선을 보고 돌아오면 이름이 그대로인 줄의 해지 체크 · 해지일은 남고, 달라진 줄만 지워요', () => {
    const { snap, admin } = dataFor({});
    const D = calc.prepare(snap, admin);
    const today = '2026-12-16', day = '2027-06-01';
    const start = () => {
      const S = calc.settle(D, calc.newState());
      calc.apply(D, S, 'devq', 'SM-S931N');
      calc.apply(D, S, 'a1', 'T 우주패스 mini');
      for (const k of ['ins', 'a1']) { calc.apply(D, S, 'chOff', [k, true]); calc.apply(D, S, 'chOffD', [k, day]); }
      return S;
    };
    const S = start(), ins = S.ins, keys = Object.keys(S).sort();
    calc.apply(D, S, 'sk', 'w');
    calc.apply(D, S, 'inet', calc.choices(D, S).inet[1][0]);
    // 유선에 있는 동안은 유선 표에 나오지 않아요. 같은 단추를 한 번 더 눌러도 잊지 않아요.
    assert.ok(!/보험|부가/.test(JSON.stringify(calc.consultWired(D, S, calc.quoteWired(D, S), today))));
    calc.apply(D, S, 'sk', 'w');
    calc.apply(D, S, 'sk', 'm');
    // 기본 보험은 같은 이름으로 돌아와요. 손으로 고른 부가1은 기본값(없음)으로 돌아가니 그 줄의 해지만 지워요.
    assert.deepEqual([S.ins, S.a1, S.chOff, S.chOffD], [ins, '', ['ins'], { ins: day }]);
    assert.deepEqual(calc.consult(D, S, calc.quote(D, S), today).head, ['개통 시', '27.06.01 보험 해지']);
    assert.deepEqual(Object.keys(S).sort(), keys, '돌아온 상담에 다른 칸이 남지 않아요');
    // 체크를 풀어 둔 줄에 적어 둔 날짜도 같아요: 보험 것은 남고, 부가1 것은 지워요.
    const U = start();
    for (const k of ['ins', 'a1']) calc.apply(D, U, 'chOff', [k, false]);
    calc.apply(D, U, 'sk', 'w');
    calc.apply(D, U, 'sk', 'm');
    assert.deepEqual([U.chOff, U.chOffD], [[], { ins: day }]);
    // 유선에서 세컨으로: 세컨은 보험 칸이 있고 '미가입'으로 시작하니 그때 지워요.
    const X = start();
    calc.apply(D, X, 'sk', 'w');
    calc.apply(D, X, 'sk', 's');
    assert.deepEqual([X.ins, X.chOff, X.chOffD], ['', [], {}]);
    // 유선에서 [새 상담]: 앞 손님의 해지가 다음 손님의 같은 보험으로 넘어가지 않아요.
    const N = start();
    calc.apply(D, N, 'sk', 'w');
    calc.apply(D, N, 'csClr');
    calc.apply(D, N, 'sk', 'm');
    calc.apply(D, N, 'devq', 'SM-S931N');
    assert.deepEqual([N.ins, N.chOff, N.chOffD], [ins, [], {}]);
    // 해지를 체크하지 않았으면 유선 상담 값은 전과 똑같아요(최근 견적에서 같은 견적이 두 줄이 되지 않게).
    const P = calc.settle(D, calc.newState());
    calc.apply(D, P, 'devq', 'SM-S931N');
    calc.apply(D, P, 'sk', 'w');
    assert.deepEqual(Object.keys(P).sort(), keys);
  });
});

/* 일부러 다른 것 2(약속 5-4): 유지일보다 이른 변경일은 warn. 금액은 날짜만 바뀌고 같아요 */
const W_PLAN = '요금제 변경일이 유지일(185일)보다 빨라요', W_ADD = '부가·보험 해지일이 해지 가능일(93일)보다 빨라요';
function early(c, fix, noteless) {
  const g = one(c.name);
  const { snap, admin } = dataFor(c);
  if (noteless) { admin.note = structuredClone(admin.note); delete admin.note['요금제 유지일']; delete admin.note['부가 해지 가능일']; }
  const D = calc.prepare(snap, admin);
  const S = calc.settle(D, startS(c));
  renderLike(D, S, g.today, true);
  for (const [id, v] of c.steps || []) { calc.apply(D, S, id, v); renderLike(D, S, g.today, true); }
  fix(D, S, g.today);
  return { g, ...renderLike(D, S, g.today, true) };
}
describe('consult warn', () => {
  test('cs_plan1: 1차 변경일이 유지일 전이면 알림, 금액은 같음', () => {
    const { g, C } = early(caseIn('cs_plan1'), (D, S, t) => calc.apply(D, S, 'chPlanD', calc.addDays(t, 100)));
    assert.ok(C.warn.includes(W_PLAN), JSON.stringify(C.warn));
    assert.ok(!C.warn.includes(W_ADD));
    assert.deepEqual(C.rows, g.cs.rows);
    assert.deepEqual(C.tot, g.cs.tot);
    assert.equal(C.head[1], calc.addDays(g.today, 100).slice(2).replace(/-/g, '.') + ' 요금제 변경');
    const ok = play(caseIn('cs_plan1')).C;
    assert.ok(!ok.warn.includes(W_PLAN), '유지일 뒤면 알림 없음');
  });
  test('일부러 다른 것 3: 요금제 변경 기본일은 D+186(종이와 같게), D+185를 고르면 알림', () => {
    const c = caseIn('cs_sun_plan');
    const { g, C } = play(c);
    const d186 = calc.addDays(g.today, 186);
    assert.equal(C.head[1], d186.slice(2).replace(/-/g, '.') + ' 요금제 변경');
    assert.deepEqual(C.dates[0], [calc.ymdS(d186), ['요금제 변경']]);
    assert.ok(!C.warn.includes(W_PLAN));
    const a = early(c, (D, S, t) => calc.apply(D, S, 'chPlanD', calc.addDays(t, 185))).C;
    assert.ok(a.warn.includes(W_PLAN), JSON.stringify(a.warn));
    const b = early(c, (D, S, t) => calc.apply(D, S, 'chPlanD', calc.addDays(t, 186))).C;
    assert.ok(!b.warn.includes(W_PLAN), JSON.stringify(b.warn));
  });
  test('cs_off: 부가 해지일이 해지 가능일 전이면 알림', () => {
    const { C } = early(caseIn('cs_off'), (D, S, t) => calc.apply(D, S, 'chOffD', ['a1', calc.addDays(t, 10)]));
    assert.ok(C.warn.includes(W_ADD), JSON.stringify(C.warn));
    assert.ok(!play(caseIn('cs_off')).C.warn.includes(W_ADD));
  });
  test('유지일이 비었으면 두 알림 다 없음', () => {
    const a = early(caseIn('cs_plan1'), (D, S, t) => calc.apply(D, S, 'chPlanD', calc.addDays(t, 100)), true).C;
    const b = early(caseIn('cs_off'), (D, S, t) => calc.apply(D, S, 'chOffD', ['a1', calc.addDays(t, 10)]), true).C;
    for (const C of [a, b]) { assert.ok(!C.warn.includes(W_PLAN)); assert.ok(!C.warn.includes(W_ADD)); }
  });
  // 전체 점검 2차 CALC-8: 종이(견적서 · 고객 안내장)는 요금제 변경일을 모레부터, 해지일을 내일부터만 써요(notice-vals).
  // 그보다 이른 날을 고르면 화면 날짜와 종이 날짜가 달라지니 화면이 미리 알려요.
  test('paper_date: 종이가 쓰지 않는 날짜(요금제 변경일 오늘 · 내일 · 지난 날, 해지일 오늘 · 지난 날)는 알림', () => {
    const WP = '요금제 변경일이 오늘·내일·지난 날이면 종이에는 기본 날짜로 찍혀요. 날짜를 다시 골라 주세요';
    const WA = '부가·보험 해지일이 오늘·지난 날이면 종이에는 기본 날짜로 찍혀요. 날짜를 다시 골라 주세요';
    const plan = n => early(caseIn('cs_plan1'), (D, S, t) => calc.apply(D, S, 'chPlanD', calc.addDays(t, n))).C.warn;
    for (const n of [0, 1, -180]) assert.ok(plan(n).includes(WP), `D${n} ${JSON.stringify(plan(n))}`);
    for (const n of [2, 100, 186]) assert.ok(!plan(n).includes(WP), `D+${n}`);
    assert.ok(!play(caseIn('cs_plan1')).C.warn.includes(WP));
    // 바꿀 요금제를 고르지 않았으면 표에 날짜가 없으니 알리지 않아요.
    const noPlan = early(caseIn('cs_off'), (D, S, t) => calc.apply(D, S, 'chPlanD', t)).C.warn;
    assert.ok(!noPlan.includes(WP), JSON.stringify(noPlan));
    const off = n => early(caseIn('cs_off'), (D, S, t) => calc.apply(D, S, 'chOffD', ['a1', calc.addDays(t, n)])).C.warn;
    for (const n of [0, -30]) assert.ok(off(n).includes(WA), `D${n} ${JSON.stringify(off(n))}`);
    for (const n of [1, 10, 93]) assert.ok(!off(n).includes(WA), `D+${n}`);
    assert.ok(!off(0).includes(WP));
    assert.ok(!play(caseIn('cs_off')).C.warn.includes(WA));
    // 체크를 끈 줄의 날짜는 보지 않아요.
    const unticked = early(caseIn('cs_off'), (D, S, t) => {
      calc.apply(D, S, 'chOffD', ['a1', t]);
      calc.apply(D, S, 'chOff', ['a1', false]);
    }).C.warn;
    assert.ok(!unticked.includes(WA), JSON.stringify(unticked));
  });
});

describe('변경 계획 도우미', () => {
  test('csPlanVars · csNewPlan · csCombL · csCombCalc', () => {
    const { D, S, Q } = play(caseIn('cs_plan1'));
    const V = calc.csPlanVars(D, S, '');
    assert.ok(V.length >= 2 && V.every(p => calc.splitPlan(p[1])[0] === S.chPlan));
    const np = calc.csNewPlan(D, S, Q, '');
    assert.equal(String(np[0]), S.chBen);
    assert.equal(calc.csNewPlan(D, S, Q, '2'), null, '2차 요금제가 없으면 null');
    assert.ok(calc.csCombL(D, S).every(r => r[0] === calc.CAR_GRP[S.car]));
    const m = play(caseIn('m_comb_pct'));
    const K = calc.csCombCalc(m.D, m.S, m.Q.cur.fee);
    assert.equal(K.pct, 10);
    assert.equal(K.amt, Math.floor(m.Q.cur.fee * 10 / 1000) * 10);
  });
  // 설치 전 점검 PCCONSULT-2: 자격((만 65세 이상) · (복지) …)이 붙은 줄만 있는 요금제도 목록에는 자격을 뺀 이름으로 나와요.
  // 골랐는데 그 요금제를 못 찾아 말없이 '변동 없음'이면 안 돼요.
  test('plan_only_qualified: 자격이 붙은 줄만 있는 요금제를 바꿀 요금제로 고르면 그 요금으로 계산해요(1차 · 2차)', () => {
    const { snap, admin } = dataFor({});
    const C = snap.car.SKT;
    C.plans.push([2999, '5G 시니어(만 65세 이상)', 45000, '10GB', '무제한', 'S']);
    C.vecs = C.vecs.map(v => [...v, v[6]]);
    const D = calc.prepare(snap, admin);
    const today = '2026-12-16';
    const start = () => {
      const S = calc.settle(D, calc.newState());
      calc.apply(D, S, 'devq', 'SM-S931N');
      assert.equal(S.devc, 'SM-S931N');
      return S;
    };
    const S = start();
    assert.ok(calc.choices(D, S).chPlan.some(o => o[0] === '5G 시니어'), '목록에는 자격을 뺀 이름으로 있어요');
    calc.apply(D, S, 'chPlan', '5G 시니어');
    const Q = calc.quote(D, S);
    assert.equal((calc.csNewPlan(D, S, Q) || [])[0], 2999);
    const K = calc.consult(D, S, Q, today);
    assert.equal(K.head.length, 2);
    assert.ok(K.head[1].endsWith(' 요금제 변경'), K.head[1]);
    assert.equal(K.tot[0] - K.tot[1], Q.cur.fee - 45000);
    assert.equal(calc.form(D, S, Q, today).off.chBen, false, '바꿀 요금제 혜택 칸도 열려요');
    const S2 = start();
    calc.apply(D, S2, 'chPlan', '5GX 슬림');
    calc.apply(D, S2, 'chPlan2', '5G 시니어');
    const Q2 = calc.quote(D, S2);
    assert.equal((calc.csNewPlan(D, S2, Q2, '2') || [])[0], 2999);
    assert.deepEqual(calc.consult(D, S2, Q2, today).head.slice(1).map(h => h.replace(/^(날짜 없음|\S+) /, '')), ['요금제 1차 변경', '요금제 2차 변경']);
    // 자격이 없는 줄이 있는 요금제는 전처럼 그 줄만이에요(청년 · 복지 줄이 혜택 칸에 끼지 않게).
    const S3 = start();
    calc.apply(D, S3, 'chPlan', '베스트 109');
    assert.deepEqual(calc.csPlanVars(D, S3, '').map(p => p[0]), [2905]);
  });
  // 새 눈 검토(PCCONSULT-2): 자격만 다른 줄이 둘 이상이면 [바꿀 요금제 혜택] 목록이 '혜택 없음'만 여러 줄이라 어느 자격인지 알 수 없었어요.
  test('plan_only_qualified: 자격이 다른 줄이 여럿이면 바꿀 요금제 혜택 목록(1차 · 2차)에 자격이 보여요', () => {
    const { snap, admin } = dataFor({});
    const C = snap.car.SKT;
    for (const [id, name, fee] of [[2997, '5G 시니어(만 65세 이상)', 45000], [2998, '5G 시니어(만 80세 이상)', 33000], [2999, '(가상 혜택) 5G 시니어(만 80세 이상)', 39000]]) {
      C.plans.push([id, name, fee, '10GB', '무제한', 'S']);
      C.vecs = C.vecs.map(v => [...v, v[6]]);
    }
    const D = calc.prepare(snap, admin);
    const S = calc.settle(D, calc.newState());
    calc.apply(D, S, 'devq', 'SM-S931N');
    calc.apply(D, S, 'chPlan', '5G 시니어');
    calc.apply(D, S, 'chPlan2', '5G 시니어');
    const want = [['2997', '(만 65세 이상) [45,000]'], ['2998', '(만 80세 이상) [33,000]'], ['2999', '가상 혜택 (만 80세 이상) [39,000]']];
    assert.deepEqual(calc.choices(D, S).chBen, want);
    assert.deepEqual(calc.choices(D, S).chBen2, want);
    // 본 요금제의 혜택 목록과 같은 글이에요.
    calc.apply(D, S, 'plan', '5G 시니어');
    assert.deepEqual(calc.choices(D, S).benefit.slice().sort(), want);
    // 자격이 없는 줄은 글이 전과 같아요.
    calc.apply(D, S, 'chPlan', '5GX 슬림');
    assert.deepEqual(calc.choices(D, S).chBen.map(o => o[1].replace(/\[.*/, '')), ['혜택 없음 ']);
  });
});

/* ---------- Task 8: 유선 금액(quoteWired) · 유선 변경 계획(consultWired) · 유선 칸 바뀜 ---------- */
const W_KEYS = ['combDisc', 'combC', 'comb', 'inet', 'tv', 'stb', 'tv2', 'stb2', 'onestop', 'wcar', 'wtyp', 'mode', 'card', 'cardIdx'];
const CH8 = ['wcar', 'inet', 'tv', 'stb', 'tv2', 'stb2', 'comb', 'combC'];
const CH8_CS = ['chInet', 'chTv', 'chTv2', 'chComb', 'chCombC'];
const WCS_KEYS = ['chInet', 'chTv', 'chTv2', 'chComb', 'chCombC', 'chWx', 'chWxFee', 'chWdI', 'chWdT', 'chWdT2', 'chWdX', 'chWdC'];
/* 사본이 숨기는 칸: 유선 칸은 유선일 때만, 기타 통신사면 목록 칸(인터넷·TV·셋톱·결합·조건) 숨김. 바꿀 결합 조건은 줄이 둘 이상일 때만 */
function want8(g, k) {
  const S = g.S, o = g.opts[k];
  if (S.mode !== 'w') return [];
  if (k !== 'wcar' && CH8.includes(k) && S.wcar === 'ETC') return [];
  return o;
}
const wCases = FX.cases.filter(c => one(c.name).S.mode === 'w');
describe('quoteWired', () => {
  for (const c of wCases) {
    test(c.name, () => {
      const { D, S, Q: W, C, says, g } = play(c);
      if (!g.cur) assert.equal(W, null);
      else {
        assert.deepEqual(W.cur, g.cur);
        assert.deepEqual(calc.estimateText(D, S, W), g.copy);
        assert.equal(W.cur.total, Math.max(0, W.sum - W.disc - W.bunM));
        assert.equal(W.inst, W.inst0 - W.instDc);
      }
      for (const k of W_KEYS) assert.deepEqual(S[k], g.S[k], k);
      if (g.says) assert.deepEqual(says, g.says);
      const ch = calc.choices(D, S);
      for (const k of CH8) assert.deepEqual(ch[k], want8(g, k), k);
      for (const k of CH5) assert.deepEqual(ch[k], want5(g, k), k);
      if (c.cs) {
        if (g.cs.tot === null && !g.cs.rows.length) assert.equal(C, null);
        else {
          const { head, rows, tot, dates } = C;
          assert.deepEqual({ head, rows, tot, dates }, g.cs);
        }
        for (const k of WCS_KEYS) assert.deepEqual(S[k], g.S[k], k);
        for (const k of CH8_CS) assert.deepEqual(ch[k], g.opts[k], k);
      }
    });
  }
  test('유선 예시가 다 있어요', () => {
    const names = wCases.map(c => c.name);
    for (const n of ['w_inet_only', 'w_bundle', 'w_reyak', 'w_comb_pct_speed', 'w_comb_tvpop', 'w_comb_mobfee', 'w_etc', 'w_stb_default', 'w_card_dc',
      'w_onestop', 'w_comb_change', 'w_wcar', 'w_lg_bundle', 'cs_w_change', 'cs_w_comb_change', 'cs_w_lg_nodays', 'fav_wired', 'empty_car_kt_wired',
      'w_stb_no_tv', 'w_tv2_clear', 'w_comb_switch', 'w_comb_same_inet', 'w_wcar_card', 'cs_w_wcar_reset', 'cs_w_chcomb_mobfee', 'cs_w_comb_inet',
      'cs_w_chcomb_single', 'cs_w_card', 'cs_w_car_mismatch'])
      assert.ok(names.includes(n), n);
  });
  test('w_comb_mobfee: 연계 모바일 요금이 없으면 조건을 고르지 않아 결합할인 0', () => {
    const c = structuredClone(caseIn('w_comb_mobfee'));
    delete c.mobFee;
    const { snap, admin } = dataFor(c);
    const D = calc.prepare(snap, admin);
    const S = calc.settle(D, startS(c));
    assert.equal(S.combC, '');
    assert.equal(calc.quoteWired(D, S).cur.benefitFee, 0);
    assert.equal(play(caseIn('w_comb_mobfee')).S.combC, one('w_comb_mobfee').S.combC);
  });
  test('w_stb_default: TV를 고르면 빈 셋톱에 기본 셋톱, TV를 비우면 셋톱도 비움', () => {
    const c = caseIn('w_stb_default');
    const { snap, admin } = dataFor(c);
    const D = calc.prepare(snap, admin);
    const S = calc.settle(D, startS(c));
    calc.apply(D, S, 'tv', 'lg-t1');
    assert.equal(S.stb, calc.stbDef(D, S));
    assert.ok(S.stb);
    calc.apply(D, S, 'tv', '');
    assert.equal(S.stb, '');
  });
  test('인터넷+TV 설치비 할인은 표준 설치비까지만', () => {
    const c = caseIn('w_bundle');
    const { snap, admin } = dataFor(c);
    snap.wired.SKB.INTERNET = snap.wired.SKB.INTERNET.map(x => x[0] === 'skb-i500' ? [x[0], x[1], x[2], 1000, x[4]] : x);
    snap.wired.SKB.TV = snap.wired.SKB.TV.map(x => [x[0], x[1], x[2], 0, x[4]]);
    const D = calc.prepare(snap, admin);
    const S = calc.settle(D, startS(c));
    const W = calc.quoteWired(D, S);
    assert.equal(W.inst0, 1000);
    assert.equal(W.instDc, 1000);
    assert.equal(W.inst, 0);
  });
  test('기타 통신사 칸도 apply로 적어요(돈 칸은 숫자)', () => {
    const c = caseIn('w_etc');
    const { snap, admin } = dataFor(c);
    const D = calc.prepare(snap, admin);
    const S = calc.settle(D, calc.newState());
    S.mode = 'w';
    for (const [k, v] of Object.entries(c.dom)) calc.apply(D, S, k, v);
    calc.apply(D, S, 'wcar', 'ETC');
    calc.apply(D, S, 'wx', ' 공유기 ');
    assert.equal(S.inetXFee, 25000);
    assert.equal(S.tvXFee, 11000);
    assert.equal(S.wcarX, '헬로비전');
    const W = calc.quoteWired(D, S);
    assert.equal(W.cur.car, '헬로비전');
    assert.equal(W.cur.total, 36000);
    assert.equal(W.cur.wextra, '공유기');
    assert.equal(W.cur.dev, '인터넷+TV+기타');
  });
  // 설치 전 점검 HANDSELL-3: '기타' 통신사는 상품이 자료에 없어 이름 · 요금을 손으로 적어요. 변경 계획 표가 자료에서만 찾아 '변경 후'가 0원이었어요.
  test('기타 통신사의 월 요금 표: 아무것도 안 바꾸면 변경 후도 같은 금액, 적은 이름 · 요금이 그대로 나와요', () => {
    const c = caseIn('w_etc');
    const { snap, admin } = dataFor(c);
    const D = calc.prepare(snap, admin);
    const S = calc.settle(D, startS(c));
    const today = '2026-12-16';
    const plan = () => calc.consultWired(D, S, calc.quoteWired(D, S), today);
    assert.equal(calc.quoteWired(D, S).cur.total, 36000);
    const C = plan();
    assert.deepEqual(C.tot, [36000, 36000]);
    assert.deepEqual(C.rows, [
      ['인터넷', [25000, 25000], [S.inetX, null]],
      ['TV1', [11000, 11000], [S.tvX, null]],
    ]);
    assert.deepEqual([C.dates, C.warn], [[], []]);
    // 추가판매 월 요금 · 해지 계획은 기타에서도 그대로예요(표를 숨기지 않아요).
    Object.assign(S, { wx: '공유기', chWxFee: 3000 });
    assert.deepEqual(plan().tot, [39000, 39000]);
    S.chWx = true;
    const X = plan();
    assert.deepEqual(X.tot, [39000, 36000]);
    assert.deepEqual(X.rows[2], ['추가판매', [3000, 0], ['공유기', '해지']]);
    // TV 없이 인터넷만 적었으면 TV 줄은 없어요.
    Object.assign(S, { wx: '', chWxFee: 0, chWx: false, tvX: '', tvXFee: 0 });
    const I = plan();
    assert.deepEqual([I.tot, I.rows.map(r => r[0])], [[25000, 25000], ['인터넷']]);
  });
  test('아무것도 안 골랐으면 null, 모바일이면 null', () => {
    const e = play(caseIn('w_wcar'));
    assert.equal(calc.quoteWired(e.D, e.S), null);
    assert.equal(calc.consultWired(e.D, e.S, null, e.g.today), null);
    const m = play(caseIn('m_cash_gongsi'));
    assert.equal(calc.quoteWired(m.D, m.S), null);
  });
});

describe('즐겨찾기 (유선)', () => {
  test('fav_wired: 꺼내기 · 기본 이름 · 새 상담에 불러오기', () => {
    const c = caseIn('fav_wired');
    const { D, S, g } = play(c);
    const o = calc.favPick(S);
    assert.deepEqual(o, g.fav.o);
    assert.equal(calc.prodLabel(D, S), g.fav.label);
    const S2 = calc.newState();
    calc.favApply(D, S2, structuredClone(o));
    renderLike(D, S2, g.today, c.cs);
    for (const k of new Set([...Object.keys(o), ...APPLY_KEYS, ...W_KEYS, 'combAuto'])) assert.deepEqual(S2[k], g.fav.S[k], k);
  });
});

/* 일부러 다른 것 2(약속 5-4): 인터넷TV 유지일보다 이른 변경일은 warn. 금액은 같아요 */
const W_WIRED = '인터넷·TV 변경일이 유지일(370일)보다 빨라요';
describe('consultWired warn', () => {
  test('cs_w_change: 인터넷 변경일이 유지일 전이면 알림', () => {
    assert.ok(play(caseIn('cs_w_change')).C.warn.includes(W_WIRED));
  });
  test('기본 날짜만 쓰거나 유지일이 비었으면 알림 없음', () => {
    assert.deepEqual(play(caseIn('cs_w_comb_change')).C.warn, []);
    assert.deepEqual(play(caseIn('cs_w_lg_nodays')).C.warn, []);
  });
  test('바꾸지 않는 칸의 날짜는 보지 않아요', () => {
    const c = caseIn('cs_w_comb_change');
    const { D, S, g } = play(c);
    calc.apply(D, S, 'chWdI', calc.addDays(g.today, 10));
    assert.deepEqual(renderLike(D, S, g.today, true).C.warn, []);
    calc.apply(D, S, 'chWdC', calc.addDays(g.today, 10));
    assert.ok(renderLike(D, S, g.today, true).C.warn.includes(W_WIRED));
  });
});

describe('유선 도우미', () => {
  test('wBun · combAmt · combAmtR', () => {
    assert.deepEqual(calc.wBun('ETC', { inet: 'x', tv: 'y' }), { i: 0, t: 0, inst: 0 });
    const r = calc.wBun('KT', { inet: '인터넷 베이직', tv: '지니 TV 베이직', tv2: '', comb: '' });
    assert.equal(r.i + r.t, 8140);
    assert.equal(r.inst, 13900);
    const { D, S } = play(caseIn('w_comb_pct_speed'));
    assert.equal(calc.combAmt(D, S), S.combDisc);
    assert.equal(calc.combAmt(D, S), 11550);
  });
});

/* ---------- Task 9: 화면 칸 상태(form) · 이어서 상담(nextSale). 기대 글은 사본 csFill·render0·syncComb의 글 그대로 ---------- */
const TODAY = '2026-12-16';
const F_IDS = ['sk', 'car', 'wcar', 'wcarX', 'typ', 'devq', 'color', 'plan', 'benefit', 'pbenefit', 'chg', 'ins', 'a1', 'a2', 'a3', 'inet', 'onestop',
  'inetX', 'inetXFee', 'tvX', 'tvXFee', 'comb', 'combC', 'combX', 'tv', 'stb', 'tv2', 'stb2', 'wx', 'card', 'cardSel', 'cardTier', 'cardAmt', 'dcT',
  'supX', 'dcM', 'extOn', 'ext', 'pay', 'pre', 'rest', 'mons', 'csComb', 'csLines', 'csCombC', 'csCombAmt', 'chPlan', 'chBen', 'chPlanD', 'chPlan2',
  'chBen2', 'chPlanD2', 'chInet', 'chWdI', 'chTv', 'chWdT', 'chTv2', 'chWdT2', 'chWxFee', 'chWx', 'chWdX', 'chComb', 'chCombC', 'chWdC'];
const NOTE_IDS = ['supNote', 'insNote', 'combNote', 'csCombNote', 'chPlanNote', 'chPlanNote2', 'chAddNote', 'chWNote'];
/* 지어낸 자료 + 새 상태에서 시작해 걸음마다 apply → 그리기(quote·consult) 차례 그대로 */
function fresh(over, steps, admin) {
  const D = calc.prepare(structuredClone(FX.snap), admin || FX.admin);
  const S = calc.settle(D, Object.assign(calc.newState(), over || {}));
  const draw = () => {
    if (S.mode === 'w') { const W = calc.quoteWired(D, S); calc.consultWired(D, S, W, TODAY); return W; }
    const Q = calc.quote(D, S); calc.consult(D, S, Q, TODAY); return Q;
  };
  let QW = draw();
  for (const [id, v] of steps || []) { calc.apply(D, S, id, v); QW = draw(); }
  return { D, S, QW, F: calc.form(D, S, QW, TODAY) };
}
const MOB = { devc: 'SM-S931N' };
/* 안내 글이 붙는 칸(화면이 쓰는 표 NOTES 그대로) */
const noteField = note => Object.keys(NOTES).find(k => NOTES[k] === note);
describe('form', () => {
  test('모양: 칸마다 show·off는 참/거짓, value가 있고, opts = choices, note 여덟 칸은 글', () => {
    const { D, S, QW } = fresh(MOB);
    const before = JSON.stringify(S);
    const F = calc.form(D, S, QW, TODAY);
    assert.equal(JSON.stringify(S), before, 'form은 S를 고치지 않아요');
    for (const k of F_IDS) {
      assert.equal(typeof F.show[k], 'boolean', 'show.' + k);
      assert.equal(typeof F.off[k], 'boolean', 'off.' + k);
      assert.ok(k in F.value, 'value.' + k);
    }
    for (const k of NOTE_IDS) assert.equal(typeof F.note[k], 'string', 'note.' + k);
    assert.deepEqual(F.opts, calc.choices(D, S));
    assert.ok(Array.isArray(F.chAdd));
    assert.equal(typeof F.chWxName, 'string');
    assert.equal(F.extOn, true);
    assert.equal(F.supOv, false);
  });
  test('모드별 칸 (사본 data-m)', () => {
    const m = fresh(MOB).F;
    assert.equal(m.show.benefit, true);
    for (const k of ['pbenefit', 'inet', 'wcar']) assert.equal(m.show[k], false, k);
    const s = fresh({ mode: 's' }).F;
    assert.equal(s.show.pbenefit, true);
    for (const k of ['benefit', 'card']) assert.equal(s.show[k], false, k);
    const w = fresh({ mode: 'w', wcar: 'SKB', inet: 'skb-i500' }).F;
    for (const k of ['inet', 'wcar', 'wx']) assert.equal(w.show[k], true, k);
    for (const k of ['plan', 'dcT']) assert.equal(w.show[k], false, k);
  });
  test('공시/선약: 공시지원금 칸 ↔ 선약 개월 칸', () => {
    const g = fresh(MOB).F;
    assert.equal(g.show.supX, true);
    assert.equal(g.show.dcM, false);
    assert.equal(g.value.dcT, '공시');
    const s = fresh(MOB, [['dcT', '선']]).F;
    assert.equal(s.show.supX, false);
    assert.equal(s.show.dcM, true);
    assert.equal(s.value.dcT, '선');
    assert.equal(s.value.dcM, '24');
  });
  test('현금이면 선납 칸은 현금가로 막고 잔여 0, 할부면 직접 적고 잔여 = 할부원금', () => {
    const c = fresh(MOB);
    assert.equal(c.F.off.pre, true);
    assert.equal(c.F.value.pre, calc.won(c.QW.sel.cash));
    assert.equal(c.F.value.rest, '0');
    assert.equal(c.F.show.mons, false);
    assert.equal(c.F.off.rest, true);
    const h = fresh(MOB, [['pay', '할부']]);
    assert.equal(h.F.off.pre, false);
    assert.equal(h.F.value.rest, calc.won(h.QW.sel.P));
    assert.equal(h.F.show.mons, true);
    assert.equal(h.F.value.mons, '24');
  });
  test('카드: 없음이면 카드 칸 숨김, 제휴카드면 카드·금액 칸', () => {
    const n = fresh(MOB).F;
    for (const k of ['cardSel', 'cardTier', 'cardAmt']) assert.equal(n.show[k], false, k);
    const p = fresh(MOB, [['card', '제휴카드']]);
    assert.equal(p.F.show.cardSel, true);
    assert.equal(p.F.show.cardAmt, true);
    assert.equal(p.F.value.cardAmt, calc.won(p.S.cardAmt));
    assert.equal(p.F.value.cardSel, p.S.cardIdx);
    assert.equal(p.F.show.cardTier, true, '실적 구간이 있는 카드');
    const q = fresh(MOB, [['card', '제휴카드'], ['cardSel', '102']]).F;
    assert.equal(q.show.cardTier, false, '실적 구간이 없는 카드');
    assert.deepEqual(q.opts.cardTier, []);
  });
  test('공시를 고치면 빨간 표시 + 자동 값 안내', () => {
    const { F } = fresh(MOB, [['supX', '300000']]);
    assert.equal(F.supOv, true);
    assert.equal(F.value.supX, '300,000');
    assert.ok(F.note.supNote.startsWith('고친 값 · 자동 '), F.note.supNote);
    assert.ok(F.note.supNote.endsWith('원 (칸을 비우면 되돌아가요)'));
    assert.equal(fresh(MOB).F.note.supNote, '');
    const hid = fresh(MOB, [['supX', '300000'], ['dcT', '선']]).F;
    assert.equal(hid.supOv, true);
    assert.equal(hid.note.supNote, '', '선약이면 공시 안내 칸은 숨어요');
  });
  test('공시를 출고가보다 크게 고치면 안내에 알려요(막지 않아요, 전체 점검 CALC-5)', () => {
    const { F, QW } = fresh(MOB, [['supX', '5,000,000']]);
    const price = QW.cur.price;
    assert.equal(QW.cur.sup, 5000000, '막지 않아요');
    assert.ok(F.note.supNote.startsWith('고친 값 · 자동 '), F.note.supNote);
    assert.ok(F.note.supNote.endsWith(` · 출고가 ${calc.won(price)}원보다 커요. 금액을 확인해 주세요`), F.note.supNote);
    const same = fresh(MOB, [['supX', String(price)]]).F.note.supNote;
    assert.ok(same.endsWith('원 (칸을 비우면 되돌아가요)'), '딱 출고가는 그대로');
    assert.ok(!fresh(MOB, [['supX', '300000']]).F.note.supNote.includes('출고가'));
  });
  test('추가지원금을 끄면 0', () => {
    const { F } = fresh(MOB, [['extOn', null]]);
    assert.equal(F.extOn, false);
    assert.equal(F.value.ext, '0');
    const { D, S } = fresh(MOB, [['extOn', null]]);
    S.ext = 12345;
    assert.equal(calc.form(D, S, null, TODAY).value.ext, '0', '꺼져 있으면 늘 0');
  });
  test('단말·요금제 칸 값', () => {
    const { D, S, F } = fresh(MOB);
    const hit = calc.findDevices(D, S, '').find(x => x.v === F.value.devq);
    assert.ok(hit && hit.v.includes('SM-S931N'), F.value.devq);
    assert.equal(F.value.benefit, String(S.plan));
    assert.ok(F.opts.plan.some(o => o[0] === F.value.plan), F.value.plan);
    assert.equal(F.off.ins, false);
    const e = fresh({}).F;
    assert.equal(e.off.ins, true, '단말이 없으면 보험 칸은 막혀요');
    assert.equal(e.value.devq, '');
    assert.equal(e.value.plan, '');
    assert.equal(e.value.supX, '');
  });
  test('변경 계획(모바일): 안내 글 · 2차 줄 · 해지 줄', () => {
    const a = fresh(MOB);
    assert.equal(a.F.note.chPlanNote, '안내장 기준 요금제 185일 유지 → 2027년 6월 20일(D+186)부터 변경 가능');
    assert.equal(a.F.value.chPlanD, '2027-06-20');
    const last = fresh(MOB, [['chPlanD', '2027-06-19']]).F, ok = fresh(MOB, [['chPlanD', '2027-06-20']]).F;
    assert.ok(last.note.chPlanNote.endsWith(' · 고른 날짜가 유지일보다 빨라요'), '유지 마지막 날(D+185)은 아직 빨라요');
    assert.ok(!ok.note.chPlanNote.includes('빨라요'), 'D+186부터는 알림 없음');
    assert.equal(a.F.show.chPlan2, false);
    assert.equal(a.F.off.chBen, true);
    assert.equal(a.F.note.chPlanNote2, '');
    const base = a.F.opts.chPlan[1][0];
    const b = fresh(MOB, [['chPlan', base]]).F;
    assert.equal(b.show.chPlan2, true);
    assert.equal(b.off.chBen, false);
    assert.equal(b.off.chPlanD2, true);
    assert.equal(b.note.chPlanNote2, '두 번 바꿀 때만 고르세요 (예: 유지일 뒤 중간 요금제 → 나중에 더 낮은 요금제)');
    assert.ok(b.value.chBen !== '' && b.opts.chBen.some(o => o[0] === b.value.chBen), b.value.chBen);
    const c = fresh(MOB, [['chPlan', base], ['chPlan2', base]]).F;
    assert.equal(c.off.chPlanD2, false);
    assert.equal(c.note.chPlanNote2, '2차 변경일을 골라 주세요');
    const early = fresh(MOB, [['chPlanD', '2027-01-01']]).F;
    assert.ok(early.note.chPlanNote.endsWith(' · 고른 날짜가 유지일보다 빨라요'));
    const a1 = a.F.opts.a1.find(o => o[0])[0];
    const { S, F } = fresh(MOB, [['a1', a1], ['a2', ''], ['a3', '']]);
    assert.ok(S.a1 && S.ins, '부가1·보험이 있어야 이 시험이 봐요');
    assert.equal(F.chAdd.length, 2);
    assert.deepEqual(F.chAdd.map(r => [r[0], r[1], r[2], r[4], r[5]]), [['a1', '부가1', S.a1, false, '2027-03-19'], ['ins', '보험', S.ins, false, '2027-03-19']]);
    assert.equal(F.note.chAddNote, '해지일 기본 = 안내장 기준 93일 → 2027년 3월 19일 · 줄마다 바꿀 수 있어요');
    const off = fresh(MOB, [['a1', a1], ['a2', ''], ['a3', ''], ['chOff', ['a1', true]], ['chOffD', ['a1', '2027-01-05']]]).F;
    assert.deepEqual(off.chAdd[0].slice(4), [true, '2027-01-05']);
    assert.ok(off.note.chAddNote.endsWith(' · 유지일보다 빠른 날짜가 있어요'));
    /* 부가 해지 가능일이 비면(사장님: 고정 날짜 없이 고칠 수 있게) 줄마다 날짜를 고르고, 채우는 곳은 PC [자료] ⑤ 날 수 */
    const adm = structuredClone(FX.admin);
    delete adm.note['부가 해지 가능일'];
    const blank = fresh(MOB, [['a1', a1], ['a2', ''], ['a3', '']], adm).F;
    assert.equal(blank.note.chAddNote, '부가 해지 가능일이 비어 있어요. 줄마다 해지일을 골라 주세요 (관리자가 PC [자료] ⑤ 날 수에 일수를 적으면 먼저 채워져요)');
    assert.deepEqual(blank.chAdd.map(r => r[5]), ['', '']);
    const picked = fresh(MOB, [['a1', a1], ['a2', ''], ['a3', ''], ['chOff', ['a1', true]], ['chOffD', ['a1', '2027-02-01']]], adm).F;
    assert.deepEqual(picked.chAdd[0].slice(4), [true, '2027-02-01'], '비어 있어도 고른 날짜는 그대로');
  });
  test('결합 상담 칸: 회선 칸은 회선 조건이 있는 결합만, 조건 칸은 줄이 둘 이상일 때만', () => {
    const n = fresh(MOB).F;
    assert.equal(n.show.csLines, false);
    assert.equal(n.show.csCombC, false);
    assert.equal(n.note.csCombNote, '');
    const y = fresh(MOB, [['csComb', '요즘가족결합']]).F;
    assert.equal(y.show.csLines, true);
    assert.equal(y.value.csLines, '2');
    assert.ok(y.note.csCombNote.includes(' — '), y.note.csCombNote);
  });
  test('유선: 기타 통신사 칸 · 조건 칸 · 추가판매 줄 · 변경일 칸', () => {
    const e = fresh({ mode: 'w', wcar: 'ETC' }).F;
    for (const k of ['inetX', 'tvX', 'wcarX', 'combX', 'inetXFee', 'tvXFee']) assert.equal(e.show[k], true, k);
    for (const k of ['inet', 'tv', 'stb', 'comb', 'combC']) assert.equal(e.show[k], false, k);
    const one = fresh({ mode: 'w', wcar: 'SKB', inet: 'skb-i1g', comb: '인터넷 30%결합' }).F;
    assert.equal(one.show.combC, false);
    assert.equal(one.show.inetX, false);
    const two = fresh({ mode: 'w', wcar: 'SKB', inet: 'skb-i500', comb: '온가족할인' }).F;
    assert.equal(two.show.combC, true);
    assert.equal(two.note.combNote, '조건을 골라야 할인이 계산되고 접수돼요 (2가지)');
    assert.equal(two.show[noteField('combNote')], true, '그 안내가 붙은 칸이 보여야 읽을 수 있어요(설치 전 점검 HANDSELL-5)');
    const w = fresh({ mode: 'w', wcar: 'SKB', inet: 'skb-i500' });
    assert.equal(w.F.value.typ, '단품');
    for (const k of ['chWxFee', 'chWx', 'chWdX']) assert.equal(w.F.show[k], false, k);
    const lateOff = fresh({ mode: 'w', wcar: 'SKB', inet: 'skb-i500' }, [['chWdT', '2027-01-02']]).F;
    assert.ok(!lateOff.note.chWNote.includes('빠른'), '바꾸지 않는 칸의 날짜는 보지 않아요');
    assert.equal(fresh({ mode: 'w', wcar: 'SKB', inet: 'skb-i500' }, [['chComb', '온가족할인']]).F.show.chCombC, true);
    assert.equal(fresh({ mode: 'w', wcar: 'SKB', inet: 'skb-i500' }, [['chComb', '인터넷 30%결합']]).F.show.chCombC, false);
    assert.equal(w.F.off.chWdI, true);
    assert.equal(w.F.value.chWdI, '2027-12-21');
    assert.equal(w.F.off.stb, true);
    assert.equal(w.F.note.chWNote, '변경일 기본 = 안내장 기준 370일 → 2027년 12월 21일 · 항목마다 바꿀 수 있어요');
    const x = fresh({ mode: 'w', wcar: 'SKB', inet: 'skb-i500', wx: '공유기' }, [['chInet', 'skb-i1g'], ['chWdI', '2027-02-01']]).F;
    for (const k of ['chWxFee', 'chWx', 'chWdX']) assert.equal(x.show[k], true, k);
    assert.equal(x.chWxName, '공유기');
    assert.equal(x.off.chWdI, false);
    assert.equal(x.off.chWdX, true);
    assert.ok(x.note.chWNote.endsWith(' · 유지일보다 빠른 날짜가 있어요'));
    const lg = fresh({ mode: 'w', wcar: 'LGUPLUS', inet: 'lg-i500' }).F;
    assert.equal(lg.note.chWNote, '인터넷TV 유지일이 비어 있어요. 변경일을 직접 골라 주세요 (관리자가 PC [자료] ⑤ 날 수에 일수를 적으면 먼저 채워져요)');
    assert.equal(lg.value.chWdI, '');
  });
  test('결합 안내: 연계 모바일 요금으로 자동 고른 조건이면 그 말을 붙이고, 직접 고르면 떼요', () => {
    const a = fresh({ mode: 'w', wcar: 'SKB', inet: 'skb-i500', comb: '온가족할인', mobFee: 50000 });
    assert.equal(a.S.combC, '1');
    assert.equal(a.F.note.combNote, '모바일 월 22,000 이상 / 모바일 3300 (연계 모바일 월 50,000원 기준 자동)');
    const b = fresh({ mode: 'w', wcar: 'SKB', inet: 'skb-i500', comb: '온가족할인', mobFee: 50000 }, [['combC', '0']]).F;
    assert.equal(b.note.combNote, '모바일 월 22,000 미만');
  });
  test('결합 목록이 비면 안내 (기타 통신사는 빼고)', () => {
    const none = Object.assign({}, FX.admin, { combos: [] });
    const empty = fresh({ mode: 'w', wcar: 'SKB', inet: 'skb-i500' }, [], none).F;
    assert.equal(empty.note.combNote, '결합 목록이 비어 있어요. 관리 화면 [결합]이나 관리 시트 결합 탭에 넣어 주세요');
    assert.equal(empty.show[noteField('combNote')], true, '설치한 날처럼 결합 표가 빈 때도 안내가 보여요');
    assert.equal(fresh({ mode: 'w', wcar: 'ETC' }, [], none).F.note.combNote, '');
    assert.equal(fresh(MOB, [], none).F.note.csCombNote, '결합 목록이 비어 있어요 (관리 시트 결합 탭)');
  });
  test('보험 안내 칸은 사본처럼 늘 숨김(빈 글)', () => {
    const { S, F } = fresh(MOB);
    assert.ok(S.ins);
    assert.equal(F.note.insNote, '');
    assert.equal(fresh({}).F.note.insNote, '');
  });
  test('draw_cycle_is_fast: 단말·요금제를 바꿔 가며 한 바퀴 200번 평균 100ms 아래', () => {
    const D = calc.prepare(structuredClone(FX.snap), FX.admin);
    const S = calc.settle(D, calc.newState());
    const devs = calc.findDevices(D, S, '').slice(0, 12).map(x => x.v);
    assert.ok(devs.length >= 3);
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) {
      calc.apply(D, S, 'devq', devs[i % devs.length]);
      const ch = calc.choices(D, S);
      if (i % 3 === 1 && ch.plan.length > 1) calc.apply(D, S, 'plan', ch.plan[ch.plan.length - 1][0]);
      calc.settle(D, S);
      const Q = calc.quote(D, S);
      calc.compare3(D, S, Q);
      calc.consult(D, S, Q, TODAY);
      calc.form(D, S, Q, TODAY);
    }
    const avg = (performance.now() - t0) / 200;
    assert.ok(avg < 100, `한 바퀴 평균 ${avg.toFixed(1)}ms`);
  });
});

describe('nextSale', () => {
  test('모바일 → 유선: 앞 단말·요금을 연계 값으로, 색상 칸에 모델명, 상담 칸은 비움', () => {
    const { D, S, Q } = play(caseIn('m_cash_gongsi'));
    S.chPlan = 'x'; S.pre = 5;
    assert.equal(calc.nextSale(D, S, Q, 'w'), S);
    assert.equal(S.mode, 'w');
    assert.equal(S.mob, Q.cur.code);
    assert.equal(S.mobFee, Q.cur.fee);
    assert.equal(S.color, S.mob);
    assert.equal(S.devc, '');
    assert.equal(S.chPlan, '');
    assert.equal(S.pre, 0);
    assert.equal(S.plan, null);
  });
  test('모바일 → 세컨: 모단말 요금제를 세컨 혜택 칸에, 색상은 비움', () => {
    const { D, S, Q } = play(caseIn('m_cash_gongsi'));
    S.color = '블랙';
    calc.nextSale(D, S, Q, 's');
    assert.equal(S.mode, 's');
    assert.equal(S.pbenefit, Q.cur.plan);
    assert.equal(S.color, '');
    assert.equal(S.mob, Q.cur.code);
  });
  test('세컨 혜택 칸은 모바일에서 넘어올 때만', () => {
    const { D, S } = play(caseIn('m_cash_gongsi'));
    S.mode = 's';
    calc.nextSale(D, S, { cur: { plan: '앞 요금제', code: 'X', fee: 1 } }, 's');
    assert.equal(S.pbenefit, '');
    assert.equal(S.mob, '', '세컨에서 넘어오면 연계 값을 새로 잡지 않아요(clearSale은 두고)');
  });
  test('Q가 없으면 연계 값은 빈 값', () => {
    const { D, S } = play(caseIn('m_cash_gongsi'));
    S.mob = 'OLD'; S.mobFee = 1;
    calc.nextSale(D, S, null, 'w');
    assert.equal(S.mob, '');
    assert.equal(S.mobFee, 0);
  });
  test('세컨에서 이어 가면 앞 연계 값은 그대로', () => {
    const { D, S, Q } = play(caseIn('m_cash_gongsi'));
    calc.nextSale(D, S, Q, 's');
    const mob = S.mob;
    calc.nextSale(D, S, calc.quote(D, S), 'w');
    assert.equal(S.mob, mob);
    assert.equal(S.color, mob);
  });
});

describe('판매구분 바꾸기의 색상 칸 (사본 applyMode)', () => {
  test('유선으로 가면 빈 색상 칸에 연계 모델명, 돌아오면 비움. 색상 이름은 유선에서 모델명으로 바뀌어요', () => {
    const { D, S } = fresh(MOB);
    S.mob = 'SM-X';
    calc.apply(D, S, 'sk', 'w');
    assert.equal(S.color, 'SM-X');
    calc.apply(D, S, 'sk', 'm');
    assert.equal(S.color, '');
    S.color = '직접 적은 글';
    calc.apply(D, S, 'sk', 'w');
    assert.equal(S.color, '직접 적은 글');
    calc.apply(D, S, 'sk', 's');
    assert.equal(S.color, '');
    const name = Object.values(D.adm.colors).flat()[0];
    assert.ok(name, '지어낸 자료에 색상 이름이 있어야 해요');
    S.color = name;
    calc.apply(D, S, 'sk', 'w');
    assert.equal(S.color, 'SM-X');
    S.color = name;
    calc.apply(D, S, 'sk', 'm');
    assert.equal(S.color, name);
    S.color = '직접 적은 글';
    calc.apply(D, S, 'sk', 's');
    assert.equal(S.color, '직접 적은 글', '유선이 끼지 않으면 그대로');
    S.mob = name;
    calc.apply(D, S, 'sk', 'w');
    assert.equal(S.color, '직접 적은 글');
    S.color = name;
    calc.apply(D, S, 'sk', 'm');
    assert.equal(S.color, '', '연계 모델명과 같으면 색상 이름이어도 비움');
  });
});

/* ---------- Task 10: 앱 쪽 복사본(3D가 씀)이 정본과 같은 바이트인지. 다르면 맞추는 스크립트를 돌려요 ---------- */
test('app copy is byte-equal', () => {
  // 계획 3D Task 1: 계산 파일·글 도우미·입력 칸 표 셋 모두 앱이 같은 바이트로 써요.
  for (const f of ['sales-calc.js', 'sales-text.js', 'consult-fields.js', 'consult-extra.js']) {
    const main = fs.readFileSync(new URL(`../${f}`, import.meta.url));
    const appUrl = new URL(`../../../app/ui/inv/${f}`, import.meta.url);
    const copy = fs.existsSync(appUrl) ? fs.readFileSync(appUrl) : Buffer.alloc(0);
    assert.ok(main.equals(copy), `${f}: bash inventory/scripts/sync-sales-calc.sh를 돌려 주세요`);
  }
});

test('정답 파일: 사본 시트 메뉴 글에 메뉴(제품) 이름을 남기지 않아요 — 공개 저장소', () => {
  const text = fs.readFileSync(new URL('./sales-golden.json', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /시트 메뉴 [^ ›"]+ ›/);
});

test('판단(사본과 다른 점 ④): 유선 견적의 카드 할인 줄은 고른 실적 구간 금액 — 모바일 칸·월 납부 표와 같아요(사본은 카드 기본 금액)', () => {
  const D = calc.prepare(FX.snap, FX.admin);
  let S = calc.settle(D, Object.assign(calc.newState(), { mode: 'w', wcar: 'KT' }));
  for (const [k, v] of [['inet', 'kt-i500'], ['card', 'DC카드'], ['cardSel', '211'], ['cardTier', '1']]) S = calc.apply(D, S, k, v).S;
  const W = calc.quoteWired(D, S);
  assert.equal(W.cur.cardName, '[하나] KT 하나 청구할인');
  assert.equal(W.cur.cardDisc, 15000, '70만원 이상 구간 금액');
  assert.equal(W.cur.cardDisc, calc.cardDiscNow(D, S));
  const base = D.car.KT.cardsV.post.find(r => String(r[0]) === '211');
  assert.equal(base[2], 11000, '사본 유선 줄이 보이는 카드 기본 금액은 다름');
});
