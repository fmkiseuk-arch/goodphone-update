// 상담 계산 파일 시험(노드 내장 `node:test`). 정답은 사본 코드를 직접 돌려 만든 `sales-golden.json`이에요.
// 자료는 모두 지어낸 것이에요(`sales-fixture.json`). 정답 다시 만들기는 `inventory/scripts/sales-oracle/README.md`를 봐요.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const G = JSON.parse(fs.readFileSync(new URL('./sales-golden.json', import.meta.url), 'utf8'));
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
