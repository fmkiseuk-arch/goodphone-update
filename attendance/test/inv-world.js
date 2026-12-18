// 재고 입구 시험이 같이 쓰는 세상과 봉투(f9 재고 입구 · f10 판매 장부). f9에 있던 것을 그대로 옮겼어요.
const crypto = require('crypto');
const { createGas } = require('./gas-mock');

// 스크립트 안에서 만든 배열·객체를 평범한 값으로 바꿔서 비교해요
const plain = (x) => JSON.parse(JSON.stringify(x));
const KEY = 'test-key-' + 'x'.repeat(34); // 43자
const GENKEY = Buffer.alloc(32, 7).toString('base64');
const SERVER = '0a'.repeat(16), OTHER = '0b'.repeat(16), EPOCH = '1e'.repeat(16), EPOCH2 = '2e'.repeat(16);
const ADMIN = '582941';
const TOKEN = '123456789:' + 'A'.repeat(35);
const T0 = Date.parse('2026-12-04T14:00:00+09:00'); // world()의 시계

// setup이 남기는 진행 글은 시험 출력에 안 보이게 해요(오류 글은 그대로 보여요)
function quiet(g, fn) {
  const c = g.gs.console;
  g.gs.console = { log() {}, info() {}, warn: (...a) => c.warn(...a), error: (...a) => c.error(...a) };
  try { return fn(); } finally { g.gs.console = c; }
}

// [인사] 김시험·박시험·이시험의 입사일 2020-01-01
function hrFill(g) {
  for (const n of ['김시험', '박시험', '이시험']) {
    g.gs.MEMO_ = {};
    if (!g.gs.hrFind_(n)) g.gs.syncHr_();
    g.gs.hrWrite_(g.gs.hrFind_(n).row, { start: '2020-01-01' });
  }
  g.gs.MEMO_ = {};
}

// 2026-12-04(금) 14:00. [매장] 가게하나(10:00-20:00, 점장 박시험)·가게둘(12:00-21:00)
// [직원] 2줄 김시험(가게하나, PIN 0123) · 3줄 박시험(가게하나, 246813) · 4줄 이시험(가게둘, PIN 없음) · 5줄 최시험(가게둘, 5678, 재직 X) · 6줄 테스트(가게하나, 1357)
// [인사] 김시험·박시험·이시험의 입사일 2020-01-01. [설정] 관리자PIN=ADMIN, 위치확인=안함, 인사정보필수=안함, 앱시작일=2026-01-01
// 속성 invKey=KEY, invGenKey=GENKEY, inv:active=SERVER (world({claim:false})면 inv:active 없이)
function world({ claim = true } = {}) {
  const g = createGas({ now: T0 });
  quiet(g, () => {
    g.gs.setup();
    g.sheet('매장').getRange(2, 1, 2, 7).setValues([
      ['가게하나', '10:00', '20:00', '', '', '', ''],
      ['가게둘', '12:00', '21:00', '', '', '', ''],
    ]);
    g.sheet('매장').getRange(2, 8).setValue('박시험');
    //  이름 매장 PIN 시급 월 화 수 목 금 토 일 재직 등록폰 새폰요청
    g.sheet('직원').getRange(2, 1, 5, 14).setValues([
      ['김시험', '가게하나', '0123', 10320, '', '', '', '', '', '', '', '', '', ''],
      ['박시험', '가게하나', '246813', 12000, '', '', '', '', '', '', '', '', '', ''],
      ['이시험', '가게둘', '', 10320, '', '', '', '', '', '', '', '', '', ''],
      ['최시험', '가게둘', '5678', 10320, '', '', '', '', '', '', '', 'X', '', ''],
      ['테스트', '가게하나', '1357', 10320, '', '', '', '', '', '', '', '', '', ''],
    ]);
    g.gs.setSetting_('관리자PIN', ADMIN);
    g.gs.setSetting_('위치확인', '안함');
    g.gs.setSetting_('인사정보필수', '안함');
    g.gs.setSetting_('앱시작일', '2026-01-01');
    g.gs.setup(); // 새 직원 줄을 휴무표·[인사]에
    hrFill(g);
  });
  g.props.set('invKey', KEY);
  g.props.set('invGenKey', GENKEY);
  if (claim) g.props.set('inv:active', SERVER);
  g.gs.MEMO_ = {};
  return g;
}

// 봉투 {key:KEY, op, req:새 UUID, server:SERVER, epoch:EPOCH, ...extra, ...over}. over의 값이 undefined면 그 칸을 빼요
function envelope(op, extra = {}, over = {}) {
  const b = { key: KEY, op, req: crypto.randomUUID(), server: SERVER, epoch: EPOCH, ...extra, ...over };
  for (const k of Object.keys(over)) if (over[k] === undefined) delete b[k];
  return b;
}
// → 답 객체
function post(g, op, extra = {}, over = {}) { return raw(g, JSON.stringify(envelope(op, extra, over))); }
// → 답 객체. 본문 글을 그대로 보내요(contents가 undefined면 postData 없이)
function raw(g, contents) {
  const e = { parameter: {}, parameters: {} };
  if (contents !== undefined) e.postData = { contents, length: contents.length, type: 'application/json', name: 'postData' };
  return JSON.parse(g.gs.doPost(e).getContent());
}

module.exports = { KEY, GENKEY, SERVER, OTHER, EPOCH, EPOCH2, ADMIN, TOKEN, T0, plain, quiet, hrFill, world, envelope, post, raw };
