/**
 * 굳폰 출퇴근 — 한 파일 버전 (자동으로 만든 파일이에요. 고칠 땐 attendance/ 의 원본을 고치고 node attendance/build.js)
 *
 * 처음 설치: 구글 시트 → 확장 프로그램 → Apps Script → 원래 있던 내용을 지우고 이 파일 전체를 붙여넣기
 *        → 저장 → 위쪽에서 setup 고르고 ▶ 실행(권한 허용) → 배포 → 새 배포 → 웹 앱
 *          (실행: 나 / 액세스: 모든 사용자) → 배포 → 나온 주소가 직원 화면, 주소 뒤에 ?page=admin 이 사장님 화면
 * 코드를 바꿨을 때: 이 파일 전체를 다시 붙여넣기 → 저장 → setup ▶ 실행(권한을 물으면 허용)
 *        → 배포 → 배포 관리 → 연필(수정) → 버전: 새 버전 → 배포. "새 배포"를 누르면 주소가 바뀌어요(재고 서버 연결도 끊겨요)
 */

var SHEET_ID = '';

var TEST_NAME = '테스트';
var SHEETS = { set: '설정', store: '매장', staff: '직원', change: '근무변경', log: '출퇴근기록', suspect: '의심기록', req: '요청', sub: '대체휴무', hr: '인사' };
var MONTH_PREFIX = '휴무표 '; // 예전 휴무표 탭 이름 앞말('휴무표 2026-11'). 이제는 '26.11'처럼 짧게 만들고, 예전 탭은 이름을 바꿔요(monthRename_)
var RENAMED_ = false; // 이번 실행에서 예전 이름 탭을 바꿔 봤는지
var DOW = ['일', '월', '화', '수', '목', '금', '토'];

var STAFF_HEAD = ['이름', '매장', 'PIN', '시급', '월', '화', '수', '목', '금', '토', '일', '재직', '등록폰', '새폰요청', '동의', '텔레그램'];
var EASY_PINS = ['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321', '0123', '1212', '1004', '2580'];
var STAFF_FMT = { '시급': '#,##0' }; // 나머지는 모두 글자(@)
var STORE_HEAD = ['매장', '출근', '퇴근', '위도', '경도', '반경(m)', '메모', '점장', '최대휴무', '월휴무', '최소인원'];
var MT = { no: 0, store: 1, name: 2, off: 3, used: 4, carry: 5, grant: 6, left: 7, late: 8, full: 9, day1: 10, memo: 41 };
var FULL_BREAK = '결근|무단';
var AWAY_MARK = '휴직'; // 휴직 기간 칸에 적는 말. 이 말이 낀 달은 만근이 아니에요
var FULL_NOTE = '그 달에 결근(결근?·무단)이 없으면 만근이에요. 휴무·월차·반차·대체·무급·지각은 괜찮아요.\n' +
  '결근을 무급으로 바꿔 주면(사장님 승인) 만근이 돼요. 입사한 달도 입사일 뒤로 결근이 없으면 만근이에요.\n' +
  '달이 끝나기 전에는 "만근 예정"이에요. 만근이면 다음 달 부여에 월차 1개가 생겨요.';
var GRANT_NOTE = '전달이 만근이면 1이에요(12월 만근분은 1월에). 숫자를 직접 적으면 그 값을 써요(사장님 재량).';
var CARRY_NOTE = '지난달 잔여. 1월은 0이에요(해를 넘겨 이월 안 돼요).';
var OFF_RE = /휴|쉼|월차|반차|무급|명절|추석|설날|여름|동원|예비군|출산|무단|퇴사|병가|경조|부고|기타|^\s*대체\s*$/;
var ABSENT_RE = /결근|무단/;
var OFF_KINDS = ['휴무', '월차', '반차', '대체', '무급', '휴가', '병가', '경조', '예비군', '기타'];
var KIND_NAME = { '정정': '기록 정정', '휴무': '휴무', '월차': '월차', '반차': '반차', '대체': '대체휴무', '무급': '무급', '대타': '대타', '취소': '휴무 취소',
  '휴가': '휴가', '병가': '병가', '경조': '경조 휴가', '예비군': '예비군', '기타': '기타', '외근': '외근·교육', '바꾸기': '휴무 바꾸기', '퇴사': '퇴사',
  '조퇴': '조퇴', '외출': '외출' };
var WISH_KINDS = ['휴무', '월차', '휴가', '병가', '경조', '예비군', '무급', '기타'];
var WISH_RE = /^(휴무|월차|휴가|병가|경조|예비군|무급|기타)\?$/;
var WHY_KINDS = ['휴가', '병가', '경조', '예비군', '무급', '기타'];
var SUSPECT_HEAD = ['일시', '이름', '구분', '내용'];
var REQ_HEAD = ['번호', '요청일시', '이름', '종류', '날짜', '내용', '사유', '상태', '대타', '처리일시', '보낼곳', '점장확인', '증빙'];
var R = { id: 0, at: 1, name: 2, kind: 3, date: 4, what: 5, reason: 6, state: 7, taker: 8, done: 9, route: 10, mgr: 11, proof: 12 };
var PROOF_FOLDER = '출퇴근 증빙';
var PROOF_MAX = 5 * 1024 * 1024; // 사진 글자 수(base64) 한도. 화면이 줄여서 보내서 보통 0.3MB쯤이에요
var SUB_HEAD = ['날짜', '이름', '구분', '일수', '사유', '기록일시'];
var SUB_FMT = ['@', '@', '@', '0.0', '@', '@'];
var CHANGE_HEAD = ['날짜', '이름', '근무시간', '메모'];
var LOG_HEAD = ['날짜', '요일', '이름', '예정출근', '예정퇴근', '출근', '퇴근',
  '지각(분)', '조퇴(분)', '근무(분)', '차감액', '출근거리(m)', '퇴근거리(m)', '메모', '찍은매장', '매장'];
var LOG_FMT = ['@', '@', '@', '@', '@', '@', '@', '0', '0', '0', '#,##0', '0', '0', '@', '@', '@'];
var C = { date: 0, dow: 1, name: 2, sIn: 3, sOut: 4, tIn: 5, tOut: 6,
  late: 7, early: 8, work: 9, deduct: 10, dIn: 11, dOut: 12, memo: 13, place: 14, store: 15 };

var K = {
  store: '상호', adminPin: '관리자PIN',
  radius: '허용반경(m)', mode: '위치확인', device: '폰확인', grace: '지각유예(분)',
  email: '알림이메일', alertMin: '알림기준(분)', tgToken: '텔레그램토큰', tgChat: '텔레그램채팅ID', tgBot: '텔레그램봇',
  remind: '출근전알림(분)', wishWin: '휴무신청기간', wishBlock: '휴무금지일',
  mgrAlert: '점장알림',
  outCheck: '퇴근확인',
  holAdd: '공휴일추가', holDel: '공휴일제외', subMode: '대체휴무적립', start: '앱시작일',
  alias: '예전매장이름', oldSrc: '예전휴무표주소', joinCode: '입사코드', hrMust: '인사정보필수',
  backup: '자동백업', // 매주 새벽 시트 전체를 구글 드라이브 [출퇴근 백업] 폴더에 사본으로(켬/끔)
  docsIn: '입사서류목록', docsOut: '퇴사정리목록',
  probMonths: '수습개월', leaveRule: '경조휴가',
  staffCode: '직원코드', // 직원 화면 입장 코드(링크만으로는 이름 목록이 안 보이게)
};
var LEAVE_RULE = '본인 결혼 5, 자녀 결혼 1, 배우자 출산 20, 부모·배우자 사망 5, 배우자 부모 사망 5, 조부모 사망 3, 형제자매 사망 3';
var DOCS_IN = '근로계약서, 신분증 사본, 통장 사본, 개인정보 보안 서약서';
var DOCS_OUT = '사직서, 매장 열쇠·출입카드, 유니폼·명찰, 업무폰·태블릿, 전산 아이디 정리, 인수인계';
var SETTINGS = [
  [K.store, '굳폰', '직원 화면 맨 위에 보이는 이름'],
  [K.adminPin, '0000', '사장님 화면 비밀번호. 꼭 바꾸세요'],
  [K.radius, '100', '매장에서 이 거리(m) 안에서만 찍혀요([매장] 탭에 매장별로 따로 정해도 돼요). 실내 GPS 오차는 최대 100m까지 봐줘요'],
  [K.mode, '필수', '필수: 등록된 매장 근처에서만 찍힘(어느 매장이든) / 기록만: 위치는 남기고 어디서든 찍힘 / 안함'],
  [K.device, '필수', '필수: 직원마다 처음 찍은 폰에서만 찍힘. 폰을 바꾸면 사장님 승인 필요 / 안함'],
  [K.grace, '0', '이 시간(분)까지 늦은 건 지각으로 안 봐요. 넘으면 늦은 시간 전체가 지각'],
  [K.email, '', '알림 받을 메일 주소. 텔레그램을 연결하면 텔레그램으로 가고, 안 되면 이 메일로 가요'],
  [K.alertMin, '10', '출근 예정 시간에서 몇 분 지나도 안 찍으면 알림을 보낼지'],
  [K.tgToken, '', '텔레그램 봇 토큰. 사장님 화면 [설정] 탭에서 넣으면 돼요. 남에게 보여주지 마세요'],
  [K.tgChat, '', '알림 받을 텔레그램 채팅 번호. 사장님 화면에서 [연결 확인]을 누르면 채워져요'],
  [K.tgBot, '', '텔레그램 봇 아이디. 토큰을 저장하면 저절로 채워져요. 직원이 앱에서 알림을 켤 때 써요'],
  [K.remind, '20', '텔레그램 알림을 켠 직원에게 출근 몇 분 전에 알려줄지(10분마다 확인해서 ±5분, 그 전에 출근을 찍으면 안 가요). 0이면 안 보내요'],
  [K.outCheck, '안함', '안함: 퇴근을 안 찍어도 알림·안내를 안 보내요(찍으면 기록은 남아요) / 함: 퇴근 예정 10분 뒤 본인에게 알리고, 직원 화면 "퇴근 누락" 안내·밤 마감 정리·[월별] 확인할 것에 보여요'],
  [K.mgrAlert, '켬', '켬: 점장에게 그 매장 소식(출근 안 찍은 직원, 늦어요, 새 직원 입사, 지점 이동, 퇴사)을 텔레그램으로 보내요. 점장이 직원 화면 맨 아래에서 텔레그램 알림을 켜야 가요 / 끔: 점장에게 안 보내요(사장님 알림은 그대로)'],
  [K.wishWin, '20-25', '직원이 앱에서 다음 달 휴무를 고를 수 있는 날짜(매달 20~25일). 비우면 언제든 고를 수 있어요'],
  [K.wishBlock, '', '휴무를 고를 수 없는 날. 예: 12/24, 12/31 (해마다) 또는 2026-12-24'],
  [K.holAdd, '', '앱에 없는 공휴일·회사 쉬는 날 더하기. 예: 2027-05-03 대체공휴일, 2026-12-31 회사휴무'],
  [K.holDel, '', '앱에 들어 있는 공휴일 빼기. 예: 2026-05-01'],
  [K.subMode, '휴무날만', '대체휴무 쌓기. 휴무날만: 쉬는 날 출근하면 / 휴무날·공휴일: 공휴일에 출근해도 / 안함'],
  [K.start, '', '직원들이 실제로 출퇴근을 찍기 시작하는 날. 예: 2026-12-01. 비워 두면 "시작 전"이라 미출근 알림·결근? 표시·하루 마감 알림을 안 해요(찍는 건 돼요. 텔레그램을 켠 직원의 출근 전 알림은 가요). 사장님 화면 [설정]에서 정해도 돼요'],
  [K.alias, '아라=검단, 사무실(영)=사무실(왕)', '예전에 쓰던 매장 이름을 지금 [매장] 탭 이름으로 맞춰요. 예: 옛이름=지금이름, 옛이름2=지금이름2 (예전 휴무표 가져오기·1년 보기에 써요)'],
  [K.oldSrc, '', '예전 휴무표 구글 시트 주소. 사장님 화면 [설정] → 예전 휴무표 가져오기에서 넣으면 여기에 기억돼요'],
  [K.backup, '켬', '켬: 매주 한 번(보통 월요일 새벽 3~6시) 이 시트 전체를 구글 드라이브 [출퇴근 백업] 폴더에 사본으로 저장해요. 최근 8개만 남기고 오래된 것은 휴지통으로 옮겨요 / 끔: 안 해요'],
  [K.staffCode, '', '직원 화면 입장 코드(숫자 4~6자리). 정해 두면 링크만 알아서는 직원 이름 목록이 안 보이고, 처음 한 번 이 코드를 넣어야 해요(그 폰은 기억해요). 이미 등록된 폰은 코드 없이 바로 열려요. 비우면 누구나 이름 목록을 봐요. 사장님 화면 [설정]에서 정하세요'],
  [K.joinCode, '', '입사 등록 때 넣는 숫자 4자리. 사장님이(또는 사장님께 들은 점장이) 신입에게 알려줘요. 입사 링크(사장님 화면 [설정])에는 코드가 들어 있어요. 비워 두면 코드 없이 등록할 수 있어요(주소만 알면 누구나 보낼 수 있으니 정해 두는 걸 권해요). 사장님 화면 [설정]에서 정해도 돼요'],
  [K.docsIn, DOCS_IN, '인사 카드의 입사 서류 체크 칸에 나오는 항목(쉼표로 나눠 적어요). 받은 것만 체크해 두면 누가 뭘 안 냈는지 보여요'],
  [K.docsOut, DOCS_OUT, '인사 카드의 퇴사 정리 체크 칸에 나오는 항목(쉼표로 나눠 적어요). 퇴사 예정·퇴사한 직원 카드에 나와요'],
  [K.leaveRule, LEAVE_RULE, '경조 휴가 규정: "경조사 일수"를 쉼표로(예: 본인 결혼 5). 직원이 [휴무 신청] → 경조를 고르면 이 목록에서 고르고, 근무하는 날 기준 그 일수까지만 보낼 수 있어요. 배우자 출산 20일은 법으로 정한 휴가예요(남녀고용평등법, 출산 후 120일 안). 비우면 고르지 않고 일수 제한도 없어요'],
  [K.probMonths, '3', '입사 등록을 승인할 때 인사 카드 "수습 끝"을 입사일부터 이 개월 수로 채워요(0이면 안 채워요). 수습 끝·계약 끝은 30일 전·7일 전·전날 밤 마감 정리와 사장님 화면 [오늘]에 알려줘요'],
  [K.hrMust, '필수', '필수: 인사 정보(주민등록번호·휴대폰·주소·은행·계좌번호·비상연락처·입사일)를 다 넣어야 출근이 찍혀요 / 안함: 안내만 하고 막지 않아요(출근이 몰려 곤란할 때 잠깐)'],
];

var HOLIDAYS = {
  '2026-01-01': '신정', '2026-02-16': '설 연휴', '2026-02-17': '설날', '2026-02-18': '설 연휴',
  '2026-03-01': '삼일절', '2026-03-02': '대체공휴일', '2026-05-01': '노동절', '2026-05-05': '어린이날',
  '2026-05-24': '부처님오신날', '2026-05-25': '대체공휴일', '2026-06-03': '지방선거', '2026-06-06': '현충일',
  '2026-07-17': '제헌절', '2026-08-15': '광복절', '2026-08-17': '대체공휴일',
  '2026-09-24': '추석 연휴', '2026-09-25': '추석', '2026-09-26': '추석 연휴',
  '2026-10-03': '개천절', '2026-10-05': '대체공휴일', '2026-10-09': '한글날', '2026-12-25': '성탄절',
  '2027-01-01': '신정', '2027-02-06': '설 연휴', '2027-02-07': '설날', '2027-02-08': '설 연휴', '2027-02-09': '대체공휴일',
  '2027-03-01': '삼일절', '2027-05-01': '노동절', '2027-05-05': '어린이날', '2027-05-13': '부처님오신날',
  '2027-06-06': '현충일', '2027-07-17': '제헌절', '2027-08-15': '광복절', '2027-08-16': '대체공휴일',
  '2027-09-14': '추석 연휴', '2027-09-15': '추석', '2027-09-16': '추석 연휴',
  '2027-10-03': '개천절', '2027-10-04': '대체공휴일', '2027-10-09': '한글날', '2027-10-11': '대체공휴일',
  '2027-12-25': '성탄절', '2027-12-27': '대체공휴일',
};


function doGet(e) {
  var q = (e && e.parameter) || {};
  if (q.vcf) return contactOut_(q.vcf, q.dl === '1'); // 사장님 화면 [연락처 저장]
  var admin = q.page === 'admin';
  var name = admin ? 'Admin' : 'Index';
  var out = typeof PAGES !== 'undefined' && PAGES[name]
    ? HtmlService.createHtmlOutput(PAGES[name])
    : HtmlService.createHtmlOutputFromFile(name);
  return out.setTitle(admin ? '출퇴근 관리' : '출퇴근')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function doPost(e) {
  var res;
  try {
    res = invDoor_(e);
  } catch (err) {
    var x = err && err.inv;
    if (x) {
      res = { ok: false, code: x.code, msg: INV_MSG_[x.code] };
      Object.keys(x.extra || {}).forEach(function (k) { res[k] = x.extra[k]; });
    } else {
      console.error('[inv] ' + ((err && err.invOp) || '?') + ': ' + String(err && err.message).slice(0, 160));
      res = { ok: false, code: 'internal', msg: INV_MSG_.internal };
    }
  }
  res.now = Date.now();
  return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
}


function getStaffList(code, device) {
  var set = settings_();
  var stores = stores_();
  var active = staff_().filter(function (p) { return p.active; });
  var mgr = {}, managers = [];
  stores.forEach(function (st) {
    var m = managersOf_(st.name);
    if (m.length) mgr[st.name] = m.join(', ');
    m.forEach(function (n) { if (managers.indexOf(n) < 0) managers.push(n); });
  });
  var out = {
    store: set.store,
    mode: set.mode,
    stores: stores.map(function (st) { return st.name; }),
    joinCode: !!set.joinCode, // 입사 등록 때 코드를 물어볼지(코드 자체는 안 보내요)
    staffCode: !!set.staffCode, // 직원 화면 입장 코드를 쓰는지(코드 자체는 안 보내요)
    appUrl: (function () { try { return ScriptApp.getService().getUrl() || ''; } catch (err) { return ''; } })(), // '내 전용 주소'를 만들 때 써요
    managers: managers,
    leaveRules: set.leaveRules, // 경조 휴가 규정(휴무 신청 → 경조에서 골라요)
    locked: false, mgr: {}, staff: [],
  };
  var view = function (list) {
    return sortByStore_(list, stores).map(function (p) { return { name: p.name, store: p.store, pin: !!p.pin, agreed: p.agreed, test: p.name === TEST_NAME }; });
  };
  var dev = cleanDevId_(device);
  var gate = staffGate_(set, code, dev);
  if (gate.ok) { out.mgr = mgr; out.staff = view(active); return out; }
  var mine = dev ? active.filter(function (p) { return hasDev_(p, dev); }) : [];
  if (mine.length) { out.mgr = mgr; out.staff = view(mine); out.only = true; return out; } // 이 폰에 등록된 사람만(코드 없이)
  out.locked = true;
  if (gate.bad) out.codeBad = true;
  if (gate.many) out.tooMany = true;
  return out;
}

function staffGate_(set, code, dev) {
  if (!set.staffCode) return { ok: true };
  var c = String(code == null ? '' : code).replace(/\D/g, '');
  var cache = CacheService.getScriptCache(), gen = PropertiesService.getScriptProperties().getProperty('staffGen') || '0';
  var k = 'fail:scode:' + gen + ':' + (dev || 'n'), n = Number(cache.get(k) || 0), all = Number(cache.get('fail:scode:all') || 0);
  if (n >= 5 || all >= 30) return { many: true };
  if (!c) return {};
  if (c === set.staffCode) { if (n) cache.remove(k); return { ok: true }; }
  cache.put(k, String(n + 1), 600);
  cache.put('fail:scode:all', String(all + 1), 600);
  return { bad: true };
}

function staffCodeNeed_(set, code, device, p) {
  if (!set.staffCode) return;
  var dev = cleanDevId_(device);
  if (p && dev && hasDev_(p, dev)) return;
  var g = staffGate_(set, code, dev);
  if (g.many) throw new Error('직원 코드를 여러 번 틀려서 10분 동안 막혔어요. 잠시 뒤에 다시 해 주세요.');
  if (!g.ok) throw new Error('직원 코드를 먼저 넣어주세요. 점장님·사장님께 받은 숫자예요.');
}

function adminSetStaffCode(pin, code) {
  adminAuth_(pin);
  code = String(code == null ? '' : code).replace(/\D/g, '');
  if (code && !/^\d{4,6}$/.test(code)) throw new Error('직원 코드는 숫자 4~6자리로 정해주세요.');
  if (code && EASY_PINS.indexOf(code) >= 0) throw new Error('너무 쉬운 번호예요(1234, 0000 같은). 다른 번호로 정해주세요.');
  setSetting_(K.staffCode, code);
  CacheService.getScriptCache().remove('fail:scode:all');
  var sp = PropertiesService.getScriptProperties();
  sp.setProperty('staffGen', String((Number(sp.getProperty('staffGen')) || 0) + 1));
  return adminToday(pin);
}

function getToday(name, pin) {
  var p = person_(name);
  var t = todayFor_(p);
  if (!p.pin || !String(pin == null ? '' : pin).trim()) return maskToday_(t);
  checkPin_(p, pin);
  return t;
}

function todayFor_(p) {
  var now = nowKst_();
  var found = findLog_(sheet_(SHEETS.log), now.date, p.name);
  if (found) return todayOf_(found.vals);
  var s = schedFor_(p, now.date);
  return { date: now.date, sIn: s ? fmtTime_(s.start) : '', sOut: s ? fmtTime_(s.end) : '', tIn: '', tOut: '' };
}

function maskToday_(t) { return { date: t.date, sIn: t.sIn, sOut: t.sOut, tIn: '', tOut: '', masked: true }; }

function punch(req) {
  req = req || {};
  var type = req.type === 'out' ? 'out' : 'in';
  var now = nowKst_();
  var set = settings_();
  var people = staff_();
  var p = person_(req.name, people);
  if (!p.pin) staffCodeNeed_(set, req.scode, req.device, p); // 비밀번호가 없는 이름을 처음 차지할 때는 직원 코드도
  checkPin_(p, req.pin, true, req.device);
  checkAgree_(p, req);
  var hst = set.hrMust === '안함' ? { state: 'ok' } : hrStatus_(p);
  if (hst.state !== 'ok' && !(p.deviceIds || []).length) {
    if (type === 'in' || !todayIn_(p.name, now)) throw new Error(type === 'in' ? tryBlock_(set, p, req, now, people, hst) : hrBlockMsg_(hst));
  }
  try { checkDevice_(set, p, req, people); } catch (err) { if (type === 'in') tryNote_(set, p, req, now, 'phone', people); throw err; }
  if (hst.state !== 'ok' && type === 'in') throw new Error(tryBlock_(set, p, req, now, people, hst));
  var needIn = hst.state !== 'ok' ? hrBlockMsg_(hst) : ''; // 퇴근은 그날(자정 넘기면 어제) 출근 기록을 닫을 때만
  var place = checkPlace_(set, req, p, now);
  var gps = place.store && typeof place.dist === 'number' ? { store: place.store, dist: place.dist, acc: Math.round(Math.max(Number(req.acc) || 0, 0)) } : null;
  var sched = schedFor_(p, now.date); // 오늘 근무시간도 미리 읽어 둬요
  var away = place.store && p.store && place.store !== p.store ? storeOf_(place.store) : null;
  if (!away) {
    var ts = typedAway_(set, p, now.date, place, req);
    if (ts) { away = ts; place = { dist: place.dist, store: ts.name, memo: (place.memo ? place.memo + ', ' : '') + '휴무표에 적힌 지원 매장' }; }
  }
  if (away && sched && away.open != null && !changes_().some(function (r) { return parseDate_(r[0]) === now.date && String(r[1]).trim() === p.name; })) {
    sched = { start: away.open, end: away.close };
  }
  var at = now, tmemo = '', t0 = type === 'in' ? tryGet_(now.date, p.name) : null;
  if (t0 && t0.why === 'hr' && t0.min <= now.min && now.min - t0.min <= TRY_MIN && (set.device === '안함' || t0.dev === cleanDevId_(req.device))) {
    at = { date: now.date, time: t0.time, min: t0.min, ym: now.ym, dow: now.dow };
    tmemo = '처음 누른 시각으로 적음(' + (TRY_WHY[t0.why] || '출근이 막힘') + ' · 막힌 게 풀린 뒤 ' + now.time + '에 다시 누름)';
  }
  var w = punchWrite_(set, p, type, at, place, sched, away, tmemo, needIn);
  var v = w.v;
  if (tmemo) {
    tryDone_(now.date, p.name);
    logSuspect_(p.name, '처음 누른 시각으로 적음', '다시 눌러서 출근 ' + t0.time + '로 적음 (' + now.time + '에 · ' + (TRY_WHY[t0.why] || '출근이 막힘') + tryDist_(t0) + ')');
  }
  if (type === 'in' && awayOn_(p.name, now.date)) {
    try { notify_(set, '휴직 중인 직원이 출근을 찍었어요', p.name + (p.store ? ' (' + p.store + ')' : '') + ' ' + now.time + '\n복직이면 사장님 화면 [직원] → 인사 카드에서 [휴직 끝내기]를 눌러주세요.', { silent: true }); } catch (err) { console.error(err); }
  }
  if (p.newPin) setStaffCell_(p.row, 'PIN', p.newPin);
  if (p.newAgree) setStaffCell_(p.row, '동의', now.date + ' ' + now.time);
  return {
    type: type, time: at.time, first: tmemo ? 1 : 0, // first: 막혔던 출근을 처음 누른 시각으로 적었어요
    late: toNum_(v[C.late]), early: toNum_(v[C.early]), work: v[C.work] === '' ? null : toNum_(v[C.work]),
    today: w.prevDay ? todayFor_(p) : todayOf_(v), weakPin: weakPin_(p, people), place: place.memo || '', // 자정 넘긴 퇴근은 어제 줄에 적었으니 화면에는 오늘 상태를
    support: type === 'in' && away ? away.name : '', // 다른 매장에서 출근 = 지원 근무로 적었어요
    prevDay: w.prevDay, // 자정을 넘겨 찍은 퇴근이면 어제 날짜
    gps: gps, // {store, dist, acc}: 위치로 찾은 매장까지 거리(m)와 GPS 오차(m). 위치를 안 봤으면 null
    renewed: p.renewed || '', // 'ios': 아이폰 폰 번호를 새로 맞췄어요(내 전용 주소 안내) · 'pc': PC 대신 이 폰을 등록했어요
  };
}

function typedAway_(set, p, date, place, req) {
  if (!p.store) return null;
  var typed = supportOf_(dayMark_(p.name, date), storeNames_());
  var ts = typed && typed !== p.store ? storeOf_(typed) : null;
  if (!ts) return null;
  if (!place.store) return ts;
  if (place.store !== p.store || !req || typeof req.lat !== 'number' || typeof req.lng !== 'number' || ts.lat == null || ts.lng == null) return null;
  var acc = Math.max(Number(req.acc) || 0, 0);
  return distance_(ts.lat, ts.lng, req.lat, req.lng) - Math.min(acc, 100) <= (ts.radius || set.radius) ? ts : null;
}

function punchWrite_(set, p, type, now, place, sched, away, memo, needIn) {
  var v, prevDay = '';
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('지금 찍는 사람이 많아서 잠깐 밀렸어요. 다시 한 번 눌러주세요.');
  try {
    var sh = sheet_(SHEETS.log);
    var found = findLog_(sh, now.date, p.name);
    if (type === 'out' && now.min < 5 * 60 && !(found && found.vals[C.tIn])) {
      var yday = addDays_(now.date, -1);
      var prev = findLog_(sh, yday, p.name);
      if (prev && prev.vals[C.tIn] && !prev.vals[C.tOut]) { found = prev; prevDay = yday; }
    }
    if (needIn && !(found && found.vals[C.tIn])) throw new Error(needIn);
    var row;
    if (found) {
      row = found.row;
      v = found.vals.slice();
    } else {
      row = Math.max(sh.getLastRow(), 1) + 1;
      v = newLogRow_(now.date, p, sched);
      var held = PropertiesService.getScriptProperties().getProperty(dayMemoKey_(p.name, now.date));
      if (held) v[C.memo] = addMemo_(v[C.memo], held);
    }
    if (type === 'in') {
      if (v[C.tIn]) throw new Error('오늘은 이미 ' + v[C.tIn] + '에 출근을 찍었어요.');
      v[C.tIn] = now.time;
      v[C.dIn] = place.dist;
      var ahead = lateMemo_(p.name, now.date); // [늦어요]로 미리 알린 날: 기록 메모에 '미리 알림: 20분'(지각은 평소처럼 적혀요)
      if (ahead) v[C.memo] = addMemo_(v[C.memo], ahead);
      if (away && sched) { // 지원 간 매장 시간으로 예정 시간을 적어요(이미 있던 줄이어도)
        v[C.sIn] = fmtTime_(sched.start);
        v[C.sOut] = sched.end != null ? fmtTime_(sched.end) : '';
        v[C.memo] = addMemo_(v[C.memo], '지원 근무(' + place.store + ') 시간 기준');
      }
      if (away && !v[C.place]) v[C.place] = place.store;
    } else {
      if (v[C.tOut]) v[C.memo] = addMemo_(v[C.memo], '퇴근 다시 찍음(이전 ' + v[C.tOut] + ')');
      if (!v[C.tIn]) v[C.memo] = addMemo_(v[C.memo], '출근 기록 없음');
      v[C.tOut] = now.time;
      v[C.dOut] = place.dist;
    }
    if (place.store && !v[C.place]) v[C.place] = place.store;
    if (!v[C.store]) v[C.store] = p.store || '';
    if (place.memo) v[C.memo] = addMemo_(v[C.memo], place.memo);
    if (memo) v[C.memo] = addMemo_(v[C.memo], memo);
    applyCalc_(v, p.wage, set.grace);
    writeLog_(sh, row, v);
    if (type === 'in') {
      syncLateMark_(now.date, p.name, v);
      var mg = monthGrid_(now.ym);
      if (p.name !== TEST_NAME && !(mg && mg.rows[p.name])) {
        var hd = hrDates_()[p.name], hh = hd && hd.start && hd.start > now.date ? hrFind_(p.name) : null;
        if (hh) {
          hrWrite_(hh.row, { start: now.date, reg: addMove_(hh.reg, now.date + ' 입사일 전에 출근해서 입사일을 당김(' + hd.start + ' → ' + now.date + ')').slice(-200) });
          ensureMonth_(now.ym);
          syncLateMark_(now.date, p.name, v);
        }
      }
    }
  } finally {
    lock.releaseLock();
  }
  return { v: v, prevDay: prevDay };
}

function proxyPunch(cred, name, type, reason) {
  var a = auth_(cred);
  var set = a.set;
  reason = clean_(reason, 60);
  if (!reason) throw new Error('이유를 적어주세요. (예: 폰 방전, 폰 고장)');
  var p = person_(name);
  if (!canSee_(a, p)) throw new Error('점장님 매장 직원만 대신 찍을 수 있어요.');
  if (a.role === 'manager' && a.name === p.name) throw new Error('본인 출퇴근은 대신 찍을 수 없어요. 사장님께 말씀해주세요.');
  type = type === 'out' ? 'out' : 'in';
  var now = nowKst_();
  var who = a.role === 'admin' ? '사장님' : a.name + ' 점장';
  var pl = { dist: '', store: '', memo: '' }, sch = schedFor_(p, now.date), aw = null;
  var ts = type === 'in' ? typedAway_(set, p, now.date, pl, null) : null; // 휴무표에 적힌 지원 매장이 있으면 그 매장 시간 기준(직접 찍을 때와 같게)
  if (ts) {
    aw = ts;
    pl = { dist: '', store: ts.name, memo: '휴무표에 적힌 지원 매장' };
    if (sch && ts.open != null && !changes_().some(function (r) { return parseDate_(r[0]) === now.date && String(r[1]).trim() === p.name; })) sch = { start: ts.open, end: ts.close };
  }
  var pst = a.role === 'admin' || set.hrMust === '안함' ? { state: 'ok', missing: [] } : hrStatus_(p);
  if (pst.state !== 'ok' && type === 'in') throw new Error(p.name + ' 님은 인사 정보를 아직 다 안 넣어서 점장님이 대신 출근을 찍을 수 없어요' + (pst.missing.length ? '(아직: ' + pst.missing.join(', ') + ')' : '') + '. 본인 폰에서 인사 정보를 넣거나 사장님께 말씀해 주세요.');
  var w = punchWrite_(set, p, type, now, pl, sch, aw, who + '이 대신 찍음: ' + reason, pst.state !== 'ok' ? p.name + ' 님은 인사 정보를 아직 다 안 넣었어요. 출근 기록이 없는 날은 대신 퇴근도 찍을 수 없어요.' : '');
  var label = type === 'in' ? '출근' : '퇴근';
  logSuspect_(p.name, '대신 찍음', who + '이 ' + label + ' ' + now.time + ' (' + reason + ')');
  if (a.role !== 'admin') {
    try { notify_(set, '대신 찍음', (p.store ? '[' + p.store + '] ' : '') + p.name + ' ' + label + ' ' + now.time + '\n' + who + ': ' + reason, { silent: true }); } catch (err) { console.error(err); }
  }
  var out = adminToday(cred);
  out.proxy = { name: p.name, type: type, time: now.time, late: toNum_(w.v[C.late]) };
  return out;
}


var TRY_WHY = { phone: '새 폰 승인 대기', hr: '인사 정보 미입력' };
var TRY_MIN = 60; // 인사 정보를 다 넣은 때가 처음 누른 때부터 이 시간(분) 안이면 그 시각으로 저절로 출근을 찍어요

function nearStore_(set, req, p) {
  try {
    if (set.mode === '안함' || !req || typeof req.lat !== 'number' || typeof req.lng !== 'number' || !isFinite(req.lat) || !isFinite(req.lng)) return null;
    var stores = stores_(), own = null, best = null;
    stores.forEach(function (st) { if (st.name === p.store) own = st; });
    if (own && (own.lat == null || own.lng == null)) return null; // 내 매장 위치가 없으면 반경을 알 수 없어요
    stores.forEach(function (st) {
      if (st.lat == null || st.lng == null) return;
      var d = distance_(st.lat, st.lng, req.lat, req.lng);
      if (!best || d < best.d) best = { d: d, st: st };
    });
    if (!best) return null;
    var acc = Math.min(Math.max(Number(req.acc) || 0, 0), 100);
    if (own && best.st.name !== own.name) {
      var dOwn = distance_(own.lat, own.lng, req.lat, req.lng);
      if (dOwn - acc <= (own.radius || set.radius)) best = { d: dOwn, st: own };
    }
    return best.d - acc <= (best.st.radius || set.radius) ? { dist: best.d, store: best.st.name } : null;
  } catch (err) {
    console.error(err);
    return null;
  }
}

function tryNote_(set, p, req, now, why, people) {
  try {
    if (!p || !p.pin || p.name === TEST_NAME || !TRY_WHY[why]) return null;
    var dev = cleanDevId_(req && req.device);
    if (set.device === '안함') {
      if (why === 'phone') return null;
    } else {
      if (!dev || (people || staff_()).some(function (x) { return x.active && x.name !== p.name && hasDev_(x, dev); })) return null;
      if (why === 'phone' && (!(p.deviceIds || []).length || hasDev_(p, dev))) return null; // 새 폰 승인 요청이 간 때만(폰 확인 안 됨은 아니에요)
    }
    var props = PropertiesService.getScriptProperties(), key = 'try:' + now.date + ':' + p.name;
    var old = tryParse_(props.getProperty(key));
    if (old) return set.device === '안함' || old.dev === dev ? old : null; // 처음 누른 것만
    var pl = nearStore_(set, req, p);
    if (!pl) return null; // 매장 반경 밖이거나 위치를 몰라요
    var ts = pl.store === p.store ? typedAway_(set, p, now.date, pl, req) : null;
    var t = {
      time: now.time, min: now.min, dist: pl.dist, store: ts ? ts.name : pl.store, typed: ts ? 1 : 0, why: why, dev: dev,
      ag: p.newAgree ? 1 : 0, // 처음 동의를 이번에 눌렀어요(동의는 출근이 찍혀야 저장돼요)
    };
    props.setProperty(key, JSON.stringify(t));
    return t;
  } catch (err) {
    console.error(err);
    return null;
  }
}

function tryBlock_(set, p, req, now, people, hst) {
  var msg = hrBlockMsg_(hst), t = tryNote_(set, p, req, now, 'hr', people);
  if (!t || hst.state !== 'need' || now.min - t.min > TRY_MIN) return msg;
  return msg + '\n처음 누른 시각(' + t.time + ')은 기억해 둘게요. ' + fmtTime_(Math.min(t.min + TRY_MIN, 24 * 60 - 1)) + '까지 인사 정보를 다 넣으면 그 시각으로 출근이 찍혀요.';
}

function tryParse_(s) {
  var t = null;
  try { t = JSON.parse(s || 'null'); } catch (err) { t = null; }
  return t && /^\d{2}:\d{2}$/.test(String(t.time)) && typeof t.min === 'number' && isFinite(t.min) ? t : null;
}

function tryGet_(date, name) {
  try { return tryParse_(PropertiesService.getScriptProperties().getProperty('try:' + date + ':' + name)); } catch (err) { return null; }
}

function tryDone_(date, name) {
  try { PropertiesService.getScriptProperties().deleteProperty('try:' + date + ':' + name); } catch (err) { console.error(err); }
}

function tryToday_(date, logs) {
  var out = {}, pre = 'try:' + date + ':', all = {};
  try { all = PropertiesService.getScriptProperties().getProperties(); } catch (err) { console.error(err); }
  Object.keys(all).forEach(function (k) {
    if (k.indexOf(pre) !== 0) return;
    var name = k.slice(pre.length), t = tryParse_(all[k]);
    if (!t || (logs || []).some(function (r) { return r.name === name && r.tIn; })) return;
    out[name] = { time: t.time, dist: t.dist === '' || t.dist == null ? '' : Math.round(Number(t.dist)), store: t.store || '', why: t.why, whyText: TRY_WHY[t.why] || '' };
  });
  return out;
}

function tryWrite_(set, p, t, now, memo) {
  var at = { date: now.date, time: t.time, min: t.min, ym: now.ym, dow: now.dow };
  var store = String(t.store || ''), other = !!(store && p.store && store !== p.store);
  var place = { dist: t.dist === '' || t.dist == null ? '' : Number(t.dist), store: store, memo: t.typed ? '휴무표에 적힌 지원 매장' : other ? '다른 매장(' + store + ')' : '' };
  var sched = schedFor_(p, now.date);
  var away = other ? storeOf_(store) : null;
  if (away && sched && away.open != null && !changes_().some(function (r) { return parseDate_(r[0]) === now.date && String(r[1]).trim() === p.name; })) {
    sched = { start: away.open, end: away.close };
  }
  return punchWrite_(set, p, 'in', at, place, sched, away, memo, '');
}

function tryDist_(t) { return t.dist === '' || t.dist == null ? '' : ' · 약 ' + fmtDist_(Math.round(Number(t.dist))); }

function adminTryPunch(cred, name) {
  var a = auth_(cred);
  var set = a.set;
  var p = person_(name);
  if (!canSee_(a, p)) throw new Error('점장님 매장 직원만 할 수 있어요.');
  if (a.role === 'manager' && a.name === p.name) throw new Error('본인 출근은 대신 적을 수 없어요. 사장님께 말씀해주세요.');
  var now = nowKst_();
  var t = tryGet_(now.date, p.name);
  if (!t || t.min > now.min) throw new Error(p.name + ' 님은 오늘 막힌 출근 기록이 없어요. 새로고침 해주세요.');
  var pst = a.role === 'admin' || set.hrMust === '안함' ? { state: 'ok', missing: [] } : hrStatus_(p);
  if (pst.state !== 'ok') throw new Error(p.name + ' 님은 인사 정보를 아직 다 안 넣어서 점장님이 대신 출근을 적을 수 없어요' + (pst.missing.length ? '(아직: ' + pst.missing.join(', ') + ')' : '') + '. 본인 폰에서 인사 정보를 넣거나 사장님께 말씀해 주세요.');
  var f = findLog_(sheet_(SHEETS.log), now.date, p.name);
  if (f && f.vals[C.tIn]) throw new Error(p.name + ' 님은 오늘 이미 ' + fmtTime_(parseTime_(f.vals[C.tIn])) + ' 출근 기록이 있어요.');
  var who = a.role === 'admin' ? '사장님' : a.name + ' 점장';
  var why = TRY_WHY[t.why] || '출근이 막힘';
  var w = tryWrite_(set, p, t, now, '처음 누른 시각으로 적음(' + why + ' · ' + who + '이 ' + now.time + '에 적음)');
  tryDone_(now.date, p.name);
  logSuspect_(p.name, '처음 누른 시각으로 적음', who + '이 출근 ' + t.time + '로 적음 (' + now.time + '에 · ' + why + tryDist_(t) + ')');
  if (a.role !== 'admin') {
    try { notify_(set, '처음 누른 시각으로 출근 적음', (p.store ? '[' + p.store + '] ' : '') + p.name + ' 출근 ' + t.time + ' (' + why + tryDist_(t) + ')\n' + who + '이 ' + now.time + '에 적었어요.', { silent: true }); } catch (err) { console.error(err); }
  }
  var out = adminToday(cred);
  out.tried = { name: p.name, time: t.time, late: toNum_(w.v[C.late]) };
  return out;
}

function tryAfterHr_(name, f, hrWas, out) {
  if (hrWas === 'ok') return out;
  try {
    var now = nowKst_();
    var t = tryGet_(now.date, name);
    if (!t || now.min < t.min || now.min - t.min > TRY_MIN) return out;
    var set = settings_();
    forget_('staff');
    var people = staff_();
    var p = person_(name, people);
    if (hrStatus_(p).state !== 'ok') return out;
    if (!p.agreed && !t.ag) return out; // 동의(출근을 누를 때 처음 동의했으면 그것)
    var found = findLog_(sheet_(SHEETS.log), now.date, p.name);
    if (found && found.vals[C.tIn]) return out;
    if (set.device !== '안함') {
      var dev = cleanDevId_(f && f.device);
      if (!dev || dev !== t.dev) return out; // 출근을 누른 그 폰에서 넣었을 때만
      checkDevice_(set, p, { device: dev, label: f.label }, people); // 내 폰이면 통과, 폰이 하나도 없으면 지금 등록(직접 찍을 때와 같아요). 남의 폰·새 폰이면 막혀요
    }
    var why = TRY_WHY[t.why] || '출근이 막힘';
    var w = tryWrite_(set, p, t, now, '처음 누른 시각으로 적음(' + why + ' · 인사 정보를 다 넣은 ' + now.time + '에 저절로)');
    tryDone_(now.date, p.name);
    if (!p.agreed) setStaffCell_(p.row, '동의', now.date + ' ' + t.time + ' 출근 누를 때');
    logSuspect_(p.name, '처음 누른 시각으로 적음', '인사 정보를 다 넣어서 출근 ' + t.time + '로 저절로 적음 (' + now.time + '에 · ' + why + tryDist_(t) + ')');
    out.punched = {
      type: 'in', time: t.time, late: toNum_(w.v[C.late]), today: todayOf_(w.v),
      support: t.store && p.store && t.store !== p.store ? t.store : '',
    };
  } catch (err) {
    console.error(err);
  }
  return out;
}

function adminEarlyOk(cred, name) {
  var a = auth_(cred);
  if (a.role !== 'admin') throw new Error('관리자(사장님)만 할 수 있어요.');
  var p = person_(name);
  var now = nowKst_();
  var at = '';
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sh = sheet_(SHEETS.log);
    var f = findLog_(sh, now.date, p.name);
    if (!f || parseTime_(f.vals[C.tIn]) == null) throw new Error(p.name + ' 님은 오늘 출근 기록이 없어요.');
    var v = f.vals.slice();
    var o = parseTime_(v[C.tOut]);
    at = o != null ? fmtTime_(o) : now.time;
    v[C.sOut] = at;
    v[C.memo] = addMemo_(v[C.memo], '사장님이 일찍 보냄(조퇴 아님, ' + at + ')');
    applyCalc_(v, p.wage, a.set.grace);
    writeLog_(sh, f.row, v);
  } finally {
    lock.releaseLock();
  }
  var out = adminToday(cred);
  out.early = { name: p.name, time: at };
  return out;
}

function lateNote(name, pin, text) {
  var p = person_(name);
  checkPin_(p, pin);
  text = clean_(String(text == null ? '' : text).replace(/,/g, ' '), 60); // 메모는 쉼표로 이어져서, 사유 안의 쉼표는 띄어쓰기로
  if (!text) throw new Error('늦은 이유를 적어주세요.');
  var now = nowKst_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sh = sheet_(SHEETS.log);
    var f = findLog_(sh, now.date, p.name);
    if (!f || !toNum_(f.vals[C.late])) throw new Error('오늘 지각 기록이 없어요.');
    var v = f.vals.slice();
    v[C.memo] = addMemo_(String(v[C.memo] || '').replace(/(^|,\s*)지각 사유: [^,]*/g, '').replace(/^,\s*/, ''), '지각 사유: ' + text);
    writeLog_(sh, f.row, v);
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}


var LATE_MINS = [10, 20, 30, 60]; // [늦어요]에서 고르는 시간(분)
var LATE_MAX = 3; // [늦어요]는 하루 3번까지(시간을 바꿔 다시 알릴 때). 점장·사장님 텔레그램이 넘치지 않게
var OFF_TODAY = ['병가', '월차', '무급', '기타']; // [오늘 못 나가요]에서 고르는 종류(기타는 사유를 꼭)

function lateNotice(name, pin, minutes, reason, device) {
  var p = person_(name);
  checkPin_(p, pin, false, device);
  var set = settings_();
  aheadOk_(set, p, device);
  var min = Number(minutes);
  if (LATE_MINS.indexOf(min) < 0) throw new Error('몇 분 늦는지 골라주세요.');
  var why = clean_(String(reason == null ? '' : reason).replace(/,/g, ' '), 40); // 기록 메모는 쉼표로 이어져서, 이유 안의 쉼표는 띄어쓰기로
  if (set.hrMust !== '안함') {
    var hs = hrStatus_(p);
    if (hs.state !== 'ok') throw new Error(hrBlockMsg_(hs));
  }
  var now = nowKst_();
  var s = aheadDay_(p, now, '');
  if (offAsked_(p.name, now.date)) throw new Error('오늘 쉬겠다는 요청을 이미 보냈어요. 나올 수 있게 됐으면 그 요청을 취소하고 다시 알려주세요.');
  var until = s.start + min;
  if (until <= now.min) throw new Error(fmtTime_(until) + '이 벌써 지났어요. 더 긴 시간을 골라주세요.');
  var old = lateGet_(p.name, now.date);
  var out = { ok: true, late: { min: min, until: fmtTime_(until), why: why }, again: false, mgr: 0, owner: '' };
  if (old && Number(old.min) === min && (old.why || '') === why) { out.again = true; return out; } // 두 번 눌러도 한 번만 알려요
  var n = (old && Number(old.n)) || (old ? 1 : 0);
  if (n >= LATE_MAX) throw new Error('오늘은 벌써 ' + LATE_MAX + '번 알렸어요. 또 바뀌면 점장님께 전화해 주세요.');
  PropertiesService.getScriptProperties().setProperty(lateKey_(p.name, now.date),
    JSON.stringify({ min: min, until: until, why: why, at: now.time, n: n + 1 }));
  var at = (workAt_(p, now.date) || {}).at || p.store; // 그날 일하는 매장(다른 매장 대타·지원이면 그 매장)
  var title = (at ? '[' + at + '] ' : '') + p.name + ' 약 ' + hm_(min) + ' 늦어요' + (why ? ' (' + why + ')' : '');
  var again = !old ? '' : Number(old.min) === min ? ' (이유를 고쳐서 다시 보내요)' : ' (아까 ' + hm_(Number(old.min)) + '이라고 했다가 바꿨어요)';
  var body = '오늘 ' + fmtTime_(s.start) + ' 출근 → ' + fmtTime_(until) + '쯤 와요.' + again +
    (started_(set, now.date) ? '\n' + fmtTime_(until + set.alertMin) + '까지 출근을 안 찍으면 그때 미출근 알림이 가요.' : ''); // 앱 시작 전에는 미출근 알림이 없어요
  out.mgr = mgrTell_(set, at, p.name, function () { return [title, body]; }); // 소리 없이
  try { out.owner = notify_(set, title, body, { silent: true }); } catch (err) { console.error(err); }
  return out;
}

function offToday(name, pin, kind, reason, device) {
  var p = person_(name);
  checkPin_(p, pin, false, device);
  var set = settings_();
  aheadOk_(set, p, device);
  kind = String(kind == null ? '' : kind).trim();
  if (OFF_TODAY.indexOf(kind) < 0) throw new Error('병가·월차·무급·기타 가운데 골라주세요.');
  var why = clean_(reason, 100);
  if (kind === '기타' && !why) throw new Error('기타는 사유를 꼭 적어주세요. (예: 가족 일, 아이가 아파요)');
  var now = nowKst_();
  var s = aheadDay_(p, now, ' 일찍 가야 하면 점장님께 말씀해 주세요.');
  var reqs = makeRequest({ name: p.name, pin: pin, kind: 'off', offType: kind, date: now.date, reason: why || '(안 적음)', to: 'mgr', device: device });
  var r = null;
  readReqs_().forEach(function (q) { if (q.name === p.name && q.date === now.date && q.kind === kind && q.state === '대기') r = q; });
  var route = r ? r.route : '관리자';
  var at = (workAt_(p, now.date) || {}).at || p.store; // 그날 일하는 매장(다른 매장 대타·지원이면 그 매장)
  var title = (at ? '[' + at + '] ' : '') + p.name + ' 오늘 못 나와요 (' + KIND_NAME[kind] + ')';
  var body = whenOf_(now.date) + ' ' + fmtSched_(s) + ' 근무' + (why ? '\n사유: ' + why : '') + '\n대신 일할 사람을 챙겨 주세요.';
  var told = { mgr: 0, owner: '' };
  if (route === '점장') {
    var mgrs = managersOf_(p.store, p.name);
    if (reqs && reqs.toMgr) { // 결재 알림이 점장 텔레그램에 실제로 갔을 때만(못 갔으면 결재 알림이 사장님께 갔어요)
      try { told.owner = notify_(set, title, body + '\n' + KIND_NAME[kind] + ' 요청은 ' + mgrs.join(', ') + ' 점장이 먼저 봐요(사장님이 바로 승인해도 돼요).'); } catch (err) { console.error(err); }
    }
  } else {
    told.mgr = mgrTell_(set, p.store, p.name, function () { return [title, body]; }, {});
  }
  if (at && at !== p.store) told.mgr += mgrTell_(set, at, p.name, function () { return [title, body]; }, {}); // 오늘 일하러 가는 매장 점장에게도
  var nobody = !(reqs && reqs.sentTo) && !told.owner && !told.mgr; // 결재 알림도, 따로 보낸 알림도 아무에게도 안 갔어요(텔레그램·메일 연결 전)
  if (reqs) { delete reqs.toMgr; delete reqs.sentTo; }
  return { reqs: reqs, kind: kind, route: route, told: told, nobody: nobody };
}

function aheadOk_(set, p, device) {
  if (p.name === TEST_NAME) throw new Error('테스트 직원은 이 버튼을 쓸 수 없어요. 출근·퇴근 찍기로 시험해 주세요.');
  if (set.device === '안함' || !(p.deviceIds || []).length || hasDev_(p, cleanDevId_(device))) return;
  throw new Error('출퇴근을 찍는 내 폰(등록된 폰)에서만 보낼 수 있어요. 급하면 점장님께 전화해 주세요.');
}

function aheadDay_(p, now, tail) {
  var s = schedFor_(p, now.date);
  if (!s) throw new Error('오늘은 근무 예정이 없어요.');
  var f = findLog_(sheet_(SHEETS.log), now.date, p.name);
  var tin = f ? parseTime_(f.vals[C.tIn]) : null;
  if (tin != null) throw new Error('오늘은 이미 ' + fmtTime_(tin) + '에 출근을 찍었어요.' + (tail || ''));
  return s;
}

function offAsked_(name, date) {
  return readReqs_().some(function (q) {
    return q.name === name && q.date === date && isDayOffKind_(q.kind) && !(q.kind === '대타' && !q.taker) && reqLive_(q);
  });
}

function fullOff_(k) { return OFF_KINDS.indexOf(k) >= 0 && k !== '반차'; }

function swapPair_(a, b, date, today) {
  return date === today && ((a === '대타' && fullOff_(b)) || (b === '대타' && fullOff_(a)));
}

function lateKey_(name, date) { return 'dm:' + date + ':late:' + name; }

function lateGet_(name, date, all) {
  var k = lateKey_(name, date);
  var v = all ? all[k] : PropertiesService.getScriptProperties().getProperty(k);
  try {
    var o = JSON.parse(v || 'null');
    return o && LATE_MINS.indexOf(Number(o.min)) >= 0 && typeof o.until === 'number' ? o : null;
  } catch (err) {
    return null;
  }
}

function lateView_(name, date) {
  var o = lateGet_(name, date);
  return o ? { min: Number(o.min), until: fmtTime_(o.until), why: o.why || '' } : null;
}

function preFrom_(set, s) { return Math.max(s.start - set.remind - 5, 7 * 60); }

function preView_(set, p, now) {
  if (!set.tgToken || !p.tg || !(set.remind > 0)) return null;
  var v = PropertiesService.getScriptProperties().getProperty('pre:' + now.date + ':' + p.name);
  if (v) return { sent: /^\d{1,2}:\d{2}$/.test(v) ? v : '' };
  var f = findLog_(sheet_(SHEETS.log), now.date, p.name);
  if (f && parseTime_(f.vals[C.tIn]) != null) return { early: true };
  var s = schedFor_(p, now.date);
  if (!s) return { none: true };
  return { from: fmtTime_(preFrom_(set, s)), start: fmtTime_(s.start) };
}

function staffTgTest(name, pin, device) {
  var p = person_(name);
  checkPin_(p, pin, false, device);
  var set = settings_();
  if (!set.tgToken) throw new Error('사장님이 아직 텔레그램 알림을 연결하지 않았어요.');
  if (!p.tg) throw new Error('먼저 [텔레그램 알림 켜기]로 연결해 주세요.');
  try {
    tgSend_(set.tgToken, {
      chat_id: p.tg, disable_web_page_preview: true,
      text: '[' + set.store + '] 시험 알림\n잘 받으셨으면 연결은 정상이에요. 출근 전 알림은 출근 약 ' + set.remind + '분 전에 "곧 출근이에요"로 와요(그 전에 출근을 찍으면 안 와요).',
    }, 'staff');
  } catch (err) {
    var k = tgKind_(err);
    if (k === 'busy') throw new Error(tgBusyText_(err, '그 뒤에 다시 눌러 주세요.'));
    throw new Error('텔레그램으로 못 보냈어요: ' + (TG_SHORT_[k] || String(err && err.message || err).slice(0, 80)) + '. ' + (k === 'chat' ? '텔레그램에서 봇을 다시 열어 [시작]을 누르고, 이 화면에서 알림을 껐다가 다시 켜 주세요.' : TG_FIX_[k] || TG_FIX_.etc));
  }
  return { ok: true };
}

function lateMemo_(name, date) {
  var o = lateGet_(name, date);
  return o ? '미리 알림: ' + hm_(Number(o.min)) + (o.why ? '(' + o.why + ')' : '') : '';
}

function getMyMonth(name, pin, ym) {
  var p = person_(name);
  checkPin_(p, pin);
  var now = nowKst_();
  ym = validYm_(ym) || now.ym;
  var rows = monthRows_(ym).filter(function (r) { return r.name === p.name; });
  return { ym: ym, rows: rows, total: total_(rows, now.date) };
}

function getHome(name, pin) {
  var p = person_(name);
  var now = nowKst_();
  var full = todayFor_(p);
  var out = { today: maskToday_(full), requests: null, missingOut: null, weakPin: false, pinError: '' }; // 비밀번호가 맞기 전에는 출근·퇴근 시각을 가려요
  var gate = function () { // 인사 정보: 빠진 칸 이름만(값은 안 보내요). block = 다 넣어야 출근이 찍혀요
    var st = hrStatus_(p);
    out.hr = st.state === 'need'; out.hrMissing = st.missing; out.hrWait = st.state === 'wait'; out.hrBlock = settings_().hrMust !== '안함';
  };
  if (!p.pin) { out.first = true; gate(); return out; } // 처음 온 직원: 인사 정보부터 넣고 그때 비밀번호를 정해요
  if (!String(pin == null ? '' : pin).trim()) return out;
  try {
    checkPin_(p, pin);
  } catch (err) {
    out.pinError = err.message;
    out.pinWrong = /틀렸어요/.test(err.message); // 폰에 기억된 옛 비밀번호면 화면이 지워서, 열 때마다 틀린 횟수가 쌓이지 않게
    return out;
  }
  out.today = full;
  out.requests = reqsFor_(p.name);
  out.weakPin = weakPin_(p, staff_());
  out.missingOut = settings_().outCheck === '함' ? missingOut_(p.name, now.date) : null; // [설정] 퇴근확인이 안함이면 '퇴근 누락' 안내를 안 띄워요
  out.late = lateView_(p.name, now.date); // [늦어요]로 오늘 알린 것(다시 열어도 화면에 보여요)
  gate(); // 인사 정보를 다 넣기 전에는 출근이 안 찍혀요([설정] 인사정보필수)
  out.absent = absentDays_(p.name, now.date); // 휴무표에 '결근?'으로 적힌 지난 날(14일 안) → 첫 화면 띠
  out.leave = leaveNow_(p.name, now.ym); // 남은 월차·대체휴무(신청 화면에 보여줘요)
  try { out.notices = noticesFor_(p, now); } catch (err) { console.error(err); out.notices = []; } // 공지(안 읽은 것은 맨 위에)
  var set = settings_();
  out.tg = set.tgToken ? (p.tg ? 'on' : 'off') : '';
  try { out.pre = preView_(set, p, now); } catch (err) { console.error(err); out.pre = null; } // 오늘 출근 전 알림(언제 오는지·보냈는지)
  var w = wishOpen_(set, now, p.name);
  out.wish = { open: w.open, ym: w.ym, text: w.text };
  return out;
}

function absentDays_(name, today) {
  var out = [], reqs = readReqs_();
  for (var i = 1; i <= 14 && out.length < 3; i++) {
    var d = addDays_(today, -i);
    if (dayMark_(name, d) !== '결근?') continue;
    if (reqs.some(function (q) { return q.name === name && q.date === d && (q.state === '대기' || q.state === '수락'); })) continue;
    out.push({ date: d, dow: DOW[dowOf_(d)], until: addDays_(d, 14) });
  }
  return out;
}

function leaveNow_(name, ym) {
  var g = monthGrid_(ym), r = g && g.rows[name];
  var left = r ? String(r.vals[g.cols.left] || '').trim() : '';
  var sub = subBalance_(name);
  return { monthly: /^-?\d+(\.\d+)?$/.test(left) ? Number(left) : null, sub: Math.round((sub.left - sub.pending) * 10) / 10 };
}

function getLeave(name, pin, year) {
  var p = person_(name);
  checkPin_(p, pin);
  var now = nowKst_();
  year = validYear_(year) || now.date.slice(0, 4);
  var d = yearData_(year, [p.name])[p.name];
  var months = [];
  d.months.forEach(function (m) {
    if (!m.row || (year === now.date.slice(0, 4) && m.ym > nextYm_(now.ym))) return;
    var g = monthGrid_(m.ym), r = g.rows[p.name], dates = [];
    for (var day = 1; day <= daysIn_(m.ym); day++) {
      if (/월차/.test(String(r.vals[g.cols.day1 + day - 1] || ''))) dates.push(day);
    }
    months.push({ m: m.m, ym: m.ym, grant: m.grant, used: m.monthly, left: m.monthlyLeft, full: m.full, dates: dates });
  });
  var cur = null;
  months.forEach(function (m) { if (m.ym <= now.ym) cur = m; });
  return {
    year: year, thisYear: year === now.date.slice(0, 4), month: Number(now.ym.slice(5)), months: months,
    left: cur ? cur.left : null, sub: leaveNow_(p.name, now.ym).sub,
  };
}

function missingOut_(name, today) {
  var tail = logTail_();
  if (tail.last < 2) return null;
  var vals = tail.vals;
  var asked = {};
  readReqs_().forEach(function (r) {
    if (r.name === name && r.kind === '정정' && r.state === '대기' && r.what.indexOf('퇴근') === 0) asked[r.date] = true;
  });
  for (var i = vals.length - 1; i >= 0; i--) {
    var v = vals[i];
    var d = parseDate_(v[C.date]);
    if (String(v[C.name]).trim() !== name || !d || d >= today) continue;
    var ago = daysBetween_(d, today);
    if (ago > 7) continue;
    if (fmtTime_(parseTime_(v[C.tIn])) && !fmtTime_(parseTime_(v[C.tOut])) && !asked[d]) {
      return { date: d, dow: DOW[dowOf_(d)], tIn: fmtTime_(parseTime_(v[C.tIn])) };
    }
  }
  return null;
}

function changePin(name, pin, newPin) {
  var p = person_(name);
  if (!p.pin) throw new Error('아직 비밀번호가 없어요. 출근을 찍을 때 정하면 돼요.');
  checkPin_(p, pin);
  newPin = String(newPin == null ? '' : newPin).trim();
  if (!/^\d{4,6}$/.test(newPin)) throw new Error('새 비밀번호는 숫자 4~6자리로 정해주세요.');
  if (newPin === p.pin) throw new Error('지금 비밀번호와 같아요. 다른 번호로 정해주세요.');
  if (EASY_PINS.indexOf(newPin) >= 0) throw new Error('너무 쉬운 번호예요(1234, 0000 같은). 다른 번호로 정해주세요.');
  setStaffCell_(p.row, 'PIN', newPin);
  return { ok: true };
}


function getSchedule(name, pin, ym) {
  var p = person_(name);
  checkPin_(p, pin);
  var now = nowKst_();
  ym = validYm_(ym) || now.ym;
  if ([prevYm_(now.ym), now.ym, nextYm_(now.ym)].indexOf(ym) < 0) throw new Error('지난달·이번 달·다음 달만 볼 수 있어요.');
  return schedule_(p, ym, now);
}

function wishDay(name, pin, date, on) {
  var p = person_(name);
  checkPin_(p, pin);
  var set = settings_();
  var now = nowKst_();
  var ym = nextYm_(now.ym);
  date = parseDate_(date);
  if (!date || date.slice(0, 7) !== ym) throw new Error('다음 달(' + Number(ym.slice(5)) + '월) 날짜만 고를 수 있어요.');
  var w = wishOpen_(set, now, p.name);
  if (!w.open) throw new Error(w.msg);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('지금 고르는 사람이 많아요. 잠깐 뒤에 다시 눌러주세요.');
  try {
    var g = monthGrid_(ym, true);
    if (!g || !g.rows[p.name]) { ensureMonth_(ym); g = monthGrid_(ym, true); }
    if (!g || !g.rows[p.name]) throw new Error(ym + ' 휴무표에 이름이 없어요. 사장님께 말씀해주세요.');
    var cur = dayMark_(p.name, date);
    var day = mmdd_(date) + '(' + DOW[dowOf_(date)] + ')';
    if (on) {
      if (cur !== '휴무?') {
        if (cur) throw new Error(day + '은 이미 "' + cur + '"(이)라고 적혀 있어요.');
        var base = String(p.week[dowOf_(date)] || '').trim();
        if (base && !parseSchedule_(base)) throw new Error(day + '은 원래 쉬는 날이에요.');
        if (blockedDay_(set, date)) throw new Error(day + '은 휴무를 고를 수 없는 날이에요. (사장님이 막아 둔 날)');
        var st = storeOf_(p.store);
        var offs = offNames_(p.store, date, p.name);
        if (st && st.maxOff > 0 && offs.length >= st.maxOff) {
          throw new Error(day + '은 이미 ' + offs.join(', ') + ' 님이 쉬어요. (' + p.store + ' 하루 최대 ' + st.maxOff + '명)');
        }
        var mine = monthOffCount_(p.name, ym);
        if (st && st.monthOff > 0 && mine >= st.monthOff) {
          throw new Error('한 달에 휴무는 ' + st.monthOff + '일까지 고를 수 있어요. 고른 날을 하나 빼고 다시 골라주세요.');
        }
        setMark_(date, p.name, function () { return '휴무?'; });
      }
    } else if (cur === '휴무?') {
      setMark_(date, p.name, function () { return ''; });
    } else if (cur) {
      throw new Error(day + '의 "' + cur + '"는 확정된 거라 앱에서 못 빼요. 사장님께 말씀해주세요.');
    }
  } finally {
    lock.releaseLock();
  }
  return schedule_(p, ym, now);
}

function wishSave(name, pin, list, device) {
  var p = person_(name);
  checkPin_(p, pin, false, device);
  var set = settings_();
  var now = nowKst_();
  var ym = nextYm_(now.ym);
  var w = wishOpen_(set, now, p.name);
  if (!w.open) throw new Error(w.msg);
  var items = [].concat(list || []).slice(0, 62).map(function (x) {
    var v = x && WISH_KINDS.indexOf(x.v) >= 0 ? x.v : '';
    return { date: parseDate_(x && x.date), v: v, why: v && WHY_KINDS.indexOf(v) >= 0 ? clean_(x.why, 40) : '' };
  }).filter(function (x) { return x.date && x.date.slice(0, 7) === ym; });
  items.sort(function (a, b) { return (a.v ? 1 : 0) - (b.v ? 1 : 0); });
  var saved = [], errors = [];
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('지금 저장하는 사람이 많아요. 잠깐 뒤에 다시 눌러주세요.');
  try {
    var g = monthGrid_(ym, true);
    if (!g || !g.rows[p.name]) { ensureMonth_(ym); g = monthGrid_(ym, true); }
    if (!g || !g.rows[p.name]) throw new Error(Number(ym.slice(5)) + '월 휴무표에 이름이 없어요. 사장님께 말씀해주세요.');
    var r = g.rows[p.name], n = daysIn_(ym), base = g.cols.day1, vals = [];
    for (var d0 = 1; d0 <= n; d0++) vals.push(String(r.vals[base + d0 - 1] || '').trim());
    var orig = vals.slice();
    var needNotes = items.some(function (it) { return it.why || WHY_KINDS.indexOf(String(vals[Number(it.date.slice(8)) - 1]).replace(/\?$/, '')) >= 0; });
    var notes = needNotes ? g.sh.getRange(r.row, base + 1, 1, n).getNotes()[0].map(String) : null;
    var notes0 = notes ? notes.slice() : null;
    var st = storeOf_(p.store);
    var leftTxt = String(r.vals[g.cols.left] || '').trim();
    var usedNow = orig.filter(function (m) { return /월차/.test(m); }).length;
    var pool = /^-?\d+(\.\d+)?$/.test(leftTxt) ? Number(leftTxt) + usedNow : null;
    items.forEach(function (it) {
      var d = Number(it.date.slice(8)), cur = vals[d - 1];
      var day = mmdd_(it.date) + '(' + DOW[dowOf_(it.date)] + ')';
      try {
        var nv = it.v ? it.v + '?' : '';
        var whyNow = notes ? noteWhy_(notes[d - 1]) : '';
        if (nv === cur && (!it.v || WHY_KINDS.indexOf(it.v) < 0 || it.why === whyNow)) return;
        if (cur && !WISH_RE.test(cur)) throw new Error(day + '은 이미 "' + cur + '"(이)라고 적혀 있어요. 바꾸려면 사장님께 말씀해주세요.');
        if (it.v) {
          var wk = String(p.week[dowOf_(it.date)] || '').trim();
          if (wk && !parseSchedule_(wk)) throw new Error(day + '은 원래 쉬는 날이에요.');
          if (it.v === '기타' && !it.why) throw new Error(day + ': 기타는 이유를 적어주세요. (예: 가족 일, 이사)');
          var basic = it.v === '휴무' || it.v === '월차';
          if (basic && blockedDay_(set, it.date)) throw new Error(day + '은 휴무를 고를 수 없는 날이에요. (사장님이 막아 둔 날)');
          if (basic && !cur) {
            var offs = offNames_(p.store, it.date, p.name);
            if (st && st.maxOff > 0 && offs.length >= st.maxOff) throw new Error(day + '은 이미 ' + offs.join(', ') + ' 님이 쉬어요. (' + p.store + ' 하루 최대 ' + st.maxOff + '명)');
          }
          var others = vals.filter(function (m, i) { return i !== d - 1; });
          if (it.v === '휴무' && st && st.monthOff > 0 && others.filter(function (m) { return /휴무/.test(m); }).length >= st.monthOff) {
            throw new Error(day + ': 한 달에 휴무는 ' + st.monthOff + '일까지 고를 수 있어요.');
          }
          if (it.v === '월차' && pool != null && others.filter(function (m) { return /월차/.test(m); }).length >= pool) {
            throw new Error(day + ': 다음 달에 쓸 수 있는 월차가 ' + Math.max(0, pool) + '개라서 더 고를 수 없어요.');
          }
        }
        vals[d - 1] = nv;
        if (notes) notes[d - 1] = noteWithWhy_(notes[d - 1], it.why);
        saved.push({ date: it.date, v: it.v });
      } catch (err) {
        errors.push({ date: it.date, msg: err.message });
      }
    });
    var a = -1, b = -1;
    for (var i = 0; i < n; i++) if (vals[i] !== orig[i]) { if (a < 0) a = i; b = i; }
    if (a >= 0) {
      g.sh.getRange(r.row, base + a + 1, 1, b - a + 1).setNumberFormat('@').setValues([vals.slice(a, b + 1)]);
      for (var j = a; j <= b; j++) r.vals[base + j] = vals[j];
    }
    if (notes) {
      var na = -1, nb = -1;
      for (var k = 0; k < n; k++) if (notes[k] !== notes0[k]) { if (na < 0) na = k; nb = k; }
      if (na >= 0) g.sh.getRange(r.row, base + na + 1, 1, nb - na + 1).setNotes([notes.slice(na, nb + 1)]);
    }
  } finally {
    lock.releaseLock();
  }
  return { sched: schedule_(p, ym, now), saved: saved, errors: errors };
}

function noteWhy_(note) {
  var m = /(?:^|\n)사유: ([^\n]*)/.exec(String(note || ''));
  return m ? m[1].trim() : '';
}

function noteWithWhy_(note, why) {
  var lines = String(note || '').split('\n').filter(function (l) { return l.trim() && !/^사유: /.test(l); });
  if (why) lines.unshift('사유: ' + why);
  return lines.join('\n');
}

function setWhy_(date, name, why) {
  if (!inMonth_(date)) return;
  var g = monthGrid_(date.slice(0, 7)), r = g && g.rows[name];
  if (!r) return;
  var cell = g.sh.getRange(r.row, g.cols.day1 + Number(date.slice(8)));
  var prev = String(cell.getNotes()[0][0] || '');
  var next = noteWithWhy_(prev, clean_(why, 40));
  if (next !== prev) cell.setNote(next);
}

function staffTgStart(name, pin) {
  var set = settings_();
  var p = person_(name);
  checkPin_(p, pin);
  if (!set.tgToken) throw new Error('사장님이 아직 텔레그램 알림을 연결하지 않았어요.');
  var bot = set.tgBot;
  if (!bot) {
    try { bot = String(tgCall_(set.tgToken, 'getMe', null, { wait: true }).username || ''); } catch (err) {
      if (tgKind_(err) === 'busy') throw new Error(tgBusyText_(err, '그 뒤에 다시 눌러 주세요.'));
      throw err;
    }
    if (bot) setSetting_(K.tgBot, bot);
  }
  if (!bot) throw new Error('텔레그램 봇 정보를 읽지 못했어요. 사장님께 말씀해주세요.');
  var code = 'g' + Utilities.getUuid().replace(/-/g, '').slice(0, 15);
  CacheService.getScriptCache().put('tglink:' + p.name, code, 1800);
  return { bot: bot, url: 'https://t.me/' + bot + '?start=' + code };
}

function staffTgCheck(name, pin) {
  var set = settings_();
  var p = person_(name);
  checkPin_(p, pin);
  if (!set.tgToken) throw new Error('사장님이 아직 텔레그램 알림을 연결하지 않았어요.');
  var code = CacheService.getScriptCache().get('tglink:' + p.name);
  if (!code) throw new Error('연결 시간(30분)이 지났어요. [텔레그램 알림 켜기]를 다시 눌러주세요.');
  var u;
  try {
    u = tgFind_(set.tgToken, function (x) {
      return x.message && x.message.chat && String(x.message.text || '').trim() === '/start ' + code;
    });
  } catch (err) {
    if (tgKind_(err) === 'busy') throw new Error(tgBusyText_(err, '그 뒤에 ②를 다시 눌러 주세요(①은 다시 안 눌러도 돼요. 연결 코드는 30분 동안 그대로예요).'));
    throw err;
  }
  if (!u) throw new Error('아직 연결 전이에요. 텔레그램 봇 화면에서 [시작]을 누른 뒤 다시 눌러주세요.');
  setStaffCell_(p.row, '텔레그램', String(u.message.chat.id));
  CacheService.getScriptCache().remove('tglink:' + p.name);
  p.tg = String(u.message.chat.id);
  notifyStaff_(set, p, '알림 연결 완료', p.name + ' 님, 앞으로 요청 결과·대타 구함·출근 알림이 여기로 와요. 끄려면 출퇴근 앱에서 [알림 끄기]를 누르세요.');
  return { tg: 'on' };
}

function staffTgOff(name, pin) {
  var p = person_(name);
  checkPin_(p, pin);
  setStaffCell_(p.row, '텔레그램', '');
  return { tg: settings_().tgToken ? 'off' : '' };
}


function adminToday(cred) {
  var t0 = Date.now(); // 서버에서 걸린 시간(화면 맨 아래 '불러오는 데 …초')
  var a = auth_(cred);
  var set = a.set;
  var admin = a.role === 'admin';
  var now = nowKst_();
  var logs = logRows_(now.date);
  var tries = tryToday_(now.date, logs); // 막힌 출근을 처음 누른 시각(아직 출근 기록이 없는 사람만)
  var stores = stores_();
  var ctx = { changes: changes_(), stores: stores };
  var active = sortByStore_(staff_().filter(function (p) { return p.active && canSee_(a, p); }), stores);
  var names = active.map(function (p) { return p.name; });
  var list = active.map(function (p) {
    var r = null;
    logs.forEach(function (x) { if (x.name === p.name) r = x; });
    var s = schedFor_(p, now.date, ctx);
    var mark = dayMark_(p.name, now.date);
    var sIn = r ? r.sIn : (s ? fmtTime_(s.start) : '');
    var sOut = r ? r.sOut : (s ? fmtTime_(s.end) : '');
    var changed = null;
    ctx.changes.forEach(function (c) { if (parseDate_(c[0]) === now.date && String(c[1]).trim() === p.name) changed = String(c[2]); });
    var offDay = OFF_RE.test(mark) || OFF_RE.test(String(p.week[now.dow] || '')) || (changed !== null && !parseSchedule_(changed));
    var status;
    if (r && r.tOut) status = '퇴근';
    else if (r && r.tIn) status = '근무중';
    else if (!sIn) status = offDay ? '휴무' : '시간 미정';
    else if (!employedOn_(p.name, now.date)) status = '입사 전';
    else if (started_(set, now.date) && now.min > parseTime_(sIn) + set.grace) status = '미출근';
    else status = '출근 전';
    return {
      tried: tries[p.name] || null, // 막힌 출근 시도 {time, dist, why…} → [10:58로 대신 찍기]
      name: p.name, store: p.store, sIn: sIn, sOut: sOut,
      tIn: r ? r.tIn : '', tOut: r ? r.tOut : '',
      late: r ? r.late : 0, early: r ? r.early : 0, status: status,
      mark: OFF_RE.test(mark) ? mark : '',
      place: r && r.place && r.place !== p.store ? r.place : '',
      hrOk: set.hrMust === '안함' || hrStatus_(p).state === 'ok', // 인사 정보를 다 넣었는지(점장은 안 넣은 직원을 대신 출근 찍을 수 없어요)
    };
  });
  var subs = admin ? subTotals_() : {};
  return {
    role: a.role, me: a.name, myStores: a.stores || [],
    startDate: set.startDate, started: started_(set, now.date),
    oldSrc: admin ? set.oldSrc : '', oldImport: admin ? oldInfo_() : null,
    noOld: admin && !oldInfo_() && !monthSheet_(prevYm_(now.ym)),
    gone: !admin ? [] : hrRows_().filter(function (h) { return h.state === '퇴사'; }).map(function (h) { return h.name; }),
    dups: admin ? dupNames_() : [], // [직원] 탭에 근무 중인 같은 이름이 두 줄
    ghosts: admin ? sameAsGone_() : [], // 퇴사한 같은 이름 줄이 있는 새 직원(같은 사람인지 확인 필요)
    date: now.date, dow: DOW[now.dow], time: now.time, list: list, info: info_(set, a),
    holiday: holidays_()[now.date] || '',
    pending: !admin ? [] : active.filter(function (p) { return devId_(p.request); }).map(function (p) {
      return { name: p.name, label: devText_(p.request), have: devParts_(p.device).map(devLabel_), tried: tries[p.name] || null, tag: approvalTag_(p.request) };
    }),
    devices: !admin ? [] : active.map(function (p) {
      return {
        name: p.name, store: p.store, label: p.deviceId ? devParts_(p.device).map(devText_).join(' / ') : '',
        pin: !p.pin ? '미정' : weakPin_(p, active) ? '쉬움' : '정함', agreed: p.agreed,
        tg: !!p.tg, sub: subs[p.name] || 0,
      };
    }),
    waiting: admin ? [] : hrRows_().filter(function (h) { return h.state === HR_WAIT && a.stores.indexOf(h.store) >= 0; }).map(function (h) {
      return { name: h.name, store: h.store, start: h.start }; // 점장: 자기 매장에 승인을 기다리는 신입이 있다는 것만(승인은 사장님)
    }),
    hrDue: !admin ? [] : hrDueList_(now.date, 30), // 30일 안에 끝나는 수습·계약(사장님만)
    joins: !admin ? [] : hrRows_().filter(function (h) { return h.state === HR_WAIT; }).map(function (h) {
      var prev = hrFind_(h.name); // 예전에 다닌 같은 이름(퇴사자)
      var jj = parseJoin_(h.join);
      var regAt = /^(\d{4}-\d{2}-\d{2}) (\d{1,2}:\d{2})/.exec(h.reg || '');
      return {
        name: h.name, store: h.store, start: h.start, phone: h.phone, phone2: h.phone2, birth: birthLabel_(h.rrn), at: h.reg,
        addr: h.addr, bank: h.bank, account: h.account ? '끝자리 ' + h.account.replace(/\D/g, '').slice(-4) : '', emergency: h.emergency,
        device: jj.label || '', noAccount: !h.account && h.bank !== CASH,
        old: jj.kind === 'old', // 기존 직원(예전부터 일했는데 명단에 없어서 등록)
        cash: h.bank === CASH ? parseDate_(h.cashUntil) || '?' : '', // 현금으로 받아요: 언제까지
        firstIn: regAt && regAt[1] === now.date && h.start <= now.date ? regAt[2] : '',
        prev: !prev ? null : {
          store: prev.store, end: prev.end, birth: birthLabel_(prev.rrn),
          other: !!(prev.rrn && h.rrn && prev.rrn.slice(0, 8) !== h.rrn.slice(0, 8)), // 생년월일이 달라요 = 다른 사람
        },
      };
    }),
    suspects: suspectsOn_(now.date).filter(function (s) { return admin || names.indexOf(s.name) >= 0; }),
    placeHints: placeHints_(now.date, a), // 같은 매장에서 비슷한 거리의 '매장 밖'이 여러 번: 매장 위치를 다시 등록하라고
    requests: openReqsForAdmin_(now.date, a),
    notices: (function () { try { return noticeView_(a); } catch (err) { console.error(err); return []; } })(),
    health: healthFor_(a, now), // 맨 위 빨간 띠: 자동 실행 멈춤·텔레그램 실패·웹 앱 예전 버전(관리자만)
    ms: Date.now() - t0,
  };
}

function adminDevice(pin, name, ok, mode, tag) {
  adminAuth_(pin);
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var people = staff_();
    var p = findStaff_(String(name == null ? '' : name).trim());
    if (!p) throw new Error('직원을 찾을 수 없어요.');
    var id = devId_(p.request);
    if (!id) throw new Error('승인 대기 중인 폰이 없어요. 새로고침 해주세요.');
    if (tag != null && tag !== '' && String(tag) !== approvalTag_(p.request)) {
      throw new Error('그 사이 ' + p.name + ' 님 폰 요청이 바뀌었어요(다른 폰으로 다시 요청). 새로고침해서 새 요청을 확인한 뒤 다시 눌러주세요.');
    }
    if (ok) {
      people.forEach(function (x) {
        if (x.active && x.name !== p.name && hasDev_(x, id)) throw new Error('이 폰은 ' + x.name + ' 님 폰으로 등록돼 있어서 승인할 수 없어요.');
      });
      var entry = devCell_(id, devLabel_(p.request), mmdd_(nowKst_().date) + ' 승인');
      if (mode === 'add') {
        var have = devParts_(p.device);
        if (have.length >= 2 || devIds_(p.device).length >= 2) throw new Error('이미 폰이 2대 등록돼 있어요. [바꾸기]를 누르면 예전 폰들은 못 쓰고 이 폰만 등록돼요.');
        setStaffCell_(p.row, '등록폰', have.concat([entry]).join(' | '));
      } else {
        setStaffCell_(p.row, '등록폰', entry); // 바꾸기: 예전 폰으로는 더 못 찍어요
      }
    }
    setStaffCell_(p.row, '새폰요청', '');
  } finally {
    lock.releaseLock();
  }
  return adminToday(pin);
}

function approvalTag_(request) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(request == null ? '' : request))).slice(0, 16);
}

function adminSetPin(pin, name, newPin) {
  adminAuth_(pin);
  var p = null;
  staff_().forEach(function (x) { if (x.name === String(name == null ? '' : name).trim()) p = x; });
  if (!p) throw new Error('직원을 찾을 수 없어요.');
  newPin = String(newPin == null ? '' : newPin).trim();
  if (newPin && !/^\d{4,6}$/.test(newPin)) throw new Error('비밀번호는 숫자 4~6자리로 정해주세요.');
  setStaffCell_(p.row, 'PIN', newPin);
  var cache = CacheService.getScriptCache();
  ['fail:pin:' + p.name, 'fail:mgr:' + p.name + ':all'].concat((p.deviceIds || []).map(function (d) { return 'fail:pin:' + p.name + ':' + d; })).forEach(function (k) { cache.remove(k); });
  return adminToday(pin);
}

function adminResetDevice(pin, name) {
  adminAuth_(pin);
  var p = null;
  staff_().forEach(function (x) { if (x.name === String(name == null ? '' : name).trim()) p = x; });
  if (!p) throw new Error('직원을 찾을 수 없어요.');
  setStaffCell_(p.row, '등록폰', '');
  setStaffCell_(p.row, '새폰요청', '');
  return adminToday(pin);
}

function adminMonth(cred, ym) {
  var a = auth_(cred);
  ym = validYm_(ym) || nowKst_().ym;
  if (a.role === 'admin') return monthData_(ym);
  var names = staff_().filter(function (p) { return canSee_(a, p); }).map(function (p) { return p.name; });
  var mg0 = monthGrid_(ym);
  if (mg0) Object.keys(mg0.rows).forEach(function (n) { if (!findStaff_(n) && canSee_(a, { store: String(mg0.rows[n].vals[mg0.cols.store] || '').trim() })) names.push(n); });
  var d = monthData_(ym, names);
  d.staff.forEach(function (s) { s.deduct = 0; });
  d.rows.forEach(function (r) { r.deduct = 0; });
  d.noMoney = true;
  return d;
}

function adminExport(pin, ym) {
  adminAuth_(pin);
  return exportMonth_(validYm_(ym) || nowKst_().ym);
}

function adminSetPlace(cred, store, lat, lng, acc) {
  var a = auth_(cred);
  lat = Number(lat);
  lng = Number(lng);
  if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new Error('위치 값이 이상해요. 다시 시도해주세요.');
  }
  acc = acc == null || acc === '' ? null : Number(acc);
  if (acc != null && !isFinite(acc)) acc = null;
  if (acc != null && acc > 100) {
    throw new Error('지금 위치는 오차가 ' + fmtDist_(Math.round(acc)) + '나 돼서 매장 위치로 쓰기엔 부정확해요. ' +
      '휴대폰의 \'정확한 위치\'를 켜고(아이폰: 설정 → 개인정보 보호 및 보안 → 위치 서비스 → 카카오톡·사파리 → 정확한 위치, ' +
      '갤럭시: 설정 → 애플리케이션 → 카카오톡·크롬 → 권한 → 위치 → 정확한 위치 사용) 매장 안에서 다시 눌러주세요.');
  }
  var st = storeOf_(String(store == null ? '' : store).trim());
  if (!st) throw new Error('[매장] 탭에 없는 매장이에요: ' + store);
  if (a.role !== 'admin' && a.stores.indexOf(st.name) < 0) throw new Error('점장님 매장만 등록할 수 있어요.');
  var sh = sheet_(SHEETS.store);
  var la = lat.toFixed(6), ln = lng.toFixed(6);
  sh.getRange(st.row, st.cLat + 1).setNumberFormat('@').setValue(la);
  sh.getRange(st.row, st.cLng + 1).setNumberFormat('@').setValue(ln);
  forget_('stores');
  var now = nowKst_();
  var recs = placeRecs_();
  recs[st.name] = { lat: la, lng: ln, at: now.date + ' ' + now.time, acc: acc == null ? null : Math.round(acc), by: a.role === 'admin' ? '' : a.name };
  PropertiesService.getScriptProperties().setProperty('places', JSON.stringify(recs));
  if (a.role !== 'admin') notify_(a.set, '[' + st.name + '] 매장 위치 등록', a.name + ' 점장이 매장 위치를 ' + (st.lat != null ? '다시 ' : '') + '등록했어요.');
  return info_(settings_(), a);
}

function placeRecs_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('places') || '{}') || {}; } catch (err) { return {}; }
}

function placeView_(st, recs, admin) {
  if (st.lat == null || st.lng == null) return { placeBy: '', typed: false };
  var r = recs[st.name];
  var same = r && Math.abs(Number(r.lat) - st.lat) < 5e-7 && Math.abs(Number(r.lng) - st.lng) < 5e-7;
  if (!same) return { placeBy: '', typed: true };
  return {
    placeBy: '앱으로 등록 · ' + mmdd_(String(r.at).slice(0, 10)) + ' ' + String(r.at).slice(11) + (r.acc != null ? ' · 오차 ' + r.acc + 'm' : '') +
      (admin && r.by ? ' · ' + r.by + ' 점장' : ''),
    typed: false,
  };
}

function adminWishes(cred) {
  var a = auth_(cred);
  var now = nowKst_();
  var ym = nextYm_(now.ym);
  var w = wishOpen_(a.set, now);
  var g = monthGrid_(ym);
  var n = daysIn_(ym);
  var people = staff_().filter(function (p) { return p.active; });
  var out = [];
  var notes = null;
  var hasE = g && Object.keys(g.rows).some(function (nm) {
    for (var d = 1; d <= n; d++) { var m = String(g.rows[nm].vals[g.cols.day1 + d - 1] || '').trim(); if (WISH_RE.test(m) && m !== '휴무?' && m !== '월차?') return true; }
    return false;
  });
  if (hasE) notes = g.sh.getRange(1, g.cols.day1 + 1, g.sh.getLastRow(), n).getNotes();
  stores_().forEach(function (st) {
    if (a.role !== 'admin' && a.stores.indexOf(st.name) < 0) return;
    var mates = people.filter(function (p) { return p.store === st.name; });
    if (!mates.length) return;
    var rows = mates.map(function (p) {
      var r = g && g.rows[p.name];
      var wish = [], mwish = [], ewish = [], fixed = [], other = [];
      for (var d = 1; d <= n; d++) {
        var m = r ? String(r.vals[g.cols.day1 + d - 1] || '').trim() : '';
        if (m === '휴무?') wish.push(d);
        else if (m === '월차?') mwish.push(d);
        else if (WISH_RE.test(m)) ewish.push({ d: d, kind: m.slice(0, -1), why: notes && notes[r.row - 1] ? noteWhy_(notes[r.row - 1][d - 1]) : '' });
        else if (/휴무/.test(m)) fixed.push(d);
        else if (m && OFF_RE.test(m)) other.push(d + ' ' + m);
      }
      return { name: p.name, wish: wish, mwish: mwish, ewish: ewish, fixed: fixed, other: other, count: wish.length + fixed.length };
    });
    var over = [];
    for (var d = 1; d <= n; d++) {
      var date = ym + '-' + pad2_(d);
      var offs = offNames_(st.name, date, '');
      if (st.maxOff > 0 && offs.length > st.maxOff) over.push({ day: d, dow: DOW[dowOf_(date)], names: offs });
    }
    out.push({
      name: st.name, maxOff: st.maxOff, monthOff: st.monthOff, rows: rows, over: over,
      wishes: rows.reduce(function (s, r) { return s + r.wish.length + r.mwish.length + r.ewish.length; }, 0),
    });
  });
  return {
    ym: ym, role: a.role, open: w.open, forced: !!w.forced, window: w.text, hasTab: !!g, stores: out,
    blocked: blockedList_(a.set, ym), holidays: holidaysIn_(ym),
  };
}

function adminConfirmWishes(cred, store) {
  adminAuth_(cred);
  store = String(store == null ? '' : store).trim();
  var ym = nextYm_(nowKst_().ym);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  var done = 0;
  try {
    var g = monthGrid_(ym, true);
    if (!g) throw new Error(ym + ' 휴무표가 아직 없어요.');
    var n = daysIn_(ym);
    staff_().forEach(function (p) {
      if (!p.active || (store && p.store !== store)) return;
      var r = g.rows[p.name];
      if (!r) return;
      var vals = [], changed = false;
      for (var d = 1; d <= n; d++) {
        var m = String(r.vals[g.cols.day1 + d - 1] || '').trim();
        if (WISH_RE.test(m)) { m = m.slice(0, -1); changed = true; done++; }
        vals.push(m);
      }
      if (!changed) return;
      g.sh.getRange(r.row, g.cols.day1 + 1, 1, n).setNumberFormat('@').setValues([vals]);
      vals.forEach(function (v, i) { r.vals[g.cols.day1 + i] = v; });
    });
  } finally {
    lock.releaseLock();
  }
  var res = adminWishes(cred);
  res.confirmed = done;
  return res;
}


function adminYear(cred, name, year) {
  var a = auth_(cred);
  name = String(name == null ? '' : name).trim();
  var p = findStaff_(name);
  year = validYear_(year) || nowKst_().date.slice(0, 4);
  if (!p) {
    var old = a.role === 'admin' && name ? yearData_(year, [name])[name] : null;
    if (!old || !old.months.some(function (m) { return m.any; })) throw new Error('직원을 찾을 수 없어요.');
    old.name = name;
    old.year = year;
    old.gone = true;
    return old;
  }
  if (!canSee_(a, p)) throw new Error('점장님 매장 직원만 볼 수 있어요.');
  var d = yearData_(year, [p.name])[p.name];
  if (a.role !== 'admin') {
    d.months.forEach(function (m) { m.deduct = 0; });
    d.total.deduct = 0;
    d.noMoney = true;
  }
  d.name = p.name;
  d.store = p.store;
  d.year = year;
  return d;
}

function adminExportYear(cred, year) {
  adminAuth_(cred);
  return exportYear_(validYear_(year) || nowKst_().date.slice(0, 4));
}

function menuExportYear() {
  SpreadsheetApp.getUi();
  var r = exportYear_(nowKst_().date.slice(0, 4));
  book_().setActiveSheet(book_().getSheetByName(r.name));
  book_().toast("'" + r.name + "' 시트를 만들었어요. 이름 칸 필터로 한 사람만 볼 수 있어요.");
}

function validYear_(y) { return /^\d{4}$/.test(String(y == null ? '' : y)) ? String(y) : ''; }

function yearData_(year, names) {
  var today = nowKst_().date;
  var logs = liveRows_(logRows_(year)); // 앱 시작일 전 시험 기록은 빼요
  var people = staff_();
  var list = names ? names.slice() : people.filter(function (p) { return p.active; }).map(function (p) { return p.name; });
  var subs = subRows_();
  if (!names) {
    var add = function (n) { if (n && list.indexOf(n) < 0) list.push(n); };
    people.forEach(function (p) { add(p.name); }); // 퇴사 처리된 직원도(기록이 없으면 보는 쪽에서 빼요)
    logs.forEach(function (r) { add(r.name); });
    monthNames_(year).forEach(add); // 휴무표에만 있는 사람(예전 휴무표에서 가져온 퇴사자 등)
    subs.forEach(function (sr) { if (sr.date.indexOf(year) === 0) add(sr.name); });
  }
  list = list.filter(function (n) { return n !== TEST_NAME; });
  var storeNames = storeNames_();
  var byKey = {};
  logs.forEach(function (r) {
    var k = r.name + '|' + r.date.slice(0, 7);
    (byKey[k] = byKey[k] || []).push(r);
  });
  var out = {};
  list.forEach(function (n) { out[n] = { months: [] }; });
  for (var mi = 1; mi <= 12; mi++) {
    var ym = year + '-' + pad2_(mi);
    var g = monthGrid_(ym);
    list.forEach(function (n) {
      var t = total_(byKey[n + '|' + ym] || [], today);
      var row = g && g.rows[n];
      var off = 0, monthly = 0, absent = 0, left = null, marks = 0, full = '', grant = null;
      var store = '', lateMarks = 0, sup = 0, supBy = {};
      if (row) {
        store = String(row.vals[g.cols.store] || '').trim();
        store = storeNames[store] || store; // 예전 이름은 지금 이름으로
        for (var d = 1; d <= daysIn_(ym); d++) {
          var m = String(row.vals[g.cols.day1 + d - 1] || '');
          if (m) marks++;
          if (/\d{1,2}:\d{2}/.test(m)) lateMarks++; // 휴무표에 적힌 지각 시간(출퇴근기록이 없는 예전 달은 이걸로 세요)
          var sp = supportOf_(m, storeNames);
          if (sp && sp !== homeAt_(n, ym + '-' + pad2_(d), store)) { sup++; supBy[sp] = (supBy[sp] || 0) + 1; } // 다른 매장 이름 = 지원 근무(그날 소속 기준)
          if (/휴무/.test(m)) off++;
          if (/휴가/.test(m)) off++;
          if (/반차/.test(m)) off += 0.5;
          if (/월차/.test(m)) monthly++;
          if (new RegExp(FULL_BREAK).test(m)) absent++; // 결근·무단(만근 칸과 같은 기준)
        }
        var lv = String(row.vals[g.cols.left] || '').trim();
        if (/^-?\d+(\.\d+)?$/.test(lv)) left = Number(lv);
        if (g.cols.full >= 0) full = String(row.vals[g.cols.full] || '').trim(); // 만근 / 만근 예정 / 아님: 이유
        var gv = String(row.vals[g.cols.grant] || '').trim();
        if (/^-?\d+(\.\d+)?$/.test(gv)) grant = Number(gv);
      }
      var got = 0, used = 0;
      subs.forEach(function (sr) {
        if (sr.name !== n || sr.date.indexOf(ym) !== 0) return;
        if (/적립/.test(sr.kind)) got += sr.days; else if (/사용/.test(sr.kind)) used += sr.days;
      });
      out[n].months.push({
        ym: ym, m: mi, days: t.days, work: t.work, lateCount: Math.max(t.lateCount, lateMarks), lateMin: t.lateMin, earlyMin: t.earlyMin,
        deduct: t.deduct, noOut: t.noOut, noIn: t.noIn, off: off, monthly: monthly, monthlyLeft: left, absent: absent,
        full: /^-|^=/.test(full) ? '' : full, grant: grant, store: store, sup: sup, supBy: supBy, row: !!row,
        subGot: got, subUsed: used, any: !!(t.days || t.noIn || marks || got || used),
      });
    });
  }
  list.forEach(function (n) {
    out[n].total = yearTotal_(out[n].months);
    out[n].store = '';
    out[n].months.forEach(function (m) { if (m.store) out[n].store = m.store; }); // 가장 최근 달의 매장
  });
  return out;
}

function yearTotal_(months) {
  var tot = { days: 0, work: 0, lateCount: 0, lateMin: 0, earlyMin: 0, deduct: 0, noOut: 0, noIn: 0, off: 0, monthly: 0, absent: 0, subGot: 0, subUsed: 0, monthlyLeft: null, grant: 0, sup: 0, fullMonths: 0 };
  var skip = { monthlyLeft: 1, fullMonths: 1 };
  tot.supBy = {};
  months.forEach(function (m) {
    Object.keys(tot).forEach(function (k) { if (!skip[k] && k !== 'supBy') tot[k] += m[k] || 0; });
    if (m.monthlyLeft != null) tot.monthlyLeft = m.monthlyLeft; // 가장 최근 달의 잔여
    if (m.full === '만근') tot.fullMonths++;
    Object.keys(m.supBy || {}).forEach(function (st) { tot.supBy[st] = (tot.supBy[st] || 0) + m.supBy[st]; });
  });
  tot.full = tot.fullMonths ? '만근 ' + tot.fullMonths + '달' : '';
  return tot;
}

function supText_(supBy) {
  return Object.keys(supBy || {}).sort(function (a, b) { return supBy[b] - supBy[a]; })
    .map(function (st) { return st + ' ' + supBy[st] + '번'; }).join(' · ');
}

function monthNames_(year) {
  var seen = {}, out = [];
  for (var mi = 1; mi <= 12; mi++) {
    var g = monthGrid_(year + '-' + pad2_(mi));
    if (!g) continue;
    Object.keys(g.rows).sort(function (a, b) { return g.rows[a].row - g.rows[b].row; }).forEach(function (n) {
      if (!seen[n]) { seen[n] = true; out.push(n); }
    });
  }
  return out;
}

function exportYear_(year) {
  var ss = book_();
  var name = '연간 ' + year;
  var sh = ss.getSheetByName(name);
  if (sh) {
    if (sh.getFilter()) sh.getFilter().remove();
    sh.clear();
  } else {
    sh = ss.insertSheet(name);
  }
  var data = yearData_(year, null);
  var storeOf = {}, order = {};
  sortByStore_(staff_()).forEach(function (p, i) { storeOf[p.name] = p.store; order[p.name] = i; });
  var names = Object.keys(data).sort(function (a, b) {
    return (order[a] == null ? 9999 : order[a]) - (order[b] == null ? 9999 : order[b]);
  });
  var head = ['이름', '매장', '월', '근무일', '근무시간', '지각(회)', '지각(분)', '조퇴(분)', '차감 참고액', '휴무', '월차 사용', '월차 잔여',
    '대체휴무 적립', '대체휴무 사용', '결근?', '퇴근 누락', '출근 누락', '월차 부여', '만근(아니면 이유)', '지원(회)', '지원 간 곳'];
  var line = function (n, label, m) {
    return [n, m.store || storeOf[n] || data[n].store || '', label, m.days, hm_(m.work), m.lateCount, m.lateMin, m.earlyMin, m.deduct, m.off, m.monthly,
      m.monthlyLeft == null ? '' : m.monthlyLeft, m.subGot, m.subUsed, m.absent, m.noOut, m.noIn, m.grant == null ? '' : m.grant, m.full || '',
      m.sup || 0, supText_(m.supBy)];
  };
  var rows = [], totals = [];
  names.forEach(function (n) {
    var months = data[n].months.filter(function (m) { return m.any; });
    if (!months.length) return;
    months.forEach(function (m) { rows.push(line(n, m.m + '월', m)); });
    rows.push(line(n, '합계', data[n].total));
    totals.push(rows.length + 1); // 합계 줄 번호(머리글이 1줄)
  });
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#eef2f7');
  if (rows.length) {
    sh.getRange(2, 1, rows.length, 3).setNumberFormat('@');
    sh.getRange(2, 1, rows.length, head.length).setValues(rows);
    sh.getRange(2, 9, rows.length, 1).setNumberFormat('#,##0');
    totals.forEach(function (r) { sh.getRange(r, 1, 1, head.length).setFontWeight('bold').setBackground('#f1f5f9'); });
    storeLines_(sh, 2, rows.map(function (r) { return r[0]; }), head.length);
    sh.getRange(1, 1, rows.length + 1, head.length).createFilter();
  }
  sh.setFrozenRows(1);
  sh.setFrozenColumns(3);
  return { name: name, url: ss.getUrl() + '#gid=' + sh.getSheetId(), rows: rows.length, people: totals.length };
}

var YEAR_TABS = { staff: '직원 1년', store: '매장 1년' };

function menuStaffYear() {
  SpreadsheetApp.getUi();
  book_().setActiveSheet(renderYearTab_(YEAR_TABS.staff));
}

function menuStoreYear() {
  SpreadsheetApp.getUi();
  book_().setActiveSheet(renderYearTab_(YEAR_TABS.store));
}

function renderYearTab_(tab, skeleton) {
  var ss = book_();
  var sh = ss.getSheetByName(tab);
  if (!sh) {
    var at = 0;
    ss.getSheets().forEach(function (x, i) { if (tabYm_(x.getName())) at = i + 1; });
    sh = ss.insertSheet(tab, at);
  }
  var W = 33;
  if (sh.getMaxColumns() < W) sh.insertColumnsAfter(sh.getMaxColumns(), W - sh.getMaxColumns());
  var isStaff = tab === YEAR_TABS.staff;
  var now = nowKst_();
  var thisYear = now.date.slice(0, 4);
  var people = sortByStore_(staff_().filter(function (p) { return p.name !== TEST_NAME; }));
  var top = sh.getRange(3, 1, 1, 4).getDisplayValues()[0];
  var year = validYear_(String(top[3]).trim()) || thisYear;
  var options = isStaff
    ? people.filter(function (p) { return p.active; }).concat(people.filter(function (p) { return !p.active; })).map(function (p) { return p.name; })
    : stores_().map(function (st) { return st.name; });
  if (isStaff && !skeleton) {
    monthNames_(year).forEach(function (n) { if (n !== TEST_NAME && options.indexOf(n) < 0) options.push(n); });
  }
  var cur = String(top[1]).trim();
  var pick = options.indexOf(cur) >= 0 ? cur : options[0] || '';
  var years = [String(Number(thisYear) - 1), thisYear];
  if (years.indexOf(year) < 0) years.push(year);

  var out = [];
  var st = { bold: ['A3', 'C3', 'E3'], big: ['A1'], mid: [], head: [], total: [], grey: ['A2', 'G3'], cal: null };
  var row = function (a) { var r = a.slice(); while (r.length < W) r.push(''); out.push(r); return out.length; };
  row([isStaff ? '직원 1년 보기' : '매장 1년 보기']);
  row([(isStaff ? 'B3에서 직원' : 'B3에서 매장') + ', D3에서 연도를 고르면 바로 채워져요. 그 사이 기록이 바뀌었으면 F3을 체크하세요. (이 탭은 보기용이라, 고칠 건 원래 탭에서 고치세요)']);
  row([isStaff ? '직원' : '매장', pick, '연도', year, '새로고침', '', '기준 ' + now.date + ' ' + now.time]);
  row([]);
  if (!pick) row([isStaff ? '[직원] 탭에 직원을 먼저 넣어주세요.' : '[매장] 탭에 매장을 먼저 넣어주세요.']);
  else if (skeleton) row([(isStaff ? 'B3에서 직원을' : 'B3에서 매장을') + ' 고르면 여기에 1년이 채워져요.']);
  else if (isStaff) staffYearRows_(row, st, pick, year);
  else storeYearRows_(row, st, pick, year, people);

  sh.clear();
  sh.getRange(1, 1, out.length, W).setNumberFormat('@').setValues(out);
  var list = function (a) { return a.length ? sh.getRangeList(a) : null; };
  var b;
  if ((b = list(st.bold.concat(st.mid, st.head, st.total)))) b.setFontWeight('bold');
  if ((b = list(st.big))) b.setFontSize(14);
  if ((b = list(st.mid))) b.setFontSize(12);
  if ((b = list(st.head))) b.setBackground('#eef2f7');
  if ((b = list(st.total))) b.setBackground('#f1f5f9');
  if ((b = list(st.grey))) b.setFontColor('#6b7280');
  sh.getRange(3, 2, 1, 3).setBackground('#fef9c3');
  if (options.length) sh.getRange(3, 2).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(options, true).setAllowInvalid(false).build());
  sh.getRange(3, 4).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(years, true).setAllowInvalid(false).build());
  sh.getRange(3, 6).insertCheckboxes();
  sh.setFrozenRows(3);
  sh.setColumnWidth(1, isStaff ? 90 : 120);
  sh.setColumnWidth(2, 110);
  sh.setColumnWidths(3, W - 2, isStaff ? 52 : 72);
  if (st.cal) {
    var body = sh.getRange(st.cal.row, 2, 12, 31);
    body.setBackgrounds(st.cal.bgs);
    sh.getRange(st.cal.row - 1, 2, 13, 31).setHorizontalAlignment('center');
    markRules_(sh, body, colA1_(2) + st.cal.row);
  } else {
    sh.setConditionalFormatRules([]);
  }
  return sh;
}

function yearSection_(row, st, title, head, rows, total) {
  st.mid.push(a1_(row([title]), 1));
  st.head.push(a1_(row(head), 1, 1, head.length));
  var last = 0;
  rows.forEach(function (r) { last = row(r); });
  if (total && last) st.total.push(a1_(last, 1, 1, head.length));
  row([]);
}

function staffYearRows_(row, st, name, year) {
  var d = yearData_(year, [name])[name];
  var p = findStaff_(name);
  var line = function (label, m) {
    return [label, m.days, hm_(m.work), m.lateCount, m.lateMin, m.earlyMin, won_(m.deduct), m.off, m.grant == null ? '' : m.grant, m.monthly,
      m.monthlyLeft == null ? '' : m.monthlyLeft, m.subGot, m.subUsed, m.absent, m.noOut, m.noIn, m.full || '', m.sup || 0, m.store || ''];
  };
  var rows = d.months.map(function (m) { return line(m.m + '월', m); });
  rows.push(line('합계', d.total));
  var where = p && p.active ? p.store : (d.store || (p && p.store) || '');
  yearSection_(row, st, '달마다 합계 · ' + name + (where ? ' (' + where + (p && p.active ? '' : ', 퇴사') + ')' : p && p.active ? '' : ' (퇴사)') + ' · ' + year + '년',
    ['월', '근무일', '근무시간', '지각(회)', '지각(분)', '조퇴(분)', '차감 참고액', '휴무', '월차 부여', '월차 사용', '월차 잔여', '대체 적립', '대체 사용', '결근?', '퇴근 누락', '출근 누락', '만근(아니면 이유)', '지원(회)', '그달 매장'],
    rows, true);
  if (d.total.sup) {
    row(['지원 간 곳 · ' + supText_(d.total.supBy)]);
    row([]);
  }

  st.mid.push(a1_(row(['1년 달력 · 휴무표 칸 그대로 (휴무·월차·반차·지각 시간·대타·결근?)']), 1));
  var head = ['월'];
  for (var d1 = 1; d1 <= 31; d1++) head.push(String(d1));
  st.head.push(a1_(row(head), 1, 1, 32));
  var hol = holidays_();
  var bgs = [], first = 0;
  for (var mi = 1; mi <= 12; mi++) {
    var ym = year + '-' + pad2_(mi), n = daysIn_(ym), g = monthGrid_(ym), r = g && g.rows[name];
    var cells = [mi + '월'], bg = [];
    for (var day = 1; day <= 31; day++) {
      var date = ym + '-' + pad2_(day), dow = day <= n ? dowOf_(date) : -1;
      cells.push(day <= n && r ? String(r.vals[g.cols.day1 + day - 1] || '').trim() : '');
      bg.push(day > n ? '#e5e7eb' : hol[date] || dow === 0 ? '#fef2f2' : dow === 6 ? '#eff6ff' : '#ffffff');
    }
    var at = row(cells);
    if (!first) first = at;
    bgs.push(bg);
  }
  st.cal = { row: first, bgs: bgs };
}

function storeYearRows_(row, st, store, year, people) {
  var data = yearData_(year, null);
  var byName = {}, order = {};
  people.forEach(function (p, i) { byName[p.name] = p; order[p.name] = i; });
  var here = function (n, m) { return m.store ? m.store === store : !!(byName[n] && byName[n].store === store); };
  var names = Object.keys(data).filter(function (n) {
    var p = byName[n];
    return (p && p.active && p.store === store) || data[n].months.some(function (m) { return m.any && here(n, m); });
  }).sort(function (a, b) { return (order[a] == null ? 9999 : order[a]) - (order[b] == null ? 9999 : order[b]); });
  var mine = {}, label = {};
  names.forEach(function (n) {
    var p = byName[n];
    mine[n] = data[n].months.map(function (m) { return here(n, m) ? m : null; });
    label[n] = n + (p && p.active ? (p.store !== store ? ' (지금 ' + p.store + ')' : '') : ' (퇴사)');
  });
  var sum = function (list, k) { return list.reduce(function (s, x) { return s + ((x && x[k]) || 0); }, 0); };
  var totalOf = {};
  names.forEach(function (n) { totalOf[n] = yearTotal_(mine[n].filter(Boolean)); });
  var totals = names.map(function (n) { return totalOf[n]; });
  var rows = names.map(function (n) {
    var t = totalOf[n];
    return [label[n], t.days, hm_(t.work), t.lateCount, t.lateMin, t.earlyMin, won_(t.deduct), t.off, t.monthly,
      t.monthlyLeft == null ? '' : t.monthlyLeft, t.subGot, t.subUsed, t.absent, t.noOut, t.sup];
  });
  rows.push(['매장 합계', sum(totals, 'days'), hm_(sum(totals, 'work')), sum(totals, 'lateCount'), sum(totals, 'lateMin'), sum(totals, 'earlyMin'),
    won_(sum(totals, 'deduct')), sum(totals, 'off'), sum(totals, 'monthly'), '', sum(totals, 'subGot'), sum(totals, 'subUsed'), sum(totals, 'absent'), sum(totals, 'noOut'), sum(totals, 'sup')]);
  yearSection_(row, st, '직원별 1년 합계 · ' + store + ' · ' + year + '년',
    ['이름', '근무일', '근무시간', '지각(회)', '지각(분)', '조퇴(분)', '차감 참고액', '휴무', '월차 사용', '월차 잔여', '대체 적립', '대체 사용', '결근?', '퇴근 누락', '지원 나감(회)'],
    rows, true);

  var monthRows = [];
  for (var i = 0; i < 12; i++) {
    var ms = names.map(function (n) { return mine[n][i]; }).filter(Boolean);
    monthRows.push([(i + 1) + '월', sum(ms, 'days'), hm_(sum(ms, 'work')), sum(ms, 'lateCount'), sum(ms, 'lateMin'), sum(ms, 'off'),
      sum(ms, 'monthly'), sum(ms, 'absent'), sum(ms, 'noOut')]);
  }
  yearSection_(row, st, '달마다 매장 합계', ['월', '근무일(연인원)', '근무시간', '지각(회)', '지각(분)', '휴무', '월차', '결근?', '퇴근 누락'], monthRows);

  var grid = function (k) {
    return names.map(function (n) {
      return [label[n]].concat(mine[n].map(function (m) { return m ? m[k] : ''; })).concat([totalOf[n][k]]);
    });
  };
  var mh = ['이름'];
  for (var j = 1; j <= 12; j++) mh.push(j + '월');
  mh.push('합계');
  yearSection_(row, st, '달마다 지각(회)', mh, grid('lateCount'));
  yearSection_(row, st, '달마다 휴무(일)', mh, grid('off'));

  var outRows = names.filter(function (n) { return totalOf[n].sup; }).map(function (n) {
    return [label[n]].concat(mine[n].map(function (m) { return m ? m.sup || '' : ''; })).concat([totalOf[n].sup, supText_(totalOf[n].supBy)]);
  });
  if (outRows.length) yearSection_(row, st, '지원 나간 날(이 매장 직원이 다른 매장으로)', mh.concat(['어디로']), outRows);
  var inRows = [];
  Object.keys(data).forEach(function (n) {
    var cells = data[n].months.map(function (m) { return (!here(n, m) && m.supBy && m.supBy[store]) || ''; });
    var total = cells.reduce(function (a, b) { return a + (b || 0); }, 0);
    if (total) inRows.push([n + (data[n].store ? ' (' + data[n].store + ')' : '')].concat(cells).concat([total]));
  });
  if (inRows.length) yearSection_(row, st, '지원 온 날(다른 매장 직원이 이 매장으로)', mh, inRows);
}

function won_(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

function markRules_(sh, days, first, extra) {
  var rule = function () { return SpreadsheetApp.newConditionalFormatRule().setRanges([days]); };
  sh.setConditionalFormatRules([
    rule().whenFormulaSatisfied('=ISNUMBER(SEARCH(":",' + first + '))').setFontColor('#c62828').setBold(true).build(),
    rule().whenTextContains('결근').setBackground('#fecaca').setBold(true).build(),
    rule().whenTextContains('대타').setBackground('#fef3c7').build(),
    rule().whenTextContains('반차').setBackground('#ede9fe').build(),
    rule().whenTextContains('월차?').setBackground('#f0fdf4').setItalic(true).build(),
    rule().whenTextContains('월차').setBackground('#dcfce7').build(),
    rule().whenTextContains('대체').setBackground('#cffafe').build(),
    rule().whenTextContains('휴무?').setBackground('#f1f5f9').setItalic(true).build(),
    rule().whenTextContains('휴').setBackground('#dbeafe').build(),
  ].concat(extra || []).concat([
    rule().whenFormulaSatisfied('=REGEXMATCH(' + first + '&"","^(병가|경조|예비군|무급|기타)\\?$")').setBackground('#fff7ed').setItalic(true).build(),
    rule().whenFormulaSatisfied('=REGEXMATCH(' + first + '&"","병가|경조|예비군|무급|기타")').setBackground('#ffedd5').build(),
  ]));
}


function adminMakeMonth(cred, ym) {
  adminAuth_(cred);
  return makeMonth_(ym);
}

function makeMonth_(ym) {
  monthRename_();
  ym = normYm_(ym);
  if (!ym) throw new Error('달을 골라주세요. (예: 2026-12)');
  var now = nowKst_();
  var ahead = monthsBetween_(now.ym, ym);
  if (ahead < -12 || ahead > 12) throw new Error('이번 달 앞뒤 12달 안에서만 만들 수 있어요.');
  var existed = !!monthSheet_(ym);
  var before = existed ? Object.keys(monthGrid_(ym, true).rows).length : 0;
  var made = [];
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  var g;
  try {
    var list = [];
    if (ahead > 1) for (var m = nextYm_(now.ym); m !== ym; m = nextYm_(m)) list.push(m);
    list.push(ym);
    list.forEach(function (x) {
      if (!monthSheet_(x)) made.push(monthName_(x));
      ensureMonth_(x);
    });
    g = monthGrid_(ym, true);
    paintMonth_(g.sh, ym, g.cols);
    monthRules_(g.sh, g.cols.day1, g.cols);
  } finally {
    lock.releaseLock();
  }
  return {
    ym: ym, name: monthName_(ym), created: !existed, made: made, added: Object.keys(g.rows).length - before,
    staff: staff_().filter(function (p) { return p.active && g.rows[p.name]; }).length,
    holidays: Object.keys(holidaysIn_(ym)).length, url: book_().getUrl() + '#gid=' + g.sh.getSheetId(),
  };
}

function adminClosePreview(cred, day, send) {
  var set = adminAuth_(cred);
  var now = nowKst_();
  var date = day === 'yesterday' ? addDays_(now.date, -1) : now.date;
  var res = dailyClose_(set, date, { dry: true });
  var via = send ? notify_(set, '[미리 보기] 하루 마감 정리', res.text + '\n\n※ 미리 보기라 휴무표·장부는 그대로예요.') : '';
  if (send && !via) throw new Error('알림 받을 곳이 없어요. 텔레그램을 연결하거나 [설정] 탭 알림이메일을 넣어주세요.');
  return {
    date: date, text: res.text, via: via,
    done: !!PropertiesService.getScriptProperties().getProperty('close:' + date), // 진짜 마감 정리가 이미 돌았는지
  };
}

function adminNotifyTest(cred) {
  var set = adminAuth_(cred);
  var via = notify_(set, '시험 알림', '알림이 잘 와요. 사장님 화면 [설정] → 테스트에서 보낸 메시지예요.');
  if (via) return { via: via };
  if (set.tgToken && set.tgChat) throw new Error('텔레그램으로 못 보냈어요. [설정] 탭 텔레그램 연결을 다시 확인해주세요.');
  throw new Error('알림 받을 곳이 없어요. 텔레그램을 연결하거나 [설정] 탭 알림이메일을 넣어주세요.');
}

function adminWishOpen(cred, on) {
  adminAuth_(cred);
  var key = 'wishOpen:' + nowKst_().date;
  var props = PropertiesService.getScriptProperties();
  if (on) props.setProperty(key, '1'); else props.deleteProperty(key);
  var ym = nextYm_(nowKst_().ym);
  if (on && !monthSheet_(ym)) makeMonth_(ym); // 고를 휴무표가 없으면 만들어 둬요
  return adminWishes(cred);
}

function adminTestStaff(cred, store) {
  adminAuth_(cred);
  var st = storeOf_(String(store == null ? '' : store).trim()) || stores_()[0];
  if (!st) throw new Error('[매장] 탭에 매장을 먼저 넣어주세요.');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var p = findStaff_(TEST_NAME);
    var sh = sheet_(SHEETS.staff);
    var row = p ? p.row : Math.max(sh.getLastRow(), 1) + 1;
    if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 10);
    if (!p) setStaffCell_(row, '이름', TEST_NAME);
    setStaffCell_(row, '매장', st.name);
    setStaffCell_(row, '재직', '');
    var now = nowKst_();
    [now.ym, nextYm_(now.ym)].forEach(function (ym) { if (monthSheet_(ym)) ensureMonth_(ym); });
  } finally {
    lock.releaseLock();
  }
  return adminToday(cred);
}

function adminTestClear(cred) {
  adminAuth_(cred);
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  var n = 0;
  try {
    var ss = book_();
    [[SHEETS.log, C.name + 1], [SHEETS.req, R.name + 1], [SHEETS.change, 2], [SHEETS.suspect, 2], [SHEETS.sub, 2]].forEach(function (x) {
      n += deleteRowsNamed_(ss.getSheetByName(x[0]), x[1], 2);
    });
    ss.getSheets().forEach(function (sh) {
      var tym = tabYm_(sh.getName());
      if (!tym) return;
      var g = monthGrid_(tym, true);
      if (g) n += deleteRowsNamed_(sh, g.cols.name + 1, 3);
    });
    var col = staffCols_()['이름'];
    n += deleteRowsNamed_(sheet_(SHEETS.staff), (col == null ? 0 : col) + 1, 2);
    MEMO_ = {};
    GRID_ = {};
    var cache = CacheService.getScriptCache();
    cache.remove('fail:pin:' + TEST_NAME);
    cache.remove('tglink:' + TEST_NAME);
  } finally {
    lock.releaseLock();
  }
  var t = adminToday(cred);
  t.removed = n;
  return t;
}

function deleteRowsNamed_(sh, col, first) {
  if (!sh) return 0;
  var last = sh.getLastRow();
  if (last < first) return 0;
  var vals = sh.getRange(first, col, last - first + 1, 1).getDisplayValues();
  var n = 0;
  for (var i = vals.length - 1; i >= 0; i--) {
    if (String(vals[i][0]).trim() === TEST_NAME) {
      sh.deleteRow(first + i);
      n++;
    }
  }
  return n;
}


function getRequests(name, pin) {
  var p = person_(name);
  checkPin_(p, pin);
  return reqsFor_(p.name);
}

function makeRequest(req) {
  req = req || {};
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var set, p, r;
  try {
    set = settings_();
    p = person_(req.name);
    checkPin_(p, req.pin, false, req.device, true); // 등록된 내 폰이면 그 폰만의 잠금(남이 내 이름으로 틀려도 내 폰으로는 보낼 수 있어요). 잠금은 이미 잡았어요
    var kind = { fix: '정정', off: '휴무', swap: '대타', cancel: '취소', out: '외근', move: '바꾸기', quit: '퇴사', early: '조퇴' }[req.kind];
    if (kind === '휴무' && OFF_KINDS.indexOf(req.offType) >= 0) kind = req.offType;
    if (kind === '조퇴' && req.earlyType === '외출') kind = '외출';
    if (!kind) throw new Error('요청 종류가 이상해요. 화면을 새로고침 해주세요.');
    var now = nowKst_();
    var date = parseDate_(req.date);
    if (!date) throw new Error('날짜를 골라주세요.');
    if (isClosed_(date)) throw new Error(Number(date.slice(5, 7)) + '월은 마감한 달이라 요청을 보낼 수 없어요. 사장님께 직접 말해주세요.');
    var reason = clean_(req.reason, 100);
    if (kind === '기타' && (!reason || reason === '(안 적음)')) throw new Error('기타는 사유를 꼭 적어주세요. (예: 가족 일, 이사)');
    var evRule = null; // 경조 휴가 규정([설정] 경조휴가): 어떤 경조사인지 고르고, 사유 맨 앞에 남겨요. 일수는 아래에서 근무일로 세요
    if (kind === '경조' && set.leaveRules.length) {
      var evName = clean_(req.event, 20);
      set.leaveRules.forEach(function (x) { if (x.name === evName) evRule = x; });
      if (!evRule) throw new Error('어떤 경조사인지 골라주세요. (' + set.leaveRules.map(function (x) { return x.name + ' ' + x.days + '일'; }).join(', ') + ')');
      reason = clean_(evRule.name + (reason && reason !== evRule.name ? ' · ' + reason : ''), 100);
    }
    var all = readReqs_();
    var what, more = [];
    var hd0 = hrDates_()[p.name];
    if (hd0 && hd0.start && date < hd0.start) throw new Error('입사일(' + hd0.start + ') 전 날짜예요. 입사일이 틀렸으면 사장님께 말해 고쳐 주세요.');
    var endAt = lastDay_(p.name); // 퇴사 예정이면 그 뒤 날짜는 요청할 수 없어요(정정·취소·퇴사 신청은 돼요)
    if (endAt && date > endAt && kind !== '정정' && kind !== '취소' && kind !== '퇴사') throw new Error('마지막 근무일(' + endAt + ') 뒤 날짜예요.');

    if (kind === '정정') {
      var raw = String(req.time == null ? '' : req.time).trim();
      var t = /^\d{1,2}:\d{2}$/.test(raw) ? parseTime_(raw) : null;
      if (t == null) throw new Error('시간을 넣어주세요.');
      var ago = daysBetween_(date, now.date);
      if (ago < 0 || ago > 14) throw new Error('정정은 오늘부터 14일 전까지의 기록만 요청할 수 있어요.');
      if (ago === 0 && t > now.min) throw new Error('아직 지나지 않은 시간이에요.');
      if (!reason) throw new Error('사유를 적어주세요. (예: 퇴근 찍는 걸 깜빡함)');
      what = (req.type === 'out' ? '퇴근 ' : '출근 ') + fmtTime_(t);
      if (req.type !== 'out' && set.hrMust !== '안함') { var hs0 = hrStatus_(p); if (hs0.state !== 'ok') throw new Error(hrBlockMsg_(hs0)); }
      all.forEach(function (r) {
        if (r.name === p.name && r.kind === '정정' && r.date === date && r.state === '대기' && r.what.slice(0, 2) === what.slice(0, 2)) {
          throw new Error('같은 날 ' + what.slice(0, 2) + ' 정정 요청이 이미 있어요. 먼저 보낸 요청을 취소하고 다시 보내주세요.');
        }
      });
    } else if (kind === '바꾸기') {
      var from = parseDate_(req.dateFrom);
      if (!from) throw new Error('원래 쉬는 날을 골라주세요.');
      if (from === date) throw new Error('원래 쉬는 날과 대신 쉴 날이 같아요.');
      [from, date].forEach(function (d) {
        var far2 = daysBetween_(now.date, d);
        if (far2 < 0 || far2 > 60) throw new Error('오늘부터 60일 안의 날짜만 고를 수 있어요.');
      });
      if (isClosed_(from)) throw new Error(Number(from.slice(5, 7)) + '월은 마감한 달이라 요청을 보낼 수 없어요.');
      if (hd0 && hd0.start && from < hd0.start) throw new Error('입사일(' + hd0.start + ') 전 날짜예요.');
      if (hd0 && hd0.end && (from > hd0.end || date > hd0.end)) throw new Error('마지막 근무일(' + hd0.end + ') 뒤 날짜예요.');
      if (schedFor_(p, from)) throw new Error(whenOf_(from) + '은 원래 근무하는 날이에요. 쉬는 날을 골라주세요.');
      var mkA = dayMark_(p.name, from);
      if (mkA && !/^(휴무\??|쉼)$/.test(mkA)) throw new Error(whenOf_(from) + '은 휴무표에 \'' + mkA + '\'(으)로 적혀 있어서 바꿀 수 없어요. 그냥 쉬는 날만 바꿀 수 있어요.');
      var sB = schedFor_(p, date);
      if (!sB) throw new Error(whenOf_(date) + '은 원래 쉬는 날이에요. 근무하는 날을 골라주세요.');
      if (!reason) throw new Error('사유를 적어주세요.');
      all.forEach(function (r) {
        if (r.name !== p.name || !reqLive_(r)) return;
        if (r.date === date && isDayOffKind_(r.kind)) throw new Error(mmdd_(date) + '은 이미 ' + KIND_NAME[r.kind] + ' 요청이 있어요.');
        if (r.date === from && isDayOffKind_(r.kind)) throw new Error(whenOf_(from) + '은 ' + KIND_NAME[r.kind] + ' 요청으로 받은 휴무라서 바꿀 수 없어요. 원래 쉬는 날만 바꿀 수 있어요.');
        if (r.kind === '바꾸기' && r.state !== '승인' && moveFrom_(r) === from) throw new Error(mmdd_(from) + '을(를) 바꾸는 요청을 이미 보냈어요.');
      });
      what = from + ' 출근 ' + fmtSched_(sB); // 예: '2026-11-24 출근 10:00-20:00' (원래 쉬는 날, 그날 일할 시간)
    } else if (kind === '외근') {
      var far = daysBetween_(now.date, date);
      if (far < 0 || far > 60) throw new Error('오늘부터 60일 안의 날짜만 고를 수 있어요.');
      if (!reason) throw new Error('어디서 무엇을 하는지 적어주세요. (예: 본사 교육, 거래처 방문)');
      all.forEach(function (r) {
        if (r.name === p.name && r.date === date && r.kind === '외근' && /대기|수락|승인/.test(r.state)) throw new Error(mmdd_(date) + ' 외근 요청을 이미 보냈어요.');
      });
      what = '외근';
    } else if (kind === '취소') {
      if (daysBetween_(now.date, date) < 0) throw new Error('지난 날짜의 휴무는 취소할 수 없어요.');
      all.forEach(function (r) {
        if (r.name === p.name && r.kind === '바꾸기' && r.date === date && reqLive_(r)) {
          throw new Error(mmdd_(date) + '은 휴무 바꾸기로 받은 휴무예요. 되돌리려면 [휴무 바꾸기]로 이날 출근하고 ' + mmdd_(moveFrom_(r)) + '에 쉬겠다고 보내주세요.');
        }
      });
      var cur = dayMark_(p.name, date);
      if (OFF_KINDS.indexOf(cur) < 0) throw new Error(mmdd_(date) + '은 승인된 휴무(휴무·월차·반차·대체·무급)가 아니에요.');
      all.forEach(function (r) {
        if (r.name === p.name && r.date === date && r.kind === '취소' && (r.state === '대기' || r.state === '수락')) {
          throw new Error(mmdd_(date) + ' 취소 요청을 이미 보냈어요.');
        }
      });
      what = KIND_NAME[cur] + ' 취소';
    } else if (kind === '퇴사') {
      what = quitAsk_(p, date, reason, all, now); // 퇴사 신청: 마지막 근무일(오늘부터 60일 안)과 이유
    } else if (kind === '조퇴' || kind === '외출') {
      what = earlyAsk_(p, kind, date, req, reason, all, now);
    } else {
      var dupOn = function (dx) { return all.some(function (r) { return r.name === p.name && r.date === dx && isDayOffKind_(r.kind) && reqLive_(r); }); };
      var dateTo = kind !== '대타' && kind !== '반차' ? parseDate_(req.dateTo) : '';
      if (dateTo && endAt && dateTo > endAt) dateTo = endAt; // 여러 날 묶음은 마지막 근무일까지만
      var days = [];
      if (dateTo && dateTo > date) {
        if (daysBetween_(date, dateTo) > 30) throw new Error('한 번에 31일까지만 신청할 수 있어요.');
        if (daysBetween_(now.date, dateTo) > 60) throw new Error('오늘부터 60일 안의 날짜만 고를 수 있어요.');
        for (var dx = date; dx <= dateTo; dx = addDays_(dx, 1)) {
          var ago = daysBetween_(dx, now.date);
          if (ago > 0 && (ago > 14 || !ABSENT_RE.test(dayMark_(p.name, dx)))) continue; // 지난 날 중 실제로 일한 날은 빼요
          var sx = schedFor_(p, dx, { absentOk: true });
          if (sx && !dupOn(dx)) days.push({ date: dx, s: sx });
        }
        if (!days.length) throw new Error(mmdd_(date) + '~' + mmdd_(dateTo) + '에는 신청할 근무일이 없어요. (원래 쉬는 날, 이미 요청한 날, 지난 날 중 일한 날은 빠져요)');
        if (days.length > 14) throw new Error('한 번에 14일(근무하는 날 기준)까지만 신청할 수 있어요. 나눠서 보내주세요.');
        date = days[0].date;
      }
      var ahead = daysBetween_(now.date, date);
      var absent = ahead < 0 && ABSENT_RE.test(dayMark_(p.name, date));
      var back = kind === '무급' || (absent && OFF_KINDS.indexOf(kind) >= 0 && kind !== '반차') ? 14 : 0;
      if (ahead < -back || ahead > 60) {
        throw new Error(ahead < 0 && !back
          ? (kind === '대타' || kind === '반차' ? '지난 날짜는 고를 수 없어요.' : "지난 날짜는 휴무표에 '결근'으로 적힌 날만(14일 전까지) 바꿔 달라고 요청할 수 있어요.")
          : back ? KIND_NAME[kind] + '은(는) 14일 전부터 60일 뒤까지 고를 수 있어요.' : '오늘부터 60일 안의 날짜만 고를 수 있어요.');
      }
      var s = days.length ? days[0].s : schedFor_(p, date, { absentOk: true });
      if (!s && kind === '대타' && date === now.date) {
        all.forEach(function (q) { if (!s && q.name === p.name && q.date === date && OFF_TODAY.indexOf(q.kind) >= 0 && String(q.at || '').slice(0, 10) === date && reqLive_(q)) s = parseSchedule_(q.what); });
      }
      if (!s) throw new Error(mmdd_(date) + '은 원래 근무가 없는 날이에요.');
      if (kind !== '대타' && !reason) throw new Error('사유를 적어주세요.');
      if (evRule && Math.max(days.length, 1) > evRule.days) {
        throw new Error(evRule.name + '은 근무하는 날 기준 ' + evRule.days + '일까지예요. (신청하려는 근무일 ' + days.length + '일) 마지막 날을 앞당겨 주세요.');
      }
      if (!days.length) {
        all.forEach(function (r) {
          if (r.name === p.name && r.date === date && isDayOffKind_(r.kind) && reqLive_(r) && !swapPair_(kind, r.kind, date, now.date)) { // 오늘은 병가·월차 등과 대타를 같이 보낼 수 있어요
            throw new Error(mmdd_(date) + '은 이미 ' + KIND_NAME[r.kind] + ' 요청이 있어요.');
          }
        });
      }
      if (kind === '대체') {
        var bal = subBalance_(p.name), want = Math.max(days.length, 1);
        if (bal.left - bal.pending < want) {
          throw new Error(want > 1 ? '대체휴무가 모자라요. (남은 ' + fmtDays_(bal.left) + '일, 신청하려는 ' + want + '일)'
            : '쓸 수 있는 대체휴무가 없어요. (남은 대체휴무 ' + fmtDays_(bal.left) + '일' + (bal.pending ? ', 이미 신청한 ' + bal.pending + '일' : '') + ')');
        }
      }
      what = fmtSched_(s);
      more = days.slice(1).map(function (d) { return { date: d.date, what: fmtSched_(d.s) }; });
    }

    var route = req.to === 'admin' || !managersOf_(p.store, p.name).length ? '관리자' : '점장';
    var sh = reqSheet_();
    var base = 'R' + Date.now().toString(36).toUpperCase(), id = base, n = 2;
    var taken = function (x) { return all.some(function (q) { return q.id === x || q.id.indexOf(x + '.') === 0; }); };
    while (taken(id)) id = base + '-' + n++;
    r = {
      id: more.length ? id + '.1' : id, // 여러 날 묶음은 번호가 R….1, R….2 … (사장님 화면에서 한 카드로 묶여요)
      at: now.date + ' ' + now.time, name: p.name, kind: kind, date: date, what: what, reason: reason, state: '대기',
      route: route,
    };
    var at0 = Math.max(sh.getLastRow(), 1) + 1;
    putReq_(sh, at0, r);
    more.forEach(function (x, i) {
      putReq_(sh, at0 + 1 + i, { id: id + '.' + (i + 2), at: r.at, name: p.name, kind: kind, date: x.date, what: x.what, reason: reason, state: '대기', route: route });
    });
    r.days = more.length + 1;
    r.lastDate = more.length ? more[more.length - 1].date : date;
    r.made = [r.id].concat(more.map(function (x, i) { return id + '.' + (i + 2); })); // 만든 요청 번호(화면이 증빙 사진을 붙여요)
  } finally {
    lock.releaseLock();
  }
  var when = whenOf_(r.date);
  if (r.kind === '대타') {
    staff_().forEach(function (q) {
      if (q.active && q.name !== p.name && q.store === p.store) {
        notifyStaff_(set, q, '동료가 대타를 구해요', when + ' ' + r.what + ' · ' + p.name + ' 님 대신\n할 수 있으면 출퇴근 앱에서 [제가 할게요]를 눌러주세요.');
      }
    });
    toApprover_(set, r, p, p.name + ' · 대타 구하는 중', when + ' ' + r.what + (r.reason ? '\n사유: ' + r.reason : '') +
      '\n동료가 수락하면 다시 알려드려요.', true);
  } else {
    var sentTo = toApprover_(set, r, p, p.name + ' · ' + KIND_NAME[r.kind] + ' 요청' + (r.days > 1 ? ' (' + r.days + '일)' : ''),
      when + (r.days > 1 ? ' ~ ' + whenOf_(r.lastDate) + ' · 근무하는 날 ' + r.days + '일' : '') + ' ' + reqLine_(r) + '\n사유: ' + r.reason);
    var toMgr = sentTo === true;
  }
  var res = reqsFor_(p.name);
  res.made = r.made;
  if (toMgr) res.toMgr = true; // 결재 알림이 점장 텔레그램에 실제로 갔어요([오늘 못 나가요]가 사장님께 따로 알릴지 정해요)
  if (r.kind !== '대타') res.sentTo = toMgr || !!sentTo; // 결재 알림이 누구에게든 갔는지
  return res;
}

function takeSwap(name, pin, id, device) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var set, p, r;
  try {
    set = settings_();
    p = person_(name);
    checkPin_(p, pin, false, device, true); // 등록된 내 폰이면 그 폰만의 잠금. 잠금은 이미 잡았어요
    r = findReq_(id);
    if (!r || r.kind !== '대타') throw new Error('요청을 찾을 수 없어요. 새로고침 해주세요.');
    if (r.name === p.name) throw new Error('본인 요청은 수락할 수 없어요.');
    if (r.state !== '대기') throw new Error('이미 다른 사람이 수락했거나 끝난 요청이에요.');
    if (daysBetween_(nowKst_().date, r.date) < 0) throw new Error('지난 날짜예요.');
    var endT = lastDay_(p.name);
    if (endT && r.date > endT) throw new Error('마지막 근무일(' + endT + ') 뒤 날짜라서 대타를 할 수 없어요.');
    r.state = '수락';
    r.taker = p.name;
    r.done = nowKst_().date + ' ' + nowKst_().time + ' 수락'; // 점장이 하루 넘게 안 보면 사장님께 올리는 건 이때부터 세요
    putReq_(reqSheet_(), r.row, r);
  } finally {
    lock.releaseLock();
  }
  var mine = schedFor_(p, r.date);
  var asker = findStaff_(r.name) || { name: r.name, store: '' };
  var when = whenOf_(r.date);
  toApprover_(set, r, asker, '대타 수락 · ' + (r.route === '점장' ? '확인해주세요' : '승인해주세요'),
    when + ' ' + r.name + ' ' + r.what + ' → ' + p.name + ' 님이 대신 근무' +
    (mine ? '\n※ ' + (swapAway_(asker, p) ? takerNote_(asker, p, mine) + '.' : p.name + ' 님은 그날 원래 ' + fmtSched_(mine) + ' 근무라서, 승인하면 두 시간을 합쳐요.') : ''));
  notifyStaff_(set, asker, '대타를 구했어요', when + ' ' + r.what + ' → ' + p.name + ' 님이 해주기로 했어요. 승인되면 근무표가 바뀌어요.');
  return reqsFor_(p.name);
}

function reqProof(name, pin, ids, dataUrl, device) {
  var p = person_(name);
  checkPin_(p, pin, false, device);
  ids = [].concat(ids || []).map(function (x) { return String(x == null ? '' : x).trim(); }).filter(String).slice(0, 31);
  if (!ids.length) throw new Error('어느 요청에 올릴지 골라주세요.');
  var m = /^data:(image\/(jpeg|png|webp|gif|heic|heif));base64,([A-Za-z0-9+\/=]+)$/.exec(String(dataUrl == null ? '' : dataUrl));
  if (!m) throw new Error('사진 파일만 올릴 수 있어요.');
  if (m[3].length > PROOF_MAX) throw new Error('사진이 너무 커요. 다시 찍거나 다른 사진을 골라주세요.');
  var now = nowKst_();
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var list = ids.map(function (id) {
      var r = findReq_(id);
      if (!r || r.name !== p.name) throw new Error('내 요청에만 사진을 올릴 수 있어요. 새로고침 해주세요.');
      if (r.state !== '대기' && r.state !== '수락' && r.state !== '승인') throw new Error('거절되거나 취소된 요청에는 사진을 올릴 수 없어요.');
      var doneAt = parseDate_(String(r.done || '').slice(0, 10));
      if (r.state === '승인' && doneAt && daysBetween_(doneAt, now.date) > 30) throw new Error('승인되고 30일이 지난 요청이에요. 증빙은 사장님께 직접 보여 주세요.');
      return r;
    });
    var first = list[0];
    var file = proofFolder_().createFile(Utilities.newBlob(Utilities.base64Decode(m[3]), m[1],
      first.date + ' ' + p.name + ' ' + (KIND_NAME[first.kind] || first.kind) + ' ' + first.id + '.' + (m[2] === 'jpeg' ? 'jpg' : m[2])));
    var url = 'https://drive.google.com/file/d/' + file.getId() + '/view';
    var old = {};
    var sh = reqSheet_();
    list.forEach(function (r) {
      if (r.proof) old[proofId_(r.proof)] = true;
      r.proof = url;
      putReq_(sh, r.row, r);
    });
    Object.keys(old).forEach(function (fid) {
      if (fid && fid !== file.getId() && !readReqs_().some(function (q) { return proofId_(q.proof) === fid; })) {
        try { DriveApp.getFileById(fid).setTrashed(true); } catch (err) { console.error(err); }
      }
    });
  } finally {
    lock.releaseLock();
  }
  return reqsFor_(p.name);
}

function proofId_(url) { var m = /\/d\/([A-Za-z0-9_-]+)/.exec(String(url || '')); return m ? m[1] : ''; }

function proofFolder_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('proofFolder');
  if (id) {
    try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (err) { /* 지워졌으면 새로 만들어요 */ }
  }
  var nf = DriveApp.createFolder(PROOF_FOLDER);
  props.setProperty('proofFolder', nf.getId());
  return nf;
}

function proofDrop_(r) {
  var fid = proofId_(r && r.proof);
  if (!fid) return;
  var live = readReqs_().some(function (q) { return q.id !== r.id && proofId_(q.proof) === fid && /대기|수락|승인/.test(q.state); });
  if (live) return;
  try { DriveApp.getFileById(fid).setTrashed(true); } catch (err) { console.error(err); }
}

function cancelRequest(name, pin, id, device) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var p = person_(name);
    checkPin_(p, pin, false, device, true); // 등록된 내 폰이면 그 폰만의 잠금. 잠금은 이미 잡았어요
    var r = findReq_(id);
    if (!r) throw new Error('요청을 찾을 수 없어요. 새로고침 해주세요.');
    if (r.name === p.name && (r.state === '대기' || r.state === '수락')) {
      r.state = '취소';
      r.done = nowKst_().date + ' ' + nowKst_().time;
    } else if (r.taker === p.name && r.state === '수락') {
      r.state = '대기';
      r.taker = '';
      r.done = nowKst_().date + ' ' + nowKst_().time + ' 수락 취소';
      if (/^올림/.test(r.mgr || '')) {
        var asker = findStaff_(r.name);
        r.route = asker && managersOf_(asker.store, asker.name).length ? '점장' : '관리자';
        r.mgr = '';
      }
    } else {
      throw new Error('이미 처리된 요청이라 취소할 수 없어요.');
    }
    putReq_(reqSheet_(), r.row, r);
    if (r.state === '취소') { absentAfter_(settings_(), r); proofDrop_(r); }
    return reqsFor_(p.name);
  } finally {
    lock.releaseLock();
  }
}

function adminRequest(cred, id, ok, light) {
  var set = adminAuth_(cred);
  var r = decideReq_(set, id, ok);
  tellResult_(set, r);
  if (light) return { id: id, state: r.state, doneNote: r.note || '' }; // 빠르게: [오늘] 전체는 화면이 뒤에서 다시 받아요
  var out = adminToday(cred);
  if (r.note) out.doneNote = r.note;
  return out;
}

function decideReq_(set, id, ok) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var r;
  try {
    r = findReq_(id);
    if (!r) throw new Error('요청을 찾을 수 없어요. 새로고침 해주세요.');
    if (r.state !== '대기' && r.state !== '수락') throw new Error('이미 ' + doneText_(r.state) + ' 요청이에요.');
    if (ok) {
      if (r.kind === '대타' && !r.taker) throw new Error('아직 대타를 해줄 동료가 없어요. 동료가 수락하면 승인할 수 있어요.');
      var said = applyReq_(set, r);
      r.state = '승인';
      if (said) r.note = [].concat(said).join(' '); // 한 일(퇴사 신청 승인 등). 사장님 화면에 보여요
    } else {
      r.state = '거절';
    }
    r.done = nowKst_().date + ' ' + nowKst_().time;
    putReq_(reqSheet_(), r.row, r);
    if (!ok) { r.absent = absentAfter_(set, r); proofDrop_(r); }
  } finally {
    lock.releaseLock();
  }
  return r;
}

function absentAfter_(set, r) {
  var now = nowKst_();
  if (!r || !r.date || r.date > now.date || !started_(set, r.date)) return false;
  if (r.date === now.date && !PropertiesService.getScriptProperties().getProperty('close:' + r.date)) return false;
  var p = findStaff_(r.name);
  if (!p || !employedOn_(p.name, r.date)) return false;
  if (holidays_()[r.date]) {
    var dayLogs = logRows_(r.date);
    if (!openedStores_(dayLogs)[p.store]) return false;
  }
  if (readReqsNow_().some(function (q) { return q.id !== r.id && q.name === r.name && q.date === r.date && (q.state === '대기' || q.state === '수락') && !(q.kind === '대타' && !q.taker) && q.kind !== '퇴사'; })) return false;
  if (!schedFor_(p, r.date, { absentOk: true })) return false;
  var f = findLog_(sheet_(SHEETS.log), r.date, p.name);
  if (f && (f.vals[C.tIn] || f.vals[C.tOut])) return false;
  if (dayMark_(p.name, r.date)) return false; // 이미 무언가 적혀 있으면 그대로
  setMark_(r.date, p.name, function (old) { return old || '결근?'; });
  return true;
}

function punchedIn_(date, name) {
  var f = findLog_(sheet_(SHEETS.log), date, name), t = f ? parseTime_(f.vals[C.tIn]) : null;
  return t == null ? '' : fmtTime_(t);
}

function adminRequestMany(cred, ids, ok, light) {
  var set = adminAuth_(cred);
  var list = [].concat(ids || []).slice(0, 31), done = [], fail = [];
  list.forEach(function (id) {
    try { done.push(decideReq_(set, id, ok)); } catch (err) { fail.push(err.message); }
  });
  if (done.length) {
    var r0 = done[0];
    r0.days = done.map(function (x) { return x.date; });
    r0.absent = done.some(function (x) { return x.absent; });
    tellResult_(set, r0);
  }
  done = done.length;
  if (light) return { many: { done: done, fail: fail } }; // 빠르게: [오늘] 전체는 화면이 뒤에서 다시 받아요
  var out = adminToday(cred);
  out.many = { done: done, fail: fail };
  return out;
}

function mgrForward(cred, id, note) {
  var a = auth_(cred);
  if (a.role !== 'manager') throw new Error('점장 화면에서만 쓰는 기능이에요.');
  note = clean_(note, 100);
  var ids = [].concat(id || []).slice(0, 31), done = [], fail = [];
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ids.forEach(function (x) {
      try { // 묶음 중 이미 취소·처리된 날은 건너뛰어요
        var r = findReq_(x);
        mgrCheck_(a, r);
        if (r.kind === '대타' && !r.taker) throw new Error('아직 대타를 해줄 동료가 없어요. 동료가 수락하면 올릴 수 있어요.');
        var now = nowKst_();
        r.route = '관리자';
        r.mgr = '올림 ' + mmdd_(now.date) + ' ' + now.time + ' ' + a.name + (note ? ' · ' + note : '');
        putReq_(reqSheet_(), r.row, r);
        done.push(r);
      } catch (err) { fail.push(err.message); }
    });
  } finally {
    lock.releaseLock();
  }
  if (!done.length && fail.length) throw new Error(fail[0]);
  if (done.length) {
    var r = done[0], last = done[done.length - 1];
    var p = findStaff_(r.name) || { name: r.name, store: '' };
    var when = done.length > 1 ? whenOf_(r.date) + ' ~ ' + whenOf_(last.date) + ' (' + done.length + '일)' : whenOf_(r.date);
    toApprover_(a.set, r, p, r.name + ' · ' + KIND_NAME[r.kind] + ' 요청 (점장 확인)',
      when + ' ' + reqLine_(r) + (r.reason ? '\n사유: ' + r.reason : '') + '\n점장 ' + a.name + ': ' + (note || '확인했어요'));
  }
  return adminToday(cred);
}

function mgrReturn(cred, id, reason) {
  var a = auth_(cred);
  if (a.role !== 'manager') throw new Error('점장 화면에서만 쓰는 기능이에요.');
  reason = clean_(reason, 100);
  if (!reason) throw new Error('돌려보내는 이유를 적어주세요. 직원에게 그대로 보여요.');
  var ids = [].concat(id || []).slice(0, 31), done = [], fail = [];
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ids.forEach(function (x) {
      var r = findReq_(x);
      try { mgrCheck_(a, r); } catch (err) { fail.push(err.message); return; } // 묶음 중 이미 끝난 날은 건너뛰어요
      var now = nowKst_();
      r.state = '돌려보냄';
      r.done = now.date + ' ' + now.time;
      r.mgr = '돌려보냄 ' + mmdd_(now.date) + ' ' + now.time + ' ' + a.name + ' · ' + reason;
      putReq_(reqSheet_(), r.row, r);
      r.absent = absentAfter_(a.set, r);
      done.push(r);
    });
  } finally {
    lock.releaseLock();
  }
  if (!done.length && fail.length) throw new Error(fail[0]);
  if (done.length) {
    var r0 = done[0];
    r0.days = done.map(function (x) { return x.date; });
    r0.absent = done.some(function (x) { return x.absent; });
    tellResult_(a.set, r0); // 여러 날 묶음이어도 한 통
  }
  return adminToday(cred);
}

function mgrCheck_(a, r) {
  if (!r) throw new Error('요청을 찾을 수 없어요. 새로고침 해주세요.');
  if (r.state !== '대기' && r.state !== '수락') throw new Error('이미 ' + doneText_(r.state) + ' 요청이에요. 새로고침 해주세요.');
  if (r.route !== '점장') throw new Error('이미 관리자에게 올라간 요청이에요.');
  var p = findStaff_(r.name);
  if (!p || a.stores.indexOf(p.store) < 0) throw new Error('점장님 매장 직원의 요청만 처리할 수 있어요.');
  if (r.name === a.name) throw new Error('본인 요청은 다른 점장이나 관리자가 처리해요.');
  if (r.taker === a.name) throw new Error('본인이 대타를 맡은 요청은 다른 점장이나 관리자가 처리해요.');
}

function doneText_(state) {
  return { '승인': '승인된', '거절': '거절된', '취소': '취소된', '돌려보냄': '점장이 돌려보낸' }[state] || state + ' 상태인';
}

function toApprover_(set, r, p, title, body, infoOnly) {
  var where = p && p.store ? '[' + p.store + '] ' : '';
  if (r.route === '점장') {
    var mgrs = managersOf_(p.store, p.name).filter(function (n) { return n !== r.taker; });
    var sent = 0;
    mgrs.forEach(function (n) {
      var url = adminUrl_();
      if (notifyStaff_(set, findStaff_(n), where + title, body +
        (infoOnly ? '' : '\n출퇴근 관리 화면에서 [관리자에게 올리기] 또는 [돌려보내기]를 눌러주세요.') + (url ? '\n관리 화면: ' + url : ''))) sent++;
    });
    if (sent) return true;
    return notify_(set, where + title + ' (점장 확인 전)', body + (mgrs.length ? '\n※ ' + mgrs.join(', ') + ' 점장에게 텔레그램 알림이 안 가서 사장님께도 보내요.' : ''));
  }
  return notify_(set, where + title, body + (infoOnly ? '' : '\n사장님 화면에서 승인해주세요.'));
}

function tellResult_(set, r) {
  var msg = { '승인': '승인됐어요', '거절': '거절됐어요', '돌려보냄': '점장이 돌려보냈어요' }[r.state];
  if (!msg) return;
  var when = r.days && r.days.length > 1 ? whenOf_(r.days[0]) + ' ~ ' + whenOf_(r.days[r.days.length - 1]) + ' (' + r.days.length + '일)' : whenOf_(r.date);
  var why = r.state === '돌려보냄' ? '\n이유: ' + String(r.mgr).replace(/^.*?·\s*/, '') + '\n고쳐서 다시 보낼 수 있어요.' : '';
  if (r.absent) why += "\n그날은 출퇴근 기록이 없어서 휴무표에 '결근?'으로 적혔어요. 일했다면 [기록 정정]을, 못 나왔다면 [무급]·[월차] 요청을 보내주세요.";
  notifyStaff_(set, findStaff_(r.name), KIND_NAME[r.kind] + ' 요청' + (r.state === '돌려보냄' ? '을 ' : '이 ') + msg, when + ' ' + reqLine_(r) + why);
  if (r.kind === '퇴사' && r.state === '승인') quitTold_(set, r); // 퇴사 신청 승인: 그 지점 점장에게도(퇴사 예정·퇴사)
  if (r.kind === '대타' && r.taker && r.state !== '돌려보냄') {
    notifyStaff_(set, findStaff_(r.taker), '대타가 ' + msg, when + ' ' + r.name + ' 님 대신 ' + r.what +
      (r.state === '승인' ? ' 근무가 확정됐어요.' : ' 근무는 없던 일이 됐어요.'));
  } else if (r.kind === '대타' && r.taker) {
    notifyStaff_(set, findStaff_(r.taker), '대타가 취소됐어요', when + ' ' + r.name + ' 님 대신 ' + r.what + ' 근무는 없던 일이 됐어요.');
  }
}

function earlyAsk_(p, kind, date, req, reason, all, now) {
  var dd = daysBetween_(now.date, date);
  if (dd < -14 || dd > 60) throw new Error('14일 전부터 60일 뒤까지의 날짜만 고를 수 있어요.');
  var se = schedFor_(p, date);
  if (!se) throw new Error(whenOf_(date) + '은 근무가 없는 날이에요.');
  var hm = function (x) { x = String(x == null ? '' : x).trim(); return /^\d{1,2}:\d{2}$/.test(x) ? parseTime_(x) : null; };
  var t1 = hm(req.time), t2 = hm(req.time2);
  if (t1 == null) throw new Error('나갈 시각을 넣어주세요.');
  if (!(t1 > se.start && (se.end == null || t1 < se.end))) throw new Error('나갈 시각은 그날 근무 시간(' + fmtSched_(se) + ') 안이어야 해요.');
  if (kind === '외출' && (t2 == null || t2 <= t1 || (se.end != null && t2 > se.end))) {
    throw new Error('돌아올 시각을 나갈 시각 뒤로, 그날 근무 시간(' + fmtSched_(se) + ') 안에서 넣어주세요.');
  }
  if (!reason) throw new Error('사유를 적어주세요. (예: 병원, 은행)');
  all.forEach(function (r) {
    if (r.name !== p.name || r.date !== date) return;
    if (r.kind === kind && /대기|승인/.test(r.state)) throw new Error(whenOf_(date) + '은 이미 ' + kind + ' 요청을 보냈어요. 바꾸려면 먼저 보낸 요청을 취소하고 다시 보내주세요.');
    if (isDayOffKind_(r.kind) && r.kind !== '반차' && reqLive_(r)) throw new Error(whenOf_(date) + '은 이미 ' + KIND_NAME[r.kind] + ' 요청이 있어요.');
  });
  return kind === '조퇴' ? fmtTime_(t1) + '에 퇴근 (원래 ' + fmtSched_(se) + ')' : fmtTime_(t1) + '~' + fmtTime_(t2) + ' 외출 (원래 ' + fmtSched_(se) + ')';
}

function dayMemo_(date, name, text) {
  var sh = sheet_(SHEETS.log), f = findLog_(sh, date, name);
  if (f) {
    var v = f.vals.slice();
    v[C.memo] = addMemo_(v[C.memo], text);
    writeLog_(sh, f.row, v);
    return;
  }
  var props = PropertiesService.getScriptProperties(), k = dayMemoKey_(name, date);
  props.setProperty(k, addMemo_(props.getProperty(k) || '', text));
}
function dayMemoKey_(name, date) { return 'dm:' + date + ':memo:' + name; }

function reqLine_(r) {
  if (r.kind === '조퇴' || r.kind === '외출') return r.what;
  if (r.kind === '정정') return r.what;
  if (r.kind === '대타') return r.what + (r.taker ? ' → ' + r.taker + ' 님이 대신 근무' : ' 대타');
  if (r.kind === '취소') return r.what + ' (그날 근무할게요)';
  if (r.kind === '외근') return '외근·교육 (그날은 매장 밖에서 근무, 위치 확인 없이 찍기)';
  if (r.kind === '바꾸기') return '쉬고, 대신 ' + whenOf_(moveFrom_(r) || r.date) + ' ' + String(r.what).replace(/^\S+ 출근 /, '') + ' 출근';
  if (r.kind === '퇴사') return '마지막 근무일로 퇴사';
  return r.what + ' 근무 → ' + KIND_NAME[r.kind];
}

function whenOf_(date) { return mmdd_(date) + '(' + DOW[dowOf_(date)] + ')'; }

function clean_(s, n) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n); }


function adminTelegram(pin, token) {
  adminAuth_(pin);
  token = String(token == null ? '' : token).trim();
  if (!/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(token)) {
    throw new Error('토큰 모양이 이상해요. BotFather가 준 "123456789:ABC…" 모양의 토큰을 통째로 붙여넣어 주세요.');
  }
  var me;
  try { me = tgCall_(token, 'getMe', null, { wait: true }); } catch (err) {
    if (tgKind_(err) === 'busy') throw new Error(tgBusyText_(err, '그 뒤에 [저장]을 다시 눌러 주세요.'));
    throw err;
  }
  tgHealthClear_(); // 새 토큰: 예전 토큰으로 실패한 기록은 지워요
  setSetting_(K.tgToken, token);
  setSetting_(K.tgChat, '');
  setSetting_(K.tgBot, me.username || '');
  return { bot: me.username || '', code: ownerTgCode_(true), info: info_(settings_()) };
}

function ownerTgCode_(fresh) {
  var cache = CacheService.getScriptCache();
  var code = fresh ? '' : cache.get('tgowner');
  if (!code) code = String(100000 + Math.floor(Math.random() * 900000));
  cache.put('tgowner', code, 1800);
  return code;
}

function adminTelegramCode(pin) {
  var set = adminAuth_(pin);
  if (!set.tgToken) throw new Error('봇 토큰을 먼저 저장해주세요.');
  return { bot: set.tgBot, code: ownerTgCode_(false) };
}

function adminTelegramLink(pin) {
  var set = adminAuth_(pin);
  if (!set.tgToken) throw new Error('봇 토큰을 먼저 저장해주세요.');
  var code = CacheService.getScriptCache().get('tgowner');
  if (!code) throw new Error('연결 코드 시간(30분)이 지났어요. 화면을 새로고침하면 새 코드가 나와요.');
  var re = new RegExp('^/start(@\\w+)?\\s+(own)?' + code + '$');
  var u;
  try {
    u = tgFind_(set.tgToken, function (x) {
      var m = x.message || x.channel_post;
      return !!(m && m.chat && re.test(String(m.text || '').trim()));
    });
  } catch (err) {
    if (tgKind_(err) === 'busy') throw new Error(tgBusyText_(err, '그 뒤에 [연결 확인]을 다시 눌러 주세요(연결 코드는 30분 동안 그대로예요).'));
    throw err;
  }
  if (!u) throw new Error('봇에게 온 연결 코드가 없어요. 텔레그램에서 봇에게 "/start ' + code + '"를 보낸 뒤 다시 눌러주세요.');
  var chat = (u.message || u.channel_post).chat;
  CacheService.getScriptCache().remove('tgowner');
  tgSend_(set.tgToken, {
    chat_id: chat.id, text: '✅ ' + set.store + ' 출퇴근 알림이 연결됐어요. 앞으로 알림이 여기로 와요.',
  }, 'owner'); // 되면 '텔레그램 알림이 안 가요' 띠가 사라져요
  setSetting_(K.tgChat, String(chat.id));
  return info_(settings_());
}

function adminTelegramOff(pin) {
  adminAuth_(pin);
  tgHealthClear_();
  setSetting_(K.tgToken, '');
  setSetting_(K.tgChat, '');
  setSetting_(K.tgBot, '');
  return info_(settings_());
}

function tgFind_(token, pred) {
  var found = null;
  var list = tgCall_(token, 'getUpdates', { offset: -100, limit: 100 }, { wait: true }) || [];
  list.forEach(function (u) { if (pred(u)) found = u; });
  return found;
}


function onOpen() {
  SpreadsheetApp.getUi().createMenu('출퇴근')
    .addItem('사장님 화면·직원 화면 주소 보기', 'menuLinks')
    .addItem('setup 실행 (처음·코드 바꾼 뒤)', 'setup')
    .addItem('주민번호 열쇠 백업·되살리기', 'menuHrKey')
    .addItem('휴무표 만들기 (원하는 달)…', 'menuMakeMonth')
    .addItem('휴무표에 새 직원 넣기 (이번 달·다음 달)', 'menuMonths')
    .addItem('하루 마감 정리 미리 보기 (오늘)', 'menuClosePreview')
    .addItem('이번 달 정산 시트 만들기', 'menuExportThis')
    .addItem('올해 1년 요약 시트 만들기', 'menuExportYear')
    .addItem('직원 1년 보기 탭', 'menuStaffYear')
    .addItem('매장 1년 보기 탭', 'menuStoreYear')
    .addItem('지난 달 정산 시트 만들기', 'menuExportPrev')
    .addToUi();
}

function menuExportThis() { exportFromMenu_(nowKst_().ym); }

function menuLinks() {
  var ui = SpreadsheetApp.getUi(); // 시트 메뉴에서만
  ui.showModalDialog(HtmlService.createHtmlOutput(linksHtml_()).setWidth(560).setHeight(300), '출퇴근 앱 주소');
}
function linksHtml_() {
  var u = '';
  try { u = ScriptApp.getService().getUrl() || ''; } catch (err) { u = ''; }
  if (!u) return '<p style="font:14px/1.6 sans-serif">아직 웹 앱으로 배포하지 않았어요. 확장 프로그램 → Apps Script → 배포 → 새 배포(유형: 웹 앱, 액세스: 모든 사용자)를 먼저 해 주세요.</p>';
  var esc = function (x) { return String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); };
  var link = function (x) { return '<a href="' + esc(x) + '" target="_blank" rel="noopener">' + esc(x) + '</a>'; };
  return '<div style="font:14px/1.6 sans-serif;word-break:break-all">' +
    '<p><b>사장님 화면</b> (폰·PC 어디서나. 관리자 비밀번호로 들어가요. 오늘 현황·승인·월별·직원·설정)<br>' + link(u + '?page=admin') + '</p>' +
    '<p><b>직원 화면</b> (직원 단톡방에 올리는 주소)<br>' + link(u) + '</p>' +
    '<p style="color:#666">폰에서 사장님 화면 주소를 열고 공유 → 홈 화면에 추가를 누르면 앱처럼 쓸 수 있어요. 사장님 화면 주소는 직원에게 보내지 마세요.</p></div>';
}

function menuMonths() {
  SpreadsheetApp.getUi(); // 시트 메뉴에서만
  var ym = nowKst_().ym;
  ensureMonth_(ym);
  ensureMonth_(nextYm_(ym));
  book_().toast('휴무표에 빠진 직원을 넣었어요.');
}
function menuExportPrev() { exportFromMenu_(prevYm_(nowKst_().ym)); }

function menuMakeMonth() {
  var ui = SpreadsheetApp.getUi();
  var next = nextYm_(nowKst_().ym);
  var r = ui.prompt('휴무표 만들기', '만들 달을 적어주세요. 비워두면 ' + next + '\n(이미 있으면 빠진 직원만 넣고 공휴일 표시를 맞춰요)', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var res = makeMonth_(String(r.getResponseText() || '').trim() || next);
  book_().setActiveSheet(book_().getSheetByName(res.name));
  book_().toast("'" + res.name + "' " + (res.created ? '탭을 만들었어요.' : '탭에 빠진 직원 ' + res.added + '명을 넣었어요.'));
}

function menuClosePreview() {
  var ui = SpreadsheetApp.getUi();
  var res = dailyClose_(settings_(), nowKst_().date, { dry: true });
  ui.alert('하루 마감 정리 미리 보기', res.text + '\n\n※ 미리 보기라 휴무표·장부는 그대로이고, 아무에게도 안 보내요.', ui.ButtonSet.OK);
}

function exportFromMenu_(ym) {
  SpreadsheetApp.getUi(); // 시트 메뉴에서만 돌게: 웹 화면에서 몰래 부르면 여기서 멈춰요
  var r = exportMonth_(ym);
  book_().setActiveSheet(book_().getSheetByName(r.name));
  book_().toast("'" + r.name + "' 시트를 만들었어요.");
}

function onEdit(e) {
  try {
    var rg = e.range;
    var sh = rg.getSheet();
    var tab = sh.getName();
    if (tab === YEAR_TABS.staff || tab === YEAR_TABS.store) {
      if (rg.getRow() === 3 && rg.getColumn() <= 6) renderYearTab_(tab);
      return;
    }
    if (tab === SHEETS.staff || tab === SHEETS.hr) {
      if (tab === SHEETS.staff) staffNameEdited_(rg, e.oldValue);
      hrEdited_(sh, rg); // 지점·재직·주민번호를 [직원]·[인사]에 맞추고 이동 기록을 남겨요
      return;
    }
    if (tab === NOTICE_TAB) { forgetNotices_(); return; } // 손으로 고친 공지가 바로 보이게
    if (tab === SHEETS.change) { changeEdited_(sh, rg); return; } // 날짜를 '2026-11-20' 모양으로
    if (tab !== SHEETS.log) return;
    var c0 = rg.getColumn();
    var c1 = c0 + rg.getNumColumns() - 1;
    if (c1 < C.name + 1 || c0 > C.tOut + 1) return;
    var r1 = Math.max(rg.getRow(), 2);
    var n = rg.getRow() + rg.getNumRows() - r1;
    if (n <= 0) return;
    var set = settings_();
    var people = staff_();
    var vals = sh.getRange(r1, 1, n, LOG_HEAD.length).getDisplayValues();
    var out = vals.map(function (v) {
      var p = null;
      people.forEach(function (x) { if (x.name === String(v[C.name]).trim()) p = x; });
      applyCalc_(v, p ? p.wage : 0, set.grace);
      return [v[C.late], v[C.early], v[C.work], v[C.deduct]];
    });
    sh.getRange(r1, C.late + 1, n, 4).setValues(out);
    vals.forEach(function (v) {
      var d = parseDate_(v[C.date]);
      if (d) syncLateMark_(d, String(v[C.name]).trim(), v);
    });
  } catch (err) {
    console.error(err);
  }
}

function checkMissing(e) {
  if (!ownerRun_(e)) return; // 웹 앱 주소를 아는 사람이 부르면 아무것도 안 해요(10분 트리거·편집기에서만)
  try {
    checkMissingRun_(e);
  } finally {
    try {
      invWatch_(Date.now());
    } catch (err) {
      console.error('[inv] watch: ' + String(err && err.message).slice(0, 160));
    }
  }
}

function checkMissingRun_(e) {
  var set = settings_();
  var now = nowKst_();
  healthBeat_(now); // 돈 시각을 적어요(멈추면 사장님 화면에 빨간 띠). 줄을 못 서서 아래 일을 건너뛰어도 적어요
  try { monthRename_(); } catch (err) { console.error(err); } // 예전 이름 휴무표 탭을 '26.11'로(코드를 붙여넣고 setup 전에 돌아도)
  STEP_FAILS_ = [];
  var ml = LockService.getScriptLock();
  if (ml.tryLock(5000)) {
    try {
      [
        ['퇴사 처리', function () { retireDue_(set, now); }], // 마지막 근무일이 지난 사람은 퇴사 처리
        ['지점 이동 예약', function () { planDue_(set, now); }], // 예약해 둔 지점 이동
        ['시트 손질 뒤 정리', function () { hrTodoRun_(); }], // 시트를 손으로 고친 뒤 넘겨 둔 일(휴무표 줄 옮기기, 퇴사 정리, 이름 바꾸기)
        ['점장이 안 본 요청 올리기', function () { escalate_(set, now); }], // 점장이 하루 넘게 안 본 요청은 사장님께 올려요
        ['못 구한 대타 알리기', function () { swapNobody_(set, now); }], // 전날 18시가 지나도 아무도 안 받은 대타: 요청한 사람·점장·사장님께 한 번
        ['이번 달 휴무표 만들기', function () { ensureMonth_(now.ym); }],
        ['다음 달 휴무표 만들기', function () { if (Number(now.date.slice(8)) >= 20) ensureMonth_(nextYm_(now.ym)); }],
        ['휴직 칸 채우기', function () { awayFill_(now); }], // 휴직 중인 사람의 휴무표 칸
        ['휴무표 월차 칸 확인', function () { // 이월·부여가 지난달 탭과 끊겼는지(지난달 탭을 지웠을 때): 하루 한 번
          var lp = PropertiesService.getScriptProperties(), lk = 'dm:' + now.date + ':link';
          if (lp.getProperty(lk)) return;
          lp.setProperty(lk, '1');
          monthLinkCheck_(set, now).forEach(function (t) { notify_(set, '휴무표 월차 칸을 확인해주세요', t); });
        }],
      ].forEach(function (step) {
        try { step[1](); } catch (err) { stepFail_(step[0], err); }
      });
    } finally {
      ml.releaseLock();
    }
  }
  dataGuard_(set, now); // 주민번호 열쇠 확인·매주 새벽 드라이브 백업(줄 밖에서 해요. 복사가 오래 걸려도 출근 찍기를 안 막게)
  var props = PropertiesService.getScriptProperties();
  var sent = props.getProperties();
  STEP_FAILS_.forEach(function (f) {
    var fk = 'dm:' + now.date + ':fail:' + f.what;
    if (sent[fk]) return;
    props.setProperty(fk, '1');
    sent[fk] = '1';
    var night = now.min < 7 * 60 || now.min >= 23 * 60; // 새벽 백업 같은 밤 작업이 실패했으면 소리 없이(같은 일은 하루 한 번)
    try { notify_(set, '자동 작업을 못 했어요', '[' + f.what + '] ' + f.msg + '\n10분마다 다시 해 봐요. 계속되면 시트의 그 줄([인사]·[직원]·휴무표)을 확인해 주세요.', night ? { silent: true } : undefined); } catch (err) { console.error(err); }
  });
  [now.ym, nextYm_(now.ym)].forEach(function (ym) {
    var bg = monthGrid_(ym), bk = 'dm:' + now.date + ':badtab:' + ym;
    if (!bg || !bg.bad || sent[bk]) return;
    props.setProperty(bk, '1');
    try { notify_(set, '휴무표 탭을 확인해주세요', monthName_(ym) + ' 탭 1행에 머리글(No·매장·이름…1일)이 없어서 이 탭은 건드리지 않고 있어요(결근?·지각 표시도 안 적혀요). 위에 끼워 넣은 줄을 지워서 머리글이 1행에 오게 해주세요.'); } catch (err) { console.error(err); }
  });
  Object.keys(sent).forEach(function (k) {
    var m = /^(alert|pre|close|dm|wishOpen|out|try):(\d{4}-\d{2}-\d{2})/.exec(k); // try: 막힌 출근을 처음 누른 시각(다음 날 지워요)
    if (m && daysBetween_(m[2], now.date) > (m[1] === 'close' || m[1] === 'dm' ? 3 : 0)) props.deleteProperty(k);
    if (/^wishFor:/.test(k) && String(sent[k]) < now.date) props.deleteProperty(k);
    if (/^joinNo:/.test(k)) {
      var d = '';
      try { d = JSON.parse(sent[k]).date || ''; } catch (err) { d = ''; }
      if (!d || daysBetween_(d, now.date) > 7) props.deleteProperty(k);
    }
  });

  var closeDay = now.min >= 23 * 60 + 30 ? now.date : now.min < 6 * 60 ? addDays_(now.date, -1) : '';
  if (closeDay && !sent['close:' + closeDay]) {
    var lock = LockService.getScriptLock();
    if (lock.tryLock(10000)) {
      OUTBOX_ = []; // 직원 수십 명에게 보내는 알림은 줄을 푼 뒤에(그동안 사장님 승인이 밀리지 않게)
      try {
        if (!props.getProperty('close:' + closeDay)) {
          if (started_(set, closeDay)) dailyClose_(set, closeDay);
          else {
            clearEarlyAbsent_(set);
            try { syncHr_(); } catch (err) { console.error(err); }
          }
          props.setProperty('close:' + closeDay, '1');
        }
      } finally {
        lock.releaseLock();
        var box = OUTBOX_ || [];
        OUTBOX_ = null;
        box.forEach(function (send) { try { send(); } catch (err) { console.error(err); } });
      }
    }
  }

  if (now.min < 7 * 60 || now.min >= 23 * 60) return; // 밤에는 출근 알림 검사 안 해요
  var live = started_(set, now.date);
  var owner = !!(set.email || (set.tgToken && set.tgChat));
  if (!owner && !set.tgToken) return;
  var logs = logRows_(now.date);
  var hol = holidays_()[now.date] || '';
  var opened = openedStores_(logs);
  var ctx = { changes: changes_(), stores: stores_() };
  var missing = [], tried = [];
  var forMgr = []; // 점장 알림: 점장마다 자기 매장 사람만(mgrLate_)
  staff_().filter(function (p) { return p.active && (live || (p.tg && set.tgToken)) && employedOn_(p.name, now.date); }).forEach(function (p) {
    var s = schedFor_(p, now.date, ctx);
    if (!s) return;
    var mine = null;
    logs.forEach(function (r) { if (r.name === p.name) mine = r; });
    if (live && set.outCheck === '함' && mine && mine.tIn && !mine.tOut && p.tg && set.tgToken) {
      var end = parseTime_(mine.sOut);
      var ok = 'out:' + now.date + ':' + p.name;
      if (end != null && now.min >= end + 10 && now.min <= end + 70 && !sent[ok]) {
        props.setProperty(ok, '1');
        notifyStaff_(set, p, '퇴근을 아직 안 찍었어요', '오늘 ' + fmtTime_(end) + ' 퇴근 예정이었어요. 퇴근했다면 지금 찍어주세요(매장을 나왔으면 [기록 정정]으로 시간을 알려주세요). 아직 일하는 중이면 끝나고 찍으면 돼요.', { silent: true });
      }
    }
    if (logs.some(function (r) { return r.name === p.name && r.tIn; })) return;
    if (hol && !opened[p.store]) return;
    if (ABSENT_RE.test(dayMark_(p.name, now.date))) return; // 사장님이 오늘 칸을 '결근'으로 정했어요: 출근 전·미출근 알림(본인·점장·사장님)을 안 보내요
    if (offAsked_(p.name, now.date)) return; // 오늘 쉬겠다는 요청(병가·월차 등, 기다리는 중·승인)을 보낸 사람: 출근 전·미출근 알림을 안 보내요
    var ahead = lateGet_(p.name, now.date, sent); // [늦어요]로 알린 사람: 말한 시간 + 알림기준(분)까지 기다려요(출근 전 알림도 안 보내요)
    if (ahead && now.min < ahead.until + set.alertMin) return;
    var bt = tryParse_(sent['try:' + now.date + ':' + p.name]); // 매장에서 출근을 눌렀는데 막힌 사람(처음 누른 시각)
    if (!bt && p.tg && set.tgToken && set.remind > 0 && now.min >= preFrom_(set, s) && now.min < s.start) {
      var pre = 'pre:' + now.date + ':' + p.name;
      if (!sent[pre] && notifyStaff_(set, p, '곧 출근이에요', '오늘 ' + fmtTime_(s.start) + ' 출근' + (p.store ? ' (' + p.store + ')' : '') + '. 도착하면 출근을 찍어주세요.')) {
        props.setProperty(pre, now.time); // 보낸 시각(직원 화면 텔레그램 칸에 보여요)
        sent[pre] = now.time;
      }
    }
    if (!live) return; // 시작 전: 미출근 알림은 안 해요
    if (now.min < s.start + set.alertMin || now.min > s.start + 180) return;
    var key = 'alert:' + now.date + ':' + p.name + (ahead ? ':late' + (Number(ahead.n) || 1) : '');
    var mk = key + ':mgr'; // 점장 몫은 따로 적어요: 점장에게 못 갔으면 점장에게만 다시(1시간까지)
    var dueM = sent[mk] ? alertDue_(sent[mk], now) : !sent[key]; // 점장 표시 없이 직원 몫만 있으면 이 버전 전에 보낸 것
    var dueS = alertDue_(sent[key], now); // 보냈으면 끝. 아무 데도 못 갔으면 10분마다 1시간까지 다시 해요
    if (!dueS && !dueM) return;
    var at = (workAt_(p, now.date, ctx) || {}).at || p.store; // 그날 일하는 매장(다른 매장 대타·지원이면 그 매장)
    var hint = bt ? ' · ' + bt.time + ' 매장에서 눌렀는데 ' + (TRY_WHY[bt.why] || '출근') + '에 막힘' : '';
    if (dueM) { alertTry_(props, sent, mk, now); forMgr.push({ p: p, at: at, start: s.start, hint: hint, key: mk }); }
    if (!dueS) return;
    alertTry_(props, sent, key, now);
    missing.push((at ? '[' + at + '] ' : '') + p.name + ' (출근 예정 ' + fmtTime_(s.start) + hint + ')');
    var body = '오늘 ' + fmtTime_(s.start) + ' 출근이에요. 출근했다면 지금 찍어주세요.';
    if (bt) {
      var soon = now.min - bt.min <= TRY_MIN ? fmtTime_(Math.min(bt.min + TRY_MIN, 24 * 60 - 1)) : '';
      body = '아까 ' + bt.time + '에 누른 출근이 ' + (TRY_WHY[bt.why] || '출근') + '에 막혔어요. ' +
        (bt.why !== 'hr' ? '사장님께 새 폰 승인을 부탁하세요(사장님이 ' + bt.time + '로 출근을 적어 줄 수 있어요).'
          : !soon ? '점장님·사장님께 말씀해 주세요.'
          : hrStatus_(p).state === 'need' ? soon + '까지 인사 정보를 다 넣으면 ' + bt.time + '로 출근이 찍혀요.'
          : hrStatus_(p).state === 'ok' ? '이제 인사 정보가 다 채워졌어요. ' + soon + '까지 그 폰으로 출근을 다시 누르면 ' + bt.time + '로 찍혀요.'
          : soon + '까지 인사 정보 확인이 끝나면 그 폰으로 다시 눌러 주세요(' + bt.time + '로 찍혀요).');
    }
    tried.push({ key: key, staff: !!(p.tg && set.tgToken), ok: notifyStaff_(set, p, '아직 출근을 안 찍었어요', body) });
  });
  mgrLate_(set, forMgr, now).forEach(function (k) { props.setProperty(k, '1'); sent[k] = '1'; });
  var via = missing.length && owner ? notify_(set, '아직 출근 안 찍은 직원 ' + missing.length + '명', now.date + ' ' + now.time + ' 기준\n' + missing.join('\n')) : '';
  alertSent_(props, sent, tried, via, owner); // 직원·사장님 중 한 곳이라도 갔을 때만 '보냄'으로 적어요
}

function escalate_(set, now) {
  var due = [];
  var nowMs = Date.now();
  readReqs_().forEach(function (r) {
    if (r.route !== '점장' || (r.state !== '대기' && r.state !== '수락') || (r.kind === '대타' && !r.taker)) return;
    var at = Date.parse(String(r.at || '').replace(' ', 'T') + ':00+09:00');
    var dm = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/.exec(r.done || ''); // 대타를 수락했거나 수락이 취소된 때(점장은 그때부터 볼 수 있어요)
    if (dm) at = Math.max(at || 0, Date.parse(dm[1] + 'T' + dm[2] + ':00+09:00') || 0);
    if (!at || nowMs - at < 24 * 3600 * 1000) return;
    r.route = '관리자';
    r.mgr = '올림 ' + mmdd_(now.date) + ' ' + now.time + ' 자동 · 점장 확인 없이 하루가 지나서';
    putReq_(reqSheet_(), r.row, r);
    due.push(r.name + ' ' + whenOf_(r.date) + ' ' + (KIND_NAME[r.kind] || r.kind));
  });
  if (due.length) {
    try { notify_(set, '점장이 하루 넘게 안 본 요청 ' + due.length + '건', due.join('\n') + '\n사장님 화면에서 승인해주세요.'); } catch (err) { console.error(err); }
  }
  return due.length;
}

function dailyClose_(set, date, opts) {
  var dry = !!(opts && opts.dry); // 미리 보기: 휴무표·장부를 안 바꾸고, 아무에게도 안 보내요
  var props = PropertiesService.getScriptProperties();
  var ym = date.slice(0, 7);
  var logs = logRows_(date);
  var opened = openedStores_(logs);
  var ctx = { changes: changes_(), stores: stores_() };
  var reqs = readReqs_();
  var hol = holidays_()[date] || '';
  var res = { absent: [], sure: [], holNone: [], noOut: [], noIn: [], offWork: [], holWork: [], support: [], came: 0, late: 0, credit: 0 };
  sortByStore_(staff_().filter(function (p) { return p.active; }), ctx.stores).forEach(function (p) {
    var s = schedFor_(p, date, ctx);
    var r = null;
    logs.forEach(function (x) { if (x.name === p.name) r = x; });
    var tag = (p.store ? '[' + p.store + '] ' : '') + p.name;
    if (r && r.tIn) { res.came++; if (r.late) res.late++; }
    if (r && r.tIn && r.place && p.store && r.place !== p.store) res.support.push(tag + ' → ' + r.place);
    if (s && !(r && (r.tIn || r.tOut)) && employedOn_(p.name, date)) { // 입사일 전·마지막 근무일 뒤는 결근이 아니에요
      var asked = reqs.some(function (q) {
        return q.name === p.name && q.date === date && (q.state === '대기' || q.state === '수락') && !(q.kind === '대타' && !q.taker) && q.kind !== '퇴사';
      });
      var mk0 = dayMark_(p.name, date);
      if (asked) {
      } else if (ABSENT_RE.test(mk0) && mk0.indexOf('결근?') < 0) {
        res.sure.push(tag); // 사장님이 이미 '결근'·'무단'으로 정한 날: 결근?을 안 적고 본인에게도 안 알려요
      } else if (hol && !opened[p.store]) {
        res.holNone.push(tag);
      } else {
        if (!dry) {
          setMark_(date, p.name, function (old) { return old || '결근?'; });
          var ak = 'dm:' + date + ':abs:' + p.name;
          if (!props.getProperty(ak) && notifyStaff_(set, p, "휴무표에 '결근?'으로 적혔어요", whenOf_(date) + ' 출퇴근 기록이 없어요.\n일했다면 출퇴근 앱에서 [기록 정정]을, 못 나왔다면 [휴무 신청]에서 그날을 월차·대체휴무·무급으로 바꿔 달라고 ' + mmdd_(addDays_(date, 14)) + '까지 보내주세요. 그대로 두면 이번 달 만근이 깨져요.', { silent: true })) {
            props.setProperty(ak, '1');
          }
        }
        res.absent.push(tag + ' (예정 ' + fmtTime_(s.start) + ')');
      }
    }
    if (set.outCheck === '함' && r && r.tIn && !r.tOut) { // [설정] 퇴근확인이 안함이면 퇴근을 안 찍어도 알리지 않아요
      res.noOut.push(tag + ' (출근 ' + r.tIn + ')');
      var dm = 'dm:' + date + ':' + p.name;
      if (!dry && !props.getProperty(dm) && notifyStaff_(set, p, '퇴근을 안 찍었어요', whenOf_(date) + ' 출근 ' + r.tIn + '. 실제 퇴근 시간을 출퇴근 앱 [기록 정정]으로 알려주세요.', { silent: true })) {
        props.setProperty(dm, '1');
      }
    }
    if (r && !r.tIn && r.tOut) res.noIn.push(tag + ' (퇴근 ' + r.tOut + ')');
    if (!(r && r.tIn)) return;
    if (!s && awayOn_(p.name, date)) { res.awayWork = (res.awayWork || []).concat([tag]); return; } // 휴직 날 출근: 사장님이 확인할 일(대체휴무로 안 쌓아요)
    if (!s && reqs.some(function (q) { return q.name === p.name && q.kind === '바꾸기' && moveFrom_(q) === date && (q.state === '대기' || q.state === '수락'); })) return; // 휴무 바꾸기로 나온 날(승인 기다리는 중)
    var offDay = !s && offDayKnown_(p, date, ctx.changes);
    if (!offDay && !hol) return;
    var why = offDay ? '휴무날 출근' : '공휴일(' + hol + ') 출근';
    (offDay ? res.offWork : res.holWork).push(tag + (r.tOut ? ' ' + hm_(r.work) : ' (퇴근 안 찍음)'));
    var credit = set.subMode === '휴무날·공휴일' || (offDay && set.subMode === '휴무날만');
    if (!credit) return;
    var days = !r.tOut || r.work >= 240 ? 1 : 0.5;
    if (dry) { if (!subCredited_(date, p.name)) res.credit += days; return; }
    if (addSubOnce_(date, p.name, days, why + (r.tOut ? ' ' + hm_(r.work) : ' · 퇴근을 안 찍어서 1일로 적음(확인 필요)'))) res.credit += days;
  });

  var lines = [whenOf_(date) + (hol ? ' ' + hol : '') + ' · 출근 ' + res.came + '명' + (res.late ? ', 지각 ' + res.late + '명' : '')];
  var add = function (title, list, tail) { if (list.length) lines.push('', title + ' ' + list.length + '명' + (tail || ''), list.join('\n')); };
  add('결근? (기록 없음)', res.absent, ' → 휴무표에 "결근?"으로 ' + (dry ? '적어요' : '적었어요'));
  add('결근 (사장님이 정함)', res.sure);
  add('공휴일에 아무도 출근 안 한 매장이라 결근?으로 안 적음', res.holNone);
  add('퇴근 안 찍음', res.noOut);
  add('출근 안 찍음', res.noIn);
  var piled = dry ? ' → 대체휴무로 쌓아요' : ' → 대체휴무로 쌓았어요';
  add('쉬는 날 출근', res.offWork, set.subMode !== '안함' ? piled : '');
  add('휴직 중인데 출근', res.awayWork || [], '복직이면 인사 카드에서 [휴직 끝내기]를 눌러주세요');
  add('공휴일 출근', res.holWork, set.subMode === '휴무날·공휴일' ? piled : '');
  add('지원 근무(다른 매장에서 출근)', res.support);
  if (lines.length === 1) lines.push('빠진 기록 없이 모두 정상이에요.');
  try { res.thin = thinLines_(addDays_(date, 1), ctx); } catch (err) { console.error(err); res.thin = []; }
  if (res.thin.length) lines.push('', whenOf_(addDays_(date, 1)) + ' 사람이 모자란 매장 ' + res.thin.length + '곳 → 휴무를 다시 보거나 지원·대타를 정해 주세요', res.thin.join('\n'));
  var stale = reqs.filter(function (q) { return q.date <= date && (q.state === '대기' || q.state === '수락'); })
    .map(function (q) { return q.name + ' ' + mmdd_(q.date) + ' ' + KIND_NAME[q.kind]; });
  if (stale.length) lines.push('', '날짜가 지났는데 처리 안 된 요청 ' + stale.length + '건 → 사장님 화면 [오늘]에서 승인·거절해 주세요', stale.join('\n'));
  var pm = prevYm_(ym);
  if (Number(date.slice(8)) >= 5 && !isClosed_(pm) && monthSheet_(pm) && started_(set, pm + '-' + pad2_(daysIn_(pm)))) {
    lines.push('', Number(pm.slice(5)) + '월을 아직 마감하지 않았어요 → 사장님 화면 [월별]에서 ' + Number(pm.slice(5)) + '월을 열고 [마감하기]');
  }
  if (Number(date.slice(5, 7)) >= 11) {
    var ny = String(Number(date.slice(0, 4)) + 1);
    var nh = Object.keys(holidays_()).filter(function (d) { return d.slice(0, 4) === ny; }).length;
    if (nh < 5) lines.push('', '내년(' + ny + '년) 공휴일이 아직 앱에 없어요 → 정부 발표를 보고 [설정] 탭 공휴일추가에 적어 주세요(예: ' + ny + '-01-01 신정). 안 적으면 명절에 결근?이 적혀요.');
  }
  if (set.mode === '필수') {
    var used = {};
    staff_().forEach(function (p) { if (p.active && p.store && p.name !== TEST_NAME && p.name !== '예시직원') used[p.store] = true; });
    var noPlace = stores_().filter(function (st) { return used[st.name] && (st.lat == null || st.lng == null); }).map(function (st) { return st.name; });
    if (noPlace.length) lines.push('', '위치를 등록하지 않은 매장: ' + noPlace.join(', ') + ' → 그 매장 직원은 어디서든 출근이 찍혀요. 매장 안에서 사장님 화면 [설정] → [여기로 등록]');
  }
  try {
    res.hrDue = hrDueList_(date, 30).filter(function (x) { return x.left === 30 || x.left === 7 || x.left === 1; }).map(function (x) {
      return (x.store ? '[' + x.store + '] ' : '') + x.name + ' ' + x.label + ' ' + whenOf_(x.end) + ' · ' + (x.left === 1 ? '내일이에요' : x.left + '일 남음');
    });
  } catch (err) { console.error(err); res.hrDue = []; }
  if (res.hrDue.length) lines.push('', '수습·계약·현금 ' + res.hrDue.length + '건 → 인사 카드에서 확인해 주세요(수습·계약: 이어서 쓰면 날짜를 고치고 끝내면 퇴사 처리, 현금: 계좌를 받아 넣기)', res.hrDue.join('\n'));
  res.text = lines.join('\n');
  if (!dry) notify_(set, '하루 마감 정리', res.text, { silent: true });
  if (!dry) {
    try { syncHr_(); } catch (err) { console.error(err); } // [직원]·[인사] 맞추기(하루 한 번)
  }
  return res;
}

var STEP_FAILS_ = []; // 10분 자동 실행 중에 못 한 일(사장님께 하루 한 번 알려요)
function stepFail_(what, err) {
  console.error(err);
  STEP_FAILS_.push({ what: what, msg: String(err && err.message || err).slice(0, 200) });
}


var CODE_VER = 'c53eaaf1';
var HEALTH_ = { beat: 'health:beat', setup: 'health:setupAt', seen: 'health:seen', tg: 'health:tg', ver: 'health:ver' };
var HEALTH_STALE_MS = 30 * 60 * 1000; // 자동 실행이 이만큼 안 돌면 멈춘 거예요(10분마다 도니까 세 번 빠짐)
var HEALTH_FIX_BEAT = ' 시트 메뉴 출퇴근 → setup 실행을 눌러 주세요. 그동안 미출근 알림과 밤 마감 정리가 멈춰 있어요.';
var TG_SYSTEM_ = { token: true, net: true, busy: true, quota: true }; // 누구에게나 안 가는 문제(직원에게 보낸 게 되면 지워요)
var TG_SHORT_ = { token: '봇 토큰이 안 맞아요', chat: '봇이 채팅방에서 빠졌거나 막혔어요', busy: '텔레그램 서버가 이 봇을 잠깐 막았어요', quota: '구글 하루 사용 한도를 다 썼어요', net: '텔레그램 서버에 연결이 안 돼요' };
var TG_FIX_ = {
  token: '봇 토큰이 바뀌었거나 봇이 지워졌어요. [텔레그램 연결 끊기]를 누르고 BotFather에서 받은 토큰으로 다시 연결해 주세요.',
  chat: '텔레그램에서 봇을 다시 열어 [시작]을 누르거나, 단톡방이면 봇을 다시 초대해 주세요. 그래도 안 되면 [텔레그램 연결 끊기] 뒤 다시 연결해 주세요.',
  busy: '조금 뒤에 다시 눌러 주세요. 새로 만든 봇은 텔레그램 쪽 사정으로 몇 시간 동안 이럴 수 있어요(알림만 못 가고 출퇴근은 그대로 돼요).',
  quota: '구글이 이 앱에 주는 하루 인터넷 사용 한도를 다 썼어요. 내일 저절로 풀려요(그동안 알림만 못 가요).',
  net: '텔레그램 서버나 인터넷이 잠깐 안 되는 것 같아요. 10분쯤 뒤에 다시 눌러 주세요.',
  etc: '잠시 뒤 다시 눌러 주세요. 계속 안 되면 [텔레그램 연결 끊기] 뒤 다시 연결해 주세요.',
};

function healthBeat_(now) {
  try {
    var props = PropertiesService.getScriptProperties();
    props.setProperty(HEALTH_.beat, now.date + ' ' + now.time);
    healthVer_(props);
  } catch (err) { console.error(err); }
}

function healthSetup_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var now = nowKst_();
    props.setProperty(HEALTH_.setup, now.date + ' ' + now.time);
    healthVer_(props);
  } catch (err) { console.error(err); }
}

function healthVer_(props) {
  var list = String(props.getProperty(HEALTH_.ver) || '').split(',').filter(String);
  if (list[0] === CODE_VER) return;
  props.setProperty(HEALTH_.ver, [CODE_VER].concat(list.filter(function (v) { return v !== CODE_VER; })).slice(0, 10).join(','));
}

function healthMs_(s) {
  var m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/.exec(String(s || ''));
  return m ? Date.parse(m[1] + 'T' + m[2] + ':00+09:00') || 0 : 0;
}

function healthWhen_(s, now) {
  s = String(s || '');
  return s.slice(0, 10) === now.date ? s.slice(11, 16) : Number(s.slice(5, 7)) + '/' + Number(s.slice(8, 10)) + ' ' + s.slice(11, 16);
}

function healthTrigger_() {
  try {
    return ScriptApp.getProjectTriggers().some(function (t) {
      if (t.getHandlerFunction() !== 'checkMissing') return false;
      try { return !ScriptApp.EventType || t.getEventType() === ScriptApp.EventType.CLOCK; } catch (err) { return true; }
    });
  } catch (err) {
    console.error(err);
    return null;
  }
}

function healthFor_(a, now) {
  if (!a || a.role !== 'admin') return null;
  try { return healthBanners_(a.set, now); } catch (err) { console.error(err); return null; }
}

function healthBanners_(set, now) {
  var props = PropertiesService.getScriptProperties();
  var all = props.getProperties();
  var list = [];
  var nowMs = Date.now();
  var beat = all[HEALTH_.beat] || '';
  var trig = healthTrigger_();
  if (trig === false) {
    list.push({ key: 'beat', text: (beat ? '자동 실행이 ' + healthWhen_(beat, now) + ' 뒤로 멈췄어요.' : '자동 실행이 꺼져 있어요.') + HEALTH_FIX_BEAT });
  } else {
    var last = Math.max(healthMs_(beat), healthMs_(all[HEALTH_.setup]));
    if (!last) {
      last = healthMs_(all[HEALTH_.seen]);
      if (!last) { props.setProperty(HEALTH_.seen, now.date + ' ' + now.time); last = nowMs; }
    }
    var awake = now.min >= 8 * 60 && now.min < 23 * 60 + 30;
    if (awake && nowMs - last > HEALTH_STALE_MS) {
      list.push({ key: 'beat', text: (beat ? '자동 실행이 ' + healthWhen_(beat, now) + ' 뒤로 멈췄어요.' : '자동 실행이 아직 한 번도 안 돌았어요.') + HEALTH_FIX_BEAT });
    }
  }
  var tg = tgFailRead_(all[HEALTH_.tg]);
  if (tg && set.tgToken && (TG_SYSTEM_[tg.kind] || set.tgChat)) {
    list.push({ key: 'tg', text: '텔레그램 알림이 ' + healthWhen_(tg.at, now) + '부터 안 가요(' + tg.err + '). [설정] → 텔레그램 → [연결 확인]을 눌러 주세요.' });
  }
  if (String(all[HEALTH_.ver] || '').split(',').indexOf(CODE_VER) > 0) {
    list.push({ key: 'ver', text: '시트에 붙여넣은 코드가 바뀌었는데 웹 앱은 아직 예전 버전이에요. Apps Script → 배포 → 배포 관리 → 연필 → 버전: 새 버전 → 배포를 눌러 주세요.' });
  }
  return { list: list, beat: beat, trigger: trig, ver: CODE_VER };
}

function tgSend_(token, payload, who) {
  var res;
  try {
    res = tgCall_(token, 'sendMessage', payload);
  } catch (err) {
    tgHealth_(who, err);
    throw err;
  }
  tgHealth_(who, null);
  return res;
}

function tgHealth_(who, err) {
  try {
    var props = PropertiesService.getScriptProperties();
    var cur = memo_('tgFail', function () { return tgFailRead_(props.getProperty(HEALTH_.tg)); });
    if (!err) {
      if (cur && (who === 'owner' || TG_SYSTEM_[cur.kind])) { props.deleteProperty(HEALTH_.tg); MEMO_.tgFail = null; }
      return;
    }
    var kind = tgKind_(err);
    if (who !== 'owner' && !TG_SYSTEM_[kind]) return; // 그 직원만의 문제(봇 차단·채팅방 없음)
    if (cur && (who !== 'owner' || cur.kind === kind)) return; // 이미 적혀 있어요(처음 실패한 때를 그대로 둬요)
    var now = nowKst_();
    var rec = { at: cur ? cur.at : now.date + ' ' + now.time, kind: kind, err: tgShort_(err) };
    props.setProperty(HEALTH_.tg, JSON.stringify(rec));
    MEMO_.tgFail = rec;
  } catch (e) { console.error(e); }
}

function tgFailRead_(s) {
  try { var r = JSON.parse(s || 'null'); return r && r.at ? r : null; } catch (err) { return null; }
}

function tgHealthClear_() {
  try { PropertiesService.getScriptProperties().deleteProperty(HEALTH_.tg); MEMO_.tgFail = null; } catch (err) { console.error(err); }
}

function tgKind_(err) {
  var m = String(err && err.message || err || '');
  if (!/^텔레그램 오류:/.test(m)) return /too many times/i.test(m) ? 'quota' : 'net'; // 보내지도 못했어요(인터넷·구글 하루 한도)
  if (/Unauthorized|Not Found$|HTTP 40[14]$/.test(m)) return 'token';
  if (/Too Many Requests|HTTP 429$/.test(m)) return 'busy';
  if (/HTTP 5\d\d$|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout/i.test(m)) return 'net';
  if (/chat not found|blocked|kicked|deactivated|Forbidden|not a member|supergroup|user not found|rights/i.test(m)) return 'chat';
  return 'etc';
}

function tgShort_(err) {
  var short = TG_SHORT_[tgKind_(err)];
  if (short) return short;
  var m = String(err && err.message || err || '').replace(/^텔레그램 오류:\s*/, '').replace(/bot\d+:[\w-]+/g, 'bot…').replace(/\d{5,}/g, '…');
  if (/message is too long/i.test(m)) return '알림 글이 너무 길어요';
  return clean_(m, 40) || '알 수 없는 오류';
}

function adminTelegramCheck(pin) {
  var set = adminAuth_(pin);
  if (!set.tgToken || !set.tgChat) throw new Error('텔레그램이 아직 연결되지 않았어요. 아래 순서대로 연결해 주세요.');
  try {
    tgSend_(set.tgToken, { chat_id: set.tgChat, text: '[' + set.store + ' 출퇴근] 연결 확인: 알림이 잘 와요.', disable_web_page_preview: true }, 'owner');
  } catch (err) {
    throw new Error('텔레그램으로 못 보냈어요(' + tgShort_(err) + '). ' + TG_FIX_[tgKind_(err)]);
  }
  return { ok: true, info: info_(settings_()) };
}

function alertDue_(v, now) {
  if (!v) return true;
  var m = /^retry:(\d+):(\d+)$/.exec(String(v));
  return !!m && now.min - Number(m[2]) >= 8 && now.min - Number(m[1]) < 60;
}

function alertTry_(props, sent, key, now) {
  var m = /^retry:(\d+):/.exec(String(sent[key] || ''));
  var v = 'retry:' + (m ? m[1] : now.min) + ':' + now.min;
  props.setProperty(key, v);
  sent[key] = v;
}

function alertSent_(props, sent, tried, via, owner) {
  tried.forEach(function (a) {
    if (!a.ok && !via && (a.staff || owner)) return; // 아무 데도 못 갔어요: 'retry' 표시를 남겨 다음 실행이 다시 해요
    props.setProperty(a.key, '1');
    sent[a.key] = '1';
  });
}

function monthLinkCheck_(set, now) {
  var out = [];
  [now.ym, nextYm_(now.ym)].forEach(function (ym) {
    var g = monthGrid_(ym, true);
    if (!g || g.bad || g.cols.grant < 1) return;
    var last = g.sh.getLastRow();
    if (last < 3) return;
    var fx = g.sh.getRange(3, g.cols.grant, last - 2, 2).getFormulas(); // 이월·부여
    if (!fx.some(function (r) { return /#REF!/.test(r[0] + r[1]); })) return;
    var pm = prevYm_(ym);
    if (monthSheet_(pm)) {
      relinkMonth_(ym);
      out.push('[' + monthName_(ym) + '] 탭의 이월·부여 수식이 끊겨 있어서(#REF!) [' + monthName_(pm) + '] 탭과 다시 이었어요. 월차 숫자를 한 번 확인해 주세요.');
    } else {
      out.push('[' + monthName_(pm) + '] 탭을 지워서 [' + monthName_(ym) + '] 탭의 이월·부여가 0으로 나와요. 파일 → 버전 기록에서 되살려 주세요. 안 보이게 하려면 지우지 말고 탭 오른쪽 클릭 → 시트 숨기기를 쓰세요.');
    }
  });
  return out;
}

function setup() {
  if (!ownerRun_()) throw new Error('setup은 시트 메뉴(출퇴근 → setup 실행)나 Apps Script 편집기에서만 실행할 수 있어요.');
  hrKeyGuard_(); // 주민번호 열쇠 없이 암호 칸만 있으면(사본 파일·새 프로젝트) 새 열쇠를 만들지 않고 멈춰요
  monthRename_(); // 예전 이름('휴무표 2026-11') 탭을 '26.11'로
  healthSetup_(); // 이 코드의 버전과 setup 한 때를 적어요(사장님 화면 '웹 앱이 예전 버전'·'자동 실행 멈춤' 띠)
  var ss = book_();
  var t0 = Date.now();
  var props = PropertiesService.getScriptProperties();
  var run = null;
  try { run = JSON.parse(props.getProperty('setupRun') || 'null'); } catch (err) { run = null; }
  var done = run && run.ver === SETUP_VER && t0 - run.at < 3600e3 && run.done ? run.done : [];
  if (done.length) console.log('이어서 해요(끝난 단계: ' + done.join(', ') + ')');
  ss.setSpreadsheetTimeZone('Asia/Seoul');
  var n = SETUP_STEPS.length;
  for (var i = 0; i < n; i++) {
    var name = SETUP_STEPS[i][0];
    if (done.indexOf(name) >= 0) continue;
    if (Date.now() - t0 > SETUP_BUDGET_MS) {
      props.setProperty('setupRun', JSON.stringify({ ver: SETUP_VER, at: Date.now(), done: done }));
      return setupTell_(ss, '시간이 오래 걸려서 ' + i + '/' + n + '단계까지 하고 멈췄어요. setup을 한 번 더 실행하면 이어서 해요.');
    }
    setupTell_(ss, (i + 1) + '/' + n + ' ' + name + ' 맞추는 중…');
    var s = Date.now();
    SETUP_STEPS[i][1](ss);
    done.push(name);
    props.setProperty('setupRun', JSON.stringify({ ver: SETUP_VER, at: Date.now(), done: done }));
    console.log((i + 1) + '/' + n + ' ' + name + ' 끝 (' + Math.round((Date.now() - s) / 1000) + '초)');
  }
  props.deleteProperty('setupRun');
  return setupTell_(ss, '설정 완료! (' + Math.round((Date.now() - t0) / 1000) + '초) [설정] 탭에서 관리자PIN을 6자리 이상으로 바꾸고(바꾸기 전에는 사장님 화면이 안 열려요), [매장]·[직원] 탭을 확인한 뒤 웹 앱으로 배포하세요.');
}

var SETUP_VER = 2;
var SETUP_BUDGET_MS = 4 * 60 * 1000;
var SETUP_STEPS = [
  ['설정 탭', setupSettings_],
  ['매장·직원 탭', setupPeople_],
  ['기록 탭', setupRecords_],
  ['인사 탭', setupHr_],
  ['이번 달 휴무표', function () { setupMonth_(nowKst_().ym); }],
  ['다음 달 휴무표', function () { setupMonth_(nextYm_(nowKst_().ym)); }],
  ['1년 탭', setupYearTabs_],
  ['자동 실행', setupTriggers_],
];

function setupTell_(ss, msg) {
  console.log(msg);
  try { ss.toast(msg, '출퇴근 setup', 10); } catch (err) { /* 시트가 안 열려 있으면 넘어가요 */ }
  return msg;
}

function setupSettings_(ss) {
  var set = ensureSheet_(ss, SHEETS.set, ['항목', '값', '설명'], SETTINGS, ['@', '@', '@']);
  var have = rows_(SHEETS.set).map(function (r) { return String(r[0]).trim(); });
  var missing = SETTINGS.filter(function (row) { return have.indexOf(row[0]) < 0; });
  if (missing.length) {
    var at = Math.max(set.getLastRow(), 1) + 1;
    if (at + missing.length - 1 > set.getMaxRows()) set.insertRowsAfter(set.getMaxRows(), missing.length);
    set.getRange(at, 1, missing.length, 3).setNumberFormat('@').setValues(missing);
  }
  forget_('set');
  set.setColumnWidth(1, 120);
  set.setColumnWidth(2, 160);
  set.setColumnWidth(3, 520);
}

function setupPeople_(ss) {
  var store = ensureSheet_(ss, SHEETS.store, STORE_HEAD, [['본점', '11:00', '', '', '', '', '', '', '1', '']], STORE_HEAD.map(function () { return '@'; }));
  var sc = addHeads_(store, STORE_HEAD);
  var notes = {
    '점장': '그 매장 점장 이름([직원] 탭과 똑같이). 여러 명이면 쉼표로. 점장은 직원 요청을 먼저 보고 관리자에게 올리거나 돌려보내요',
    '최대휴무': '하루에 쉴 수 있는 사람 수. 비우면 1명, 0이면 제한 없음. 직원이 다음 달 휴무를 고를 때 확인해요',
    '월휴무': '직원 한 명이 한 달에 고를 수 있는 휴무 일수. 비우면 제한 없음',
    '최소인원': '그날 이 매장에서 일해야 하는 사람 수. 모자라면 전날 밤 마감 정리와 휴무 승인 카드에 알려요. 비우면 아무도 없을 때만 알려요. 0이면 알리지 않아요(잠깐 닫는 매장 등)',
  };
  Object.keys(notes).forEach(function (h) { store.getRange(1, sc[h] + 1).setNote(notes[h]); });
  forget_('stores');
  var staff = ensureSheet_(ss, SHEETS.staff, STAFF_HEAD,
    [['예시직원', '본점', '', 10320, '', '', '', '', '', '', '', '', '', '']],
    STAFF_HEAD.map(function (h) { return STAFF_FMT[h] || '@'; }));
  var have2 = staffCols_();
  STAFF_HEAD.forEach(function (h) {
    if (have2[h] != null) return;
    var c = Math.max(staff.getLastColumn(), 1) + 1;
    staff.getRange(1, c).setValue(h).setFontWeight('bold').setBackground('#eef2f7');
    have2[h] = c - 1;
  });
  var sfmts = [];
  Object.keys(have2).forEach(function (h) { if (STAFF_HEAD.indexOf(h) >= 0) sfmts[have2[h]] = STAFF_FMT[h] || '@'; });
  for (var si = 0; si < sfmts.length; si++) if (sfmts[si] === undefined) sfmts[si] = null;
  colFormats_(staff, 1, sfmts);
}

function setupRecords_(ss) {
  ensureSheet_(ss, SHEETS.change, CHANGE_HEAD, [], ['@', '@', '@', '@']);
  ensureSheet_(ss, SHEETS.log, LOG_HEAD, [], LOG_FMT);
  ensureSheet_(ss, SHEETS.suspect, SUSPECT_HEAD, [], ['@', '@', '@', '@']);
  var rq = ensureSheet_(ss, SHEETS.req, REQ_HEAD, [], REQ_HEAD.map(function () { return '@'; }));
  addTailCols_(rq, REQ_HEAD.slice(0, R.proof), R.route); // 예전 [요청] 탭: 보낼곳·점장확인
  addTailCols_(rq, REQ_HEAD, R.proof); // 증빙(사장님이 그 자리에 쓰던 칸이 있으면 앞에 끼워 넣어요)
  addTailCols_(sheet_(SHEETS.log), LOG_HEAD, C.store); // 예전 [출퇴근기록] 탭: 매장
  var sub = ensureSheet_(ss, SHEETS.sub, SUB_HEAD, [], SUB_FMT);
  logRules_(sheet_(SHEETS.log));
  statusRules_(rq, R.state + 1, [['대기', '#fef3c7'], ['수락', '#fef3c7'], ['승인', '#dcfce7'], ['거절', '#fee2e2'], ['돌려보냄', '#fee2e2'], ['취소', '#f1f5f9']]);
  statusRules_(sub, 3, [['적립', '#dcfce7'], ['사용', '#ffedd5']]);
}

function insertHeadAfter_(sh, head, after) {
  var width = Math.max(sh.getLastColumn(), 1);
  var heads = sh.getRange(1, 1, 1, width).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  var a = heads.indexOf(after);
  if (heads.indexOf(head) >= 0 || a < 0) return false;
  if (a + 1 >= sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), 1);
  else sh.insertColumnsBefore(a + 2, 1);
  sh.getRange(1, a + 2).setValue(head).setFontWeight('bold').setBackground('#eef2f7');
  sh.getRange(2, a + 2, Math.max(sh.getMaxRows() - 1, 1), 1).setNumberFormat('@');
  forget_('hrCols');
  forgetHr_();
  return true;
}

function setupHr_(ss) {
  var hr = ensureSheet_(ss, SHEETS.hr, HR_HEAD, [], []); // 글자 서식(@)은 아래에서 칸 이름으로 맞춰요
  insertHeadAfter_(hr, '휴대폰2', '휴대폰'); // 예전 [인사] 탭: 추가 휴대폰 칸을 휴대폰 바로 옆에
  insertHeadAfter_(hr, '입사 서류', '비고'); // 체크 칸 두 개는 비고 옆에
  insertHeadAfter_(hr, '퇴사 정리', '입사 서류');
  var hc = addHeads_(hr, HR_HEAD);
  var tc = HR_HEAD.map(function (h) { return hc[h]; }).filter(function (c) { return c != null; }).sort(function (a, b) { return a - b; });
  var hrRows = hr.getMaxRows() - 1;
  for (var ti = 0; hrRows > 0 && ti < tc.length;) {
    var tj = ti;
    while (tj + 1 < tc.length && tc[tj + 1] === tc[tj] + 1) tj++;
    hr.getRange(2, tc[ti] + 1, hrRows, tc[tj] - tc[ti] + 1).setNumberFormat('@');
    ti = tj + 1;
  }
  var hw = Math.max(hr.getLastColumn(), HR_HEAD.length), hnotes = [];
  for (var hi = 0; hi < hw; hi++) hnotes.push('');
  Object.keys(HR_NOTES).forEach(function (h) { if (hc[h] != null) hnotes[hc[h]] = HR_NOTES[h]; });
  hr.getRange(1, 1, 1, hw).setNotes([hnotes]);
  hr.hideColumns(hc['주민번호(암호)'] + 1);
  hr.hideColumns(hc['가입(임시)'] + 1);
  hr.setFrozenColumns(1);
  statusRules_(hr, hc['상태'] + 1, [['근무', '#dcfce7'], [HR_WAIT, '#fef3c7'], ['퇴사', '#f1f5f9']]);
  var pick = function (h, list) {
    if (hc[h] == null || !list.length) return;
    hr.getRange(2, hc[h] + 1, Math.max(hr.getMaxRows() - 1, 1), 1)
      .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(list, true).setAllowInvalid(true).build());
  };
  pick('지점', stores_().map(function (st) { return st.name; }));
  pick('상태', ['근무', '퇴사', HR_WAIT]);
  forget_('hrCols');
  forgetHr_();
  hrKey_(true); // 주민번호 열쇠(스크립트 속성에만)
  syncHr_(); // 지금 직원들 줄을 만들어 둬요
}

function setupMonth_(ym) {
  ensureMonth_(ym);
  if (ym === nowKst_().ym) clearEarlyAbsent_(settings_()); // 앱 시작 전에 잘못 적힌 '결근?' 치우기
  relinkMonth_(ym); // 이월·부여·만근 수식을 지금 것으로(앞 달 탭과 다시 잇기)
  var g = monthGrid_(ym, true);
  if (!g) return;
  if (fixStoreLabels_(ym)) g = monthGrid_(ym, true); // 예전 매장 이름·옮긴 사람의 매장 칸을 지금 [직원] 탭에 맞춰요
  paintMonth_(g.sh, ym, g.cols);
  monthRules_(g.sh, g.cols.day1, g.cols);
}

function fixStoreLabels_(ym) {
  if (ym < nowKst_().ym) return 0;
  var g = monthGrid_(ym);
  if (!g) return 0;
  var names = storeNames_(), known = {}, n = 0;
  stores_().forEach(function (st) { known[st.name] = true; });
  var move = [];
  Object.keys(g.rows).forEach(function (name) {
    var r = g.rows[name], label = String(r.vals[g.cols.store] || '').trim();
    var canon = names[label] || label;
    var p = findStaff_(name);
    if (canon !== label && known[canon]) {
      g.sh.getRange(r.row, g.cols.store + 1).setNumberFormat('@').setValue(canon);
      n++;
    }
    if (p && p.active && p.store && known[p.store] && canon !== p.store) move.push({ name: name, store: p.store });
  });
  if (n) delete GRID_[ym];
  move.forEach(function (m) {
    var h = hrFind_(m.name);
    var last = h && h.moves ? h.moves.split(' · ').filter(function (t) { return t.indexOf('→' + m.store) >= 0; }).pop() : '';
    if (moveMonthRow_(ym, m.name, m.store, last || '')) n++;
  });
  return n;
}

function setupYearTabs_(ss) {
  [YEAR_TABS.staff, YEAR_TABS.store].forEach(function (t) {
    var y = ss.getSheetByName(t);
    if (!y || !y.getRange(3, 4).getDataValidation()) renderYearTab_(t, true);
  });
}

function setupTriggers_(ss) {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var h = t.getHandlerFunction();
    if (h === 'checkMissing' || h === 'sheetEdited') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('checkMissing').timeBased().everyMinutes(10).create();
  if (SHEET_ID) ScriptApp.newTrigger('sheetEdited').forSpreadsheet(ss).onEdit().create();
}


var HR_HEAD = ['이름', '지점', '상태', '입사일', '첫 지점', '이동 기록', '퇴사일', '주민번호', '휴대폰', '휴대폰2', '주소', '은행', '계좌번호', '예금주', '비상연락처', '비고', '입사 서류', '퇴사 정리', '등록', '주민번호(암호)', '가입(임시)', '퇴사 사유', '수습 끝', '계약 끝', '현금 기한'];
var HR_KEY = {
  name: '이름', store: '지점', state: '상태', start: '입사일', first: '첫 지점', moves: '이동 기록', end: '퇴사일',
  rrn: '주민번호', phone: '휴대폰', phone2: '휴대폰2', addr: '주소', bank: '은행', account: '계좌번호', holder: '예금주', emergency: '비상연락처',
  memo: '비고', docs: '입사 서류', offb: '퇴사 정리', reg: '등록', enc: '주민번호(암호)', join: '가입(임시)',
  reason: '퇴사 사유', probEnd: '수습 끝', contractEnd: '계약 끝', cashUntil: '현금 기한',
};
var CASH = '현금';
var HR_WAIT = '승인 대기';
var HR_NOTES = {
  '지점': '지금 지점. 바꾸면 [직원] 탭 매장도 같이 바뀌고 이동 기록에 남아요(사장님 화면 [직원] → 지점 이동도 같아요)',
  '상태': '근무 / 퇴사 / 승인 대기. 퇴사로 바꾸면 [직원] 탭 재직도 퇴사가 되고 퇴사일이 적혀요',
  '이동 기록': '지점 이동·휴직·다시 입사가 날짜와 함께 자동으로 적혀요',
  '입사 서류': '받은 서류(사장님 화면 인사 카드에서 체크하면 적혀요. 항목은 [설정] 입사서류목록)',
  '퇴사 정리': '퇴사할 때 돌려받은 것·정리한 것(인사 카드에서 체크. 항목은 [설정] 퇴사정리목록)',
  '퇴사일': '마지막 근무일. 앞날을 적어 두면 그날까지 출퇴근을 찍을 수 있고, 다음 날 자동으로 퇴사 처리돼요',
  '주민번호': '앞 6자리와 성별 숫자만 보여요. 전체 번호는 암호로 보관하고, 사장님 화면에서 관리자 비밀번호로 봐요. 여기에 13자리를 적으면 저절로 가려져요',
  '휴대폰2': '두 번째·세 번째 번호(2개까지). 여러 개면 쉼표로, 번호 뒤에 메모를 붙일 수 있어요. 예: 010-1111-2222 업무용, 010-3333-4444',
  '비고': '자유롭게 적는 칸(계약서, 보건증, 특이사항 등)',
  '등록': '정보를 언제 누가 넣었는지',
  '퇴사 사유': '자진 퇴사 / 계약 만료 / 권고사직 / 해고 / 기타 (자세히). 사장님 화면 인사 카드에서 퇴사 처리할 때 골라요. 퇴사 예정·퇴사한 사람만 써요(근로자 명부에 나와요)',
  '수습 끝': '수습 기간 마지막 날. 입사 등록 승인 때 [설정] 수습개월로 채워져요. 30일 전·7일 전·전날 밤 마감 정리와 사장님 화면 [오늘]에 알려줘요',
  '계약 끝': '기간을 정한 계약의 마지막 날(정규직이면 비워요). 30일 전·7일 전·전날 알려줘요. 근로자 명부 계약 기간에도 나와요',
  '현금 기한': '계좌가 없어 급여를 현금으로 받는 직원이 계좌를 만들어 알려줄 날(은행 칸이 "현금"일 때). 30일 전·7일 전·전날 알려줘요',
};


function joinSubmit(f) {
  f = f || {};
  var set = settings_();
  if (f.agree !== true) throw new Error('개인정보 수집·이용에 동의해야 등록할 수 있어요.');
  if (set.joinCode) {
    var code = String(f.code == null ? '' : f.code).replace(/\D/g, '');
    if (!code) throw new Error('입사 코드를 넣어주세요. 점장님이나 사장님께 물어보면 알려줘요.');
    var jc = CacheService.getScriptCache(), jAll = Number(jc.get('fail:joincode:all') || 0);
    if (jAll >= 30) throw new Error('입사 코드를 틀린 기록이 많아서 잠깐 막혔어요. 10분 뒤에 다시 해주세요.');
    var jGen = PropertiesService.getScriptProperties().getProperty('joinGen') || '0'; // 사장님이 코드를 다시 정하면 바뀌어서 잠금이 모두 풀려요
    guard_('joincode:' + jGen + ':' + (cleanDevId_(f.device) || 'n:' + String(f.name == null ? '' : f.name).trim().slice(0, 20)), code === set.joinCode,
      '입사 코드가 달라요. 점장님이나 사장님께 다시 확인해주세요.', function () { jc.put('fail:joincode:all', String(jAll + 1), 600); },
      '입사 코드를 여러 번 틀려서 잠깐 막혔어요. 10분 뒤에 다시 해주세요.');
  }
  var d = hrForm_(f, true, f.later === true);
  if (d.name === TEST_NAME) throw new Error('"' + TEST_NAME + '"는 쓸 수 없는 이름이에요.');
  var pin = String(f.pin == null ? '' : f.pin).trim();
  if (!/^\d{4,6}$/.test(pin)) throw new Error('앞으로 쓸 비밀번호를 숫자 4~6자리로 정해주세요.');
  if (EASY_PINS.indexOf(pin) >= 0) throw new Error('너무 쉬운 비밀번호예요(1234, 0000 같은). 다른 번호로 정해주세요.');
  var dev = cleanDevId_(f.device);
  if (!dev && set.device !== '안함') throw new Error('이 브라우저에서는 폰 확인이 안 돼요. 시크릿(사생활 보호) 모드를 끄고 다시 열어주세요.');
  var label = String(f.label || '폰').replace(/[#·\n]/g, ' ').slice(0, 30).trim();
  var now = nowKst_();
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    staff_().forEach(function (x) {
      if (x.name === d.name && x.active) throw new Error('이미 직원 명단에 있는 이름이에요. 본인이면 처음 화면에서 이름을 누르세요. 동명이인이면 이름 뒤에 구분을 붙여주세요(예: ' + d.name + 'B).');
      if (dev && hasDev_(x, dev) && x.active) throw new Error('이 폰은 ' + x.name + ' 님 폰으로 등록돼 있어요. 본인 폰으로 등록해주세요.');
    });
    var mine = null, waiting = 0;
    hrRows_().forEach(function (h) {
      if (h.state !== HR_WAIT) return;
      waiting++;
      var j = parseJoin_(h.join);
      var same = dev ? j.dev === dev : h.name === d.name;
      if (same && h.name !== d.name) {
        throw new Error('이 폰으로 이미 ' + h.name + ' 님 입사 등록을 보냈어요. 다른 분은 자기 폰으로 등록해 주세요. 이름을 잘못 적은 거라면 사장님께 말하면 승인할 때 고쳐 줘요.');
      }
      if (same) mine = h; // 같은 폰에서 같은 이름으로 다시 보내면(고쳐서) 덮어써요
      else if (h.name === d.name) throw new Error('같은 이름으로 승인을 기다리는 등록이 있어요. 사장님께 말씀해주세요.');
    });
    if (!mine && waiting >= 20) throw new Error('승인을 기다리는 등록이 너무 많아요. 사장님께 말씀해주세요.');
    PropertiesService.getScriptProperties().deleteProperty('joinNo:' + (dev || 'n:' + d.name)); // 반려된 뒤 다시 보내는 것
    var firstReg = mine ? /^(\d{4}-\d{2}-\d{2} \d{1,2}:\d{2})/.exec(mine.reg || '') : null;
    var regText = (firstReg ? firstReg[1] : now.date + ' ' + now.time) + ' 본인 입력(입사 등록)' + (firstReg ? ' · ' + now.date + ' ' + now.time + ' 고쳐 보냄' : '');
    hrWrite_(mine ? mine.row : 0, {
      name: d.name, store: d.store, state: HR_WAIT, start: d.start || now.date, first: d.store,
      rrn: rrnMask_(d.rrn), enc: rrnEncrypt_(d.rrn), phone: d.phone, phone2: d.phone2, addr: d.addr, bank: d.bank,
      account: d.account, holder: d.bank === CASH ? '' : d.holder || d.name, emergency: d.emergency, cashUntil: d.cashUntil,
      reg: regText, join: JSON.stringify({ pin: pin, dev: dev, label: label, loc: f.agreeLoc === true, kind: f.kind === 'old' ? 'old' : 'new' }),
    });
  } finally {
    lock.releaseLock();
  }
  notify_(set, '새 입사 등록', d.name + ' (' + d.store + (birthLabel_(d.rrn) ? ', ' + birthLabel_(d.rrn) : '') + ')\n사장님 화면 [오늘]에서 승인해주세요.');
  return { ok: true, name: d.name, store: d.store };
}

function joinStatus(name, device) {
  name = String(name == null ? '' : name).trim();
  var p = findStaff_(name);
  if (p && p.active) return { state: 'ok' };
  var dev = cleanDevId_(device);
  if (dev) {
    var mine = null;
    staff_().forEach(function (x) { if (x.active && hasDev_(x, dev)) mine = x; });
    if (mine) return { state: 'ok', name: mine.name };
    var wait = null;
    hrRows_().forEach(function (x) { if (x.state === HR_WAIT && parseJoin_(x.join).dev === dev) wait = x; });
    if (wait) return wait.name === name ? { state: 'wait', store: wait.store } : { state: 'wait', store: wait.store, name: wait.name };
  }
  var h = hrFind_(name, HR_WAIT);
  if (h && (!dev || parseJoin_(h.join).dev === dev || !parseJoin_(h.join).dev)) return { state: 'wait', store: h.store };
  var no = null;
  try { no = JSON.parse(PropertiesService.getScriptProperties().getProperty('joinNo:' + (dev || 'n:' + name)) || 'null'); } catch (err) { no = null; }
  if (no && no.name === name) return { state: 'no', reason: no.reason || '' };
  return { state: '' };
}

function hrGet(name, pin, device, label) {
  var p = person_(name);
  checkPin_(p, pin, false, device);
  hrOwnPhone_(p, device, label);
  var h = hrMine_(p) || {};
  return {
    name: p.name, store: p.store, start: parseDate_(h.start) || '', rrn: h.rrn || '', phone: h.phone || '', phone2: h.phone2 || '', addr: h.addr || '',
    bank: h.bank === CASH ? '' : h.bank || '', account: h.account || '', holder: h.holder || '', emergency: h.emergency || '',
    cash: h.bank === CASH, cashUntil: h.bank === CASH ? parseDate_(h.cashUntil) || '' : '', // 계좌 없음: 현금으로 받아요(언제까지)
  };
}

function hrSave(name, pin, f) {
  var p = person_(name);
  f = f || {};
  var first = !p.pin;
  if (first) staffCodeNeed_(settings_(), f.scode, f.device, p); // 비밀번호가 없는 이름을 처음 차지할 때는 직원 코드도(링크가 새어도 남이 먼저 못 차지하게)
  checkPin_(p, pin, first, f.device);
  if (first && EASY_PINS.indexOf(p.newPin) >= 0) throw new Error('너무 쉬운 비밀번호예요(1234, 0000 같은). 다른 번호로 정해주세요.');
  hrOwnPhone_(p, f.device, f.label);
  var set0 = settings_(), dev = cleanDevId_(f.device);
  var claimDev = first && set0.device !== '안함' && !hrExempt_(p.name);
  if (claimDev) {
    if (!dev) throw new Error('이 브라우저에서는 폰 확인이 안 돼요. 시크릿(사생활 보호) 모드를 끄고 다시 열어주세요.');
    staff_().forEach(function (x) { // 동료 폰으로 남의 이름을 차지하지 못하게(사장님께 알림)
      if (x.active && x.name !== p.name && hasDev_(x, dev)) {
        deny_(set0, p.name, '다른 직원 폰', x.name + ' 님 폰으로 인사 정보를 넣으려 함', '이 폰은 ' + x.name + ' 님 폰으로 등록돼 있어요. 본인 폰으로 넣어주세요.', true);
      }
    });
  }
  if (f.agree !== true) throw new Error('개인정보 수집·이용에 동의해야 저장할 수 있어요.');
  var d = hrForm_(f, false);
  var now = nowKst_();
  if (d.start && d.start > addDays_(now.date, 31)) throw new Error('입사일을 확인해주세요. (한 달 넘게 뒤의 날짜예요)');
  var hrWas = set0.hrMust === '안함' ? 'ok' : hrStatus_(p).state; // 인사 정보 때문에 출근이 막혀 있었는지(끝에서 tryAfterHr_)
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (first) {
      forget_('staff');
      var again = person_(p.name);
      if (again.pin) throw new Error('방금 다른 폰에서 이 이름의 비밀번호를 정했어요. 본인이 아니면 사장님께 말씀해 주세요.');
      again.newPin = p.newPin;
      p = again;
    }
    var hg = hrFind_(p.name);
    if (p.active && hg && hg.state === '퇴사' && hrWaitOwner_(p)) throw new Error('같은 이름의 퇴사 기록이 있어서 사장님이 확인하는 중이에요. 사장님께 말씀해 주세요.');
    var h = hrMine_(p);
    if (first && h && h.enc) {
      var same;
      try { same = !!d.rrn && String(rrnDecrypt_(h.enc)).replace(/\D/g, '') === String(d.rrn).replace(/\D/g, ''); } catch (err) { same = !!d.rrn; } // 열쇠를 잃어 못 풀면 본인을 막지 않아요
      guard_('hrfirst:' + p.name, same, '주민등록번호가 사장님이 넣어 둔 것과 달라요. 본인 이름이 맞는지 확인해 주세요.', null, '여러 번 틀려서 10분 동안 막혔어요. 사장님께 말씀해 주세요.', true); // 잠금 안
    }
    if (!d.rrn && !(h && h.enc)) throw new Error('주민등록번호를 넣어주세요.');
    if (!d.start && !(h && parseDate_(h.start))) throw new Error('입사일(처음 출근한 날)을 넣어주세요.');
    var rec = {
      phone: d.phone, addr: d.addr, bank: d.bank, account: d.account, holder: d.bank === CASH ? '' : d.holder || p.name,
      emergency: d.emergency, cashUntil: d.cashUntil, reg: now.date + ' ' + now.time + ' 본인 입력' + (first ? '(처음 · 비밀번호 정함)' : ''),
    };
    if (f.phone2 !== undefined) rec.phone2 = d.phone2; // 추가 번호 칸을 보냈을 때만(지우면 지워져요)
    if (d.rrn) { rec.rrn = rrnMask_(d.rrn); rec.enc = rrnEncrypt_(d.rrn); }
    if (d.start && !(h && parseDate_(h.start))) rec.start = d.start; // 입사일은 비었거나 못 읽는 글자일 때만(사장님이 적은 날은 그대로)
    if (!h) { rec.name = p.name; rec.store = p.store; rec.state = p.active ? '근무' : '퇴사'; rec.first = p.store; }
    var tail = function (x) { var d = String(x || '').replace(/\D/g, ''); return d ? '끝자리 ' + d.slice(-4) : '없음'; };
    var changed = [];
    var acct = function (bank, account, until) { return bank === CASH ? '현금(' + (until ? mmdd_(until) + '까지' : '기한 없음') + ')' : (bank || '') + ' ' + tail(account); };
    if (h && (h.account || h.bank === CASH) && (h.account.replace(/\D/g, '') !== rec.account.replace(/\D/g, '') || (h.bank || '') !== rec.bank || (rec.bank === CASH && parseDate_(h.cashUntil) !== rec.cashUntil))) {
      changed.push('계좌: ' + acct(h.bank, h.account, parseDate_(h.cashUntil)) + ' → ' + acct(rec.bank, rec.account, rec.cashUntil));
    } else if (h && !h.account && h.bank !== CASH && rec.bank === CASH) {
      changed.push('계좌: 없음 → ' + acct(rec.bank, '', rec.cashUntil)); // 계좌 없이 현금으로 받기로 했어요
    }
    if (h && h.phone && h.phone !== rec.phone) changed.push('휴대폰: ' + tail(h.phone) + ' → ' + tail(rec.phone));
    hrWrite_(h ? h.row : 0, rec);
    if (first) {
      var flabel = String(f.label || '폰').replace(/[#·\n]/g, ' ').slice(0, 30).trim() || '폰';
      if (claimDev && !(p.deviceIds || []).length && !PC_LABEL_RE.test(flabel)) setStaffCell_(p.row, '등록폰', devCell_(dev, flabel, mmdd_(now.date) + ' 인사 정보 입력'));
      if (f.agreeLoc === true && !p.agreed) setStaffCell_(p.row, '동의', now.date + ' ' + now.time + ' 인사 정보 입력');
      setStaffCell_(p.row, 'PIN', p.newPin); // 비밀번호는 맨 끝에(위에서 막히면 이름이 묶이지 않게)
      forget_('staff');
    }
  } finally {
    lock.releaseLock();
  }
  if (first) { // 처음 차지한 이름: 본인이 맞는지 사장님이 볼 수 있게(끝자리만)
    try { notify_(settings_(), '처음 인사 정보 입력', p.name + (p.store ? ' (' + p.store + ')' : '') + ' 님이 앱에서 처음 비밀번호를 정하고 인사 정보를 넣었어요.\n휴대폰 ' + tail(rec.phone) + ' · 계좌 ' + rec.bank + ' ' + tail(rec.account) + (claimDev ? '\n폰: ' + String(f.label || '폰').slice(0, 30) : '') + '\n본인이 아니면 [설정] → 직원 관리에서 [비번]·[폰 초기화]를 누르고, 인사 카드에서 휴대폰·계좌를 지운 뒤 본인이 [시작하기]에서 주민등록번호까지 다시 넣게 해 주세요.'); } catch (err) { console.error(err); }
  }
  if (changed.length) {
    try { notify_(settings_(), '인사 정보가 바뀌었어요', p.name + (p.store ? ' (' + p.store + ')' : '') + ' 님이 직접 고쳤어요.\n' + changed.join('\n') + '\n본인이 바꾼 게 맞는지 확인해 주세요.'); } catch (err) { console.error(err); }
  }
  return tryAfterHr_(p.name, f, hrWas, { ok: true, first: first }); // 인사 정보 때문에 막혔던 출근이 60분 안이면 그 시각으로 찍어요
}

function todayIn_(name, now) {
  var sh = sheet_(SHEETS.log);
  var f = findLog_(sh, now.date, name);
  if (f && f.vals[C.tIn]) return true;
  if (now.min < 5 * 60) { var y = findLog_(sh, addDays_(now.date, -1), name); return !!(y && y.vals[C.tIn] && !y.vals[C.tOut]); }
  return false;
}

function hrOwnPhone_(p, device, label) {
  var set = settings_();
  if (set.device === '안함' || p.name === TEST_NAME || !(p.deviceIds || []).length) return;
  var id = cleanDevId_(device);
  if (hasDev_(p, id)) return;
  var people = staff_();
  var mine = !!id && !people.some(function (x) { return x.active && x.name !== p.name && hasDev_(x, id); });
  if (mine) {
    try {
      checkDevice_(set, p, { device: id, label: label || '인사 정보 화면' }, people);
      if (hasDev_(p, id)) return; // 아이폰 같은 종류·PC 대신 폰: 자동으로 이 폰이 됐어요
    } catch (err) { /* 새 폰 승인 요청을 보냈어요 */ }
  }
  throw new Error('내 인사 정보는 출퇴근을 찍는 내 폰(등록된 폰)에서만 볼 수 있어요.' + (mine ? ' 이 폰을 쓰려면 사장님 승인이 필요해서 요청을 보냈어요. 승인되면 다시 열어주세요.' : ''));
}

function hrMissing_(h) {
  h = h || {};
  var col = hrCols_(), out = [];
  var has = function (k) { return col[HR_KEY[k]] != null; };
  if (has('enc') && !String(h.enc || '').trim()) out.push('주민등록번호');
  if (has('phone') && !phoneOf_(h.phone)) out.push('휴대폰');
  if (has('addr') && !String(h.addr || '').trim()) out.push('주소');
  var cash = String(h.bank || '').trim() === CASH; // 현금으로 받는 직원은 계좌가 없어도 돼요
  if (has('bank') && !String(h.bank || '').trim()) out.push('은행');
  if (has('account') && !cash && String(h.account || '').replace(/\D/g, '').length < 8) out.push('계좌번호');
  if (has('emergency') && !String(h.emergency || '').trim()) out.push('비상연락처');
  if (has('start') && !parseDate_(h.start)) out.push('입사일');
  return out;
}
function hrExempt_(name) { return name === TEST_NAME || name === '예시직원'; }
function hrStatus_(p) {
  if (!p || hrExempt_(p.name) || hrCols_()[HR_KEY.name] == null) return { state: 'ok', missing: [] }; // [인사] 탭·'이름' 머리글이 없으면 막지 않아요
  var h0 = hrFind_(p.name);
  if (p.active && h0 && h0.state === '퇴사' && hrWaitOwner_(p)) return { state: 'wait', missing: [] };
  var miss = hrMissing_(hrMine_(p));
  return { state: miss.length ? 'need' : 'ok', missing: miss };
}
function hrBlockMsg_(st) {
  return st.state === 'wait'
    ? '인사 정보를 먼저 확인해야 출근이 찍혀요. 같은 이름의 예전 기록이 있어서 사장님 확인이 필요해요. 사장님께 말씀해 주세요.'
    : '인사 정보를 먼저 다 넣어야 출근이 찍혀요. 아직 안 넣은 것: ' + st.missing.join(', ') + '.';
}
function hrNeed_(name) {
  return hrStatus_(findStaff_(name)).state === 'need';
}


function adminJoin(pin, name, ok, opts) {
  var set = adminAuth_(pin);
  name = String(name == null ? '' : name).trim();
  opts = typeof opts === 'string' ? { name: opts } : opts || {};
  var joined = null; // 승인한 신입(점장 알림은 줄을 푼 뒤에 보내요)
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var h = hrFind_(name, HR_WAIT);
    if (!h) throw new Error('승인을 기다리는 입사 등록이 없어요. 새로고침 해주세요.');
    if (!ok) {
      var j0 = parseJoin_(h.join), now0 = nowKst_();
      var why = clean_(opts.reason, 100);
      PropertiesService.getScriptProperties().setProperty('joinNo:' + (j0.dev || 'n:' + h.name),
        JSON.stringify({ name: h.name, reason: why, date: now0.date }));
      hrDelete_(h.row);
    } else {
      var edit = {};
      var newName = clean_(opts.name, 20);
      if (newName && newName !== h.name) {
        if (!/^[가-힣A-Za-z][가-힣A-Za-z0-9 ]{0,19}$/.test(newName) || newName === TEST_NAME) throw new Error('이름을 확인해주세요. (한글·영문, 뒤에 숫자·영문 구분을 붙일 수 있어요)');
        if (findStaff_(newName) || hrFind_(newName) || hrFind_(newName, HR_WAIT)) throw new Error(newName + ' 은(는) 이미 있는 이름이에요. 다른 구분을 붙여주세요.');
        edit.name = newName;
      }
      var newStore = clean_(opts.store, 30);
      if (newStore && newStore !== h.store) {
        if (!storeOf_(newStore)) throw new Error(newStore + ' 지점이 [매장] 탭에 없어요.');
        edit.store = newStore;
        edit.first = newStore;
      }
      if (opts.start != null && String(opts.start).trim() !== '') {
        var newStart = parseDate_(opts.start);
        if (!newStart) throw new Error('입사일을 확인해주세요.');
        if (newStart !== h.start) edit.start = newStart;
      }
      var before = { name: h.name, store: h.store, first: h.first, start: h.start }, row0 = h.row;
      if (Object.keys(edit).length) {
        hrWrite_(h.row, edit);
        h = hrFind_(edit.name || h.name, HR_WAIT);
      }
      try {
        approveJoin_(h, { off: opts.off, firstIn: opts.firstIn === true, set: set });
        joined = { name: h.name, store: h.store, start: parseDate_(h.start) || nowKst_().date };
      } catch (err) {
        if (Object.keys(edit).length) {
          var still = hrFind_(edit.name || before.name, HR_WAIT);
          if (still && still.row === row0) {
            var undo = {};
            Object.keys(edit).forEach(function (k) { undo[k] = before[k]; });
            hrWrite_(still.row, undo);
          }
        }
        throw err;
      }
    }
  } finally {
    lock.releaseLock();
  }
  if (joined) mgrJoin_(set, joined.name, joined.store, joined.start); // 그 지점 점장에게(소리 없이)
  return adminToday(pin);
}

function approveJoin_(h, opts) {
  opts = opts || {};
  var j = parseJoin_(h.join);
  var now = nowKst_();
  if (!storeOf_(h.store)) throw new Error(h.store + ' 지점이 [매장] 탭에 없어요. 지점을 확인해주세요.');
  var same = hrFind_(h.name);
  if (same && same.rrn && h.rrn && same.rrn.slice(0, 8) !== h.rrn.slice(0, 8)) {
    throw new Error('예전에 다닌 ' + h.name + (birthLabel_(same.rrn) ? '(' + birthLabel_(same.rrn) + ')' : '') + ' 님과 이름만 같은 다른 사람이에요. ' +
      '기록이 섞이지 않게 이름 뒤에 구분을 붙여서 승인해 주세요. 예: ' + h.name + 'B');
  }
  var old = findStaff_(h.name); // 같은 이름 줄이 여러 개면 근무 중인 줄(있으면 아래에서 막혀요)
  staff_().forEach(function (x) {
    if (x.name !== h.name && j.dev && hasDev_(x, j.dev) && x.active) throw new Error('이 폰은 ' + x.name + ' 님 폰으로 등록돼 있어서 승인할 수 없어요.');
  });
  if (old && old.active) throw new Error(h.name + ' 님은 이미 직원 명단에 있어요. 이 등록은 거절하고 [직원] 탭에서 정보를 확인해주세요.');
  var row = old ? old.row : appendStaff_(h.name);
  var cells = {
    '매장': h.store, '재직': '', 'PIN': j.pin || '', '새폰요청': '', '동의': j.loc === false ? '' : now.date + ' ' + now.time + ' 입사 등록',
    '등록폰': j.dev && !PC_LABEL_RE.test(j.label || '') ? devCell_(j.dev, j.label || '폰', mmdd_(now.date) + ' 입사 등록') : '', // PC로 보낸 등록이면 비워요(폰으로 처음 찍을 때 등록)
  };
  var off = [].concat(opts.off || []).filter(function (d) { return DOW.indexOf(d) >= 0; });
  if (off.length) DOW.forEach(function (d) { cells[d] = off.indexOf(d) >= 0 ? '휴무' : ''; });
  Object.keys(cells).forEach(function (k) { setStaffCell_(row, k, cells[k]); });
  var info = {
    store: h.store, state: '근무', start: h.start || now.date, end: '', rrn: h.rrn, enc: h.enc, phone: h.phone,
    phone2: h.phone2, addr: h.addr, bank: h.bank, account: h.account, holder: h.holder, emergency: h.emergency, reg: h.reg, join: '',
  };
  var pm = settings_().probMonths; // 수습 끝: 입사일 + [설정] 수습개월(0이면 안 채워요). 기존 직원(예전부터 일함)은 안 채워요
  info.probEnd = pm > 0 && j.kind !== 'old' && parseDate_(info.start) ? probEndOf_(parseDate_(info.start), pm) : '';
  info.contractEnd = '';
  info.cashUntil = h.bank === CASH ? parseDate_(h.cashUntil) || '' : '';
  if (j.kind === 'old') info.reg = addMove_(h.reg, '기존 직원으로 등록');
  var prev = hrFind_(h.name); // 예전에 다닌 기록(퇴사)이 있으면 그 줄에 합쳐요
  if (prev) {
    var was = prev.reason ? '(' + prev.reason + ')' : ''; // 예전 퇴사 사유는 이동 기록에 남겨요(근로자 명부 이력. 다시 입사하면 퇴사 사유 칸은 비워져요)
    var before = (prev.start || prev.end ? (prev.start || '?') + '~' + (prev.end || '?') + ' ' : '') + (prev.store ? prev.store + ' 근무' + was + ', ' : was ? was + ', ' : '');
    info.moves = addMove_(prev.moves, before + info.start + ' 다시 입사(' + h.store + ')');
    info.docs = ''; // 새 근로계약서 등은 다시 받아야 해요
    info.offb = '';
    if (prev.memo && h.memo) info.memo = prev.memo + ' / ' + h.memo;
    hrWrite_(prev.row, info);
    hrDelete_(h.row);
  } else {
    info.first = h.store;
    hrWrite_(h.row, info);
  }
  for (var jm = String(info.start || now.date).slice(0, 7), guardN = 0; jm < now.ym && guardN < 3; jm = nextYm_(jm), guardN++) {
    if (monthSheet_(jm) && !isClosed_(jm)) ensureMonth_(jm);
  }
  ensureMonth_(now.ym);
  if (monthSheet_(nextYm_(now.ym))) ensureMonth_(nextYm_(now.ym));
  PropertiesService.getScriptProperties().setProperty('wishFor:' + h.name, addDays_(now.date, 2));
  var reg = /^(\d{4}-\d{2}-\d{2}) (\d{1,2}:\d{2})/.exec(h.reg || '');
  if (opts.firstIn && reg && reg[1] === now.date && (info.start || now.date) <= now.date) {
    var p = findStaff_(h.name);
    var sh = sheet_(SHEETS.log);
    if (p && !findLog_(sh, now.date, p.name)) {
      var v = newLogRow_(now.date, p, schedFor_(p, now.date));
      v[C.tIn] = fmtTime_(parseTime_(reg[2]));
      v[C.store] = p.store || '';
      v[C.memo] = addMemo_(v[C.memo], '입사 등록 보낸 시각으로 출근 기록(사장님 승인 ' + now.time + ')');
      applyCalc_(v, p.wage, (opts.set || settings_()).grace);
      writeLog_(sh, Math.max(sh.getLastRow(), 1) + 1, v);
      syncLateMark_(now.date, p.name, v);
    }
  }
}

function appendStaff_(name) {
  var sh = sheet_(SHEETS.staff);
  var row = Math.max(sh.getLastRow(), 1) + 1;
  if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 10);
  sh.getRange(row, staffCols_()['이름'] + 1).setNumberFormat('@').setValue(name);
  forget_('staff');
  return row;
}

function adminHrList(pin) {
  var a = auth_(pin);
  if (a.role !== 'admin') {
    var mine = sortByStore_(staff_().filter(function (p) { return p.active && canSee_(a, p) && p.name !== TEST_NAME; }));
    return {
      mgr: true, date: nowKst_().date, stores: a.stores,
      list: mine.map(function (p) {
        var h = hrMine_(p) || {};
        return { name: p.name, store: p.store, state: '근무', phone: h.phone || '', phone2: h.phone2 || '' };
      }),
    };
  }
  var lock = LockService.getScriptLock();
  if (lock.tryLock(15000)) {
    try { syncHr_(); hrTodoRun_(); } finally { lock.releaseLock(); }
  }
  var stores = stores_();
  var order = {};
  stores.forEach(function (st, i) { order[st.name] = i; });
  var plan = hrPlan_(), today = nowKst_().date;
  var docsIn = checkItems_(settings_().docsIn), docsOut = checkItems_(settings_().docsOut);
  var left = function (items, done) { var d = checkItems_(done); return items.filter(function (x) { return d.indexOf(x) < 0; }).length; };
  var list = hrRows_().filter(function (h) { return h.state !== HR_WAIT; }).map(function (h) {
    return {
      name: h.name, store: h.store, state: h.state, start: h.start, end: h.end, birth: birthLabel_(h.rrn),
      phone: h.phone, phone2: h.phone2, filled: !hrMissing_(h).length, missing: h.state === '퇴사' ? [] : hrMissing_(h), leaving: h.state !== '퇴사' && !!parseDate_(h.end),
      moveDue: plan.move[h.name] || null,
      away: plan.away[h.name] && plan.away[h.name].to >= today ? { from: plan.away[h.name].from, to: plan.away[h.name].to, on: today >= plan.away[h.name].from } : null,
      docsLeft: h.state === '근무' ? left(docsIn, h.docs) : 0,
      offLeft: parseDate_(h.end) && (h.state !== '퇴사' || daysBetween_(parseDate_(h.end), today) <= 62) ? left(docsOut, h.offb) : 0,
    };
  });
  list.sort(function (a, b) {
    var x = (a.state === '퇴사') - (b.state === '퇴사');
    if (x) return x;
    var oa = order[a.store] == null ? 999 : order[a.store], ob = order[b.store] == null ? 999 : order[b.store];
    return oa - ob;
  });
  return { list: list, stores: stores.map(function (st) { return st.name; }), date: nowKst_().date };
}

function adminHrGet(pin, name) {
  adminAuth_(pin);
  return hrCard_(hrNeedRow_(name));
}

function hrCard_(h) {
  return {
    name: h.name, store: h.store, state: h.state, start: h.start, first: h.first, moves: h.moves, end: h.end,
    rrn: h.rrn, hasRrn: !!h.enc, birth: birthLabel_(h.rrn), phone: h.phone, phone2: h.phone2, addr: h.addr, bank: h.bank,
    account: h.account, holder: h.holder, emergency: h.emergency, memo: h.memo, reg: h.reg,
    leaving: h.state !== '퇴사' && !!parseDate_(h.end), // 퇴사 예정(마지막 근무일이 적혀 있고 아직 근무 중)
    reason: h.state === '퇴사' || parseDate_(h.end) ? h.reason : '', // 퇴사 사유(퇴사 예정·퇴사한 사람만)
    missing: h.state === '퇴사' ? [] : hrMissing_(h), // 빈 인사 정보 칸(다 채워야 출근이 찍혀요)
    moveDue: hrPlan_().move[h.name] || null, // 예약해 둔 지점 이동 {store, date}
    away: (function () { var a = hrPlan_().away[h.name], t = nowKst_().date; return a && a.to >= t ? { from: a.from, to: a.to, why: a.why || '', on: t >= a.from } : null; })(), // 휴직(끝난 건 이동 기록에만)
    docs: { items: checkItems_(settings_().docsIn), done: checkItems_(h.docs) },
    offb: { items: checkItems_(settings_().docsOut), done: checkItems_(h.offb) },
    lastMove: (function () { var x = String(h.moves || '').split(' · ').pop() || ''; return /^\d{4}-\d{2}-\d{2} .+→.+$/.test(x) && x.split('→').pop() === h.store ? x : ''; })(), // 취소할 수 있는 마지막 이동
    probEnd: parseDate_(h.probEnd) || '', contractEnd: parseDate_(h.contractEnd) || '', // 수습 끝·계약 끝
    cash: h.bank === CASH, cashUntil: h.bank === CASH ? parseDate_(h.cashUntil) || '' : '', // 계좌 없음: 현금으로 받아요(언제까지)
    contractNote: contractNote_(h),
  };
}

function contractNote_(h) {
  var st = parseDate_(h.start), ce = parseDate_(h.contractEnd);
  if (!st || !ce || ce <= addDays_(probEndOf_(st, 24), 1)) return '';
  return '입사일(' + st + ')부터 2년이 넘는 기간제 계약이에요. 상시 5명 이상 사업장은 기간제로 2년을 넘게 쓰면 기간을 정하지 않은 근로자(정규직)로 봐요(기간제법 4조, 예외 있음). 노무사 확인을 권해요.';
}

function probEndOf_(start, n) {
  var y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7)) - 1 + n, d = Number(start.slice(8, 10));
  y += Math.floor(m / 12);
  m = ((m % 12) + 12) % 12;
  var ym = y + '-' + pad2_(m + 1), last = daysIn_(ym);
  return d > last ? ym + '-' + pad2_(last) : addDays_(ym + '-' + pad2_(d), -1);
}

function hrDueList_(date, within) {
  var out = [];
  var people = {};
  staff_().forEach(function (p) { if (p.active) people[p.name] = p; });
  hrRows_().forEach(function (h) {
    var p = people[h.name];
    if (!p || h.state === '퇴사' || h.state === HR_WAIT || hrFind_(h.name) !== h) return;
    var last = parseDate_(h.end);
    [['수습', h.probEnd, '수습 끝'], ['계약', h.contractEnd, '계약 끝'], ['현금', h.bank === CASH ? h.cashUntil : '', '현금 지급 기한']].forEach(function (x) {
      var end = parseDate_(x[1]);
      if (!end || (last && last <= end)) return;
      var left = daysBetween_(date, end);
      if ((left >= 0 || x[0] === '현금') && left <= within) out.push({ name: h.name, store: p.store, kind: x[0], label: x[2], end: end, left: left });
    });
  });
  return out.sort(function (a, b) { return a.left - b.left || (a.name < b.name ? -1 : 1); });
}

function hrNeedRow_(name) {
  name = String(name == null ? '' : name).trim();
  var h = hrFind_(name);
  if (!h) throw new Error('[인사] 탭에 ' + name + ' 님이 없어요. 새로고침 해주세요.');
  return h;
}

function adminHrRrn(pin, name) {
  var set = adminAuth_(pin);
  var h = hrNeedRow_(name);
  if (!h.enc) throw new Error('아직 주민번호를 받지 않았어요.');
  var d = rrnDecrypt_(h.enc);
  logSuspect_('(사장님 화면)', '주민번호 전체 보기', h.name); // 누가 언제 봤는지 남겨요(번호는 안 적어요)
  var shown = String(h.rrn || '').trim();
  if (/^\d{6}-?[1-8]/.test(shown) && shown.replace('-', '').slice(0, 7) !== d.slice(0, 7)) {
    throw new Error('[인사] 탭 줄이 섞인 것 같아요(보이는 번호와 보관된 번호가 달라요). 번호를 보여주지 않을게요. ' +
      '구글 시트 메뉴 파일 → 버전 기록에서 섞이기 전으로 되돌려 주세요. 정렬은 머리글의 필터 단추로만 해주세요.');
  }
  if (!shown) hrWrite_(h.row, { rrn: rrnMask_(d) }); // 가린 번호 칸이 지워졌으면 다시 채워요
  rrnSeen_(set, h.name); // 사장님께도 소리 없이 알려요(이름·시각만)
  return { rrn: d.slice(0, 6) + '-' + d.slice(6) };
}

function adminHrSave(pin, name, f) {
  adminAuth_(pin);
  f = f || {};
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var h = hrNeedRow_(name);
    var t = function (k, max) { return String(f[k] == null ? '' : f[k]).replace(/[ \t]+/g, ' ').trim().slice(0, max); };
    var rec = {
      addr: t('addr', 120), bank: t('bank', 20), account: String(f.account == null ? '' : f.account).replace(/[^\d-]/g, '').slice(0, 30),
      holder: t('holder', 20), emergency: t('emergency', 60), memo: String(f.memo == null ? '' : f.memo).trim().slice(0, 500),
    };
    var phone = t('phone', 20);
    if (phone && !phoneOf_(phone)) throw new Error('휴대폰 번호를 확인해주세요. (010-0000-0000)');
    rec.phone = phoneOf_(phone);
    if (f.phone2 !== undefined) rec.phone2 = phones2_(f.phone2, rec.phone);
    var start = t('start', 20);
    if (start && !parseDate_(start)) throw new Error('입사일을 확인해주세요.');
    rec.start = parseDate_(start);
    if (f.cash === true) {
      var cu = parseDate_(t('cashUntil', 20));
      if (!cu) throw new Error('현금으로 받을 기한(계좌를 만들어 알려줄 날)을 넣어주세요.');
      rec.bank = CASH; rec.account = ''; rec.holder = ''; rec.cashUntil = cu;
    } else if (f.cash === false) {
      if (rec.bank === CASH) rec.bank = '';
      rec.cashUntil = '';
    }
    [['probEnd', '수습 끝'], ['contractEnd', '계약 끝']].forEach(function (x) {
      if (f[x[0]] === undefined) return;
      var v = t(x[0], 20);
      if (v && !parseDate_(v)) throw new Error(x[1] + ' 날짜를 확인해주세요. (예: 2027-02-15)');
      rec[x[0]] = parseDate_(v) || '';
    });
    var rrn = t('rrn', 20);
    if (rrn && rrn !== h.rrn) {
      var d = rrnParse_(rrn);
      if (!d) throw new Error('주민등록번호를 확인해주세요. (13자리)');
      rec.rrn = rrnMask_(d);
      rec.enc = rrnEncrypt_(d);
    }
    var now = nowKst_();
    if (f.docs !== undefined) rec.docs = checkItems_([].concat(f.docs || []).join(',')).join(', ');
    if (f.offb !== undefined) rec.offb = checkItems_([].concat(f.offb || []).join(',')).join(', ');
    rec.reg = addMove_(h.reg, now.date + ' 사장님 고침').slice(-200);
    hrWrite_(h.row, rec);
  } finally {
    lock.releaseLock();
  }
  return hrCard_(hrNeedRow_(name));
}

function adminMove(pin, name, store, date) {
  var set = adminAuth_(pin);
  var now = nowKst_();
  store = String(store == null ? '' : store).trim();
  date = parseDate_(date) || now.date;
  var later = date > now.date;
  if (!storeOf_(store)) throw new Error('옮길 지점을 골라주세요.');
  if (later && daysBetween_(now.date, date) > 92) throw new Error('지점 이동 예약은 석 달 안의 날짜로 해주세요.');
  var p, dropped = [];
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    p = findStaff_(String(name == null ? '' : name).trim());
    if (!p || !p.active) throw new Error('근무 중인 직원이 아니에요.');
    if (p.store === store) throw new Error('이미 ' + store + ' 소속이에요.');
    if (later) {
      var h = hrNeedRow_(p.name);
      if (parseDate_(h.end) && date > parseDate_(h.end)) throw new Error('마지막 근무일(' + h.end + ')보다 뒤예요.');
      hrPlanSave_(function (o) { o.move[p.name] = { store: store, date: date }; });
    } else {
      setStaffCell_(p.row, '매장', store);
      dropped = hrMoved_(p.name, p.store, store, date);
      if (hrPlan_().move[p.name]) hrPlanSave_(function (o) { delete o.move[p.name]; }); // 예약해 둔 이동은 지워요
    }
  } finally {
    lock.releaseLock();
  }
  var told = false;
  if (later) told = notifyStaff_(set, p, '지점 이동 예정', whenOf_(date) + '부터 ' + store + ' 지점으로 옮겨요. 그날부터 출근·퇴근은 ' + store + '에서 찍어주세요.');
  else if (date === now.date) told = notifyStaff_(set, p, '지점이 바뀌었어요', '오늘부터 ' + store + ' 지점 소속이에요. 출근·퇴근은 ' + store + '에서 찍어주세요.');
  if (!later) mgrMove_(set, 'now', p.name, p.store, store, date); // 예전·새 지점 점장에게(p.store는 옮기기 전 지점). 예약은 옮기는 날(planDue_)에
  var card = hrCard_(hrNeedRow_(name));
  card.note = later
    ? whenOf_(date) + '에 자동으로 ' + store + '(으)로 옮겨요.' + (told ? ' 본인에게 텔레그램으로 알렸어요.' : ' 본인이 텔레그램 알림을 안 켜서, 직접 알려주세요.')
    : store + '(으)로 옮겼어요. 휴무표 줄도 옮겼어요.' + (told ? ' 본인에게 알렸어요.' : '') +
      (dropped && dropped.length ? ' ' + dropped.join('·') + ' 점장 칸에서 뺐어요. 새 점장을 [매장] 탭에 적어주세요.' : '');
  return card;
}

function adminMoveCancel(pin, name) {
  var set = adminAuth_(pin);
  var h = hrNeedRow_(name);
  var m = hrPlan_().move[h.name];
  if (!m) throw new Error('예약해 둔 지점 이동이 없어요.');
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    hrPlanSave_(function (o) { delete o.move[h.name]; });
  } finally {
    lock.releaseLock();
  }
  notifyStaff_(set, findStaff_(h.name), '지점 이동 예정 취소', whenOf_(m.date) + ' ' + m.store + ' 이동이 취소됐어요. 지금 지점에서 그대로 근무해요.');
  var card = hrCard_(hrNeedRow_(name));
  card.note = '지점 이동 예약(' + whenOf_(m.date) + ' ' + m.store + ')을 취소했어요.';
  return card;
}


function hrPlan_() {
  return memo_('hrPlan', function () {
    var o = {};
    try { o = JSON.parse(PropertiesService.getScriptProperties().getProperty('hrPlan') || '{}') || {}; } catch (err) { o = {}; }
    return { move: o.move || {}, away: o.away || {} };
  });
}

function hrPlanSave_(fn) {
  var o = hrPlan_();
  fn(o);
  PropertiesService.getScriptProperties().setProperty('hrPlan', JSON.stringify(o));
  return o;
}

function planDue_(set, now) {
  var plan = hrPlan_(), n = 0;
  Object.keys(plan.away).forEach(function (name) {
    if (plan.away[name].to < now.date) hrPlanSave_(function (o) { delete o.away[name]; }); // 끝난 휴직(기록은 이동 기록에 남아 있어요)
  });
  if (now.min < 5 * 60) return 0; // 전날 밤 근무를 자정 넘어 끝내는 사람이 예전 매장에서 퇴근을 찍을 수 있게
  Object.keys(plan.move).forEach(function (name) {
    var m = plan.move[name];
    if (!m || m.date > now.date) return;
    try { // 한 사람에서 오류가 나도 나머지는 계속
      var p = findStaff_(name);
      if (p && p.active && p.store !== m.store && !storeOf_(m.store)) {
        var pk = 'dm:' + now.date + ':move:' + name, pp = PropertiesService.getScriptProperties();
        if (!pp.getProperty(pk)) {
          pp.setProperty(pk, '1');
          notify_(set, '지점 이동 예약을 못 했어요', name + ': ' + whenOf_(m.date) + ' ' + m.store + '(으)로 옮기기로 예약했는데, [매장] 탭에 ' + m.store + ' 지점이 없어요. 지점 이름을 바꿨다면 인사 카드에서 다시 예약해 주세요.');
        }
        return;
      }
      if (p && p.active && p.store !== m.store && storeOf_(m.store)) {
        setStaffCell_(p.row, '매장', m.store);
        var dropped = hrMoved_(p.name, p.store, m.store, m.date);
        n++;
        notify_(set, '지점 이동', p.name + ': ' + (p.store || '?') + ' → ' + m.store + ' (예약해 둔 이동)' +
          (dropped.length ? '\n' + dropped.join('·') + ' 점장 칸에서 뺐어요. 새 점장을 [매장] 탭에 적어주세요.' : ''), { silent: true });
        notifyStaff_(set, p, '오늘부터 ' + m.store + ' 지점이에요', '출근·퇴근은 ' + m.store + '에서 찍어주세요.');
        mgrMove_(set, 'now', p.name, p.store, m.store, m.date); // 예전·새 지점 점장에게
      }
      hrPlanSave_(function (o) { delete o.move[name]; });
    } catch (err) {
      stepFail_('지점 이동 예약(' + name + ')', err);
    }
  });
  return n;
}


function awayOn_(name, date) {
  var a = hrPlan_().away[name];
  return !!a && date >= a.from && date <= a.to;
}

function adminAway(pin, name, from, to, why) {
  adminAuth_(pin);
  var now = nowKst_();
  from = parseDate_(from);
  to = parseDate_(to);
  why = clean_(why, 40).replace(/[·()]/g, ' ').trim();
  if (!from || !to) throw new Error('휴직 첫날과 마지막 날을 골라주세요.');
  if (to < from) throw new Error('휴직 마지막 날이 첫날보다 앞이에요.');
  if (daysBetween_(from, to) > 366) throw new Error('휴직은 한 번에 1년까지 넣을 수 있어요. 더 길면 끝날 때 다시 늘려주세요.');
  var filled = 0, note = '';
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var p = findStaff_(String(name == null ? '' : name).trim());
    if (!p || !p.active) throw new Error('근무 중인 직원이 아니에요.');
    var h = hrNeedRow_(p.name);
    if (parseDate_(h.start) && from < parseDate_(h.start)) throw new Error('휴직 첫날이 입사일(' + h.start + ')보다 앞이에요.');
    if (parseDate_(h.end) && to > parseDate_(h.end)) throw new Error('휴직 마지막 날이 마지막 근무일(' + h.end + ')보다 뒤예요.');
    var old = hrPlan_().away[p.name];
    var keep = old && old.from <= now.date; // 이미 시작한 휴직: 첫날은 그대로 두고 끝나는 날만 바꿔요(지난 '휴직' 칸은 그대로)
    if (keep && from !== old.from) throw new Error('이미 시작한 휴직(' + old.from + '부터)은 첫날을 바꿀 수 없어요. 끝나는 날만 바꾸거나, [휴직 끝내기]를 누른 뒤 새로 넣어주세요.');
    if (!keep && daysBetween_(from, now.date) > 92) throw new Error('석 달보다 더 지난 날부터는 넣을 수 없어요. 휴무표에 직접 적어주세요.');
    var c0 = keep ? addDays_(to < old.to ? to : old.to, 1) : from, c1 = keep ? (to > old.to ? to : old.to) : to;
    for (var cy = c0.slice(0, 7); c0 <= c1 && cy <= c1.slice(0, 7) && cy < now.ym; cy = nextYm_(cy)) needOpen_(cy);
    var parts = String(h.moves || '').split(' · ').filter(String);
    var line = from + ' ' + AWAY_MARK + '(~' + to + (why ? ', ' + why : '') + ')';
    var at = -1;
    if (old) parts.forEach(function (x, k) { if (String(x).indexOf(old.from + ' ' + AWAY_MARK + '(~') === 0) at = k; });
    if (keep) {
      if (to > old.to) filled = awayMarks_(p.name, addDays_(old.to, 1), to, true);
      else if (to < old.to) awayMarks_(p.name, addDays_(to, 1), old.to, false);
      note = to === old.to ? '휴직 사유를 고쳤어요.' : '휴직을 ' + whenOf_(to) + '까지로 ' + (to > old.to ? '늘렸어요.' : '줄였어요.');
    } else {
      if (old) awayMarks_(p.name, old.from, old.to, false); // 아직 시작 안 한 휴직은 통째로 바꿔요
      filled = awayMarks_(p.name, from, to, true);
      note = whenOf_(from) + '부터 ' + whenOf_(to) + '까지 휴직으로 넣었어요. 그동안은 미출근 알림과 \'결근?\'이 없어요.';
    }
    if (at >= 0) parts[at] = line; else parts.push(line);
    hrPlanSave_(function (o) { o.away[p.name] = { from: from, to: to, why: why }; });
    hrWrite_(h.row, { moves: parts.join(' · ') });
  } finally {
    lock.releaseLock();
  }
  var card = hrCard_(hrNeedRow_(name));
  card.note = note + (filled ? ' 휴무표 ' + filled + '칸에 \'' + AWAY_MARK + '\'을 적었어요.' : '') + ' 일찍 돌아오면 [휴직 끝내기]를 눌러주세요.' +
    ' 휴직이 낀 달은 만근이 아니라서 다음 달 월차가 0개로 계산돼요. 주려면 [월별] → 월차 현황에서 다음 달 \'받음\'을 1개로 바꿔 주세요.' +
    ' 출산휴가·육아휴직·산재로 쉬는 거면 법에서 출근한 것으로 보니 꼭 1개로 바꿔 주세요.';
  return card;
}

function awayLine_(text) { return /^\d{4}-\d{2}-\d{2} 휴직\(~/.test(String(text || '')); }

function adminAwayEnd(pin, name, date) {
  adminAuth_(pin);
  var now = nowKst_();
  date = parseDate_(date) || addDays_(now.date, -1);
  var note = '';
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var h = hrNeedRow_(name);
    var a = hrPlan_().away[h.name];
    if (!a) throw new Error('넣어 둔 휴직이 없어요.');
    if (date >= a.to) throw new Error('휴직은 이미 ' + whenOf_(a.to) + '까지예요. 더 늘리려면 기간을 다시 넣어주세요.');
    for (var cy = (date < a.from ? a.from : addDays_(date, 1)).slice(0, 7); cy <= a.to.slice(0, 7) && cy < now.ym; cy = nextYm_(cy)) needOpen_(cy);
    var parts = String(h.moves || '').split(' · ').filter(String);
    if (date < a.from) {
      awayMarks_(h.name, a.from, a.to, false);
      hrPlanSave_(function (o) { delete o.away[h.name]; });
      if (awayLine_(parts[parts.length - 1])) parts.pop(); else parts.push(now.date + ' ' + AWAY_MARK + ' 취소');
      note = '휴직을 취소했어요. 휴무표의 \'' + AWAY_MARK + '\' 표시도 지웠어요.';
    } else {
      awayMarks_(h.name, addDays_(date, 1), a.to, false);
      hrPlanSave_(function (o) { if (date < now.date) delete o.away[h.name]; else o.away[h.name].to = date; }); // 이미 끝난 기간이면 예약에서 지워요
      parts.push(addDays_(date, 1) + ' 복직');
      note = '휴직을 ' + whenOf_(date) + '까지로 줄였어요. ' + whenOf_(addDays_(date, 1)) + '부터 다시 근무예요.';
    }
    hrWrite_(h.row, { moves: parts.join(' · ') });
  } finally {
    lock.releaseLock();
  }
  var card = hrCard_(hrNeedRow_(name));
  card.note = note;
  return card;
}

function awayMarks_(name, from, to, on, only) {
  var n = 0;
  if (only && only > from) from = only;
  for (var ym = from.slice(0, 7); ym <= to.slice(0, 7); ym = nextYm_(ym)) {
    if (!monthSheet_(ym)) continue;
    var g = monthGrid_(ym);
    var r = g && g.rows[name];
    if (!r) continue;
    var d0 = ym === from.slice(0, 7) ? Number(from.slice(8)) : 1;
    var d1 = ym === to.slice(0, 7) ? Number(to.slice(8)) : daysIn_(ym);
    if (d1 < d0) continue;
    var row = [], hit = 0;
    for (var d = d0; d <= d1; d++) {
      var idx = g.cols.day1 + d - 1;
      var cur = String(r.vals[idx] || '').trim();
      var nv = on ? (!cur || cur === '결근?' ? AWAY_MARK : cur) : (cur === AWAY_MARK ? '' : cur);
      if (nv !== cur) hit++;
      row.push(nv);
    }
    if (!hit) continue;
    if (String(g.sh.getRange(r.row, g.cols.name + 1).getDisplayValue()).trim() !== name) { // 읽은 뒤에 줄이 바뀌었으면 다시 읽어요
      delete GRID_[ym];
      ym = prevYm_(ym);
      continue;
    }
    g.sh.getRange(r.row, g.cols.day1 + d0, 1, row.length).setNumberFormat('@').setValues([row]);
    for (var k = 0; k < row.length; k++) r.vals[g.cols.day1 + d0 - 1 + k] = row[k];
    if (on && g.cols.full >= 0) {
      var fc = g.sh.getRange(r.row, g.cols.full + 1);
      if (fc.getFormulas()[0][0]) fc.setFormula(fullFormula_(ym, r.row, g.cols.day1));
    }
    n += hit;
  }
  return n;
}

function awayFill_(now) {
  var plan = hrPlan_(), n = 0;
  var until = nextYm_(now.ym) + '-' + pad2_(daysIn_(nextYm_(now.ym)));
  Object.keys(plan.away).forEach(function (name) {
    var a = plan.away[name];
    if (a.to < now.date || a.from > until) return;
    try { n += awayMarks_(name, a.from, a.to < until ? a.to : until, true, now.date); } catch (err) { console.error(err); }
  });
  return n;
}

function checkItems_(text) {
  var out = [];
  String(text == null ? '' : text).split(/\s*[,，]\s*/).forEach(function (x) {
    x = x.replace(/\s+/g, ' ').trim().slice(0, 24);
    if (x && out.indexOf(x) < 0 && out.length < 12) out.push(x);
  });
  return out;
}

function adminMoveUndo(pin, name) {
  adminAuth_(pin);
  var note = '';
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var h = hrNeedRow_(name);
    var p = findStaff_(h.name);
    if (!p || !p.active) throw new Error('근무 중인 직원이 아니에요.');
    var parts = String(h.moves || '').split(' · ').filter(String);
    var last = parts[parts.length - 1] || '';
    var m = /^(\d{4}-\d{2}-\d{2}) (.+)→(.+)$/.exec(last);
    if (!m || m[3] !== p.store) throw new Error('되돌릴 지점 이동 기록이 없어요. (이동 기록의 마지막 줄이 지금 지점으로 온 이동일 때만 취소할 수 있어요)');
    if (!storeOf_(m[2])) throw new Error(m[2] + ' 지점이 [매장] 탭에 없어서 되돌릴 수 없어요.');
    setStaffCell_(p.row, '매장', m[2]);
    hrWrite_(h.row, { store: m[2], moves: parts.slice(0, -1).join(' · ') });
    var now = nowKst_();
    [now.ym, nextYm_(now.ym)].forEach(function (ym) { moveMonthRow_(ym, p.name, m[2], ''); });
    note = last + ' 이동을 취소했어요. 다시 ' + m[2] + ' 소속이에요.' + (storeOf_(m[2]).managers.indexOf(p.name) < 0 ? '' : '');
  } finally {
    lock.releaseLock();
  }
  mgrMove_(settings_(), 'undo', p.name, m[3], m[2], ''); // 여기까지 오면 되돌린 거예요: 두 지점 점장에게(옮겼다고 알렸던 것 바로잡기)
  var card = hrCard_(hrNeedRow_(name));
  card.note = note;
  return card;
}

function adminRetire(pin, name, date, reason) {
  adminAuth_(pin);
  var now = nowKst_();
  var explicit = !!parseDate_(date); // 이미 퇴사한 사람은 날짜를 골랐을 때만 마지막 근무일을 고쳐요
  date = parseDate_(date) || addDays_(now.date, -1);
  var why = retireWhy_(reason); // '자진 퇴사' 또는 '기타 (가족 사정)' 모양으로. 기타인데 자세히가 없으면 여기서 막아요
  name = String(name == null ? '' : name).trim();
  var note = [];
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var p = findStaff_(name);
    var h = hrFind_(name);
    if (!p && !(h && h.state === '퇴사')) throw new Error('직원을 찾을 수 없어요.');
    if (p && p.active && h && h.state === '퇴사') throw new Error('근무 중인 ' + name + ' 님과 같은 이름의 퇴사 기록이에요. 같은 사람이면 [인사] 상태를 근무로, 다른 사람이면 [직원] 이름에 구분(예: ' + name + 'B)을 붙인 뒤 해주세요.');
    var had = h && (h.state === '퇴사' || parseDate_(h.end)) ? h.reason : ''; // 지금 적힌 퇴사 사유(퇴사 예정·퇴사한 사람만)
    if (why && why !== '기타' && why === whyKind_(had)) why = had; // 같은 분류를 다시 고르면 적어 둔 자세한 내용(본인 신청 날짜 등)은 그대로
    var only = !!why && (!p || !p.active) && !!h && h.state === '퇴사' && (!explicit || parseDate_(h.end) === date);
    if (!only) needOpen_(date);
    var start = h ? parseDate_(h.start) : '';
    if (start && date < start && !only) throw new Error('마지막 근무일이 입사일(' + start + ')보다 앞이에요.');
    if (p && p.active && !why) why = had; // 퇴사 예정 날짜만 바꿀 때는 적어 둔 사유 그대로
    if (p && p.active && !why) throw new Error('퇴사 사유를 골라주세요. (자진 퇴사 · 계약 만료 · 권고사직 · 해고 · 기타)');
    if (only) {
      if (why === had) throw new Error('이미 퇴사 사유가 ' + why + '(으)로 적혀 있어요.');
      hrWrite_(h.row, { reason: why });
      note.push('퇴사 사유를 ' + why + '(으)로 적었어요.');
    } else if (!p || !p.active) {
      if (!explicit || !h || h.state !== '퇴사') throw new Error('이미 퇴사 처리된 직원이에요. 마지막 근무일을 고치려면 날짜를 골라주세요.');
      if (date >= now.date) throw new Error('이미 퇴사한 직원은 어제까지의 날짜로만 고칠 수 있어요.');
      var oldEnd = parseDate_(h.end);
      if (oldEnd === date) throw new Error('이미 ' + whenOf_(date) + '로 적혀 있어요.');
      var oldNext = oldEnd ? addDays_(oldEnd, 1) : '';
      var dropOld = !!oldNext && !!monthSheet_(oldNext.slice(0, 7)) && dayMark_(name, oldNext) === '퇴사';
      if (dropOld) needOpen_(oldNext);
      hrWrite_(h.row, why ? { end: date, reason: why } : { end: date });
      if (dropOld) setMark_(oldNext, name, function (old) { return old === '퇴사' ? '' : old; });
      for (var fm = (oldEnd && oldEnd < date ? oldEnd : date).slice(0, 7); fm <= date.slice(0, 7); fm = nextYm_(fm)) {
        if (monthSheet_(fm) && !isClosed_(fm)) ensureMonth_(fm, false, name);
      }
      note = ['마지막 근무일을 ' + whenOf_(date) + '(으)로 적었어요.' + (why && why !== had ? ' 퇴사 사유는 ' + why + '(이)에요.' : '')].concat(retireCleanup_(name, date));
    } else {
      note = retirePlan_(p, h, date, why); // 오늘이나 앞날이면 퇴사 예정, 지난 날이면 바로 퇴사 처리
    }
  } finally {
    lock.releaseLock();
  }
  if (p && p.active) mgrRetire_(settings_(), date >= now.date ? 'plan' : 'done', p.name, p.store, date); // 그 지점 점장에게(이미 퇴사한 사람의 날짜 고치기는 빼요)
  var card = hrCard_(hrNeedRow_(name));
  card.note = note.join(' ');
  return card;
}

function adminUnretire(pin, name) {
  adminAuth_(pin);
  var now = nowKst_();
  var msg = '';
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var h = hrNeedRow_(name);
    var p = findStaff_(h.name);
    var endWas = parseDate_(h.end); // 점장 알림에 쓸 퇴사(예정)일. hrWrite_가 h도 같이 고쳐서 지우기 전에 읽어 둬요
    if (p && p.active) {
      if (!h.end) throw new Error('퇴사 예정이 없어요.');
      hrWrite_(h.row, { end: '' });
      msg = '퇴사 예정을 취소했어요.';
    } else {
      if (!p) throw new Error('[직원] 탭에 ' + h.name + ' 님 줄이 없어요. 다시 다니게 되면 입사 등록으로 받아주세요.');
      staff_().forEach(function (x) {
        if (x.active && x.name !== p.name && (p.deviceIds || []).some(function (d) { return hasDev_(x, d); })) setStaffCell_(p.row, '등록폰', ''); // 그 폰을 다른 직원이 쓰고 있으면 비워요
      });
      setStaffCell_(p.row, '재직', '');
      var endDay = parseDate_(h.end); // 아래에서 퇴사일 칸을 지우기 전에 읽어 둬요
      hrWrite_(h.row, { state: '근무', end: '', moves: addMove_(h.moves, now.date + ' 퇴사 취소' + (h.end ? '(' + h.end + ')' : '')) });
      ensureMonth_(now.ym);
      if (monthSheet_(nextYm_(now.ym))) ensureMonth_(nextYm_(now.ym));
      if (endDay) setMark_(addDays_(endDay, 1), h.name, function (old) { return old === '퇴사' ? '' : old; });
      msg = '퇴사를 취소했어요. 다시 앱 명단에 나와요. 퇴사 처리 때 취소된 요청, 다음 달에 골라 둔 휴무, 점장 칸은 되돌아오지 않으니 필요하면 다시 넣어주세요.';
    }
  } finally {
    lock.releaseLock();
  }
  mgrRetire_(settings_(), p.active ? 'cancel' : 'back', p.name, p.store, endWas); // 퇴사 소식을 들은 점장에게 바로잡기
  var card = hrCard_(hrNeedRow_(name));
  card.note = msg;
  return card;
}

function retire_(p, date, why, skipId) {
  setStaffCell_(p.row, '재직', '퇴사');
  var h = hrFind_(p.name);
  var rec = { state: '퇴사', end: date };
  if (why) rec.reason = why; // 퇴사 사유(자동 퇴사 처리는 퇴사 예정 때 적어 둔 사유 그대로)
  if (h) hrWrite_(h.row, rec);
  else { rec.name = p.name; rec.store = p.store; rec.first = p.store; hrWrite_(0, rec); }
  var note = ['퇴사 처리했어요(마지막 근무일 ' + whenOf_(date) + ').'];
  try {
    note = note.concat(retireCleanup_(p.name, date, skipId));
  } catch (err) {
    console.error(err);
    note.push('뒷정리(다음 달 휴무표 줄·남은 요청·점장 칸)를 다 못 했어요: ' + err.message + ' 직접 확인해 주세요.');
  }
  return note;
}

function retireCleanup_(name, date, skipId) {
  var out = [], now = nowKst_(), ym = date.slice(0, 7);
  var next = addDays_(date, 1);
  var pl = hrPlan_();
  if (pl.away[name]) awayMarks_(name, next > pl.away[name].from ? next : pl.away[name].from, pl.away[name].to, false); // 마지막 근무일 뒤의 '휴직' 표시
  if (pl.move[name] || pl.away[name]) hrPlanSave_(function (o) { delete o.move[name]; delete o.away[name]; });
  var shut = isClosed_(ym);
  if (shut) out.push(Number(ym.slice(5)) + '월은 마감한 달이라 휴무표는 그대로 뒀어요.');
  for (var dd = next; !shut && dd <= now.date && dd.slice(0, 7) === ym; dd = addDays_(dd, 1)) {
    if (dayMark_(name, dd) === '결근?') setMark_(dd, name, function () { return ''; });
  }
  if (!shut && next.slice(0, 7) === ym) {
    var g0 = monthGrid_(ym);
    if (g0 && g0.rows[name]) setMark_(next, name, function (old) { return old || '퇴사'; });
  }
  var removed = [], kept = [];
  book_().getSheets().forEach(function (sh) {
    var nm = sh.getName();
    var m = tabYm_(nm);
    if (!m) return;
    if (!m || m <= ym || isClosed_(m)) return;
    try { // 손으로 만든 빈 탭 같은 이상한 탭 하나 때문에 정리가 통째로 멈추지 않게
      var g = monthGrid_(m, true);
      var r = g && g.rows[name];
      if (!r) return;
      var used = false;
      for (var d = 1; d <= daysIn_(m); d++) {
        var cell = String(r.vals[g.cols.day1 + d - 1] || '').trim();
        if (m + '-' + pad2_(d) <= now.date && cell && cell !== '결근?' && cell !== '퇴사') used = true; // 앱이 적은 '결근?'은 기록으로 안 쳐요
      }
      if (used) { kept.push(Number(m.slice(5)) + '월'); return; }
      sh.deleteRow(r.row);
      delete GRID_[m];
      paintMonth_(sh, m, monthGrid_(m, true).cols);
      removed.push(Number(m.slice(5)) + '월');
    } catch (err) {
      console.error(err);
    }
  });
  if (removed.length) out.push(removed.join('·') + ' 휴무표에서 줄을 뺐어요.');
  if (kept.length) out.push(kept.join('·') + ' 휴무표에는 이미 기록이 있어서 줄을 그대로 뒀어요.');
  var sh2 = reqSheet_(), canceled = 0, reopened = 0, stay = 0, late = [], stamp = now.date + ' ' + now.time;
  readReqsNow_().forEach(function (r) {
    if (r.state === '승인' && r.kind === '대타' && r.taker === name && r.date > date && r.date >= now.date) late.push(whenOf_(r.date) + ' ' + r.name);
    if (r.state !== '대기' && r.state !== '수락') return;
    if (r.name !== name && r.taker !== name) return;
    if (skipId && r.id === skipId) return; // 지금 승인하는 퇴사 신청(승인으로 끝나요)
    var upto = moveFrom_(r) > r.date ? moveFrom_(r) : r.date;
    if (upto && upto <= date && r.kind !== '퇴사' && !(r.kind === '대타' && !r.taker)) { stay++; return; }
    if (r.name === name) {
      r.state = '취소';
      r.done = stamp + ' 퇴사';
      putReq_(sh2, r.row, r);
      canceled++;
    } else if (r.taker === name) {
      r.state = '대기';
      r.taker = '';
      putReq_(sh2, r.row, r);
      reopened++;
    }
  });
  if (canceled) out.push('기다리던 요청 ' + canceled + '건을 취소했어요.');
  if (reopened) out.push('대타를 해 주기로 한 ' + reopened + '건은 다시 구하는 중으로 돌렸어요.');
  if (stay) out.push('마지막 근무일까지의 요청 ' + stay + '건은 그대로 뒀어요. 요청 카드에서 승인·거절해 주세요.');
  if (late.length) out.push(name + ' 님이 마지막 근무일 뒤에 맡기로 한 대타(' + late.join(', ') + ' 님 대신)가 승인돼 있어요. 그날 근무를 [근무표]에서 다시 정해 주세요.');
  var dropped = dropManager_(name);
  if (dropped.length) out.push(dropped.join('·') + ' 점장 칸에서 뺐어요. 새 점장을 [매장] 탭에 적어주세요.');
  return out;
}

function dropManager_(name, only) {
  if (!stores_().some(function (st) { return st.managers.indexOf(name) >= 0 && (!only || st.name === only); })) return [];
  var sh = book_().getSheetByName(SHEETS.store);
  if (!sh || sh.getLastRow() < 2) return [];
  var head = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  var c = head.indexOf('점장');
  if (c < 0) return [];
  var out = [];
  stores_().forEach(function (st) {
    if (st.managers.indexOf(name) < 0 || (only && st.name !== only)) return;
    sh.getRange(st.row, c + 1).setNumberFormat('@').setValue(st.managers.filter(function (n) { return n !== name; }).join(', '));
    out.push(st.name);
  });
  if (out.length) forget_('stores');
  return out;
}

function retireDue_(set, now) {
  if (!book_().getSheetByName(SHEETS.hr)) return 0;
  if (now.min < 5 * 60) return 0; // 마지막 근무일에 자정을 넘겨 퇴근하는 사람이 찍을 수 있게, 새벽 5시 뒤에 해요
  var dates = hrDates_(), n = 0;
  staff_().forEach(function (p) {
    var d = dates[p.name];
    if (!p.active || !d || !d.end || d.end >= now.date || p.name === TEST_NAME) return;
    if (d.state === '퇴사') return; // [인사]는 이미 퇴사인데 [직원]에서 근무 중: 다시 온 사람이거나 이름만 같은 새 사람이에요(사장님 화면에 알려요)
    try { // 한 사람에서 오류가 나도 나머지 사람·10분 검사는 계속 돼요
      var note = retire_(p, d.end);
      n++;
      notify_(set, '퇴사 처리', p.name + (p.store ? ' (' + p.store + ')' : '') + '\n' + note.join('\n'), { silent: true });
      mgrRetire_(set, 'done', p.name, p.store, d.end); // 그 지점 점장에게
    } catch (err) {
      stepFail_('퇴사 처리(' + p.name + ')', err);
    }
  });
  return n;
}


var RETIRE_WHY = ['자진 퇴사', '계약 만료', '권고사직', '해고', '기타'];

function retireWhy_(v) {
  var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (!s) return '';
  var kind = '', rest = s;
  RETIRE_WHY.forEach(function (k) {
    var m = kind ? null : new RegExp('^' + k.replace(/\s/g, '').split('').join('\\s*') + '(?=$|[\\s:：(（\\-·,])').exec(s);
    if (m) { kind = k; rest = s.slice(m[0].length); }
  });
  rest = rest.replace(/^[\s:：\-·,]+/, '').replace(/^[(（]\s*([\s\S]*?)\s*[)）]$/, '$1').trim().slice(0, 40);
  kind = kind || '기타';
  if (kind === '기타' && !rest) throw new Error('기타를 고르면 퇴사 사유를 짧게 적어주세요. (예: 가족 사정으로 이사)');
  return rest ? kind + ' (' + rest + ')' : kind;
}

function whyKind_(t) {
  t = String(t == null ? '' : t).trim();
  if (!t) return '';
  for (var i = 0; i < RETIRE_WHY.length; i++) if (t === RETIRE_WHY[i] || t.indexOf(RETIRE_WHY[i] + ' (') === 0) return RETIRE_WHY[i];
  return '기타';
}

function retirePlan_(p, h, date, why, skipId) {
  if (date < nowKst_().date) return retire_(p, date, why, skipId);
  if (h) hrWrite_(h.row, { end: date, reason: why });
  else hrWrite_(0, { name: p.name, store: p.store, state: '근무', end: date, first: p.store, reason: why });
  var out = [whenOf_(date) + '까지 근무하고 다음 날 자동으로 퇴사 처리돼요.'];
  var sw = swapsAfter_(p.name, date);
  if (sw.length) out.push('그 뒤에 맡기로 한 대타가 있어요(' + sw.join(', ') + ' 님 대신). 다시 정해 주세요.');
  return out;
}

function quitAsk_(p, date, reason, all, now) {
  var far = daysBetween_(now.date, date);
  if (far < 0 || far > 60) throw new Error('마지막 근무일은 오늘부터 60일 안의 날짜로 골라주세요.');
  if (!reason) throw new Error('그만두는 이유를 적어주세요. (예: 학업, 이사, 개인 사정)');
  var hd = hrDates_()[p.name];
  if (hd && hd.state !== '퇴사' && hd.end) throw new Error('이미 퇴사 예정이에요(' + whenOf_(hd.end) + '까지 근무). 날짜를 바꾸려면 사장님께 말씀해 주세요.');
  all.forEach(function (r) {
    if (r.name === p.name && r.kind === '퇴사' && (r.state === '대기' || r.state === '수락')) {
      throw new Error('퇴사 신청을 이미 보냈어요(' + whenOf_(r.date) + '까지 근무). 날짜를 바꾸려면 보낸 신청을 취소하고 다시 보내주세요.');
    }
  });
  return '마지막 근무일';
}

function quitApply_(r) {
  var p = findStaff_(r.name);
  if (!p || !p.active) throw new Error(r.name + ' 님은 이미 퇴사 처리됐어요. 이 요청은 거절해 주세요.');
  var h = hrFind_(p.name);
  if (h && h.state === '퇴사') throw new Error('근무 중인 ' + p.name + ' 님과 같은 이름의 퇴사 기록이 있어요. 같은 사람인지 [인사] 탭에서 먼저 확인해 주세요.');
  var start = h ? parseDate_(h.start) : '';
  if (start && r.date < start) throw new Error('마지막 근무일이 입사일(' + start + ')보다 앞이에요. 이 요청은 거절해 주세요.');
  var asked = parseDate_(String(r.at || '').slice(0, 10)) || nowKst_().date;
  return retirePlan_(p, h, r.date, '자진 퇴사 (본인 신청 ' + mmdd_(asked) + ')', r.id); // 한 일을 글로 돌려줘요(사장님 화면에 보여요)
}

function quitNote_(r) {
  var hd = hrDates_()[r.name], out = [];
  if (hd && hd.state !== '퇴사' && hd.end) {
    out.push(hd.end === r.date ? '이미 같은 날(' + whenOf_(r.date) + ')로 퇴사 예정이에요. 승인하면 퇴사 사유만 자진 퇴사(본인 신청)로 바뀌어요.'
      : '이미 ' + whenOf_(hd.end) + '까지 근무하는 퇴사 예정이 있어요. 승인하면 ' + whenOf_(r.date) + '까지로 바뀌어요.');
  }
  var sw = swapsAfter_(r.name, r.date);
  if (sw.length) out.push('마지막 근무일 뒤에 맡기로 한 대타가 있어요(' + sw.join(', ') + ' 님 대신). 승인하면 그날 근무를 다시 정해 주세요.');
  return out.join(' ');
}

function quitTold_(set, r) {
  var p = findStaff_(r.name);
  mgrRetire_(set, r.date >= nowKst_().date ? 'plan' : 'done', r.name, p ? p.store : '', r.date);
}

function rrnBirth_(s) {
  var m = /^(\d{2})(\d{2})(\d{2})-?(\d)/.exec(String(s == null ? '' : s).trim());
  if (!m) return { birth: '', sex: '' };
  var g = Number(m[4]);
  var y = (g === 3 || g === 4 || g === 7 || g === 8 ? 2000 : g === 9 || g === 0 ? 1800 : 1900) + Number(m[1]);
  var date = y + '-' + m[2] + '-' + m[3];
  if (parseDate_(date) !== date) return { birth: '', sex: '' };
  return { birth: date, sex: g % 2 ? '남' : '여' };
}

var ROSTER_TAB = '근로자 명부';
var ROSTER_HEAD = ['성명', '성별', '생년월일', '주소', '이력', '종사 업무', '고용 연월일', '계약 기간', '그 밖의 고용 사항', '해고·퇴직 연월일', '해고·퇴직 사유'];
var ROSTER_NOTES = {
  '성별': '[인사] 주민번호(가린 번호)의 성별 숫자로 적어요',
  '생년월일': '[인사] 주민번호(가린 번호) 앞 6자리로 적어요',
  '이력': '입사일과 [인사] 이동 기록(지점 이동·휴직·다시 입사)',
  '종사 업무': '일하는 지점(퇴사자는 마지막 지점)',
  '고용 연월일': '[인사] 입사일',
  '계약 기간': '기간을 정한 계약이면 직접 적어요(예: 2026-03-02 ~ 2027-03-01). 인사 카드에 계약 끝을 적어 두면 저절로 채워져요. 명부를 다시 만들어도 이 칸은 남아요',
  '그 밖의 고용 사항': '[인사] 비고',
  '해고·퇴직 연월일': '[인사] 퇴사일(마지막 근무일). (예정)은 아직 근무 중이에요',
  '해고·퇴직 사유': '[인사] 퇴사 사유(사장님 화면 인사 카드에서 골라요)',
};

function adminRoster(pin) {
  adminAuth_(pin);
  var lock = LockService.getScriptLock();
  if (lock.tryLock(15000)) {
    try { syncHr_(); } finally { lock.releaseLock(); } // [직원] 탭에 직접 적은 새 직원도 들어가게
  }
  return roster_(nowKst_());
}

function roster_(now) {
  var ss = book_();
  var cut = (Number(now.date.slice(0, 4)) - 3) + now.date.slice(4); // 3년 전 오늘(근로자 명부 보관 기간)
  var order = {};
  stores_().forEach(function (st, i) { order[st.name] = i; });
  var on = [], gone = [];
  hrRows_().forEach(function (h, i) {
    if (h.state === HR_WAIT || hrExempt_(h.name)) return;
    if (h.state !== '퇴사') on.push({ h: h, i: i });
    else if (!parseDate_(h.end) || parseDate_(h.end) >= cut) gone.push({ h: h, i: i });
  });
  var rank = function (x) { return order[x.h.store] == null ? 999 : order[x.h.store]; };
  var endOf = function (x) { return parseDate_(x.h.end) || '0000'; }; // 퇴사일이 빈 사람은 맨 아래
  on = on.sort(function (a, b) { return rank(a) - rank(b) || a.i - b.i; }).map(function (x) { return x.h; });
  gone = gone.sort(function (a, b) { return endOf(a) < endOf(b) ? 1 : endOf(a) > endOf(b) ? -1 : a.i - b.i; }).map(function (x) { return x.h; });
  var sh = ss.getSheetByName(ROSTER_TAB), keep = {}, keepName = {};
  if (sh && sh.getLastRow() >= 2) {
    var old = sh.getRange(1, 1, sh.getLastRow(), Math.max(sh.getLastColumn(), 1)).getDisplayValues();
    for (var top = 0; top < Math.min(old.length, 5); top++) {
      var head = old[top].map(function (x) { return String(x).trim(); });
      var cN = head.indexOf('성명'), cS = head.indexOf('고용 연월일'), cT = head.indexOf('계약 기간'), cE = head.indexOf('해고·퇴직 연월일');
      if (cN < 0 || cT < 0) continue;
      old.slice(top + 1).forEach(function (r) {
        var t = String(r[cT]).trim();
        var nm = String(r[cN]).trim();
        if (t) { keep[nm + '|' + (cS < 0 ? '' : String(r[cS]).trim())] = t; (keepName[nm] = keepName[nm] || []).push({ t: t, end: cE < 0 ? '' : String(r[cE]).trim() }); }
      });
      break;
    }
  }
  if (sh) {
    if (sh.getFilter()) sh.getFilter().remove();
    sh.clear();
  } else {
    sh = ss.insertSheet(ROSTER_TAB);
  }
  var W = ROSTER_HEAD.length;
  var pad = function (r) { r = r.slice(); while (r.length < W) r.push(''); return r; };
  var cnt = {}, lostT = [];
  on.concat(gone).forEach(function (h) { cnt[h.name] = (cnt[h.name] || 0) + 1; });
  var rows = on.concat(gone).map(function (h) {
    var b = rrnBirth_(h.rrn), start = parseDate_(h.start) || h.start, end = parseDate_(h.end), left = h.state === '퇴사';
    var endCell = end ? end + (left ? '' : ' (예정)') : '';
    var one = cnt[h.name] === 1 && keepName[h.name] && keepName[h.name].length === 1 ? keepName[h.name][0] : null;
    var ct = keep[h.name + '|' + start] || (one && one.end === endCell ? one.t : ''); // 다시 입사했으면(퇴직 연월일이 달라요) 예전 계약 기간은 안 옮겨요
    if (!ct && parseDate_(h.contractEnd)) ct = (start ? start + ' ' : '') + '~ ' + parseDate_(h.contractEnd); // 인사 카드의 계약 끝
    if (!ct && keepName[h.name]) lostT.push(h.name);
    var hist = [];
    if (start) hist.push(start + ' 입사' + (h.first ? '(' + h.first + ')' : ''));
    else if (h.first) hist.push('첫 지점 ' + h.first);
    if (h.moves) hist.push(h.moves);
    return [h.name, b.sex, b.birth, h.addr, hist.join(' · '), h.store, start, ct, h.memo,
      endCell, left || end ? h.reason : ''];
  });
  var title = ROSTER_TAB + ' · ' + now.date + ' 기준 · 근무 ' + on.length + '명 · 퇴사 ' + gone.length + '명(퇴사일 3년 안) · 근로기준법 제41조, 퇴사 후 3년 보관(제42조)';
  var out = [pad([title]), ROSTER_HEAD.slice()].concat(rows);
  if (out.length > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), out.length - sh.getMaxRows());
  if (W > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), W - sh.getMaxColumns());
  sh.getRange(1, 1, out.length, W).setNumberFormat('@').setValues(out);
  sh.getRange(1, 1).setFontWeight('bold');
  sh.getRange(2, 1, 1, W).setFontWeight('bold').setBackground('#eef2f7')
    .setNotes([ROSTER_HEAD.map(function (x) { return ROSTER_NOTES[x] || ''; })]);
  sh.getRange(2, 1, rows.length + 1, W).createFilter();
  sh.setFrozenRows(2);
  sh.setFrozenColumns(1);
  [[4, 220], [5, 360], [9, 220], [11, 200]].forEach(function (x) { sh.setColumnWidth(x[0], x[1]); });
  var names = function (list) { return list.slice(0, 5).join(', ') + (list.length > 5 ? ' 외 ' + (list.length - 5) + '명' : ''); };
  var noWhy = gone.filter(function (h) { return !h.reason; }).map(function (h) { return h.name; });
  var noEnd = gone.filter(function (h) { return !parseDate_(h.end); }).map(function (h) { return h.name; });
  var noBirth = on.concat(gone).filter(function (h) { return !rrnBirth_(h.rrn).birth; }).map(function (h) { return h.name; });
  var warn = [];
  if (noWhy.length) warn.push('퇴사 사유가 빈 퇴사자 ' + noWhy.length + '명: ' + names(noWhy) + '. 인사 카드 [마지막 근무일·퇴사 사유 고치기]에서 넣어 주세요.');
  if (noEnd.length) warn.push('퇴사일이 빈 퇴사자 ' + noEnd.length + '명도 넣었어요(3년이 지났는지 몰라서): ' + names(noEnd) + '.');
  if (noBirth.length) warn.push('주민번호가 없어서 성별·생년월일이 빈 사람 ' + noBirth.length + '명: ' + names(noBirth) + '.');
  if (lostT.length) warn.push('적어 둔 계약 기간을 옮기지 못한 사람(같은 이름이 여러 줄): ' + names(lostT) + '. 명부 탭에 다시 적어 주세요.');
  return { name: ROSTER_TAB, url: ss.getUrl() + '#gid=' + sh.getSheetId(), people: rows.length, active: on.length, gone: gone.length, warn: warn };
}

function adminContact(pin, names) {
  var a = auth_(pin);
  var want = [].concat(names || []).map(function (n) { return String(n).trim(); }).filter(String);
  var list = [];
  var mgr = a.role !== 'admin', mineNames = {};
  if (mgr) staff_().forEach(function (p) { if (p.active && canSee_(a, p)) mineNames[p.name] = true; }); // 점장은 자기 매장 근무자만
  hrRows_().forEach(function (h) {
    if (want.length ? want.indexOf(h.name) < 0 : h.state !== '근무') return;
    if (mgr && (!mineNames[h.name] || h.state !== '근무')) return;
    if ((!h.phone && !h.phone2) || h.name === TEST_NAME) return;
    list.push({ name: h.name, birth: mgr ? '' : birth6_(h.rrn), store: h.store, phone: h.phone, phone2: h.phone2 }); // 점장에게는 생년월일을 안 줘요
  });
  if (!list.length) throw new Error(want.length ? '휴대폰 번호가 아직 없어요. 인사 정보를 먼저 받아주세요.' : '휴대폰 번호가 있는 직원이 없어요.');
  var url = '';
  try { url = ScriptApp.getService().getUrl() || ''; } catch (err) { /* 배포 전 */ }
  if (!url) throw new Error('웹 앱으로 배포한 뒤에 쓸 수 있어요.');
  var token = Utilities.getUuid();
  CacheService.getScriptCache().put('vcf:' + token, vcard_(list), 600);
  return {
    url: url + '?vcf=' + token, count: list.length,
    names: list.map(function (c) { return c.name + (c.birth ? ' ' + c.birth : ''); }),
  };
}

function contactOut_(token, dl) {
  var text = CacheService.getScriptCache().get('vcf:' + String(token || '').replace(/[^A-Za-z0-9-]/g, ''));
  if (!text) return ContentService.createTextOutput('연락처 링크가 만료됐어요(10분). 사장님 화면에서 다시 눌러주세요.');
  var out = ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.VCARD);
  return dl ? out.downloadAsFile('contact.vcf') : out;
}

function vcard_(list) {
  var esc = function (s) { return String(s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1'); };
  return list.map(function (c) {
    var fn = c.name + (c.birth ? ' ' + c.birth : '');
    var tels = c.phone ? ['TEL;TYPE=CELL:' + c.phone] : [];
    phones2List_(c.phone2).forEach(function (x) { tels.push('TEL;TYPE=' + (/업무|회사|사무|매장/.test(x.memo) ? 'WORK' : 'CELL') + ':' + x.num); });
    return ['BEGIN:VCARD', 'VERSION:3.0', 'N:;' + esc(fn) + ';;;', 'FN:' + esc(fn),
      c.store ? 'ORG:' + esc(c.store) : ''].concat(tels, ['END:VCARD']).filter(String).join('\r\n');
  }).join('\r\n') + '\r\n';
}


function hrCols_() {
  return memo_('hrCols', function () {
    var v = snap_(SHEETS.hr);
    var col = {};
    if (!v || !v.length) return col;
    v[0].forEach(function (h, i) {
      h = String(h).trim();
      if (h && col[h] == null) col[h] = i;
    });
    return col;
  });
}

function hrRows_() { return memo_('hr', readHr_); }
function forgetHr_() { forget_('hr'); forget_('hrDates'); }

function hrDates_() {
  return memo_('hrDates', function () {
    var map = {};
    if (!book_().getSheetByName(SHEETS.hr)) return map;
    hrRows_().forEach(function (h) {
      if (h.state === HR_WAIT) return;
      if (!map[h.name] || (map[h.name].state === '퇴사' && h.state !== '퇴사')) map[h.name] = { start: parseDate_(h.start), end: parseDate_(h.end), state: h.state };
    });
    return map;
  });
}

function employedOn_(name, date) {
  var d = hrDates_()[name];
  return !d || ((!d.start || date >= d.start) && (!d.end || date <= d.end));
}

function lastDay_(name) {
  var d = hrDates_()[name];
  return d && d.end && d.state !== '퇴사' ? d.end : '';
}

function swapsAfter_(name, end) {
  var today = nowKst_().date;
  return readReqsNow_().filter(function (r) {
    return r.kind === '대타' && r.taker === name && r.date > end && r.date >= today && (r.state === '수락' || r.state === '승인');
  }).map(function (r) { return whenOf_(r.date) + ' ' + r.name; });
}

function employedIn_(name, ym) {
  var d = hrDates_()[name];
  return !d || ((!d.start || d.start.slice(0, 7) <= ym) && (!d.end || d.end.slice(0, 7) >= ym));
}

function readHr_() {
  var all = snap_(SHEETS.hr);
  if (!all || all.length < 2) return [];
  var col = hrCols_();
  var vals = all.slice(1);
  var out = [];
  vals.forEach(function (r, i) {
    var o = { row: i + 2 };
    Object.keys(HR_KEY).forEach(function (k) {
      var c = col[HR_KEY[k]];
      o[k] = c == null || r[c] == null ? '' : String(r[c]).trim();
    });
    if (o.name) out.push(o);
  });
  return out;
}

function hrFind_(name, state) {
  var hit = null;
  hrRows_().forEach(function (h) {
    if (h.name !== name || !(state ? h.state === state : h.state !== HR_WAIT)) return;
    if (!hit || (hit.state === '퇴사' && h.state !== '퇴사')) hit = h;
  });
  return hit;
}

function hrWaitOwner_(p) { return staff_().filter(function (q) { return q.name === p.name; }).length <= 1; }

function hrMine_(p) {
  var h = hrFind_(p.name);
  if (h && h.state === '퇴사' && p.active) return null; // 근무 중인 사람에게 퇴사한 인사 기록(이름만 같은 예전 사람일 수 있어요)은 안 보여줘요
  return h;
}

function hrTodo_(fn) {
  var props = PropertiesService.getScriptProperties();
  var todo;
  try { todo = JSON.parse(props.getProperty('hrTodo') || '{}'); } catch (err) { todo = {}; }
  if (!fn) return todo;
  fn(todo);
  props.setProperty('hrTodo', JSON.stringify(todo));
  return todo;
}

function hrTodoRun_() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('hrTodo')) return;
  var todo = hrTodo_();
  props.deleteProperty('hrTodo'); // 먼저 지워요(중간에 멈춰도 같은 일을 끝없이 되풀이하지 않게)
  var now = nowKst_();
  (todo.rename || []).forEach(function (x) { try { renameEverywhere_(x.from, x.to); } catch (err) { console.error(err); } });
  (todo.retire || []).forEach(function (x) { try { retireCleanup_(x.name, parseDate_(x.date) || now.date); } catch (err) { console.error(err); } });
  if (todo.labels) {
    [now.ym, nextYm_(now.ym)].forEach(function (ym) {
      try {
        if (monthSheet_(ym)) { ensureMonth_(ym); fixStoreLabels_(ym); }
      } catch (err) { console.error(err); }
    });
  }
}

function hrWrite_(row, rec) {
  var sh = sheet_(SHEETS.hr);
  var col = hrCols_();
  if (row && rec.end === '' && rec.reason === undefined && col[HR_KEY.reason] != null) rec.reason = ''; // 퇴사일을 지우면(퇴사 취소·다시 근무) 퇴사 사유도 같이 지워요
  Object.keys(rec).forEach(function (k) {
    var h = HR_KEY[k];
    if (col[h] != null) return;
    var c = Math.max(sh.getLastColumn(), 1) + 1;
    if (c > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), 1);
    sh.getRange(1, c).setValue(h).setFontWeight('bold').setBackground('#eef2f7');
    col[h] = c - 1;
  });
  var cur = null, known = null, isNew = !row;
  if (isNew) {
    row = Math.max(sh.getLastRow(), 1) + 1;
    if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 20);
  } else {
    if (Object.prototype.hasOwnProperty.call(MEMO_, 'hr')) MEMO_.hr.forEach(function (x) { if (x.row === row) known = x; });
    if (!known) cur = sh.getRange(row, 1, 1, Math.max(sh.getLastColumn(), 1)).getDisplayValues()[0];
  }
  var changed = [];
  Object.keys(rec).forEach(function (k) {
    var c = col[HR_KEY[k]], v = rec[k] == null ? '' : String(rec[k]);
    var have = known ? known[k] : cur ? cur[c] : null;
    if (!isNew && String(have == null ? '' : have).trim() === v.trim()) return;
    if (isNew && v === '') return;
    changed.push({ c: c, v: v, k: k });
  });
  changed.sort(function (x, y) { return x.c - y.c; });
  for (var i = 0; i < changed.length;) {
    var j = i;
    while (j + 1 < changed.length && changed[j + 1].c === changed[j].c + 1) j++;
    var vals = changed.slice(i, j + 1).map(function (x) { return x.v; });
    sh.getRange(row, changed[i].c + 1, 1, vals.length).setNumberFormat('@').setValues([vals]);
    i = j + 1;
  }
  if (known) {
    changed.forEach(function (x) { known[x.k] = x.v.trim(); }); // 기억해 둔 줄도 같이 고쳐요(다시 안 읽게)
    forget_('hrDates');
  } else {
    forgetHr_();
  }
  return row;
}

function hrDelete_(row) {
  sheet_(SHEETS.hr).deleteRow(row);
  forgetHr_();
}

function parseJoin_(s) {
  try { var j = JSON.parse(s || '{}'); return j && typeof j === 'object' ? j : {}; } catch (err) { return {}; }
}

function addMove_(moves, text) { return moves ? moves + ' · ' + text : text; }

function hrTidy_(h) {
  var rec = {};
  ['start', 'end'].forEach(function (k) {
    var d = h[k] ? parseDate_(h[k]) : '';
    if (d && d !== h[k]) rec[k] = d;
  });
  var guess = !rec.end && h.end && !parseDate_(h.end) ? mdGuess_(h.end) : '';
  if (guess) rec.end = guess;
  var raw = String(h.rrn || '').replace(/[\s-]/g, '');
  var plain = rrnParse_(raw);
  if (!plain && /^\d{12}$/.test(raw) && /[3478]/.test(raw.charAt(5))) plain = rrnParse_('0' + raw); // 0X년생: 앞 0이 빠진 번호
  if (plain) { rec.rrn = rrnMask_(plain); rec.enc = rrnEncrypt_(plain); }
  var ph = String(h.phone || '').trim();
  if (ph) {
    var digits = ph.replace(/\D/g, '');
    var fixed = phoneOf_(ph) || (/^10\d{8}$/.test(digits) ? phoneOf_('0' + digits) : '');
    if (fixed && fixed !== ph) rec.phone = fixed;
  }
  return rec;
}

function mdGuess_(text) {
  var t = String(text == null ? '' : text).trim();
  var us = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/.exec(t);
  if (us) return parseDate_(us[3] + '-' + us[1] + '-' + us[2]);
  var md = /^(\d{1,2})\s*(?:[\/.\-]|월)\s*(\d{1,2})\s*일?$/.exec(t);
  if (!md) return '';
  var today = nowKst_().date, y = Number(today.slice(0, 4));
  var guess = parseDate_(y + '-' + md[1] + '-' + md[2]);
  if (guess && daysBetween_(today, guess) > 183) guess = parseDate_((y - 1) + '-' + md[1] + '-' + md[2]);
  else if (guess && daysBetween_(guess, today) > 183) guess = parseDate_((y + 1) + '-' + md[1] + '-' + md[2]);
  return guess || '';
}

function rrnOdd_(h) {
  var v = String(h.rrn || '').trim();
  return !!v && !/^\d{6}-[1-8]\*{6}$/.test(v) && !Object.keys(hrTidy_({ rrn: v })).length;
}

function syncHr_(opts) {
  if (!book_().getSheetByName(SHEETS.hr)) return 0;
  var light = !!(opts && opts.light);
  var cols = hrCols_();
  if (cols[HR_KEY.name] == null || cols[HR_KEY.store] == null || cols[HR_KEY.state] == null) {
    try { book_().toast("[인사] 탭 1행의 머리글 '이름'·'지점'·'상태'를 바꾸면 앱이 줄을 못 읽어요. 원래 이름으로 되돌려 주세요.", '출퇴근', 10); } catch (err) { /* 알림을 못 띄워도 괜찮아요 */ }
    return 0;
  }
  var now = nowKst_();
  var known = {};
  stores_().forEach(function (st) { known[st.name] = true; });
  var n = 0, gone = [];
  var hsh = sheet_(SHEETS.hr), rrnCol = cols[HR_KEY.rrn], stCol = cols[HR_KEY.state];
  var dateNotes = { start: [], end: [] };
  var allHr = hrRows_(), lastHr = allHr.length ? allHr[allHr.length - 1].row : 1;
  var cs = cols[HR_KEY.start], ce = cols[HR_KEY.end];
  if (cs != null && ce != null && lastHr >= 2) {
    var c0 = Math.min(cs, ce), wN = Math.abs(cs - ce) + 1;
    hsh.getRange(2, c0 + 1, lastHr - 1, wN).getNotes().forEach(function (r) {
      dateNotes.start.push(r[cs - c0]);
      dateNotes.end.push(r[ce - c0]);
    });
  }
  allHr.forEach(function (h) {
    var tidy, held = false;
    try { tidy = hrTidy_(h); } catch (err) {
      if (!hrKeyLost_()) throw err;
      held = true;
      tidy = hrTidy_({ start: h.start, end: h.end, phone: h.phone });
      if (rrnCol != null) hsh.getRange(h.row, rrnCol + 1).setBackground('#fee2e2').setNote('주민번호 열쇠가 없어서 아직 가리지 못했어요. 시트 메뉴 ' + HR_KEY_MENU + '에서 열쇠를 되살리면 저절로 가려지고 암호로 바뀌어요.');
    }
    if (Object.keys(tidy).length) {
      hrWrite_(h.row, tidy);
      if (tidy.rrn && rrnCol != null) hsh.getRange(h.row, rrnCol + 1).setNote('').setBackground(null);
      n++;
    }
    if (!held && !tidy.rrn && rrnCol != null && rrnOdd_(h)) {
      hsh.getRange(h.row, rrnCol + 1).setBackground('#fee2e2')
        .setNote('주민등록번호 13자리가 아니에요. 다시 확인해서 13자리를 적어주세요(적으면 저절로 가려져요). 엑셀에서 붙일 때는 값만 붙여넣기(Ctrl+Shift+V)를 쓰세요.');
    }
    [['start', HR_KEY.start], ['end', HR_KEY.end]].forEach(function (x) {
      var c = cols[x[1]], v = tidy[x[0]] || h[x[0]];
      if (c == null) return;
      var flagged = /^날짜를 읽지 못했어요/.test(dateNotes[x[0]][h.row - 2] || '');
      if (v && !parseDate_(v)) {
        if (!flagged) hsh.getRange(h.row, c + 1).setBackground('#fee2e2').setNote('날짜를 읽지 못했어요. 2026-11-18처럼 연도·월·일로 적어주세요.');
      } else if (flagged) {
        hsh.getRange(h.row, c + 1).setBackground(null).setNote(''); // 고쳤으면 표시를 지워요
      }
    });
  });

  var pending = hrRows_().filter(function (h) { return h.join && h.state !== HR_WAIT && h.state !== '퇴사'; })
    .map(function (h) { return { name: h.name, join: h.join, ok: /근무/.test(h.state) }; });
  var approved = 0;
  pending.forEach(function (x) {
    var find = function () {
      var hit = null;
      hrRows_().forEach(function (h) { if (!hit && h.name === x.name && h.join === x.join) hit = h; });
      return hit;
    };
    var h0 = find();
    if (!h0) return;
    if (!x.ok) {
      hrWrite_(h0.row, { state: HR_WAIT });
      if (stCol != null) hsh.getRange(h0.row, stCol + 1).setNote('승인 대기 줄이에요. 승인·반려는 사장님 화면 [오늘]에서 해주세요(여기서 근무로 바꿔도 승인돼요).');
      return;
    }
    if (light && approved >= 2) return; // 시트 고침 감지는 30초 제한: 나머지는 다음 맞추기 때(하루 마감·사장님 화면) 이어서 해요
    hrWrite_(h0.row, { state: HR_WAIT });
    var h = find();
    try {
      if (hrFind_(h.name)) throw new Error('예전에 다닌 같은 이름이 있어요. 같은 사람인지 확인이 필요해서 사장님 화면 [오늘]에서 승인해 주세요.');
      approveJoin_(h);
      approved++;
      var done = hrFind_(x.name);
      if (done && stCol != null) hsh.getRange(done.row, stCol + 1).setNote('');
      n++;
    } catch (err) {
      var back = find();
      if (back && stCol != null) hsh.getRange(back.row, stCol + 1).setNote('승인하지 못했어요: ' + err.message);
    }
  });

  var by = {};
  hrRows_().forEach(function (h) {
    if (h.state === HR_WAIT) return;
    if (!by[h.name] || (by[h.name].state === '퇴사' && h.state !== '퇴사')) by[h.name] = h; // 같은 이름이면 퇴사가 아닌 줄
  });
  var dups = dupNames_();
  var basis = {}, rowsOf = {};
  staff_().forEach(function (p) {
    rowsOf[p.name] = (rowsOf[p.name] || 0) + 1;
    if (!basis[p.name] || (p.active && !basis[p.name].active)) basis[p.name] = p;
  });
  var add = [];
  Object.keys(basis).forEach(function (name) {
    var p = basis[name];
    if (p.name === TEST_NAME || p.name === '예시직원') return; // 테스트·setup 예시 직원은 빼요
    if (dups.indexOf(p.name) >= 0) return; // 근무 중인 같은 이름이 두 줄: 어느 쪽이 맞는지 몰라서 건드리지 않아요(사장님 화면에 알려줘요)
    var h = by[p.name];
    var state = p.active ? '근무' : '퇴사';
    if (h && h.state === '퇴사' && p.active && (rowsOf[p.name] > 1 || h.enc || h.account)) return; // 예전 줄을 지우고 같은 이름을 새로 넣은 것일 수도 있어요
    if (!h) { add.push({ name: p.name, store: p.store, state: state, first: p.store }); return; } // 예전 퇴사일은 몰라서 비워둬요
    var rec = {};
    if (p.store && h.store !== p.store) {
      if (known[h.store] && known[p.store]) { hrMoved_(p.name, h.store, p.store, now.date, light); h = hrFind_(p.name); }
      else rec.store = p.store;
      if (!h.first) rec.first = p.store;
    }
    if (h.state !== state) {
      rec.state = state;
      if (state === '퇴사' && (!h.end || h.end > now.date)) rec.end = now.date; // 퇴사 예정일보다 먼저 퇴사 처리했으면 오늘로
      if (state === '퇴사') gone.push({ name: p.name, date: rec.end || h.end });
      if (state === '근무' && h.state === '퇴사') {
        rec.moves = addMove_(h.moves, now.date + ' 다시 근무' + (h.end ? '(퇴사 ' + h.end + ')' : ''));
        rec.end = '';
      }
    }
    if (Object.keys(rec).length) { hrWrite_(h.row, rec); n++; }
  });
  if (add.length) {
    var sh = sheet_(SHEETS.hr);
    var col = hrCols_();
    var width = Math.max(sh.getLastColumn(), HR_HEAD.length);
    var start = Math.max(sh.getLastRow(), 1) + 1;
    if (start + add.length - 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), add.length + 20);
    var rows = add.map(function (rec) {
      var r = [];
      for (var i = 0; i < width; i++) r.push('');
      Object.keys(rec).forEach(function (k) { if (col[HR_KEY[k]] != null) r[col[HR_KEY[k]]] = rec[k] || ''; });
      return r;
    });
    sh.getRange(start, 1, rows.length, width).setNumberFormat('@').setValues(rows);
    forgetHr_();
  }
  if (gone.length && light) {
    hrTodo_(function (t) { t.retire = (t.retire || []).concat(gone); });
  } else {
    gone.forEach(function (x) {
      try { retireCleanup_(x.name, parseDate_(x.date) || now.date); } catch (err) { console.error(err); }
    });
  }
  return n + add.length;
}

function sameAsGone_() {
  if (!book_().getSheetByName(SHEETS.hr)) return [];
  var n = {}, active = {};
  staff_().forEach(function (p) { n[p.name] = (n[p.name] || 0) + 1; if (p.active) active[p.name] = true; });
  return Object.keys(n).filter(function (name) {
    var h = hrFind_(name);
    return active[name] && h && h.state === '퇴사' && (n[name] > 1 || !!(h.enc || h.account));
  });
}

function renameEverywhere_(from, to) {
  var ss = book_(), n = 0;
  if (!from || !to || from === to) return 0;
  var swapCol = function (sh, c, first) { // c: 1부터. 그 칸에서 이름이 from인 칸을 to로
    if (!sh) return;
    var last = sh.getLastRow();
    if (last < first) return;
    var rg = sh.getRange(first, c, last - first + 1, 1);
    var vals = rg.getDisplayValues(), hit = 0;
    vals.forEach(function (r) { if (String(r[0]).trim() === from) { r[0] = to; hit++; } });
    if (hit) { rg.setNumberFormat('@').setValues(vals); n += hit; }
  };
  ss.getSheets().forEach(function (sh) {
    var nm = sh.getName();
    if (!tabYm_(nm)) return;
    try {
      var ym = tabYm_(nm), g = monthGrid_(ym, true);
      if (g && g.rows[from] && g.rows[to]) {
        var a = g.rows[from], b = g.rows[to], merged = [];
        for (var d = 0; d < 31; d++) {
          var av = String(a.vals[g.cols.day1 + d] || '').trim(), bv = String(b.vals[g.cols.day1 + d] || '').trim();
          merged.push(av || bv);
        }
        sh.getRange(a.row, g.cols.day1 + 1, 1, 31).setNumberFormat('@').setValues([merged]);
        sh.deleteRow(b.row);
        delete GRID_[ym];
        g = monthGrid_(ym, true);
      }
      if (g && g.rows[from] && !g.rows[to]) {
        sh.getRange(g.rows[from].row, g.cols.name + 1).setNumberFormat('@').setValue(to);
        delete GRID_[ym];
        n++;
      }
    } catch (err) { console.error(err); }
  });
  swapCol(ss.getSheetByName(SHEETS.log), C.name + 1, 2);
  logForget_();
  swapCol(ss.getSheetByName(SHEETS.req), R.name + 1, 2);
  swapCol(ss.getSheetByName(SHEETS.req), R.taker + 1, 2);
  swapCol(ss.getSheetByName(SHEETS.sub), 2, 2);
  swapCol(ss.getSheetByName(SHEETS.change), 2, 2);
  swapCol(ss.getSheetByName(SHEETS.suspect), 2, 2);
  var ns = ss.getSheetByName(NOTICE_TAB);
  if (ns && ns.getLastRow() >= 2) {
    var nrg = ns.getRange(2, 6, ns.getLastRow() - 1, 1), nv = nrg.getDisplayValues(), nhit = 0;
    nv.forEach(function (r) {
      var ch = false;
      var parts = String(r[0] || '').split(' · ').map(function (x) {
        var m = /^(.+) (\d{2}\/\d{2} \d{1,2}:\d{2})$/.exec(x.trim());
        if (m && m[1] === from) { ch = true; return to + ' ' + m[2]; }
        return x;
      });
      if (ch) { r[0] = parts.join(' · '); nhit++; }
    });
    if (nhit) { nrg.setNumberFormat('@').setValues(nv); n += nhit; forgetNotices_(); }
  }
  var st = ss.getSheetByName(SHEETS.store);
  if (st && st.getLastRow() >= 2) {
    var head = st.getRange(1, 1, 1, Math.max(st.getLastColumn(), 1)).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
    var c = head.indexOf('점장');
    if (c >= 0) {
      stores_().forEach(function (x) {
        if (x.managers.indexOf(from) < 0) return;
        st.getRange(x.row, c + 1).setNumberFormat('@').setValue(x.managers.map(function (m) { return m === from ? to : m; }).join(', '));
        n++;
      });
    }
  }
  var props = PropertiesService.getScriptProperties();
  var pl = hrPlan_();
  if (pl.move[from] || pl.away[from]) {
    hrPlanSave_(function (o) {
      if (o.move[from]) { o.move[to] = o.move[from]; delete o.move[from]; }
      if (o.away[from]) { o.away[to] = o.away[from]; delete o.away[from]; }
    });
  }
  var w = props.getProperty('wishFor:' + from);
  if (w) { props.setProperty('wishFor:' + to, w); props.deleteProperty('wishFor:' + from); }
  ['stores', 'reqs', 'sub', 'changes'].forEach(forget_);
  return n;
}

function adminRename(pin, name, newName) {
  adminAuth_(pin);
  name = String(name == null ? '' : name).trim();
  newName = clean_(newName, 20);
  if (!/^[가-힣A-Za-z][가-힣A-Za-z0-9 ]{0,19}$/.test(newName) || newName === TEST_NAME) throw new Error('이름을 확인해주세요. (한글·영문, 뒤에 숫자·영문 구분을 붙일 수 있어요)');
  if (newName === name) throw new Error('지금 이름과 같아요.');
  var changed = 0;
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var h = hrNeedRow_(name);
    if (findStaff_(newName) || hrFind_(newName) || hrFind_(newName, HR_WAIT)) throw new Error(newName + ' 은(는) 이미 있는 이름이에요. 다른 구분을 붙여주세요.');
    var now = nowKst_();
    staff_().forEach(function (p) { if (p.name === name) setStaffCell_(p.row, '이름', newName); });
    hrWrite_(h.row, { name: newName, moves: addMove_(h.moves, now.date + ' 이름 바꿈(' + name + ' → ' + newName + ')') });
    changed = renameEverywhere_(name, newName);
  } finally {
    lock.releaseLock();
  }
  var card = hrCard_(hrNeedRow_(newName));
  card.note = '이름을 ' + newName + '(으)로 바꿨어요(다른 탭 ' + changed + '칸도 같이). 그 직원 폰에서는 이름 목록에서 새 이름을 한 번 다시 골라야 해요.';
  return card;
}

function hrMoved_(name, from, to, date, light) {
  var h = hrFind_(name);
  var text = date + ' ' + (from || '?') + '→' + to;
  if (h) hrWrite_(h.row, { store: to, moves: addMove_(h.moves, text), first: h.first || from || to });
  else hrWrite_(0, { name: name, store: to, state: '근무', first: from || to, moves: from ? text : '' });
  if (light) {
    hrTodo_(function (t) { t.labels = true; });
  } else {
    var now = nowKst_();
    [now.ym, nextYm_(now.ym)].forEach(function (ym) { moveMonthRow_(ym, name, to, text); });
  }
  return from ? dropManager_(name, from) : []; // 옮기기 전 매장의 점장이었으면 점장 칸에서 빼요
}

function moveMonthRow_(ym, name, store, note) {
  var g = monthGrid_(ym, true);
  if (!g || !g.rows[name]) return false;
  var sh = g.sh, from = g.rows[name].row;
  var order = {};
  stores_().forEach(function (st, i) { order[st.name] = i; });
  var idx = function (st) { return order[st] == null ? 999 : order[st]; };
  var after = 2;
  Object.keys(g.rows).forEach(function (n) {
    var r = g.rows[n];
    if (n !== name && idx(String(r.vals[g.cols.store] || '').trim()) <= idx(store) && r.row > after) after = r.row;
  });
  var dest = after + 1, at = from;
  if (dest !== from && dest !== from + 1) {
    sh.moveRows(sh.getRange(from, 1, 1, sh.getMaxColumns()), dest);
    at = dest > from ? dest - 1 : dest;
  }
  sh.getRange(at, g.cols.store + 1).setValue(store).setNote(note);
  delete GRID_[ym];
  paintMonth_(sh, ym, monthGrid_(ym, true).cols);
  return true;
}

function staffNameEdited_(rg, oldValue) {
  if (rg.getNumRows() !== 1 || rg.getNumColumns() !== 1 || rg.getRow() < 2) return;
  var c = staffCols_()['이름'];
  if (c == null || rg.getColumn() !== c + 1) return;
  var from = String(oldValue == null ? '' : oldValue).trim(), to = String(rg.getDisplayValue() || '').trim();
  if (!from || !to || from === to || to === TEST_NAME) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    forget_('staff');
    forgetHr_();
    var h = hrFind_(from);
    if (!h || hrFind_(to) || staff_().filter(function (q) { return q.name === from; }).length) return; // 같은 이름이 아직 [직원]에 있으면 이름 바꿈이 아니에요
    var edited = staff_().filter(function (q) { return q.row === rg.getRow(); })[0];
    if (h.state === '퇴사' || (edited && !edited.active)) return; // 퇴사자 줄을 새 사람에게 다시 쓴 거예요(퇴사자 기록이 넘어가지 않게)
    hrWrite_(h.row, { name: to, moves: addMove_(h.moves, nowKst_().date + ' 이름 바꿈(' + from + ' → ' + to + ')') });
    hrTodo_(function (t) { (t.rename = t.rename || []).push({ from: from, to: to }); });
  } finally {
    lock.releaseLock();
  }
}

function hrEdited_(sh, rg) {
  if (rg.getRow() + rg.getNumRows() - 1 < 2) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    if (sh.getName() === SHEETS.hr) hrSheetEdited_(rg);
    syncHr_({ light: true }); // 무거운 정리(휴무표 줄 옮기기 등)는 10분 검사로 넘겨요
  } finally {
    lock.releaseLock();
  }
}

function hrSheetEdited_(rg) {
  var col = hrCols_();
  var c0 = rg.getColumn() - 1, c1 = c0 + rg.getNumColumns() - 1;
  var hit = function (k) { return col[k] != null && col[k] >= c0 && col[k] <= c1; };
  var storeHit = hit(HR_KEY.store), stateHit = hit(HR_KEY.state);
  var r0 = Math.max(rg.getRow(), 2), r1 = rg.getRow() + rg.getNumRows() - 1;
  if (hit(HR_KEY.name) && r0 === r1) {
    var edited = null;
    hrRows_().forEach(function (x) { if (x.row === r0) edited = x; });
    if (edited && edited.state !== HR_WAIT && !edited.join && !findStaff_(edited.name)) {
      var names = {};
      hrRows_().forEach(function (x) { names[x.name] = true; });
      var lost = staff_().filter(function (q) { return q.active && !names[q.name] && q.store === edited.store && q.name !== TEST_NAME; });
      if (lost.length === 1) {
        var oldName = lost[0].name;
        setStaffCell_(lost[0].row, '이름', edited.name);
        hrWrite_(edited.row, { moves: addMove_(edited.moves, nowKst_().date + ' 이름 바꿈(' + oldName + ' → ' + edited.name + ')') });
        hrTodo_(function (t) { (t.rename = t.rename || []).push({ from: oldName, to: edited.name }); });
      }
    }
  }
  if (!storeHit && !stateHit) return;
  var now = nowKst_(), done = 0, skipped = 0, badStore = [];
  var dups = dupNames_();
  var targets = hrRows_().filter(function (h) { return h.row >= r0 && h.row <= r1 && h.state !== HR_WAIT && !h.join; })
    .map(function (h) { return h.row; });
  var staffOf = {};
  targets.forEach(function (row) {
    hrRows_().forEach(function (x) { if (x.row === row && !(x.name in staffOf)) staffOf[x.name] = findStaff_(x.name); });
  });
  targets.forEach(function (row) {
    var h = null;
    hrRows_().forEach(function (x) { if (x.row === row) h = x; });
    var p = h ? staffOf[h.name] : null;
    if (!p || dups.indexOf(h.name) >= 0) return;
    var storeDiff = storeHit && !!h.store && h.store !== p.store;
    var want = /퇴사/.test(h.state) ? '퇴사' : /근무/.test(h.state) ? '근무' : '';
    var stateDiff = stateHit && !!want && (want === '퇴사') === p.active;
    if (!storeDiff && !stateDiff) return;
    if (done >= 10) {
      var back = {};
      if (storeDiff) back.store = p.store;
      if (stateDiff) back.state = p.active ? '근무' : '퇴사';
      hrWrite_(h.row, back);
      skipped++;
      return;
    }
    done++;
    if (storeDiff) {
      if (storeOf_(h.store)) {
        var from = p.store;
        setStaffCell_(p.row, '매장', h.store);
        hrMoved_(p.name, from, h.store, now.date, true); // 휴무표 줄은 10분 검사가 옮겨요
      } else {
        badStore.push(h.store);
        hrWrite_(h.row, { store: p.store }); // [매장] 탭에 없는 지점 이름은 되돌려요
      }
    }
    if (stateDiff && want === '퇴사') {
      var endDay = h.end && parseDate_(h.end) && parseDate_(h.end) <= now.date ? parseDate_(h.end) : now.date;
      setStaffCell_(p.row, '재직', '퇴사');
      hrWrite_(h.row, { state: '퇴사', end: endDay });
      hrTodo_(function (t) { (t.retire = t.retire || []).push({ name: p.name, date: endDay }); }); // 뒷정리는 10분 검사가 해요
    } else if (stateDiff) {
      setStaffCell_(p.row, '재직', '');
      hrWrite_(h.row, { state: '근무', end: '', moves: addMove_(h.moves, now.date + ' 다시 근무' + (h.end ? '(퇴사 ' + h.end + ')' : '')) });
      hrTodo_(function (t) { t.labels = true; }); // 휴무표 줄은 10분 검사가 넣어요
    }
  });
  var msg = [];
  if (skipped) msg.push('한 번에 10명까지만 바꿀 수 있어요. 나머지 ' + skipped + '명은 되돌렸어요. 다시 바꿔 주세요.');
  if (badStore.length) msg.push('[매장] 탭에 없는 지점 이름(' + badStore.join(', ') + ')은 되돌렸어요.');
  if (msg.length) { try { book_().toast(msg.join(' '), '출퇴근', 10); } catch (err) { /* 알림을 못 띄워도 괜찮아요 */ } }
}

function hrForm_(f, full, later) {
  var t = function (k, max) { return String(f[k] == null ? '' : f[k]).replace(/\s+/g, ' ').trim().slice(0, max); };
  var d = {
    name: t('name', 20), store: t('store', 30), rrn: rrnParse_(f.rrn), phone: phoneOf_(f.phone),
    addr: t('addr', 120), bank: t('bank', 20), account: String(f.account == null ? '' : f.account).replace(/[^\d-]/g, '').slice(0, 30),
    holder: t('holder', 20), emergency: t('emergency', 60), start: parseDate_(t('start', 20)),
  };
  d.phone2 = phones2_(f.phone2, d.phone);
  if (full) {
    if (!/^[가-힣A-Za-z][가-힣A-Za-z0-9 ]{0,19}$/.test(d.name)) throw new Error('이름을 확인해주세요. (한글·영문)');
    if (!storeOf_(d.store)) throw new Error('근무 지점을 골라주세요.');
    if (!d.rrn) throw new Error('주민등록번호를 확인해주세요. (앞 6자리 - 뒤 7자리)');
  } else if (String(f.rrn == null ? '' : f.rrn).trim() && !d.rrn) {
    throw new Error('주민등록번호를 확인해주세요. (앞 6자리 - 뒤 7자리)');
  }
  if (!d.phone) throw new Error('휴대폰 번호를 확인해주세요. (010-0000-0000)');
  if (!d.addr) throw new Error('주소를 넣어주세요.');
  if (String(d.emergency || '').replace(/\D/g, '').length < 9) throw new Error('비상연락처(가족 등 급할 때 연락할 사람의 전화번호)를 넣어주세요.');
  d.cashUntil = '';
  if (f.cash === true) {
    var cu = parseDate_(t('cashUntil', 20)), today = nowKst_().date;
    if (!cu) throw new Error('현금으로 받을 기한(계좌를 만들어 알려줄 날)을 넣어주세요.');
    if (cu < today) throw new Error('현금으로 받을 기한은 오늘이나 앞날로 넣어주세요.');
    if (cu > addDays_(today, 365)) throw new Error('현금으로 받을 기한은 1년 안으로 넣어주세요.');
    d.bank = CASH; d.account = ''; d.holder = ''; d.cashUntil = cu;
    return d;
  }
  if (d.bank === CASH) d.bank = ''; // 은행 칸에 '현금'을 손으로 적었으면 체크 칸으로 고르게 해요
  var noAccount = !d.bank && !d.account;
  if (!(later && noAccount) && (!d.bank || d.account.replace(/\D/g, '').length < 8)) throw new Error('급여 받을 은행과 계좌번호를 넣어주세요. 계좌가 없으면 "현금으로 받아요"에 체크해 주세요.');
  return d;
}

function phones2_(v, main) {
  var parts = [];
  [].concat(v == null ? [] : v).forEach(function (x) { String(x == null ? '' : x).split(/[,\n]+/).forEach(function (y) { parts.push(y); }); });
  var out = [], seen = {};
  if (main) seen[main] = true;
  parts.forEach(function (raw) {
    var t = String(raw).replace(/\s+/g, ' ').trim();
    if (!t) return;
    var m = /(?:\+?82[\s.-]?)?0?1[016789](?:[\s.-]?\d){7,8}/.exec(t);
    var num = m ? phoneOf_(m[0]) : '';
    if (!num) throw new Error('추가 휴대폰 번호를 확인해주세요. (010-0000-0000) : ' + t.slice(0, 20));
    if (seen[num]) return;
    seen[num] = true;
    var memo = t.replace(m[0], ' ').replace(/[()\[\]{}<>:;·]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 10);
    out.push(num + (memo ? ' ' + memo : ''));
  });
  if (out.length > 2) throw new Error('추가 휴대폰은 2개까지 넣을 수 있어요.');
  return out.join(', ');
}

function phones2List_(s) {
  var out = [];
  String(s == null ? '' : s).split(/[,\n]+/).forEach(function (t) {
    var m = /(?:\+?82[\s.-]?)?0?1[016789](?:[\s.-]?\d){7,8}/.exec(t);
    var num = m ? phoneOf_(m[0]) : '';
    if (num) out.push({ num: num, memo: t.replace(m[0], ' ').replace(/\s+/g, ' ').trim() });
  });
  return out;
}

function phoneOf_(s) {
  var d = String(s == null ? '' : s).replace(/\D/g, '');
  if (/^82(0?1\d{8,9})$/.test(d)) d = d.replace(/^820?/, '0'); // +82 10-1234-5678 → 010-1234-5678
  if (!/^01\d{8,9}$/.test(d) || (d.slice(0, 3) === '010' && d.length !== 11)) return ''; // 010은 11자리만
  return d.length === 11 ? d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7) : d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
}

function rrnParse_(s) {
  var d = String(s == null ? '' : s).replace(/[\s-]/g, '');
  if (!/^\d{13}$/.test(d)) return '';
  var g = Number(d.charAt(6));
  if (g < 1 || g > 8) return '';
  var y = (g === 3 || g === 4 || g === 7 || g === 8 ? 2000 : 1900) + Number(d.slice(0, 2));
  var date = y + '-' + d.slice(2, 4) + '-' + d.slice(4, 6);
  return parseDate_(date) === date ? d : '';
}

function rrnMask_(d) { return d ? d.slice(0, 6) + '-' + d.charAt(6) + '******' : ''; }

function birth6_(s) {
  var m = /^(\d{6})-?[1-8]/.exec(String(s == null ? '' : s).trim());
  return m ? m[1] : '';
}

function birthLabel_(s) {
  var m = /^(\d{2})\d{4}-?[1-8]/.exec(String(s == null ? '' : s).trim());
  return m ? m[1] + '년생' : '';
}


function hrKey_(create, fresh) {
  var props = PropertiesService.getScriptProperties();
  var k = props.getProperty('hrKey');
  if (!k && create) {
    if (!fresh && hrEncCount_()) throw new Error('주민번호 열쇠가 없어서 지금은 주민번호를 저장할 수 없어요. 사장님이 시트 메뉴 ' + HR_KEY_MENU + '에서 열쇠를 되살려야 해요.');
    var seed = Utilities.getUuid() + Utilities.getUuid() + Date.now() + Math.random();
    k = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seed));
    props.setProperty('hrKey', k);
  }
  return k ? u8_(Utilities.base64Decode(k)) : null;
}

function rrnEncrypt_(digits, key) {
  var k = key || hrKey_(true); // key: 열쇠를 되살릴 때 그 열쇠로 다시 암호화
  var iv = hexBytes_(Utilities.getUuid().replace(/-/g, '')).slice(0, 16);
  var ct = aesCtr_(hmac_(k, 'enc'), iv, asciiBytes_(digits));
  var tag = hmac_(hmac_(k, 'mac'), iv.concat(ct)).slice(0, 16);
  return 'enc1:' + Utilities.base64Encode(s8_(iv.concat(ct, tag)));
}

function rrnDecrypt_(s, key) {
  var m = /^enc1:([A-Za-z0-9+\/=]+)$/.exec(String(s == null ? '' : s).trim());
  if (!m) throw new Error('주민번호 암호 칸이 비었거나 모양이 달라요.');
  var k = key || hrKey_(false); // key: 붙여넣은 열쇠가 맞는지 볼 때
  if (!k) throw new Error('주민번호 열쇠가 없어요(스크립트를 새로 만들었나요?). 시트 메뉴 ' + HR_KEY_MENU + '에서 백업해 둔 열쇠를 되살려 주세요.');
  var b = u8_(Utilities.base64Decode(m[1]));
  var iv = b.slice(0, 16), ct = b.slice(16, b.length - 16), tag = b.slice(b.length - 16);
  var want = hmac_(hmac_(k, 'mac'), iv.concat(ct)).slice(0, 16), diff = ct.length ? 0 : 1;
  for (var i = 0; i < 16; i++) diff |= want[i] ^ tag[i];
  if (diff) throw new Error('주민번호를 풀 수 없어요(열쇠가 바뀌었거나 칸이 고쳐졌어요). 직원에게 다시 받아주세요.');
  return String.fromCharCode.apply(null, aesCtr_(hmac_(k, 'enc'), iv, ct));
}

function hmac_(key, data) {
  var d = typeof data === 'string' ? s8_(asciiBytes_(data)) : s8_(data);
  return u8_(Utilities.computeHmacSha256Signature(d, s8_(key)));
}
function u8_(a) { var o = []; for (var i = 0; i < a.length; i++) o.push(a[i] & 0xff); return o; }
function s8_(a) { var o = []; for (var i = 0; i < a.length; i++) o.push(a[i] > 127 ? a[i] - 256 : a[i]); return o; }
function asciiBytes_(s) { var o = []; for (var i = 0; i < s.length; i++) o.push(s.charCodeAt(i) & 0xff); return o; }
function hexBytes_(h) { var o = []; for (var i = 0; i + 1 < h.length; i += 2) o.push(parseInt(h.substr(i, 2), 16)); return o; }

var AES_SBOX_ = null;
function aesSbox_() {
  if (AES_SBOX_) return AES_SBOX_;
  var s = [], p = 1, q = 1;
  var rot = function (x, k) { return ((x << k) | (x >>> (8 - k))) & 0xff; };
  do {
    p = (p ^ (p << 1) ^ (p & 0x80 ? 0x1b : 0)) & 0xff; // p × 3
    q = (q ^ (q << 1)) & 0xff; q = (q ^ (q << 2)) & 0xff; q = (q ^ (q << 4)) & 0xff; // q ÷ 3
    if (q & 0x80) q ^= 0x09;
    s[p] = (q ^ rot(q, 1) ^ rot(q, 2) ^ rot(q, 3) ^ rot(q, 4) ^ 0x63) & 0xff;
  } while (p !== 1);
  s[0] = 0x63;
  AES_SBOX_ = s;
  return s;
}

function aesXtime_(a) { return ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff; }

function aesKeys_(key) {
  var s = aesSbox_(), w = key.slice(0, 32), rcon = 1;
  for (var i = 32; i < 240; i += 4) {
    var t = [w[i - 4], w[i - 3], w[i - 2], w[i - 1]];
    if (i % 32 === 0) {
      t = [s[t[1]] ^ rcon, s[t[2]], s[t[3]], s[t[0]]];
      rcon = aesXtime_(rcon);
    } else if (i % 32 === 16) {
      t = [s[t[0]], s[t[1]], s[t[2]], s[t[3]]];
    }
    for (var j = 0; j < 4; j++) w[i + j] = w[i - 32 + j] ^ t[j];
  }
  return w;
}

function aesBlock_(w, b) {
  var s = aesSbox_(), st = [], i, c, r;
  for (i = 0; i < 16; i++) st[i] = b[i] ^ w[i];
  for (r = 1; r <= 14; r++) {
    var t = [];
    for (c = 0; c < 4; c++) for (i = 0; i < 4; i++) t[c * 4 + i] = s[st[((c + i) % 4) * 4 + i]]; // SubBytes + ShiftRows
    if (r < 14) {
      for (c = 0; c < 16; c += 4) { // MixColumns
        var a0 = t[c], a1 = t[c + 1], a2 = t[c + 2], a3 = t[c + 3], x = a0 ^ a1 ^ a2 ^ a3;
        t[c] ^= x ^ aesXtime_(a0 ^ a1);
        t[c + 1] ^= x ^ aesXtime_(a1 ^ a2);
        t[c + 2] ^= x ^ aesXtime_(a2 ^ a3);
        t[c + 3] ^= x ^ aesXtime_(a3 ^ a0);
      }
    }
    for (i = 0; i < 16; i++) st[i] = t[i] ^ w[r * 16 + i];
  }
  return st;
}

function aesCtr_(key, iv, data) {
  var w = aesKeys_(u8_(key)), ctr = u8_(iv).slice(0, 16), out = [], ks = null;
  for (var i = 0; i < data.length; i++) {
    if (i % 16 === 0) {
      ks = aesBlock_(w, ctr);
      for (var j = 15; j >= 0; j--) { ctr[j] = (ctr[j] + 1) & 0xff; if (ctr[j]) break; }
    }
    out.push((data[i] ^ ks[i % 16]) & 0xff);
  }
  return out;
}

var HR_KEY_MENU = '출퇴근 → 주민번호 열쇠 백업·되살리기'; // 안내 글에 쓰는 메뉴 위치

function hrEncRows_() {
  if (!book_().getSheetByName(SHEETS.hr)) return [];
  return hrRows_().filter(function (h) { return /^enc1:/.test(h.enc); });
}
function hrEncCount_() { return hrEncRows_().length; }

function hrKeyLost_() {
  if (PropertiesService.getScriptProperties().getProperty('hrKey')) return 0;
  return hrEncCount_();
}

function hrKeyGuard_() {
  var n = hrKeyLost_();
  forgetHr_();
  forget_('hrCols');
  if (!n) return;
  throw new Error('setup을 멈췄어요. 주민번호 열쇠가 없어요. [인사] 탭에 암호로 저장된 주민번호가 ' + n + '명 있는데, 새 열쇠를 만들면 이 번호들을 영영 못 풀어요.\n' +
    '시트 메뉴 ' + HR_KEY_MENU + '에서 백업해 둔 열쇠를 붙여넣은 뒤 setup을 다시 실행해 주세요. 이 파일이 사본이면 원본 시트의 같은 메뉴에서 열쇠를 볼 수 있어요.');
}

function hrKeyWatch_(set, now) {
  var n = hrKeyLost_();
  if (!n) return false;
  if (now.min < 7 * 60 || now.min >= 23 * 60) return false; // 밤에는 안 울려요(아침 7시 뒤 첫 실행에 알려요)
  var props = PropertiesService.getScriptProperties(), k = 'dm:' + now.date + ':hrkey';
  if (props.getProperty(k)) return false;
  props.setProperty(k, '1');
  notify_(set, '주민번호 열쇠가 없어요', '[인사] 탭에 암호로 저장된 주민번호가 ' + n + '명 있는데 풀 열쇠가 없어요. 지금은 주민번호를 보거나 새로 저장할 수 없어요(신입 입사 등록도 막혀요).\n' +
    '시트 메뉴 ' + HR_KEY_MENU + '에서 백업해 둔 열쇠를 붙여넣어 주세요.');
  return true;
}

function hrKeyParse_(text) {
  var raw = String(text == null ? '' : text).replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+\/]{43}=$/.test(raw)) return null;
  var b = u8_(Utilities.base64Decode(raw));
  return b.length === 32 ? { raw: raw, bytes: b } : null;
}

function rrnTry_(enc, key) {
  try { return rrnDecrypt_(enc, key); } catch (err) { return ''; }
}

function hrKeyInfo_() {
  var raw = PropertiesService.getScriptProperties().getProperty('hrKey') || '';
  var rows = hrEncRows_(), key = raw ? u8_(Utilities.base64Decode(raw)) : null, open = 0;
  if (key) rows.forEach(function (h) { if (rrnTry_(h.enc, key)) open++; });
  return { key: raw, count: rows.length, open: open };
}

function hrKeyRestore_(text) {
  var key = hrKeyParse_(text);
  if (!key) return { ok: false, msg: '열쇠 모양이 아니에요. 열쇠는 영어·숫자로 된 44글자이고 끝이 = 예요. 빠진 글자 없이 그대로 붙여넣어 주세요.' };
  var props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  lock.waitLock(30000); // 그사이 직원이 주민번호를 저장하지 않게
  try {
    var curRaw = props.getProperty('hrKey') || '';
    if (curRaw === key.raw) return { ok: true, same: true, msg: '지금 쓰는 열쇠와 같아요. 잘 적어 두셨어요.' };
    var cur = curRaw ? u8_(Utilities.base64Decode(curRaw)) : null;
    forgetHr_();
    var rows = hrEncRows_(), open = 0, lost = 0, moved = [];
    if (!rows.length && curRaw) return { ok: false, msg: '지금 쓰는 열쇠와 달라요. 아직 저장된 주민번호가 없어서 바꾸지 않았어요. 위에 보이는 지금 열쇠를 다시 적어 두세요.' };
    rows.forEach(function (h) {
      if (rrnTry_(h.enc, key.bytes)) { open++; return; }
      var d = cur ? rrnTry_(h.enc, cur) : '';
      if (d) moved.push({ row: h.row, enc: rrnEncrypt_(d, key.bytes) });
      else lost++;
    });
    if (rows.length && !open) return { ok: false, msg: '이 열쇠로는 저장된 주민번호를 하나도 풀 수 없어요. 다른 열쇠인지, 빠진 글자가 없는지 확인해 주세요. (열쇠는 그대로 뒀어요)' };
    moved.forEach(function (m) { hrWrite_(m.row, { enc: m.enc }); }); // 먼저 다시 암호화하고
    props.setProperty('hrKey', key.raw); // 그다음 열쇠를 바꿔요
    forgetHr_();
  } finally {
    lock.releaseLock();
  }
  logSuspect_('(시트 메뉴)', '주민번호 열쇠 되살림', '풀림 ' + (open + moved.length) + '명' + (lost ? ' · 못 풂 ' + lost + '명' : ''));
  var msg = '열쇠를 되살렸어요. ' + (rows.length ? '저장된 주민번호 ' + (open + moved.length) + '명을 다시 볼 수 있어요.' : '아직 저장된 주민번호가 없어서 맞는 열쇠인지는 확인하지 못했어요.');
  if (moved.length) msg += ' (그중 ' + moved.length + '명은 지금 열쇠로 저장돼 있어서 되살린 열쇠로 다시 저장했어요)';
  if (lost) msg += '\n' + lost + '명은 이 열쇠로도 안 풀려요. 그 직원들에게 주민번호를 다시 받아 주세요.';
  if (!curRaw) msg += '\n이제 시트 메뉴 출퇴근 → setup 실행을 다시 눌러 주세요.';
  return { ok: true, msg: msg, open: open + moved.length, moved: moved.length, lost: lost };
}

function hrKeyFresh_() {
  if (PropertiesService.getScriptProperties().getProperty('hrKey')) return 0; // 열쇠가 있으면 아무것도 안 해요
  var n = hrEncCount_();
  hrKey_(true, true);
  logSuspect_('(시트 메뉴)', '주민번호 열쇠 새로 만듦', '예전 열쇠로 저장된 ' + n + '명은 못 풀어요');
  return n;
}

function hrKeyShowText_(info, canPaste) {
  return '지금 쓰는 주민번호 열쇠예요. 아래 44글자를 빠짐없이 복사해서 시트 밖 안전한 곳에 보관해 두세요(비밀번호 관리 앱, 사장님만 보는 메모, 종이 등).\n\n' +
    info.key + '\n\n' +
    '· 이 열쇠가 있어야 저장된 주민번호(' + info.open + '명)를 볼 수 있어요. Apps Script를 새로 만들거나 사본·백업 파일을 쓰게 되면 이 열쇠를 넣어야 해요.\n' +
    (info.count > info.open ? '· ' + (info.count - info.open) + '명은 이 열쇠로 안 풀려요. 그 직원들에게 주민번호를 다시 받아 주세요.\n' : '') +
    '· 시트 안이나 단톡방처럼 다른 사람도 보는 곳에는 적지 마세요. 시트와 열쇠를 같이 가진 사람은 주민번호를 모두 볼 수 있어요.' +
    (canPaste ? '\n\n적어 둔 열쇠가 맞는지 볼 때나 열쇠를 되살릴 때는 아래 칸에 붙여넣고 [확인]을 누르세요(맞게 적었으면 "지금 쓰는 열쇠와 같아요"가 나와요). 다 적었으면 [취소]를 눌러 닫으세요.' : '');
}

function hrKeyLostText_(info) {
  return '주민번호 열쇠가 없어요. 그래서 저장된 주민번호 ' + info.count + '명을 지금은 볼 수 없고, 새 주민번호도 저장할 수 없어요(setup도 멈춰요).\n\n' +
    '백업해 둔 열쇠(44글자)를 아래 칸에 붙여넣고 [확인]을 누르세요. 저장된 번호로 맞는 열쇠인지 확인한 뒤에 넣어요.\n' +
    '· 이 파일이 사본·백업이면 원본 시트의 같은 메뉴에서 열쇠를 볼 수 있어요.\n' +
    '· 예전 Apps Script 프로젝트가 남아 있으면 그 프로젝트 설정(톱니바퀴) → 스크립트 속성의 hrKey 값이 열쇠예요.\n\n' +
    '끝내 못 찾으면 아래 칸에 새로 시작 이라고 적으세요. 새 열쇠를 만들고, 이미 받은 주민번호는 직원들에게 다시 받아야 해요.';
}

function menuHrKey() {
  var ui = SpreadsheetApp.getUi(); // 시트 메뉴에서만(웹 화면에서 부르면 여기서 멈춰요)
  if (!ownerRun_()) throw new Error('주민번호 열쇠는 시트 메뉴에서만 볼 수 있어요.');
  var title = '주민번호 열쇠 백업·되살리기';
  var set = settings_();
  if (!set.adminPin) { ui.alert(title, '먼저 [설정] 탭에 관리자PIN을 넣어 주세요.', ui.ButtonSet.OK); return 'nopin'; }
  var p = ui.prompt(title, '주민번호 열쇠는 사장님만 봐야 해요. 관리자 비밀번호를 넣어 주세요.', ui.ButtonSet.OK_CANCEL);
  if (p.getSelectedButton() !== ui.Button.OK) return 'cancel';
  if (String(p.getResponseText() || '').trim() !== set.adminPin) {
    logSuspect_('(시트 메뉴)', '주민번호 열쇠 비밀번호 틀림', '');
    ui.alert(title, '관리자 비밀번호가 틀렸어요. 열쇠는 보여주지 않았어요.', ui.ButtonSet.OK);
    return 'wrong';
  }
  var info = hrKeyInfo_();
  if (!info.key && !info.count) { hrKey_(true); info = hrKeyInfo_(); } // 저장된 번호가 아직 없으면 지금 만들어서 보여줘요
  if (info.key) logSuspect_('(시트 메뉴)', '주민번호 열쇠 보기', '');
  var r = ui.prompt(title, info.key ? hrKeyShowText_(info, true) : hrKeyLostText_(info), ui.ButtonSet.OK_CANCEL);
  var text = String(r.getResponseText() || '').trim();
  if (r.getSelectedButton() !== ui.Button.OK || !text) return info.key ? 'shown' : 'cancel';
  if (!info.key && text.replace(/\s+/g, '') === '새로시작') {
    var yes = ui.alert(title, '정말 새 열쇠를 만들까요?\n이미 받은 주민번호 ' + info.count + '명은 영영 볼 수 없게 돼요. 직원들에게 다시 받아야 해요(직원 화면 [내 인사 정보]나 사장님 화면 인사 카드).', ui.ButtonSet.YES_NO);
    if (yes !== ui.Button.YES) return 'cancel';
    hrKeyFresh_();
    ui.alert(title, '새 열쇠를 만들었어요. 이제 setup을 다시 실행해 주세요.\n\n' + hrKeyShowText_(hrKeyInfo_(), false), ui.ButtonSet.OK);
    return 'fresh';
  }
  var res = hrKeyRestore_(text);
  ui.alert(title, res.msg, ui.ButtonSet.OK);
  return res.ok ? (res.same ? 'same' : 'restored') : 'bad';
}

function rrnSeen_(set, name) {
  notify_(set, '주민번호 전체 보기 (' + nowKst_().time + ')', name + ' 님 주민번호 전체를 사장님 화면에서 봤어요.\n사장님이 본 게 아니면 시트 [설정] 탭의 관리자PIN을 바로 바꿔 주세요.', { silent: true });
}

var ADMIN_DEVS_ = { key: 'adminDevs', max: 20, perHour: 5 };
function adminDevNew_(set, dev) {
  try {
    var nodev = !dev;
    var cache = CacheService.getScriptCache(), ck = 'admdev:' + (dev || 'nodev');
    if (cache.get(ck)) return false; // 6시간 안에 본 폰은 속성을 다시 안 읽어요
    var props = PropertiesService.getScriptProperties();
    var list = String(props.getProperty(ADMIN_DEVS_.key) || '').split(',').filter(String);
    if (nodev && !list.length) return false; // 아직 사장님 폰을 한 번도 못 봤어요(처음 설치·예전 화면)
    if (!nodev && list.indexOf(dev) >= 0) { cache.put(ck, '1', 21600); return false; }
    var n = Number(cache.get('admdev:n') || 0);
    if (n >= ADMIN_DEVS_.perHour) return false;
    cache.put('admdev:n', String(n + 1), 3600);
    if (!nodev) {
      list.push(dev);
      props.setProperty(ADMIN_DEVS_.key, list.slice(-ADMIN_DEVS_.max).join(','));
    }
    cache.put(ck, '1', 21600);
    notify_(set, (nodev ? '사장님 화면 밖에서 관리자 비밀번호로 들어왔어요' : '처음 보는 폰에서 사장님 화면에 들어왔어요') + ' (' + nowKst_().time + ')',
      (nodev ? '사장님 화면을 거치지 않고 관리자 비밀번호로 앱 기능을 불렀어요(아주 오래 열어 둔 예전 화면이 아니면 사장님이 한 일이 아니에요).'
        : '사장님이 새 폰·PC로 들어왔거나 브라우저 기록을 지운 거면 괜찮아요.') +
      '\n모르는 일이면 시트 [설정] 탭의 관리자PIN을 바로 바꿔 주세요(바꾸면 다른 폰은 모두 다시 들어와야 해요).' +
      (n + 1 === ADMIN_DEVS_.perHour ? '\n※ 한 시간 안에 처음 보는 폰이 ' + ADMIN_DEVS_.perHour + '번 들어와서, 한동안은 이 알림을 더 안 보내요.' : ''));
    return true;
  } catch (err) {
    console.error(err);
    return false;
  }
}

var BACKUP_DIR = '출퇴근 백업', BACKUP_KEEP = 8;
var BACKUP_ = { week: 'backup:week', folder: 'backup:folder' };

function dataGuard_(set, now) {
  try { hrKeyWatch_(set, now); } catch (err) { console.error(err); }
  try { weeklyBackup_(set, now); } catch (err2) { stepFail_('주간 백업', err2); }
}

function isoWeek_(date) {
  var thu = addDays_(date, 4 - (dowOf_(date) || 7));
  var y = thu.slice(0, 4);
  return y + '-W' + pad2_(Math.floor(daysBetween_(y + '-01-01', thu) / 7) + 1);
}

function weeklyBackup_(set, now) {
  if (set.backup === '끔' || now.min < 3 * 60 || now.min >= 6 * 60) return '';
  var props = PropertiesService.getScriptProperties(), week = isoWeek_(now.date);
  if (props.getProperty(BACKUP_.week) === week) return '';
  var id = book_().getId(), name = BACKUP_DIR + ' ' + now.date, folder, copy;
  try {
    folder = backupFolder_(props);
    copy = DriveApp.getFileById(id).makeCopy(name, folder);
  } catch (err) {
    throw new Error('드라이브 [' + BACKUP_DIR + '] 폴더에 사본을 못 만들었어요. 시트 메뉴 출퇴근 → setup 실행을 한 번 눌러 드라이브 권한을 허용했는지 확인해 주세요. (' + String(err && err.message || err).slice(0, 80) + ')');
  }
  props.setProperty(BACKUP_.week, week); // 만들었으면 이번 주는 끝(아래 정리가 안 돼도 또 만들지 않게)
  try {
    copy.setDescription(backupNote_(id));
    backupPrune_(folder, id);
  } catch (err2) {
    throw new Error('이번 주 백업(' + name + ')은 만들었는데 오래된 백업을 정리하지 못했어요. 다음 주에 다시 해 봐요. (' + String(err2 && err2.message || err2).slice(0, 80) + ')');
  }
  return name;
}

function backupNote_(id) {
  return '출퇴근 앱이 매주 자동으로 만든 백업이에요. 최근 ' + BACKUP_KEEP + '개만 남기고 오래된 것은 휴지통으로 옮겨요. (원본 ' + id + ')';
}

function backupFolder_(props) {
  var id = props.getProperty(BACKUP_.folder) || '', f = null;
  if (id) {
    try { f = DriveApp.getFolderById(id); } catch (err) { f = null; } // 아주 지운 폴더
    if (f && (f.isTrashed() || !mineFolder_(f))) f = null; // 휴지통에 있거나 사장님 것이 아니면(예전 버전이 남의 폴더를 기억했을 수 있어요) 다시 찾아요
  }
  if (!f) {
    var it = DriveApp.searchFolders("title = '" + BACKUP_DIR + "' and 'me' in owners and trashed = false");
    if (it.hasNext()) f = it.next();
  }
  if (!f) f = DriveApp.createFolder(BACKUP_DIR);
  if (f.getId() !== id) props.setProperty(BACKUP_.folder, f.getId());
  return f;
}

function mineFolder_(f) {
  try {
    var o = f.getOwner(), me = Session.getEffectiveUser().getEmail();
    return !!(o && me && String(o.getEmail()).toLowerCase() === String(me).toLowerCase());
  } catch (err) {
    console.error(err);
    return true;
  }
}

function backupPrune_(folder, id) {
  var mine = [], it = folder.getFiles(), mark = '(원본 ' + id + ')';
  while (it.hasNext()) {
    var f = it.next();
    if (f.isTrashed() || !/^출퇴근 백업 \d{4}-\d{2}-\d{2}$/.test(f.getName()) || String(f.getDescription() || '').indexOf(mark) < 0) continue;
    mine.push({ f: f, at: f.getDateCreated().getTime(), name: f.getName() });
  }
  mine.sort(function (a, b) { return b.at - a.at || (a.name < b.name ? 1 : a.name > b.name ? -1 : 0); });
  mine.slice(BACKUP_KEEP).forEach(function (x) { x.f.setTrashed(true); });
  return Math.max(mine.length - BACKUP_KEEP, 0);
}


var INV_ = {
  key: 'invKey', genKey: 'invGenKey', active: 'inv:active', since: 'inv:since', seen: 'inv:seen', url: 'inv:url', mark: 'inv:r:', badKey: 'inv:bk',
  fail: 'inv:f:', adminFail: 'inv:fa', daily: 'inv:d:', watch: 'inv:w', status: 'inv:st', dir: 'inv:dir:', full: 'inv:full', ledger: 'inv:ledger', vault: 'inv:vault', vaultOld: 'inv:vault_old',
  ledgerSent: 'inv:ledger_sent',
  max: 5657944, opMax: 65536, urlMax: 200, seenMs: 300000, markSec: 600, badKeySec: 21600,
  names: 50, atPast: 16 * 86400000, atAhead: 300000, failMs: 3600000, nameFails: 30, adminFails: 10, nameMax: 60, lockMs: 1000,
  partMax: 4194304, seqMax: 99999, dayBytes: 314572800, manifestMax: 262144, pruneMax: 20, keepDays: 30, keepMonths: 12, photoDays: 14,
};
var INV_MSG_ = {
  bad_key: '연결 키가 달라요.',
  bad_request: '요청 모양이 틀려요.',
  unknown_op: '모르는 기능이에요.',
  not_active: '이 PC는 지금 재고 서버가 아니에요.',
  no_such_name: '직원 명단에 없는 이름이에요.',
  sample_name: '예시직원으로는 들어올 수 없어요.',
  dup_name: '같은 이름이 둘 있어요. 사장님께 말해 주세요.',
  bad_pin: '비밀번호가 틀렸어요.',
  no_pin: '아직 출퇴근 비밀번호가 없어요. 출퇴근 앱에서 먼저 정해 주세요(첫 출근을 찍을 때나 [시작하기]에서).',
  name_locked: '비밀번호를 여러 번 틀려서 1시간 동안 막혔어요.',
  bad_admin_pin: '관리자 비밀번호가 틀렸어요.',
  weak_admin_pin: '관리자 비밀번호가 너무 쉬워요. 출퇴근 [설정]의 관리자PIN을 6자리 이상으로 바꿔 주세요.',
  admin_locked: '관리자 비밀번호를 여러 번 틀려서 1시간 동안 막혔어요.',
  bad_alert_code: '모르는 알림이에요.',
  bad_backup_id: '백업 이름이 규칙과 달라요.',
  bad_hash: '조각이 받은 것과 달라요.',
  parts_missing: '조각이 덜 왔어요.',
  quota_day: '오늘 받을 수 있는 백업 양을 넘었어요.',
  no_backup: '그 백업이 없어요.',
  no_update: '그 판이 없어요.',
  not_owner: '사장님 드라이브의 폴더·파일이 아니에요.',
  bad_status_field: '상태에 받을 수 없는 칸이 있어요.',
  no_public_url: '공개 주소를 아직 몰라요.',
  ledger_unset: '아직 판매 장부가 연결되지 않았어요.',
  ledger_access: '판매 장부를 열 수 없어요. 출퇴근 스크립트 계정에 장부 편집 권한이 있어야 해요.',
  ledger_no_tab: '판매 장부에 그 탭이 없어요.',
  ledger_shape: '판매 장부의 칸이 약속과 달라요.',
  ledger_busy: '판매 장부가 바빠요. 잠깐 뒤 다시 넣어요.',
  vault_exists: '이미 다른 열쇠가 맡겨져 있어요.',
  no_vault: '맡긴 열쇠가 없어요.',
  internal: '출퇴근 쪽에서 오류가 났어요.',
};
var INV_RE_ = {
  req: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  hex: /^[0-9a-f]{32}$/,
  url: /^https:\/\/inv[a-z0-9-]*(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/,
  sha: /^[0-9a-f]{64}$/,
  b64: /^[A-Za-z0-9+\/]+={0,2}$/,
};
var INV_OPS_ = {
  hello: { fn: invOpHello_, noEpoch: true },
  roster: { fn: invOpRoster_ },
  today: { fn: invOpToday_ },
  login: { fn: invOpLogin_ },
  alert: { fn: invOpAlert_ },
  admin: { fn: invOpAdmin_, free: true, noEpoch: true },
  claim: { fn: invOpClaim_, free: true, noEpoch: true },
  backup_part: { fn: invOpBackupPart_, max: INV_.max },
  backup_done: { fn: invOpBackupDone_, max: INV_.manifestMax + INV_.opMax },
  backup_list: { fn: invOpBackupList_, free: true, noEpoch: true },
  backup_get: { fn: invOpBackupGet_, free: true, noEpoch: true },
  status: { fn: invOpStatus_ },
  update_info: { fn: invOpUpdateInfo_ },
  update_part: { fn: invOpUpdatePart_ },
  probe: { fn: invOpProbe_ },
  ledger_set: { fn: invOpLedgerSet_ },
  ledger_add: { fn: invOpLedgerAdd_ },
  ledger_lists: { fn: invOpLedgerLists_ },
  vault_put: { fn: invOpVaultPut_ },
  vault_get: { fn: invOpVaultGet_, free: true, noEpoch: true },
};

function invDoor_(e) {
  var body = e && e.postData ? e.postData.contents : null;
  if (typeof body !== 'string' || body.length > INV_.max) throw invErr_('bad_request');
  var b;
  try { b = JSON.parse(body); } catch (err) { throw invErr_('bad_request'); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw invErr_('bad_request');
  var sp = PropertiesService.getScriptProperties();
  var all = sp.getProperties();
  var now = Date.now(), day = invDay_(now).date;
  var key = all[INV_.key];
  if (typeof key !== 'string' || !key || !invSame_(b.key, key)) {
    var cache = CacheService.getScriptCache();
    var bk = String(cache.get(INV_.badKey) || '').split('|');
    cache.put(INV_.badKey, day + '|' + (bk[0] === day ? (Number(bk[1]) || 0) + 1 : 1), INV_.badKeySec);
    throw invErr_('bad_key');
  }
  var ep = b.epoch == null ? null : b.epoch;
  if (typeof b.op !== 'string' || typeof b.req !== 'string' || !INV_RE_.req.test(b.req) || typeof b.server !== 'string' ||
    !INV_RE_.hex.test(b.server) || (ep !== null && (typeof ep !== 'string' || !INV_RE_.hex.test(ep)))) throw invErr_('bad_request');
  if (!Object.prototype.hasOwnProperty.call(INV_OPS_, b.op)) throw invErr_('unknown_op');
  var op = INV_OPS_[b.op];
  if (body.length > (op.max || INV_.opMax) || (ep === null && !op.noEpoch)) throw invErr_('bad_request');
  var c = { op: b.op, req: b.req, server: b.server, epoch: ep, b: b, now: now, day: day, all: all, sp: sp, seen: null, trashed: 0 };
  if (!op.free && b.server !== all[INV_.active]) {
    if (all[INV_.active]) {
      c.seen = CacheService.getScriptCache().get(INV_.mark + c.req);
      if (!invSeen_(c, 'not_active')) {
        try {
          invTell_(c, 'not_active', {}, {});
        } catch (err) {
        }
        invMark_(c, 'not_active');
      }
    }
    throw invErr_('not_active');
  }
  try {
    c.seen = CacheService.getScriptCache().get(INV_.mark + c.req);
    var out = op.fn(c) || {}, res = { ok: true };
    Object.keys(out).forEach(function (k) { res[k] = out[k]; });
    return res;
  } catch (err) {
    if (err && !err.inv) err.invOp = c.op;
    throw err;
  }
}

function invErr_(code, extra) {
  var err = new Error(code);
  err.inv = { code: code, extra: extra };
  return err;
}

function invSame_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function invDay_(ms) {
  var d = new Date(ms + 9 * 3600 * 1000);
  return { date: d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate()), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

function invMark_(c, v) { CacheService.getScriptCache().put(INV_.mark + c.req, c.op + ':' + v, INV_.markSec); }
function invSeen_(c, v) { return c.seen === c.op + ':' + v; }

function invOpHello_(c) {
  var url = c.b.public_url;
  if (url != null && (typeof url !== 'string' || url.length > INV_.urlMax || !INV_RE_.url.test(url))) throw invErr_('bad_request');
  var seen = {};
  try { seen = JSON.parse(c.all[INV_.seen]) || {}; } catch (err) { seen = {}; }
  var had = seen.epoch == null ? null : seen.epoch;
  var epoch = c.epoch === null ? had : c.epoch;
  if (epoch !== had || c.now - (Number(seen.at) || 0) >= INV_.seenMs) c.sp.setProperty(INV_.seen, JSON.stringify({ at: c.now, epoch: epoch }));
  if (url != null && url !== c.all[INV_.url]) c.sp.setProperty(INV_.url, url);
  return { code_ver: CODE_VER, needs_redeploy: String(c.all[HEALTH_.ver] || '').split(',').indexOf(CODE_VER) > 0 };
}

function invUtf8_(s) { return Utilities.newBlob(String(s)).getBytes(); }
function invHex_(bytes) {
  var o = '';
  for (var i = 0; i < bytes.length; i++) o += ('0' + (bytes[i] & 0xff).toString(16)).slice(-2);
  return o;
}

function invRandom32_() {
  var seed = Utilities.getUuid() + Utilities.getUuid() + Date.now() + Math.random();
  return u8_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seed));
}

function invGenKey_(c) {
  var have = c.all[INV_.genKey];
  if (have) return u8_(Utilities.base64Decode(have));
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw invErr_('internal');
  var k;
  try {
    k = c.sp.getProperty(INV_.genKey);
    if (!k) {
      k = Utilities.base64Encode(s8_(invRandom32_()));
      c.sp.setProperty(INV_.genKey, k);
    }
  } finally {
    lock.releaseLock();
  }
  return u8_(Utilities.base64Decode(k));
}

function invGen_(key, name, pin, start) {
  var text = 'gp-gen-v1\n' + name + '\n' + pin + '\n' + start;
  return invHex_(u8_(Utilities.computeHmacSha256Signature(s8_(invUtf8_(text)), s8_(key))).slice(0, 16));
}

function invNameKey_(name) { return String(name).replace(/\s+/g, ''); }

function invPeople_(c) {
  return memo_('invPeople', function () {
    var names = storeNames_(), dates = hrDates_(), rows = [], byKey = Object.create(null), key = null;
    staff_().forEach(function (p) {
      if (!p.active) return;
      var k = invNameKey_(p.name);
      var r = { name: p.name, key: k, store: p.store ? (Object.prototype.hasOwnProperty.call(names, p.store) && names[p.store] ? names[p.store] : p.store) : null,
        pin: p.pin, dup: false, sample: p.name === '예시직원', test: p.name === TEST_NAME, gen: null };
      rows.push(r);
      if (Object.prototype.hasOwnProperty.call(byKey, k)) byKey[k].push(r); else byKey[k] = [r];
    });
    rows.forEach(function (r) {
      r.dup = byKey[r.key].length > 1;
      if (r.dup || r.sample) return;
      if (!key) key = invGenKey_(c);
      var d = Object.prototype.hasOwnProperty.call(dates, r.name) ? dates[r.name] : null;
      r.gen = invGen_(key, r.name, r.pin, (d && d.start) || '');
    });
    return { rows: rows, byKey: byKey };
  });
}

function invOpRoster_(c) {
  var seen = {}, staff = [];
  invPeople_(c).rows.forEach(function (r) {
    if (r.sample || Object.prototype.hasOwnProperty.call(seen, r.name)) return;
    seen[r.name] = true;
    staff.push({ name: r.name, home_store: r.store, test: r.test, gen: r.gen, dup: r.dup });
  });
  return { staff: staff, stores: stores_().map(function (st) { return st.name; }) };
}

function invLogIndex_(dates) {
  var tail = logTail_(), yday = addDays_(nowKst_().date, -1), need = {}, old = false, idx = {};
  dates.forEach(function (d) { need[d] = true; if (d < yday) old = true; });
  function put(vals) {
    vals.forEach(function (v) {
      var d = parseDate_(v[C.date]);
      if (need[d]) idx[d + '|' + String(v[C.name]).trim()] = v;
    });
  }
  if (tail.first > 2 && old) put(sheet_(SHEETS.log).getRange(2, 1, tail.first - 2, LOG_HEAD.length).getDisplayValues());
  put(tail.vals);
  return idx;
}

function invWork_(row, idx, t) {
  var cell = function (v, i) { return String(v[i] == null ? '' : v[i]).trim(); };
  var date = t.date, v = idx[date + '|' + row.name];
  if (!v || !cell(v, C.tIn)) {
    date = addDays_(t.date, -1);
    v = t.min < 300 ? idx[date + '|' + row.name] : null;
    if (!v || !cell(v, C.tIn) || cell(v, C.tOut)) return { working: false, work_store: null, guess: false, work_date: null };
  }
  var names = storeNames_(), place = cell(v, C.place), s = place || cell(v, C.store);
  s = s ? (Object.prototype.hasOwnProperty.call(names, s) && names[s] ? names[s] : s) : row.store;
  return { working: true, work_store: s || null, guess: !place, work_date: date };
}

function invOpToday_(c) {
  var names = c.b.names, at = c.b.at == null ? c.now : c.b.at;
  if (!Array.isArray(names) || names.length > INV_.names || names.some(function (n) { return typeof n !== 'string'; }) ||
    typeof at !== 'number' || Math.floor(at) !== at || at < c.now - INV_.atPast || at > c.now + INV_.atAhead) throw invErr_('bad_request');
  var t = invDay_(at), rows = invPeople_(c).rows;
  var idx = invLogIndex_(t.min < 300 ? [t.date, addDays_(t.date, -1)] : [t.date]);
  return {
    people: names.map(function (name) {
      var r = rows.filter(function (x) { return x.name === name && !x.sample; })[0];
      if (!r || r.dup) {
        return { name: name, found: false, dup: !!r, gen: null, home_store: null, test: false, working: false, work_store: null, guess: false, work_date: null };
      }
      var w = invWork_(r, idx, t);
      return { name: name, found: true, dup: false, gen: r.gen, home_store: r.store, test: r.test,
        working: w.working, work_store: w.work_store, guess: w.guess, work_date: w.work_date };
    }),
  };
}

function invBump_(c, key, step) {
  var lock = LockService.getScriptLock(), got = !c.lockMiss && lock.tryLock(INV_.lockMs);
  if (!got) c.lockMiss = true;
  try {
    var old = c.sp.getProperty(key);
    var v = typeof step === 'function' ? step(old) : String(Number(old || 0) + step);
    if (v === null) c.sp.deleteProperty(key); else c.sp.setProperty(key, v);
    return v;
  } finally {
    if (got) lock.releaseLock();
  }
}

function invFail_(raw, now) {
  var st = null;
  try { st = JSON.parse(raw); } catch (err) { st = null; }
  var s = Number(st && st.s) || 0, n = Number(st && st.n) || 0, u = Number(st && st.u) || 0;
  if ((u > 0 && u <= now) || (u === 0 && now - s >= INV_.failMs)) return { s: 0, n: 0, u: 0 };
  return { s: s, n: n, u: u };
}

function invFailHit_(c, key, limit) {
  var st;
  invBump_(c, key, function (old) {
    st = invFail_(old, c.now);
    if (!st.n) st.s = c.now;
    st.n++;
    if (st.n === limit + 1) st.u = c.now + INV_.failMs;
    return JSON.stringify(st);
  });
  return { n: st.n, locked: st.n === limit + 1 };
}

function invRetry_(st, now) { return st.u > now ? Math.ceil((st.u - now) / 1000) : 0; }

function invOpLogin_(c) {
  if (invSeen_(c, 'bad_pin')) throw invErr_('bad_pin');
  var name = c.b.name, pin = c.b.pin, key = typeof name === 'string' ? invNameKey_(name) : '';
  if (!key || key.length > INV_.nameMax || typeof pin !== 'string' || !pin.trim()) throw invErr_('bad_request');
  if (key === '예시직원') throw invErr_('sample_name');
  var byKey = invPeople_(c).byKey;
  if (!Object.prototype.hasOwnProperty.call(byKey, key)) throw invErr_('no_such_name');
  if (byKey[key].length > 1) throw invErr_('dup_name');
  var r = byKey[key][0], fk = INV_.fail + r.gen;
  var wait = invRetry_(invFail_(c.all[fk], c.now), c.now);
  if (wait > 0) throw invErr_('name_locked', { retry_after_s: wait });
  if (!r.pin) throw invErr_('no_pin');
  if (!invSame_(pin.trim(), r.pin)) {
    invFailHit_(c, fk, INV_.nameFails);
    invBump_(c, INV_.daily + c.day + ':pin:' + r.name, 1);
    invMark_(c, 'bad_pin');
    throw invErr_('bad_pin');
  }
  var t = invDay_(c.now);
  return {
    person: { name: r.name, home_store: r.store, test: r.test, gen: r.gen,
      manager_of: stores_().filter(function (st) { return st.managers.indexOf(r.name) >= 0; }).map(function (st) { return st.name; }) },
    today: invWork_(r, invLogIndex_([t.date, addDays_(t.date, -1)]), t),
  };
}

var INV_ALERT_ = {
  login_fail_name: { t: '재고 로그인: {name} 님 이름으로 오늘 비밀번호를 {n}번 틀렸어요. 누가 맞혀 보는 중일 수 있어요.', cap: 2, srv: true, need: ['name', 'n'] },
  login_fail_all: { t: '재고 로그인: 최근 1시간에 비밀번호를 {n}번 틀렸어요. 누가 맞혀 보는 중일 수 있어요.', cap: 4, srv: true, need: ['n'] },
  admin_fail: { t: '재고 PC 화면: 관리자 비밀번호를 오늘 {n}번 틀렸어요.', cap: 3, srv: true, need: ['n'] },
  new_browser: { t: '재고 PC 화면: 새 브라우저에서 {name} 님이 로그인했어요.', cap: 10, srv: true, need: ['name'] },
  disk_low: { t: '재고 서버 PC의 디스크가 {n}MB밖에 안 남았어요.', cap: 1, srv: true, need: ['n'] },
  pc_down: { t: '재고 서버 PC가 꺼졌거나 인터넷이 끊긴 것 같아요', cap: 0, srv: false, need: [] },
  pc_back: { t: '재고 서버가 다시 연결됐어요', cap: 0, srv: false, need: [] },
  tunnel_down: { t: '재고 서버는 켜져 있는데 밖에서 주소가 안 열려요. 연결 프로그램을 확인해 주세요', cap: 0, srv: false, need: [] },
  backup_stale: { t: '재고 백업이 하루 넘게 안 됐어요', cap: 1, srv: false, need: [] },
  sac_on: { t: "재고 서버 PC의 스마트 앱 컨트롤이 켜져 있거나 '평가' 중이에요. '끔'으로 바꿔 주세요(켜져 있으면 다음 시작부터 서버가 막혀요)", cap: 1, srv: false, need: [] },
  drive_low: { t: '구글 드라이브 남은 공간이 1GB 아래예요. 재고 백업이 멈출 수 있어요', cap: 1, srv: false, need: [] },
  clock_off: { t: '재고 서버 PC 시계가 {n}분 틀려요', cap: 1, srv: false, need: ['n'] },
  not_active: { t: '재고 서버가 아닌 PC가 연결하고 있어요. 새 PC를 설치하는 중이 아니면 확인해 주세요', cap: 2, srv: false, need: [] },
  admin_locked: { t: '재고용 관리자 비밀번호를 1시간에 10번 넘게 틀려서 1시간 동안 막았어요', cap: 3, srv: false, need: [] },
  sales_fail: { t: '판매 자료: 오늘 제로노트 자료를 못 받았어요. 어제 자료로 상담해요.', cap: 1, srv: true, need: [] },
  device_wait: { t: '재고: 새 기기가 승인을 기다려요({name})', cap: 10, srv: true, need: ['name'] }, // 화면 U5: 새 가게 폰·PC 브라우저가 승인 대기에 들어감
  ledger_stuck: { t: '판매 접수: 장부에 10분 넘게 못 넣은 접수가 {n}건 있어요. 재고 PC [접수]를 봐 주세요.', cap: 3, srv: true, need: ['n'] }, // 판매 ② 약속 4-6
};

function invTell_(c, code, vars, opts) {
  var a = INV_ALERT_[code], o = opts || {}, v = vars || {};
  var cell = INV_.daily + c.day + ':a:' + code + (o.capName ? ':' + o.capName : '');
  if (a.cap > 0 && Number(c.sp.getProperty(cell) || 0) >= a.cap) return false;
  var text = a.t.replace('{name}', function () { return v.name; }).replace('{n}', function () { return v.n; });
  if (!notify_(settings_(), '재고 서버', text + ' (코드: ' + code + ')', o.silent ? { silent: true } : undefined)) return false;
  if (a.cap > 0) invBump_(c, cell, 1);
  return true;
}

function invOpAlert_(c) {
  if (invSeen_(c, 'sent')) return { sent: true };
  if (invSeen_(c, 'unsent')) return { sent: false };
  var code = c.b.code;
  if (typeof code !== 'string' || !Object.prototype.hasOwnProperty.call(INV_ALERT_, code) || !INV_ALERT_[code].srv) throw invErr_('bad_alert_code');
  var a = INV_ALERT_[code], vars = {};
  a.need.forEach(function (f) {
    var x = c.b[f];
    if (f === 'n') {
      if (typeof x !== 'number' || x % 1 !== 0 || x < 0 || x > 99999) throw invErr_('bad_request');
    } else {
      var ok = typeof x === 'string' && (code === 'new_browser' && x === '관리자');
      if (!ok && typeof x === 'string') invPeople_(c).rows.forEach(function (r) { if (r.name === x) ok = true; });
      if (!ok) throw invErr_('bad_request');
    }
    vars[f] = x;
  });
  var sent = invTell_(c, code, vars, code === 'login_fail_name' ? { capName: vars.name } : {});
  invMark_(c, sent ? 'sent' : 'unsent');
  return { sent: sent };
}

function invAdmin_(c, pin) {
  if (invSeen_(c, 'bad_admin_pin')) throw invErr_('bad_admin_pin');
  var wait = invRetry_(invFail_(c.all[INV_.adminFail], c.now), c.now);
  if (wait > 0) throw invErr_('admin_locked', { retry_after_s: wait });
  if (typeof pin !== 'string' || !pin.trim()) throw invErr_('bad_request');
  var adminPin = settings_().adminPin;
  if (!invSame_(pin.trim(), adminPin)) {
    var hit = invFailHit_(c, INV_.adminFail, INV_.adminFails);
    invBump_(c, INV_.daily + c.day + ':adm', 1);
    invMark_(c, 'bad_admin_pin');
    if (hit.locked) invTell_(c, 'admin_locked', {}, {});
    throw invErr_('bad_admin_pin');
  }
  if (weakAdminPin_(adminPin)) throw invErr_('weak_admin_pin');
}

function invOpAdmin_(c) {
  invAdmin_(c, c.b.pin);
  return {};
}

function invOpClaim_(c) {
  invAdmin_(c, c.b.admin_pin);
  if (c.all[INV_.active] !== c.server) {
    c.sp.setProperty(INV_.since, String(c.now));
    c.sp.setProperty(INV_.seen, JSON.stringify({ at: c.now, epoch: c.epoch }));
    c.sp.deleteProperty(INV_.watch);
    c.sp.deleteProperty(INV_.status);
    c.sp.setProperty(INV_.active, c.server);
  }
  return { claimed: true };
}

var INV_DIR_ = { backup: '재고 백업', update: '재고 서버 업데이트', photos: '사진' };

function invMe_() {
  try {
    return String(Session.getEffectiveUser().getEmail() || '');
  } catch (err) {
    return '';
  }
}

function invMine_(item) {
  try {
    var o = item.getOwner(), me = invMe_();
    return !!(o && me && String(o.getEmail()).toLowerCase() === me.toLowerCase());
  } catch (err) {
    return false;
  }
}

function invFolder_(c, kind) {
  if (!invMe_()) throw invErr_('not_owner');
  var name = INV_DIR_[kind], key = INV_.dir + kind, id = c.all[key] || '', f = null, seen = false;
  if (id) {
    try { f = DriveApp.getFolderById(id); } catch (err) { f = null; }
    if (f && (f.isTrashed() || !invMine_(f))) f = null;
  }
  if (!f) {
    var it = DriveApp.searchFolders("title = '" + name + "' and 'me' in owners and trashed = false");
    while (!f && it.hasNext()) {
      var x = it.next();
      seen = true;
      if (invMine_(x)) f = x;
    }
    if (!f && seen) throw invErr_('not_owner');
    if (!f) f = DriveApp.createFolder(name);
  }
  if (f.getId() !== id) c.sp.setProperty(key, f.getId());
  return f;
}

function invSub_(parent, name, create) {
  var it = parent.getFoldersByName(name);
  while (it.hasNext()) {
    var f = it.next();
    if (f.isTrashed()) continue;
    if (!invMine_(f)) throw invErr_('not_owner');
    return f;
  }
  return create ? parent.createFolder(name) : null;
}

function invFiles_(folder, name) {
  var out = [], it = folder.getFilesByName(name);
  while (it.hasNext()) {
    var f = it.next();
    if (f.isTrashed()) continue;
    if (!invMine_(f)) throw invErr_('not_owner');
    out.push(f);
  }
  return out;
}

function invDelete_(c, item) {
  try {
    var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + item.getId(),
      { method: 'delete', headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    var code = res.getResponseCode();
    if (code === 204 || code === 200 || code === 404) return;
  } catch (err) {
  }
  item.setTrashed(true);
  c.trashed++;
}

function invPut_(c, folder, name, blob, desc) {
  invFiles_(folder, name).forEach(function (f) { invDelete_(c, f); });
  var f = folder.createFile(blob);
  if (desc) f.setDescription(desc);
  return f;
}

function invBackupId_(id) {
  if (typeof id !== 'string') return null;
  var m = /^delta-([0-9a-f]{32})-([AB])$/.exec(id), kind = 'full';
  if (m) return { kind: 'delta', date: '', epoch: m[1], slot: m[2] };
  m = /^db-(\d{4})(\d{2})(\d{2})-([01]\d|2[0-3])[0-5]\d[0-5]\d-([0-9a-f]{32})$/.exec(id);
  if (!m) {
    kind = 'photos';
    m = /^photos-(\d{4})(\d{2})(\d{2})-([01]\d|2[0-3])[0-5]\d[0-5]\d$/.exec(id);
  }
  var date = m ? parseDate_(m[1] + '-' + m[2] + '-' + m[3]) : '';
  return date ? { kind: kind, date: date, epoch: kind === 'full' ? m[5] : '', slot: '' } : null;
}

function invBackupNow_(c, info) {
  if (info.kind !== 'photos' && info.epoch !== c.epoch) return false;
  return info.kind === 'delta' || info.date === c.day || info.date === addDays_(c.day, -1);
}

function invBackupDir_(c, info, id, create) {
  var root = invFolder_(c, 'backup');
  if (info.kind === 'photos') root = invSub_(root, INV_DIR_.photos, create);
  return root && invSub_(root, id, create);
}

function invOpBackupPart_(c) {
  var again = c.op + ':ok:';
  if (typeof c.seen === 'string' && c.seen.indexOf(again) === 0) return JSON.parse(c.seen.slice(again.length));
  var id = c.b.backup_id, info = invBackupId_(id), seq = c.b.seq, sha = c.b.sha256, data = c.b.data;
  if (!info || !invBackupNow_(c, info)) throw invErr_('bad_backup_id');
  if (typeof seq !== 'number' || Math.floor(seq) !== seq || seq < 1 || seq > INV_.seqMax || typeof sha !== 'string' || !INV_RE_.sha.test(sha) ||
    typeof data !== 'string' || data.length % 4 || !INV_RE_.b64.test(data)) throw invErr_('bad_request');
  var bytes = Utilities.base64Decode(data), size = bytes.length;
  if (size < 1 || size > INV_.partMax) throw invErr_('bad_request');
  if (invHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)) !== sha) throw invErr_('bad_hash');
  var cell = INV_.daily + c.day + ':bytes';
  if (Number(c.sp.getProperty(cell) || 0) + size > INV_.dayBytes) throw invErr_('quota_day');
  var dir = invBackupDir_(c, info, id, true), old = invFiles_(dir, 'manifest.json');
  if (String(dir.getDescription() || '').indexOf('gp1 ') === 0 || old.length) {
    dir.setDescription('');
    old.forEach(function (f) { invDelete_(c, f); });
  }
  var name = 'part-' + ('0000' + seq).slice(-5);
  invPut_(c, dir, name, Utilities.newBlob(bytes, 'application/octet-stream', name), 'gp1 ' + size + ' ' + sha);
  var res = { seq: seq, size: size, trashed: c.trashed };
  invBump_(c, cell, size);
  invMark_(c, 'ok:' + JSON.stringify(res));
  return res;
}

function invInt_(x) { return typeof x === 'number' && isFinite(x) && Math.floor(x) === x; }

function invEach_(root, fn) {
  [root, invSub_(root, INV_DIR_.photos, false)].forEach(function (dir, i) {
    var it = dir ? dir.getFolders() : null;
    while (it && it.hasNext()) {
      var f = it.next(), id = f.getName(), info = invBackupId_(id);
      if (info && (info.kind === 'photos') === (i === 1) && !f.isTrashed()) fn(f, id, info);
    }
  });
}

function invOpBackupDone_(c) {
  var id = c.b.backup_id, info = invBackupId_(id), m = c.b.manifest, obj = !!m && typeof m === 'object' && !Array.isArray(m);
  if (!info || !invBackupNow_(c, info) || (obj && (m.kind !== info.kind || m.backup_id !== id || m.epoch !== c.epoch))) throw invErr_('bad_backup_id');
  var ps = obj && m.parts, base = obj && invBackupId_(m.base_backup_id), seqs = {}, sum = 0;
  var ok = obj && JSON.stringify(m).length <= INV_.manifestMax && m.v === 1 && Array.isArray(ps) && ps.length > 0 &&
    invInt_(m.created_at) && (m.chg_max === null || invInt_(m.chg_max)) &&
    (info.kind === 'delta' ? !!base && base.kind === 'full' : m.base_backup_id === null) && m.server === c.server &&
    typeof m.server_version === 'string' && m.server_version.length <= 40 && invInt_(m.schema_version) &&
    typeof m.sha256 === 'string' && INV_RE_.sha.test(m.sha256);
  for (var i = 0; ok && i < ps.length; i++) {
    var p = ps[i] || {};
    ok = invInt_(p.seq) && p.seq >= 1 && p.seq <= INV_.seqMax && !Object.prototype.hasOwnProperty.call(seqs, p.seq) &&
      invInt_(p.size) && p.size >= 1 && p.size <= INV_.partMax && typeof p.sha256 === 'string' && INV_RE_.sha.test(p.sha256);
    seqs[p.seq] = true;
    sum += p.size;
  }
  if (!ok || m.total_size !== sum) throw invErr_('bad_request');
  var dir = invBackupDir_(c, info, id, false), missing = [], bad = false, keep = {};
  ps.forEach(function (p) {
    var name = 'part-' + ('0000' + p.seq).slice(-5), files = dir ? invFiles_(dir, name) : [];
    keep[name] = true;
    if (files.length !== 1) missing.push(p.seq);
    else if (files[0].getDescription() !== 'gp1 ' + p.size + ' ' + p.sha256) bad = true;
  });
  if (missing.length) throw invErr_('parts_missing', { missing: missing });
  if (bad) throw invErr_('bad_hash');
  invPut_(c, dir, 'manifest.json', Utilities.newBlob(JSON.stringify(m), 'application/json', 'manifest.json'));
  var it = dir.getFiles();
  while (it.hasNext()) {
    var f = it.next(), n = f.getName();
    if (n.indexOf('part-') === 0 && !keep[n] && !f.isTrashed()) invDelete_(c, f);
  }
  dir.setDescription('gp1 ' + JSON.stringify({ created_at: m.created_at, total_size: m.total_size, parts: ps.length, chg_max: m.chg_max, base_backup_id: m.base_backup_id }));
  if (info.kind === 'full') c.sp.setProperty(INV_.full, String(c.now));
  var pruned = 0;
  if (info.kind !== 'delta') {
    try {
      pruned = invPrune_(c, invFolder_(c, 'backup'));
    } catch (err) {
      pruned = 0;
    }
  }
  return { parts: ps.length, total_size: m.total_size, pruned: pruned, trashed: c.trashed };
}

function invPrune_(c, root) {
  var list = [], first = {}, n = 0, bad = 0;
  var month = function (d) { return Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)); };
  invEach_(root, function (f, id, info) {
    if (!invMine_(f)) return;
    list.push({ f: f, id: id, info: info, key: (info.date || '~') + id });
    if (info.kind === 'full' && String(f.getDescription() || '').indexOf('gp1 ') === 0) {
      var k = info.date.slice(0, 7);
      if (!first[k] || id < first[k]) first[k] = id;
    }
  });
  list.sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
  for (var i = 0; i < list.length && n + bad < INV_.pruneMax; i++) {
    var x = list[i], d = x.info.date, old;
    try {
      if (x.info.kind === 'delta') {
        var last = 0, it = x.f.getFiles();
        while (it.hasNext()) {
          var file = it.next();
          if (!file.isTrashed()) last = Math.max(last, file.getDateCreated().getTime());
        }
        old = c.now - (last || x.f.getDateCreated().getTime()) > INV_.keepDays * 86400000;
      } else if (x.info.kind === 'photos') {
        old = daysBetween_(d, c.day) > INV_.photoDays;
      } else {
        old = daysBetween_(d, c.day) > INV_.keepDays && !(first[d.slice(0, 7)] === x.id && month(c.day) - month(d) <= INV_.keepMonths);
      }
      if (old) {
        invDelete_(c, x.f);
        n++;
      }
    } catch (err) {
      console.error('[inv] prune: ' + x.id + ': ' + String(err && err.message).slice(0, 160));
      bad++;
    }
  }
  return n;
}

function invOpBackupList_(c) {
  invAdmin_(c, c.b.admin_pin);
  var by = {}, epochs = [], photos = [], seen = null;
  invEach_(invFolder_(c, 'backup'), function (f, id, info) {
    var desc = String(f.getDescription() || ''), d = null;
    if (desc.indexOf('gp1 ') !== 0) return;
    try { d = JSON.parse(desc.slice(4)); } catch (err) { d = null; }
    if (!d || typeof d !== 'object') return;
    var row = { backup_id: id, created_at: d.created_at, total_size: d.total_size, parts: d.parts, chg_max: d.chg_max, base_backup_id: d.base_backup_id };
    if (info.kind === 'photos') {
      photos.push(row);
      return;
    }
    var e = Object.prototype.hasOwnProperty.call(by, info.epoch) ? by[info.epoch] : null;
    if (!e) {
      e = by[info.epoch] = { epoch: info.epoch, fulls: [], delta: null, top: 0 };
      epochs.push(e);
    }
    if (info.kind === 'full') e.fulls.push(row);
    else if (!e.delta || row.created_at > e.delta.created_at) e.delta = row;
    e.top = Math.max(e.top, Number(row.created_at) || 0);
  });
  var newer = function (a, b) { return a.backup_id < b.backup_id ? 1 : a.backup_id > b.backup_id ? -1 : 0; };
  photos.sort(newer);
  epochs.sort(function (a, b) { return b.top - a.top; });
  try { seen = JSON.parse(c.all[INV_.seen]); } catch (err) { seen = null; }
  return {
    current_epoch: (seen && seen.epoch) || null,
    epochs: epochs.map(function (e) { return { epoch: e.epoch, fulls: e.fulls.sort(newer), delta: e.delta }; }),
    photos: photos,
  };
}

function invOpBackupGet_(c) {
  invAdmin_(c, c.b.admin_pin);
  var id = c.b.backup_id, info = invBackupId_(id), seq = c.b.seq;
  if (!info) throw invErr_('bad_backup_id');
  var dir = invBackupDir_(c, info, id, false);
  if (!dir) throw invErr_('no_backup');
  if (seq == null) {
    var man = invFiles_(dir, 'manifest.json');
    if (man.length !== 1) throw invErr_('no_backup');
    return { manifest: JSON.parse(man[0].getBlob().getDataAsString()) };
  }
  if (!invInt_(seq) || seq < 1 || seq > INV_.seqMax) throw invErr_('bad_request');
  var files = invFiles_(dir, 'part-' + ('0000' + seq).slice(-5));
  if (files.length !== 1) throw invErr_('no_backup');
  var bytes = files[0].getBlob().getBytes();
  return { seq: seq, size: bytes.length, sha256: invHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)), data: Utilities.base64Encode(bytes) };
}


var INV_ST_ = {
  v: 'v', reason: ['daily', 'error', 'start'], mode: ['normal', 'moving', 'not_active', 'clock_wrong', 'setup'],
  sent_at: 't', server_version: 's', schema_version: 'n', started_at: 't',
  restarts: [{ stopped_at: 't', started_at: 't' }], errors: [{ at: 't', code: 's', n: 'n' }],
  backup: { full_at: 't', full_ok: 'b', delta_at: 't', delta_ok: 'b', photos_at: 't', photos_ok: 'b' },
  update: { last_check_at: 't', last_result: ['none', 'staged', 'installed', 'rolled_back', 'bad_signature', 'self_test_failed', 'skipped'], staged_version: 's' },
  disk_free_mb: 'm', db_size_mb: 'm', photos_size_mb: 'm', clock_offset_ms: 'o',
  windows: { build: 's', active_hours_start: 'h', active_hours_end: 'h', reboot_pending: 'b', smart_app_control: ['off', 'on', 'eval', 'unknown'] },
  cloudflared: { version: 's', service: ['running', 'stopped', 'missing'] }
};

function invStatusOk_(v, rule) {
  if (v === null || v === undefined) return true;
  if (typeof rule === 'string') {
    if (rule === 'v') return v === 1;
    if (rule === 'b') return typeof v === 'boolean';
    if (rule === 's') return typeof v === 'string' && /^[A-Za-z0-9._-]{0,40}$/.test(v);
    var lim = { t: [0, 9999999999999], m: [0, 99999999], n: [0, 99999], h: [0, 23], o: [-9999999999999, 9999999999999] };
    return invInt_(v) && Object.prototype.hasOwnProperty.call(lim, rule) && v >= lim[rule][0] && v <= lim[rule][1];
  }
  if (Array.isArray(rule)) {
    if (typeof rule[0] === 'string') return typeof v === 'string' && rule.indexOf(v) >= 0;
    if (!Array.isArray(v) || v.length > 20) return false;
    for (var i = 0; i < v.length; i++) if (v[i] === null || typeof v[i] !== 'object' || Array.isArray(v[i]) || !invStatusOk_(v[i], rule[0])) return false;
    return true;
  }
  if (typeof v !== 'object' || Array.isArray(v)) return false;
  var keys = Object.keys(v);
  for (var k = 0; k < keys.length; k++) {
    if (!Object.prototype.hasOwnProperty.call(rule, keys[k]) || !invStatusOk_(v[keys[k]], rule[keys[k]])) return false;
  }
  return true;
}

function invDrive_() {
  try {
    var used = DriveApp.getStorageUsed(), limit = DriveApp.getStorageLimit();
    return { used_mb: Math.floor(used / 1048576), free_mb: limit > 0 ? Math.max(0, Math.floor((limit - used) / 1048576)) : null };
  } catch (err) {
    return { used_mb: null, free_mb: null };
  }
}

function invOpStatus_(c) {
  var st = c.b.status;
  if (!st || typeof st !== 'object' || Array.isArray(st) || JSON.stringify(st).length > 16384) throw invErr_('bad_request');
  if (st.v !== 1 || !invStatusOk_(st, INV_ST_)) throw invErr_('bad_status_field');
  var drive = invDrive_(), out = {};
  Object.keys(st).forEach(function (k) { out[k] = st[k]; });
  out.server = c.server;
  out.epoch = c.epoch;
  out.received_at = c.now;
  out.code_ver = CODE_VER;
  out.drive = drive;
  invPut_(c, invFolder_(c, 'backup'), '상태.json', Utilities.newBlob(JSON.stringify(out), 'application/json', '상태.json'), '');
  var w = st.windows || {};
  c.sp.setProperty(INV_.status, JSON.stringify({
    at: c.now,
    sac: w.smart_app_control == null ? null : w.smart_app_control,
    clock: st.clock_offset_ms == null ? null : st.clock_offset_ms,
    free: drive.free_mb
  }));
  return { drive: drive };
}

function invVer_(s) {
  var m = /^(\d+)\.(\d+)\.(\d+)$/.exec(typeof s === 'string' ? s : '');
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function invLive_(folder, name) {
  var out = [], it = folder.getFilesByName(name);
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed()) out.push(f);
  }
  return out;
}

function invOpUpdateInfo_(c) {
  var folder = invFolder_(c, 'update'), best = null, bestVer = null, it = folder.getFiles();
  while (it.hasNext()) {
    var f = it.next(), m = /^goodphone-server-(\d+\.\d+\.\d+)\.json$/.exec(f.getName());
    if (!m || f.isTrashed() || !invMine_(f)) continue;
    var j;
    try { j = JSON.parse(f.getBlob().getDataAsString()); } catch (err) { continue; }
    if (!j || typeof j !== 'object' || j.v !== 1 || j.version !== m[1] || !invInt_(j.size) || j.size < 1 || j.size > 52428800 ||
      typeof j.sha256 !== 'string' || !INV_RE_.sha.test(j.sha256) || typeof j.sig !== 'string' || !/^[0-9a-f]{128}$/.test(j.sig)) continue;
    var ver = invVer_(m[1]);
    if (!bestVer || ver[0] > bestVer[0] || (ver[0] === bestVer[0] && (ver[1] > bestVer[1] || (ver[1] === bestVer[1] && ver[2] > bestVer[2])))) {
      best = { v: 1, version: j.version, size: j.size, sha256: j.sha256, sig: j.sig };
      bestVer = ver;
    }
  }
  if (!best) return { available: false, manifest: null };
  var exe = invLive_(folder, 'goodphone-server-' + best.version + '.exe.gz');
  return { available: exe.length === 1 && invMine_(exe[0]) && exe[0].getSize() === best.size, manifest: best };
}

function invOpUpdatePart_(c) {
  var version = c.b.version, seq = c.b.seq;
  if (!invVer_(version) || !invInt_(seq) || seq < 1) throw invErr_('bad_request');
  var files = invLive_(invFolder_(c, 'update'), 'goodphone-server-' + version + '.exe.gz');
  if (files.length !== 1 || files[0].getSize() > 52428800) throw invErr_('no_update');
  if (!invMine_(files[0])) throw invErr_('not_owner');
  var total = Math.ceil(files[0].getSize() / 2097152);
  if (seq > total) throw invErr_('bad_request');
  var bytes = files[0].getBlob().getBytes().slice((seq - 1) * 2097152, seq * 2097152);
  return { seq: seq, total: total, size: bytes.length, data: Utilities.base64Encode(bytes) };
}

function invOpen_(url) {
  var t = Date.now(), http = 0, epoch = null;
  try {
    var res = UrlFetchApp.fetch(url + '/api/v1/hello', { method: 'get', followRedirects: false, muteHttpExceptions: true });
    http = res.getResponseCode();
    var j = JSON.parse(res.getContentText());
    if (http === 200 && j && typeof j.epoch === 'string' && INV_RE_.hex.test(j.epoch)) epoch = j.epoch;
  } catch (err) {
  }
  return { reachable: epoch !== null, http: http, epoch: epoch, ms: Date.now() - t };
}

function invOpProbe_(c) {
  if (!c.all[INV_.url]) throw invErr_('no_public_url');
  return invOpen_(c.all[INV_.url]);
}


var INV_LEDGER_ = {
  need: ['통신사', '고객명', '일련번호', '매장', '판매일자'],
  cols: ['통신사', '대리점', '유형', '전통신사', '고객명', '전화번호', '주민번호', '단말', '색상', '일련번호', '유심', '택배주소', '매장', '판매자',
    '판매루트', '판매일자', '특이사항', '요금제/인터넷', '요금혜택/결합', '보험/원스톱', '부가1/tv요금', '부가2/1세탑', '부가3/2세탑요금제',
    '현금/할부', '공시/선약', '출고가', '공통지원금', '추가지원금', '기타지원금', '현금가', '판매 메모', '현금', '이체', '추입', '은행', '계좌', '예금주',
    '고객구분', '대리인', '대리인관계', '대리인 연락처', '대리인 주민번호'],
  alias: { '대리인': '대리인/대표', '대리인 연락처': '대리인/대표 연락처', '대리인 주민번호': '대리인/대표 주민번호' },
  ridCol: 2, ridShape: /^[0-9a-z]{8}$/, lockMs: 20000, maxCells: 60, listMax: 1000, valMax: 60, pend: '~', scan: 50,
  tries: 3, sentMax: 300, sentBytes: 7000,
};
var INV_LEDGER_LISTS_ = {
  plans: { tab: '요금제', a1: 'E:K' },
  devices: { tab: '요금제', a1: 'M:N' },
  agencies: { tab: '계산', a1: 'B:C' },
};

function invLedgerNorm_(s) { return String(s).replace(/\([^)]*\)/g, '').replace(/\s+/g, ''); }

function invLedgerBook_(book) {
  try { return SpreadsheetApp.openById(book); } catch (err) { throw invErr_('ledger_access'); }
}

function invLedgerSheet_(book, tab) {
  var ss = invLedgerBook_(book);
  var sh = ss && ss.getSheetByName(tab);
  if (!sh) throw invErr_('ledger_no_tab');
  return { ss: ss, sh: sh };
}

function invLedgerHeads_(sh) {
  var n = sh.getLastColumn(), names = n ? sh.getRange(1, 1, 1, n).getValues()[0] : [], col = {};
  names.forEach(function (h, i) {
    var k = invLedgerNorm_(h);
    if (k && !Object.prototype.hasOwnProperty.call(col, k)) col[k] = i + 1;
  });
  return { names: names, col: col };
}

function invLedgerCol_(heads, name) {
  var k = invLedgerNorm_(name), a = INV_LEDGER_.alias[name];
  if (Object.prototype.hasOwnProperty.call(heads.col, k)) return heads.col[k];
  if (a && Object.prototype.hasOwnProperty.call(heads.col, invLedgerNorm_(a))) return heads.col[invLedgerNorm_(a)];
  return 0;
}

function invLedgerNeed_(heads) {
  var miss = INV_LEDGER_.need.filter(function (n) { return !invLedgerCol_(heads, n); });
  if (miss.length) throw invErr_('ledger_shape', { missing: miss });
}

function invLedgerRids_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, INV_LEDGER_.ridCol, last - 1, 1).getValues().map(function (r) { return String(r[0]); });
}

function invLedgerConf_(c) {
  var set = null;
  try { set = JSON.parse(c.all[INV_.ledger]); } catch (err) { set = null; }
  if (!set || typeof set.book !== 'string' || typeof set.tab !== 'string') throw invErr_('ledger_unset');
  return set;
}

function invLedgerOpen_(c) {
  var set = invLedgerConf_(c);
  var sh = invLedgerSheet_(set.book, set.tab).sh, heads = invLedgerHeads_(sh);
  invLedgerNeed_(heads);
  return { sh: sh, heads: heads };
}

function invOpLedgerSet_(c) {
  invAdmin_(c, c.b.admin_pin);
  var book = c.b.book, tab = c.b.tab;
  if (typeof book !== 'string' || !/^[A-Za-z0-9_-]{25,80}$/.test(book) || typeof tab !== 'string' || tab.length < 1 || tab.length > 50) throw invErr_('bad_request');
  try {
    var o = invLedgerSheet_(book, tab), heads = invLedgerHeads_(o.sh);
    invLedgerNeed_(heads);
    var filled = invLedgerRids_(o.sh).filter(function (v) { return v !== ''; }).slice(-5);
    if (filled.length && !filled.some(function (v) { return INV_LEDGER_.ridShape.test(v); })) throw invErr_('ledger_shape', { missing: ['줄 번호'] });
    var title = String(o.ss.getName());
  } catch (err) {
    throw invLedgerErr_(c, err);
  }
  c.sp.setProperty(INV_.ledger, JSON.stringify({ book: book, tab: tab, at: c.now }));
  return {
    title: title,
    cols: heads.names.length,
    missing: INV_LEDGER_.cols.filter(function (n) { return INV_LEDGER_.need.indexOf(n) < 0 && !invLedgerCol_(heads, n); }),
  };
}

function invLedgerVal_(v) {
  if (typeof v === 'string') return true;
  if (typeof v === 'number') return Math.floor(v) === v && v >= 0 && v <= 99999999;
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).length !== 1 || typeof v.date !== 'string') return false;
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.date);
  return !!m && Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[3]) >= 1 && Number(m[3]) <= 31;
}

function invLedgerCell_(v) {
  if (typeof v === 'string') return /^[=+\-@]/.test(v) ? "'" + v : v;
  if (typeof v === 'number') return v;
  var p = v.date.split('-');
  return new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])) - 9 * 3600 * 1000);
}

function invLedgerFree_(vals, fs) {
  for (var j = 0; j < vals.length; j++) {
    var v = vals[j];
    if (j + 1 !== INV_LEDGER_.ridCol && !fs[j] && v !== '' && v !== null && v !== false) return false;
  }
  return true;
}

function invLedgerSpot_(sh, last, width) {
  var end = sh.getLastRow(), r = last + 1;
  while (r <= end) {
    var n = Math.min(INV_LEDGER_.scan, end - r + 1), range = sh.getRange(r, 1, n, width);
    var vals = range.getValues(), fs = range.getFormulas();
    for (var i = 0; i < n; i++) if (invLedgerFree_(vals[i], fs[i])) return r + i;
    r += n;
  }
  return r;
}

function invLedgerFx_(sh, r, width) { return sh.getRange(r, 1, 1, width).getFormulasR1C1()[0]; }

function invLedgerAny_(list) { return list.some(function (f) { return f !== ''; }); }

function invLedgerMiss_(heads, row, tf) {
  return Object.keys(row).filter(function (n) {
    if (row[n] === '') return false;
    var k = invLedgerCol_(heads, n);
    return !k || (k !== INV_LEDGER_.ridCol && !!tf[k - 1]);
  });
}

function invLedgerStill_(sh, rids, lo, to) {
  var now = sh.getRange(lo, INV_LEDGER_.ridCol, to - lo + 1, 1).getValues();
  for (var r = lo; r <= to; r++) if (String(now[r - lo][0]) !== (r - 2 < rids.length ? rids[r - 2] : '')) return false;
  return true;
}

function invLedgerCheck_(sh, rid, mark, missing) {
  var now = invLedgerRids_(sh), at = now.indexOf(rid);
  if (now.indexOf(mark) >= 0) {
    if (at >= 0) sh.getRange(at + 2, INV_LEDGER_.ridCol).setValue('');
    console.error('[inv] ledger_add: 줄 번호를 쓰는 사이 장부 줄이 밀렸어요. 다시 해요');
    return null;
  }
  return at < 0 ? null : { row: at + 2, missing: missing, already: false };
}

function invLedgerPut_(sh, heads, rid, row) {
  var width = Math.max(heads.names.length, INV_LEDGER_.ridCol), mark = INV_LEDGER_.pend + rid, want = {}, i;
  Object.keys(row).forEach(function (n) {
    var k = invLedgerCol_(heads, n);
    if (row[n] !== '' && k && k !== INV_LEDGER_.ridCol) want[k] = row[n];
  });
  for (var t = 0; t < INV_LEDGER_.tries; t++) {
    var rids = invLedgerRids_(sh), last = 1, pend = 0;
    for (i = 0; i < rids.length; i++) {
      if (rids[i] === rid) return { row: i + 2, missing: invLedgerMiss_(heads, row, invLedgerFx_(sh, i + 2, width)), already: true };
      if (rids[i] === mark && !pend) pend = i + 2;
      if (rids[i] !== '') last = i + 2;
    }
    var to = pend || invLedgerSpot_(sh, last, width);
    if (to > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 1);
    var tf = invLedgerFx_(sh, to, width), lf = !pend && !invLedgerAny_(tf) && last >= 2 ? invLedgerFx_(sh, last, width) : null;
    if (!invLedgerStill_(sh, rids, Math.max(2, Math.min(last, to - 1)), to)) continue;
    var missing = invLedgerMiss_(heads, row, tf);
    if (lf && invLedgerAny_(lf)) {
      sh.getRange(last, 1, 1, width).copyTo(sh.getRange(to, 1, 1, width), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      lf.forEach(function (f, j) {
        if (f !== '' && j + 1 !== INV_LEDGER_.ridCol && !Object.prototype.hasOwnProperty.call(want, j + 1)) {
          sh.getRange(to, j + 1).setFormulaR1C1(f);
          tf[j] = f;
        }
      });
    }
    var cell = sh.getRange(to, INV_LEDGER_.ridCol);
    cell.setNumberFormat('@');
    if (!pend) cell.setValue(mark);
    var cols = Object.keys(want).map(Number).filter(function (k) { return !tf[k - 1]; }).sort(function (a, b) { return a - b; });
    for (i = 0; i < cols.length;) {
      var j = i;
      while (j + 1 < cols.length && cols[j + 1] === cols[j] + 1) j++;
      var vals = [];
      for (var k = i; k <= j; k++) {
        if (typeof want[cols[k]] === 'string' && (k === i || typeof want[cols[k - 1]] !== 'string')) {
          var e = k;
          while (e + 1 <= j && typeof want[cols[e + 1]] === 'string') e++;
          sh.getRange(to, cols[k], 1, e - k + 1).setNumberFormat('@');
        }
        vals.push(invLedgerCell_(want[cols[k]]));
      }
      sh.getRange(to, cols[i], 1, j - i + 1).setValues([vals]);
      i = j + 1;
    }
    cell.setValue(rid);
    SpreadsheetApp.flush();
    return invLedgerCheck_(sh, rid, mark, missing);
  }
  return null;
}

function invLedgerErr_(c, err) {
  if (err && err.inv) return err;
  console.error('[inv] ' + c.op + ': 판매 장부 시트 오류(글은 기록하지 않아요)');
  return invErr_('ledger_busy');
}

function invLedgerSent_(c) {
  var list = null;
  try { list = JSON.parse(c.sp.getProperty(INV_.ledgerSent) || '[]'); } catch (err) { list = null; }
  if (!Array.isArray(list)) return [];
  return list.filter(function (e) { return Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'number'; });
}

function invLedgerSentHit_(list, rid) {
  for (var i = list.length - 1; i >= 0; i--) {
    if (list[i][0] === rid) return { row: list[i][1], missing: Array.isArray(list[i][2]) ? list[i][2] : [], already: true };
  }
  return null;
}

function invLedgerSentAdd_(c, list, rid, ans) {
  try {
    var e = [rid, ans.row];
    if (ans.missing.length) e.push(ans.missing);
    list = list.filter(function (x) { return x[0] !== rid; }).concat([e]).slice(-INV_LEDGER_.sentMax);
    var s = JSON.stringify(list);
    while (list.length > 1 && invUtf8_(s).length > INV_LEDGER_.sentBytes) { list.shift(); s = JSON.stringify(list); }
    c.sp.setProperty(INV_.ledgerSent, s);
  } catch (err) {
    console.error('[inv] ' + c.op + ': 넣은 줄 기록을 못 남겼어요');
  }
}

function invOpLedgerAdd_(c) {
  var again = c.op + ':ok:';
  if (typeof c.seen === 'string' && c.seen.indexOf(again) === 0) return JSON.parse(c.seen.slice(again.length));
  var rid = c.b.rid, row = c.b.row;
  if (typeof rid !== 'string' || !/^[0-9a-f]{8}$/.test(rid) || !row || typeof row !== 'object' || Array.isArray(row)) throw invErr_('bad_request');
  var names = Object.keys(row);
  if (names.length > INV_LEDGER_.maxCells || names.some(function (n) { return !n || n.length > 40 || !invLedgerVal_(row[n]); })) throw invErr_('bad_request');
  invLedgerConf_(c);
  var lock = LockService.getScriptLock(), ans = null;
  if (!lock.tryLock(INV_LEDGER_.lockMs)) throw invErr_('ledger_busy');
  try {
    var sent = invLedgerSent_(c);
    ans = invLedgerSentHit_(sent, rid);
    if (!ans) {
      var o = invLedgerOpen_(c);
      ans = invLedgerPut_(o.sh, o.heads, rid, row) || invLedgerPut_(o.sh, o.heads, rid, row);
      if (ans) invLedgerSentAdd_(c, sent, rid, ans);
    }
  } catch (err) {
    throw invLedgerErr_(c, err);
  } finally {
    lock.releaseLock();
  }
  if (!ans) throw invErr_('ledger_busy');
  invMark_(c, 'ok:' + JSON.stringify(ans));
  return ans;
}

function invLedgerColNo_(s) {
  var n = 0;
  for (var i = 0; i < s.length; i++) n = n * 26 + s.charCodeAt(i) - 64;
  return n;
}

function invLedgerArea_(ss, spec, tabs) {
  if (!Object.prototype.hasOwnProperty.call(tabs, spec.tab)) tabs[spec.tab] = ss.getSheetByName(spec.tab) || null;
  var sh = tabs[spec.tab];
  if (!sh) return null;
  var p = spec.a1.split(':'), c1 = invLedgerColNo_(p[0]), width = invLedgerColNo_(p[1]) - c1 + 1;
  var last = sh.getLastRow(), have = Math.min(width, sh.getLastColumn() - c1 + 1);
  var got = last >= 1 && have >= 1 ? sh.getRange(1, c1, last, have).getDisplayValues() : [[]];
  return got.map(function (line) {
    var out = [];
    for (var j = 0; j < width; j++) out.push(j < have ? String(line[j]).trim().slice(0, INV_LEDGER_.valMax) : '');
    return out;
  });
}

function invLedgerPlans_(area) {
  if (!area) return { heads: [], cols: [] };
  var heads = area[0], cols = heads.map(function () { return []; }), seen = heads.map(function () { return Object.create(null); });
  for (var r = 1; r < area.length; r++) {
    for (var j = 0; j < heads.length; j++) {
      var v = area[r][j];
      if (v && !seen[j][v] && cols[j].length < INV_LEDGER_.listMax) { seen[j][v] = true; cols[j].push(v); }
    }
  }
  return { heads: heads, cols: cols };
}

function invLedgerPairs_(area, both) {
  var out = [], seen = Object.create(null);
  for (var r = 1; area && r < area.length && out.length < INV_LEDGER_.listMax; r++) {
    var a = area[r][0], b = area[r][1], k = a + '\n' + b;
    if (!a || (both && (!b || seen[k]))) continue;
    seen[k] = true;
    out.push([a, b]);
  }
  return out;
}

function invOpLedgerLists_(c) {
  try {
    var ss = invLedgerBook_(invLedgerConf_(c).book), tabs = {}, L = INV_LEDGER_LISTS_;
    return {
      lists: {
        plans: invLedgerPlans_(invLedgerArea_(ss, L.plans, tabs)),
        devices: invLedgerPairs_(invLedgerArea_(ss, L.devices, tabs), false),
        agencies: invLedgerPairs_(invLedgerArea_(ss, L.agencies, tabs), true),
      },
      at: c.now,
    };
  } catch (err) {
    throw invLedgerErr_(c, err);
  }
}

function invOpVaultPut_(c) {
  var k = c.b.k, had = c.all[INV_.vault];
  if (typeof k !== 'string' || !/^[A-Za-z0-9+\/]{43}=$/.test(k)) throw invErr_('bad_request');
  if (had && had !== k) {
    if (c.b.admin_pin === undefined) throw invErr_('vault_exists');
    invAdmin_(c, c.b.admin_pin);
    var old = [had].concat(invVaultOld_(c.all[INV_.vaultOld]).filter(function (x) { return x !== had && x !== k; }));
    c.sp.setProperty(INV_.vaultOld, JSON.stringify(old.slice(0, INV_VAULT_OLD_MAX_)));
    c.sp.setProperty(INV_.vault, k);
    return { stored: true, replaced: true };
  }
  if (!had) c.sp.setProperty(INV_.vault, k);
  return { stored: true };
}

var INV_VAULT_OLD_MAX_ = 10;

function invVaultOld_(raw) {
  var isKey = function (x) { return typeof x === 'string' && /^[A-Za-z0-9+\/]{43}=$/.test(x); };
  if (!raw) return [];
  if (raw.charAt(0) !== '[') return isKey(raw) ? [raw] : [];
  try {
    var a = JSON.parse(raw);
    return Array.isArray(a) ? a.filter(isKey) : [];
  } catch (err) {
    return [];
  }
}

function invOpVaultGet_(c) {
  invAdmin_(c, c.b.admin_pin);
  var k = c.all[INV_.vault];
  if (!k) throw invErr_('no_vault');
  var old = invVaultOld_(c.all[INV_.vaultOld]);
  return old.length ? { k: k, old: old } : { k: k };
}

function invWatch_(now) {
  var c = null, t = invDay_(now), live = false;
  var part = function (fn) {
    try {
      fn();
    } catch (err) {
      console.error('[inv] watch: ' + String(err && err.message).slice(0, 160));
    }
  };
  part(function () {
    var sp = PropertiesService.getScriptProperties();
    c = { now: now, day: t.date, sp: sp, all: sp.getProperties() };
  });
  if (!c) return;
  var all = c.all, opts = { silent: t.min < 420 || t.min >= 1380 };
  var json = function (k) {
    try { return JSON.parse(all[k]); } catch (err) { return null; }
  };
  var tell = function (code, vars) { return invTell_(c, code, vars, opts); };
  part(function () {
    var cache = CacheService.getScriptCache(), bk = String(cache.get(INV_.badKey) || '').split('|'), n = Number(bk[1]) || 0, k = INV_.daily + bk[0] + ':key';
    if (!n) return;
    if ((Number(all[k]) || 0) < n) {
      c.sp.setProperty(k, String(n));
      all[k] = String(n);
    }
    if (bk[0] < c.day) cache.remove(INV_.badKey);
  });
  part(function () {
    var left = 40;
    Object.keys(all).forEach(function (k) {
      var m = /^inv:d:(\d{4}-\d{2}-\d{2}):(.+)$/.exec(k);
      if (!m || m[1] >= c.day || left <= 0) return;
      var r = m[2], sum = mmdd_(m[1]) + ' 하루 합계 ';
      if (r.indexOf('pin:') === 0) logSuspect_(r.slice(4), '재고 로그인 비밀번호 틀림', sum + all[k] + '번');
      else if (r === 'adm') logSuspect_('(재고 서버)', '재고 관리자 비밀번호 틀림', sum + all[k] + '번');
      else if (r === 'key') logSuspect_('(재고 서버)', '재고 연결 키 틀림', sum + '약 ' + all[k] + '번');
      c.sp.deleteProperty(k);
      left--;
    });
  });
  part(function () {
    Object.keys(all).forEach(function (k) {
      if ((k.indexOf(INV_.fail) === 0 || k === INV_.adminFail) && !invFail_(all[k], now).n) c.sp.deleteProperty(k);
    });
  });
  if (!all[INV_.active]) return;
  var j = json(INV_.watch) || {};
  var w = { down: !!j.down, down_at: Number(j.down_at) || 0, probe_at: Number(j.probe_at) || 0, tun_at: Number(j.tun_at) || 0 }, was = JSON.stringify(w);
  part(function () {
    var last = Number((json(INV_.seen) || {}).at) || Number(all[INV_.since]) || 0;
    if (!last) return;
    live = now - last <= 1800000;
    if (!live) {
      if ((!w.down || now - w.down_at >= 21600000) && tell('pc_down')) {
        w.down = true;
        w.down_at = now;
      }
    } else if (w.down && tell('pc_back')) {
      w.down = false;
    }
  });
  part(function () {
    var url = all[INV_.url];
    if (!live || !url || now - w.probe_at < 3600000) return;
    if (invOpen_(url).reachable || now - w.tun_at < 21600000) w.probe_at = now;
    else if (tell('tunnel_down')) w.tun_at = w.probe_at = now;
  });
  part(function () {
    var base = Math.max(Number(all[INV_.full]) || 0, Number(all[INV_.since]) || 0);
    if (base > 0 && now - base > 129600000) tell('backup_stale');
  });
  part(function () {
    var st = json(INV_.status);
    if (st && now - st.at <= 129600000) {
      if (st.sac === 'on' || st.sac === 'eval') tell('sac_on');
      if (typeof st.free === 'number' && st.free < 1024) tell('drive_low');
      if (Math.abs(st.clock) > 300000) tell('clock_off', { n: Math.round(Math.abs(st.clock) / 60000) });
    }
  });
  part(function () {
    if (JSON.stringify(w) !== was) c.sp.setProperty(INV_.watch, JSON.stringify(w));
  });
}

function invExecUrl_() {
  var u = '';
  try { u = String(ScriptApp.getService().getUrl() || ''); } catch (err) { u = ''; }
  return /^https:\/\/script\.google\.com\/(a\/macros\/[^\/]+|macros)\/s\/[A-Za-z0-9_-]+\/exec$/.test(u) ? u : '';
}

function invInfo_() {
  var all = PropertiesService.getScriptProperties().getProperties(), seen = null;
  try { seen = JSON.parse(all[INV_.seen]); } catch (err) { seen = null; }
  return { has: !!all[INV_.key], claimed: !!all[INV_.active], seen: Number(seen && seen.at) || 0 };
}

function adminInvKey(pin, fresh) {
  adminAuth_(pin);
  var url = invExecUrl_();
  if (!url) throw new Error('웹 앱 주소를 못 읽었어요. 배포한 주소(/exec로 끝나는 사장님 화면)에서 다시 눌러 주세요.');
  var sp = PropertiesService.getScriptProperties(), lock = LockService.getScriptLock(), made = false, key;
  lock.waitLock(30000);
  try {
    var all = sp.getProperties();
    key = all[INV_.key];
    if (!key || fresh === true) {
      key = Utilities.base64EncodeWebSafe(s8_(invRandom32_())).replace(/=/g, '');
      sp.setProperty(INV_.key, key);
      made = true;
    }
    if (!all[INV_.genKey]) sp.setProperty(INV_.genKey, Utilities.base64Encode(s8_(invRandom32_())));
  } finally {
    lock.releaseLock();
  }
  if (made) logSuspect_('(사장님 화면)', '재고 연결 키 만듦', '');
  return { link: url + '#gpinv1.' + key, made: made };
}

function adminInvTest(pin) {
  adminAuth_(pin);
  var lines = [], sp = PropertiesService.getScriptProperties();
  function add(k, ok, text) { lines.push({ k: k, ok: ok, text: text }); return ok; }
  function why(err) { return String((err && err.message) || err || '').slice(0, 80); }
  function ctx() { return { all: sp.getProperties(), sp: sp, now: Date.now(), trashed: 0 }; }
  var all0 = sp.getProperties();
  if (!all0[INV_.key] || !all0[INV_.genKey]) {
    add('key', false, '[키 만들기]를 먼저 눌러 주세요.');
    return { ok: false, lines: lines };
  }
  add('key', true, '연결 키가 있어요.');
  try {
    var res = UrlFetchApp.fetch(invExecUrl_(), {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ key: all0[INV_.key], op: 'selftest', req: Utilities.getUuid(), server: new Array(33).join('0'), epoch: null }),
    });
    var j = null;
    try { j = JSON.parse(res.getContentText()); } catch (err) { j = null; }
    if (j && j.code === 'unknown_op') add('post', true, '웹 앱이 답해요.');
    else if (j && j.code === 'bad_key') add('post', false, '웹 앱이 다른 시트의 것이에요.');
    else add('post', false, '웹 앱이 아직 예전 버전이에요. 배포 → 배포 관리 → 연필 → 새 버전 → 배포를 눌러 주세요.');
  } catch (err) {
    add('post', false, '웹 앱을 못 불렀어요. ' + why(err));
  }
  var deployMsg = '웹 앱이 아직 예전 버전이에요. 배포 → 배포 관리 → 연필 → 새 버전 → 배포를 눌러 주세요.';
  try {
    if (String(all0[HEALTH_.ver] || '').split(',').indexOf(CODE_VER) > 0) add('deploy', false, deployMsg);
    else add('deploy', true, '배포가 최신이에요.');
  } catch (err) {
    add('deploy', false, why(err));
  }
  var c = ctx(), dir = null;
  try {
    dir = invFolder_(c, 'backup');
    invFolder_(ctx(), 'update');
    add('folder', true, '드라이브 폴더를 쓸 수 있어요.');
  } catch (err) {
    dir = null;
    add('folder', false, err && err.inv && err.inv.code === 'not_owner' ? '같은 이름의 폴더가 사장님 것이 아니에요.' : '드라이브 권한이 없어요. Apps Script 편집기에서 setup을 한 번 실행하고 권한을 허용해 주세요.');
  }
  try {
    if (!dir) throw new Error('폴더 없음');
    invPut_(c, dir, '연결확인.txt', Utilities.newBlob('ok', 'text/plain', '연결확인.txt'), '');
    var back = invFiles_(dir, '연결확인.txt');
    if (back.length === 1 && back[0].getBlob().getDataAsString() === 'ok') add('write', true, '백업 폴더에 쓸 수 있어요.');
    else add('write', false, '쓴 파일을 다시 읽지 못했어요.');
  } catch (err) {
    add('write', false, '백업 폴더에 못 써요. ' + why(err));
  }
  try {
    if (!dir) throw new Error('폴더 없음');
    var before = c.trashed;
    invFiles_(dir, '연결확인.txt').forEach(function (f) { invDelete_(c, f); });
    if (c.trashed > before) add('delete', false, '아주 지우기가 안 돼서 휴지통으로 보냈어요. 백업은 되지만 드라이브 공간을 더 써요. 이 화면을 개발자에게 보내 주세요.');
    else add('delete', true, '아주 지울 수 있어요.');
  } catch (err) {
    add('delete', false, '지우지 못했어요. ' + why(err));
  }
  try {
    var free = invDrive_().free_mb;
    if (free == null) add('space', false, '남은 공간을 못 읽었어요.');
    else if (free < 1024) add('space', false, '남은 공간이 1GB 아래예요.');
    else add('space', true, '남은 공간 약 ' + Math.floor(free / 1024) + 'GB');
  } catch (err) {
    add('space', false, why(err));
  }
  return { ok: lines.every(function (l) { return l.ok; }), lines: lines };
}


var OLD_TAB = '휴무표'; // 예전 파일 안의 탭 이름
var OLD_LOCAL_TAB = '예전 휴무표'; // 주소 없이: 이 시트 안에 복사해 둔 탭 이름
var OLD_EMPTY = '기록 없음'; // 지난달인데 한 칸도 안 적힌 줄의 만근 칸(다음 달 월차 부여 0)
var OLD_ALIAS = '아라=검단, 사무실(영)=사무실(왕)';

function adminImportPreview(pin, src, year) {
  adminAuth_(pin);
  var plan = oldLoad_(src, year);
  src = String(src == null ? '' : src).trim();
  if (src && settings_().oldSrc !== src) setSetting_(K.oldSrc, src);
  return oldView_(plan);
}

function adminImportMonth(pin, src, year, m) {
  adminAuth_(pin);
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var plan = oldLoad_(src, year);
    var mo = null;
    plan.months.forEach(function (x) { if (x.m === Number(m)) mo = x; });
    if (!mo) throw new Error(m + '월은 예전 휴무표에 적힌 게 없어요.');
    return oldImportMonth_(plan, mo, false);
  } finally {
    lock.releaseLock();
  }
}

function adminImportFinish(pin, src, year) {
  adminAuth_(pin);
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var plan = oldLoad_(src, year);
    var kept = 0, tabs = 0;
    for (var m = 1; m <= 12; m++) {
      var ym = plan.year + '-' + pad2_(m);
      if (!monthSheet_(ym)) continue;
      kept += relinkMonth_(ym);
      tabs++;
    }
    var made = oldMade_();
    Object.keys(plan.people).forEach(function (n) {
      var pp = plan.people[n];
      pp.months.forEach(function (mi) {
        if (made.indexOf(plan.year + '-' + pad2_(mi)) < 0) return;
        var ty = oldTyped_(pp, mi);
        if (ty.carry) kept--;
        if (ty.grant != null) kept--;
      });
    });
    kept = Math.max(0, kept);
    var hr = oldHr_(plan, false);
    var now = nowKst_();
    PropertiesService.getScriptProperties().setProperty('oldImport', JSON.stringify({
      at: now.date + ' ' + now.time, year: plan.year, months: plan.months.map(function (x) { return x.m; }),
    }));
    var view = oldView_(plan);
    view.done = { tabs: tabs, kept: kept, hrAdded: hr.added, hrFilled: hr.filled };
    return view;
  } finally {
    lock.releaseLock();
  }
}

function oldSource_(src) {
  src = String(src == null ? '' : src).trim();
  if (!src) {
    var local = book_().getSheetByName(OLD_LOCAL_TAB);
    if (!local) throw new Error('예전 휴무표 파일 주소를 넣어주세요. (그 구글 시트를 열고 주소창의 주소를 그대로 붙여넣으면 돼요)');
    return { sh: local, title: OLD_LOCAL_TAB };
  }
  var m = /\/d\/([A-Za-z0-9_-]{20,})/.exec(src) || /^([A-Za-z0-9_-]{20,})$/.exec(src);
  if (!m) throw new Error('주소를 확인해주세요. 구글 시트 주소(https://docs.google.com/spreadsheets/d/…)를 붙여넣어 주세요.');
  var ss;
  try {
    ss = SpreadsheetApp.openById(m[1]);
  } catch (err) {
    throw new Error('그 파일을 열 수 없어요. 사장님 구글 계정으로 볼 수 있는 구글 시트인지 확인해주세요.');
  }
  var sh = ss.getSheetByName(OLD_TAB) || ss.getSheetByName(OLD_LOCAL_TAB);
  if (!sh) throw new Error("그 파일에 '" + OLD_TAB + "' 탭이 없어요. 예전 휴무표 탭 이름을 '" + OLD_TAB + "'로 바꾼 뒤 다시 해주세요.");
  var title = '';
  try { title = ss.getName(); } catch (err2) { /* 이름을 못 읽어도 괜찮아요 */ }
  return { sh: sh, title: title };
}

function oldLoad_(src, year) {
  year = validYear_(year) || nowKst_().date.slice(0, 4);
  var s = oldSource_(src);
  var n = s.sh.getLastRow(), w = s.sh.getLastColumn();
  if (n < 3 || w < 10) throw new Error('예전 휴무표 탭이 비어 있어요.');
  var parsed = oldParse_(s.sh.getRange(1, 1, n, w).getDisplayValues());
  var plan = oldPlan_(parsed, year);
  if (!plan.months.length) throw new Error("그 탭에서 휴무표를 찾지 못했어요. '1월' 같은 달 칸과 '이름' 칸이 있는 예전 휴무표인지 확인해주세요.");
  plan.title = s.title;
  return plan;
}

function oldParse_(vals) {
  var t = function (x) { return String(x == null ? '' : x).replace(/\s+/g, ' ').trim(); };
  var isDow = function (x) { return DOW.indexOf(x) >= 0; };
  var cName = -1, cStore = -1, cDay1 = -1, i, j;
  for (i = 0; i < Math.min(vals.length, 30) && cName < 0; i++) {
    var r = vals[i].map(t);
    if (r.indexOf('이름') < 0) continue;
    cName = r.indexOf('이름');
    cStore = r.indexOf('매장명') >= 0 ? r.indexOf('매장명') : r.indexOf('매장');
  }
  if (cName < 0) return { months: {}, nameless: 0, dups: 0 };
  if (cStore < 0) cStore = cName - 1;
  for (i = 0; i < Math.min(vals.length, 30) && cDay1 < 0; i++) {
    for (j = cName + 1; j < vals[i].length; j++) {
      if (/^\d{1,2}\s*[-\/.]\s*1$/.test(t(vals[i][j]))) { cDay1 = j; break; }
    }
  }
  if (cDay1 < 0) {
    for (i = 0; i < Math.min(vals.length, 30) && cDay1 < 0; i++) {
      for (j = cName + 1; j + 2 < vals[i].length; j++) {
        if (isDow(t(vals[i][j])) && isDow(t(vals[i][j + 1])) && isDow(t(vals[i][j + 2]))) { cDay1 = j; break; }
      }
    }
  }
  if (cDay1 < 0) cDay1 = cName + 6;
  var cMonth = -1, best = 0;
  for (j = 0; j < cName; j++) {
    var cnt = 0;
    for (i = 0; i < vals.length; i++) if (/^\d{1,2}\s*월$/.test(t(vals[i][j]))) cnt++;
    if (cnt > best) { best = cnt; cMonth = j; }
  }
  var out = { months: {}, nameless: 0, dups: 0 };
  if (cMonth < 0) return out;
  var dow = ''; // 가장 가까운 위쪽 머리글 줄의 1일 요일
  for (i = 0; i < vals.length; i++) {
    var v = vals[i];
    if (t(v[cName]) === '이름') {
      if (isDow(t(v[cDay1]))) dow = t(v[cDay1]);
      continue;
    }
    var mm = /^(\d{1,2})\s*월$/.exec(t(v[cMonth]));
    if (!mm || Number(mm[1]) < 1 || Number(mm[1]) > 12) continue;
    var name = t(v[cName]).slice(0, 20);
    if (!name) { out.nameless++; continue; }
    var blk = out.months[Number(mm[1])] = out.months[Number(mm[1])] || { rows: [], dow: dow, seen: {} };
    var days = [];
    for (var d = 0; d < 31; d++) days.push(t(v[cDay1 + d]));
    var memo = [t(v[cDay1 + 31]), t(v[cDay1 + 32]), t(v[cDay1 + 33])].filter(String).join(' / ');
    if (blk.seen[name]) {
      out.dups++;
      var first = blk.seen[name];
      days.forEach(function (x, k) { if (x && !first.days[k]) first.days[k] = x; });
      if (t(v[cStore])) first.store = t(v[cStore]);
      if (memo) first.memo = first.memo ? first.memo + ' / ' + memo : memo;
      continue;
    }
    var rec = { name: name, store: t(v[cStore]), days: days, memo: memo };
    blk.seen[name] = rec;
    blk.rows.push(rec);
  }
  return out;
}

function oldAlias_(set) {
  var map = {};
  String(set.alias || '').split(/[,\n]/).forEach(function (x) {
    var p = x.split('=');
    if (p.length === 2 && p[0].trim() && p[1].trim()) map[p[0].trim()] = p[1].trim();
  });
  return map;
}

function oldMark_(v, alias) {
  var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (!s) return '';
  s = s.replace(/휴뮤/g, '휴무');
  s = s.replace(/(\d{1,2}):(\d{1,2})(?!\d)/g, function (all, h, mi) { return h + ':' + (mi.length < 2 ? '0' + mi : mi); });
  if (alias[s]) s = alias[s];
  return s.slice(0, 40);
}

function supportOf_(mark, names) {
  var s = String(mark == null ? '' : mark).trim();
  if (!s) return '';
  if (names[s]) return names[s];
  var hit = '';
  Object.keys(names).forEach(function (k) { if (!hit && /\s/.test(k) && (' ' + s.replace(/\s+/g, ' ') + ' ').indexOf(' ' + k + ' ') >= 0) hit = names[k]; });
  (' ' + s + ' ').split(/\s+/).forEach(function (w) { if (!hit && w && names[w]) hit = names[w]; });
  return hit;
}

function moveList_(name) {
  return memo_('moves:' + name, function () {
    var h = hrFind_(name), names = storeNames_(), out = [];
    String((h && h.moves) || '').split(' · ').forEach(function (x) {
      var m = /^(\d{4}-\d{2}-\d{2}) (.+)→(.+)$/.exec(String(x).trim());
      if (m && names[m[3].trim()]) out.push({ date: m[1], from: names[m[2].trim()] || m[2].trim(), to: names[m[3].trim()] });
    });
    return out;
  });
}

function homeAt_(name, date, fallback) {
  var mv = moveList_(name).filter(function (x) { return x.date.slice(0, 7) === date.slice(0, 7); }), home = '';
  if (!mv.length) return fallback;
  mv.forEach(function (x) { if (x.date <= date) home = x.to; });
  return home || mv[0].from || fallback;
}

function storeNames_() {
  return memo_('storeNames', function () {
    var names = {}, alias = oldAlias_(settings_());
    stores_().forEach(function (st) { names[st.name] = st.name; });
    Object.keys(alias).forEach(function (k) { if (!names[k]) names[k] = alias[k]; });
    return names;
  });
}

function oldOwnDays_(ym, set, now) {
  var n = daysIn_(ym);
  if (!started_(set, now.date)) return n; // 아직 시작 전: 앞으로의 계획(휴무)까지 모두 예전 파일 기준
  var sm = set.startDate.slice(0, 7);
  return ym < sm ? n : ym > sm ? 0 : Number(set.startDate.slice(8)) - 1;
}

function oldPlan_(parsed, year) {
  var set = settings_(), now = nowKst_();
  var alias = oldAlias_(set), known = storeNames_();
  var plan = {
    year: year, months: [], people: {}, skipped: [], nameless: parsed.nameless, dups: parsed.dups,
    unknownStores: {}, mapped: {}, words: {}, typos: 0, times: 0, overflow: 0,
  };
  var who = function (name) {
    return plan.people[name] = plan.people[name] || {
      name: name, months: [], stores: {}, uses: {}, broke: {}, empty: {}, firstDay: '', quitDay: '', quitSure: false, lastYear: 0, moves: [],
    };
  };
  var began = {}, quit = {};
  for (var m = 1; m <= 12; m++) {
    var blk = parsed.months[m];
    if (!blk) continue;
    var ym = year + '-' + pad2_(m), n = daysIn_(ym), total = 0, rows = [];
    blk.rows.forEach(function (r) {
      var st = String(r.store || '').trim(), moveDay = 0;
      var mv = /^(\d{1,2})\s*일\s*(.+)$/.exec(st); // '10일 가산' = 그달 10일에 가산으로 옮김
      if (mv) { moveDay = Number(mv[1]); st = mv[2].trim(); }
      var raw = st;
      if (alias[st]) st = alias[st];
      var days = [], marks = 0;
      for (var d = 0; d < 31; d++) {
        if (d >= n) { if (r.days[d]) plan.overflow++; continue; }
        days.push(oldMark_(r.days[d], alias));
        if (days[d]) marks++;
      }
      rows.push({ name: r.name, store: st, rawStore: raw, moveDay: moveDay, days: days, marks: marks, memo: String(r.memo || '').slice(0, 200), src: r.days });
      total += marks;
    });
    if (!total) { plan.skipped.push(m); continue; } // 빈 틀(아직 안 쓴 달)은 건너뛰어요
    rows = rows.filter(function (r) {
      if (r.marks) began[r.name] = true;
      if (!began[r.name]) return false;
      if (quit[r.name] && !r.marks) return false;
      if (r.days.some(function (v) { return /퇴사|마지막\s*근무/.test(v) && !/\?|예정/.test(v); })) quit[r.name] = true;
      else if (r.marks) quit[r.name] = false; // 퇴사 표시 뒤에 다시 기록이 있으면 계속 다니는 사람
      return true;
    });
    var past = ym < now.ym;
    rows.forEach(function (r) {
      if (r.rawStore !== r.store) plan.mapped[r.rawStore + '→' + r.store] = (plan.mapped[r.rawStore + '→' + r.store] || 0) + 1;
      if (r.store && !known[r.store]) plan.unknownStores[r.store] = (plan.unknownStores[r.store] || 0) + 1;
      var p = who(r.name), uses = 0, broke = false;
      r.days.forEach(function (v, d) {
        if (!v) return;
        var src = String(r.src[d] || '').replace(/\s+/g, ' ').trim();
        if (/휴뮤/.test(src)) plan.typos++;
        else if (v !== src && /\d:\d/.test(v)) plan.times++;
        var date = ym + '-' + pad2_(d + 1);
        if (/월차/.test(v)) {
          uses++;
          var lm = /(\d{1,2})\s*월\s*(?:월)?\s*차/.exec(v);
          if (lm && Number(lm[1]) - m >= 6) p.lastYear++; // 1~6월에 쓴 '12월차'·'10월차' = 작년 것
        }
        if (new RegExp(FULL_BREAK + '|' + AWAY_MARK).test(v)) broke = true;
        if (/첫\s*출근/.test(v) && !p.firstDay) p.firstDay = date;
        var qk = /퇴사/.test(v) ? 'q' : /마지막\s*근무/.test(v) ? 'l' : '';
        if (qk) {
          var cont = qk === 'q' && p.quitKind === 'q' && p.quitRun && addDays_(p.quitRun, 1) === date;
          if (!cont) { p.quitDay = date; p.quitSure = !/\?|예정/.test(v); p.quitKind = qk; }
          p.quitRun = date;
        } else if (p.quitKind === 'q' && p.quitRun && addDays_(p.quitRun, 1) === date && OFF_RE.test(v)) {
          p.quitRun = date; // 퇴사 칸 사이에 미리 적어 둔 휴무: 퇴사가 이어진 걸로 봐요(다음 퇴사 칸이 새 퇴사일이 되지 않게)
        }
        var kind = /\d{1,2}:\d{2}/.test(v) || OFF_RE.test(v) || /첫\s*출근|마지막\s*근무|대타|결근/.test(v) || supportOf_(v, known);
        if (!kind) plan.words[v] = (plan.words[v] || 0) + 1;
      });
      p.months.push(m);
      p.stores[m] = r.store;
      p.uses[m] = uses;
      p.broke[m] = broke;
      p.empty[m] = past && !r.marks;
      if (r.moveDay) { p.moveDay = p.moveDay || {}; p.moveDay[m] = r.moveDay; }
      delete r.src;
    });
    var want = DOW[dowOf_(ym + '-01')];
    plan.months.push({ m: m, ym: ym, rows: rows, marks: total, dowOk: !blk.dow || blk.dow === want, own: oldOwnDays_(ym, set, now) });
  }
  var lastM = plan.months.length ? plan.months[plan.months.length - 1].m : 0;
  Object.keys(plan.people).forEach(function (name) {
    var p = plan.people[name];
    p.first = p.months[0];
    p.last = p.months[p.months.length - 1];
    p.firstStore = p.stores[p.first];
    p.lastStore = p.stores[p.last];
    p.joined = !!p.firstDay && Number(p.firstDay.slice(5, 7)) === p.first; // 올해 들어온 사람(첫 달에 '첫출근')
    p.janGrant = p.first === 1 && !(p.firstDay && p.firstDay.slice(5, 7) === '01') ? 1 : 0;
    p.carry = Math.max(0, p.lastYear - (p.first === 1 ? p.janGrant : 0));
    p.gone = p.last < lastM || (!!p.quitDay && p.quitSure && Number(p.quitDay.slice(5, 7)) === p.last);
    for (var i = 1; i < p.months.length; i++) {
      var a = p.months[i - 1], b = p.months[i];
      if (p.stores[a] && p.stores[b] && p.stores[a] !== p.stores[b]) {
        var day = p.moveDay && p.moveDay[b];
        p.moves.push((day ? year + '-' + pad2_(b) + '-' + pad2_(day) : year + '-' + pad2_(b)) + ' ' + p.stores[a] + '→' + p.stores[b]);
      }
    }
    var left = p.carry, prev = 0;
    p.carryAt = {};
    p.months.forEach(function (mi) {
      var gap = prev && prev !== mi - 1;
      if (gap && left) p.carryAt[mi] = left;
      var grant = mi === 1 ? p.janGrant : !gap && prev === mi - 1 && !p.broke[prev] && !p.empty[prev] ? 1 : 0;
      left += grant - p.uses[mi];
      prev = mi;
    });
    p.left = left;
  });
  return plan;
}

function oldView_(plan) {
  var set = settings_(), now = nowKst_();
  var top = function (map, n) {
    return Object.keys(map).map(function (k) { return { w: k, n: map[k] }; })
      .sort(function (a, b) { return b.n - a.n; }).slice(0, n);
  };
  var months = plan.months.map(function (mo) {
    var r = oldImportMonth_(plan, mo, true);
    return {
      m: mo.m, ym: mo.ym, people: mo.rows.length, marks: mo.marks, dowOk: mo.dowOk, own: mo.own, days: daysIn_(mo.ym),
      exists: r.exists, add: r.added, change: r.changed, clear: r.cleared, skip: r.skip, extra: r.extra || 0,
    };
  });
  var names = Object.keys(plan.people);
  var staffNames = {};
  staff_().forEach(function (p) { staffNames[p.name] = p; });
  var hr = oldHr_(plan, true);
  var people = names.map(function (n) { return plan.people[n]; });
  return {
    year: plan.year, title: plan.title || '', live: started_(set, now.date), startDate: set.startDate || '',
    months: months, skipped: plan.skipped, nameless: plan.nameless, dups: plan.dups, overflow: plan.overflow,
    typos: plan.typos, times: plan.times,
    unknownStores: top(plan.unknownStores, 20), mapped: top(plan.mapped, 20), words: top(plan.words, 40),
    people: {
      total: names.length,
      inStaff: names.filter(function (n) { return staffNames[n]; }).length,
      gone: people.filter(function (p) { return p.gone && !staffNames[p.name]; }).length,
      notInStaff: people.filter(function (p) { return !p.gone && !staffNames[p.name]; }).map(function (p) { return p.name; }),
      joins: people.filter(function (p) { return p.firstDay; }).length,
      quits: people.filter(function (p) { return p.quitDay; }).length,
      moves: people.reduce(function (s, p) { return s + p.moves.length; }, 0),
    },
    leave: {
      janGrant: people.filter(function (p) { return p.janGrant; }).length,
      carry: people.filter(function (p) { return p.carry; }).map(function (p) { return { name: p.name, n: p.carry }; }),
      minus: people.filter(function (p) { return !p.gone && p.left < 0; }).map(function (p) { return { name: p.name, n: p.left }; }),
      many: people.filter(function (p) { return !p.gone && p.left >= 6; }).map(function (p) { return { name: p.name, n: p.left }; }),
    },
    hr: { add: hr.added, fill: hr.filled },
    last: oldInfo_(),
  };
}

function oldInfo_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('oldImport') || 'null'); } catch (err) { return null; }
}

function oldImportMonth_(plan, mo, dry) {
  if (!dry) monthRename_();
  var ss = book_(), ym = mo.ym, n = daysIn_(ym), own = mo.own;
  var res = { m: mo.m, ym: ym, exists: !!monthSheet_(ym), made: false, rows: 0, added: 0, changed: 0, cleared: 0, skip: '' };
  if (!own) { res.skip = '앱 시작일 뒤라서 건드리지 않아요'; return res; }
  if (isClosed_(ym)) { res.skip = '마감한 달이라 건드리지 않아요'; return res; }
  var past = ym < nowKst_().ym;
  if (!res.exists) {
    res.rows = mo.rows.length;
    if (dry) return res;
    var at = 0;
    ss.getSheets().forEach(function (x, i) {
      var nm = x.getName();
      if (tabYm_(nm) > ym) at = i + 1;
    });
    var sh = ss.insertSheet(monthName_(ym), at);
    buildMonth_(sh, ym);
    var order = {};
    stores_().forEach(function (st, i) { order[st.name] = i; });
    var sorted = mo.rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
      var x = order[a.r.store] == null ? 999 : order[a.r.store], y = order[b.r.store] == null ? 999 : order[b.r.store];
      return x - y || a.i - b.i;
    }).map(function (x) { return x.r; });
    if (2 + sorted.length > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), sorted.length + 50);
    var out = sorted.map(function (r, i) {
      var row = monthRow_(3 + i, r, ym, MT);
      var p = plan.people[r.name];
      var typed = oldTyped_(p, mo.m);
      if (typed.carry != null) row[MT.carry] = typed.carry;
      if (typed.grant != null) row[MT.grant] = typed.grant;
      if (past && !r.marks) row[MT.full] = OLD_EMPTY;
      for (var d = 0; d < 31; d++) row.push(d < own ? r.days[d] || '' : '');
      row.push(r.memo || '');
      return row;
    });
    sh.getRange(3, 1, out.length, MT.memo + 1).setValues(out);
    delete GRID_[ym];
    var g0 = monthGrid_(ym, true);
    paintMonth_(sh, ym, g0.cols);
    monthRules_(sh, g0.cols.day1, g0.cols);
    oldMadeAdd_(ym); // 가져오기가 만든 탭(다시 가져올 때 예전 파일과 똑같이 맞춰요)
    linked_(ym, true);
    res.made = true;
    return res;
  }
  var g = monthGrid_(ym, true);
  if (g.cols.full < 0 && !dry) { addFullCol_(g, ym); g = monthGrid_(ym, true); }
  var d1 = g.cols.day1;
  var mine = oldMade_().indexOf(ym) >= 0; // 지난번 가져오기가 만든 탭: 예전 파일과 똑같이 맞춰요(예전 파일에서 지운 칸은 여기서도 지움)
  res.extra = 0; // 예전 파일에는 없는데 새 시트에 남는 칸(원래 있던 탭은 그대로 둬요)
  var diff = function (r, cur) { // 바꿀 칸: [{d, v}]
    var list = [];
    for (var d = 0; d < Math.min(own, n); d++) {
      var want = r.days[d] || '', have = String((cur && cur[d1 + d]) || '').trim();
      if (want && want !== have) list.push({ d: d, v: want, clear: false });
      else if (!want && have && (have === '결근?' || mine)) list.push({ d: d, v: '', clear: true });
      else if (!want && have) res.extra++;
    }
    return list;
  };
  var hasOwn = function (r) { for (var d = 0; d < Math.min(own, n); d++) if (r.days[d]) return true; return false; };
  var missing = mo.rows.filter(function (r) { return !g.rows[r.name] && (hasOwn(r) || r.marks > 0); });
  res.added = missing.length;
  if (!dry && missing.length) {
    var have = Object.keys(g.rows).map(function (nm) {
      return { row: g.rows[nm].row, store: String(g.rows[nm].vals[g.cols.store] || '').trim() };
    });
    missing.forEach(function (r) {
      var at = insertMonthRow_(g.sh, g, have, r, ym);
      var typed = oldTyped_(plan.people[r.name], mo.m);
      if (typed.carry != null) g.sh.getRange(at, g.cols.grant).setValue(typed.carry); // 이월 칸 = 부여 칸 바로 앞
      if (typed.grant != null) g.sh.getRange(at, g.cols.grant + 1).setValue(typed.grant);
    });
    g = monthGrid_(ym, true);
  }
  if (!dry && mine) {
    mo.rows.forEach(function (r) {
      var row = g.rows[r.name];
      if (!row) return;
      var typed = oldTyped_(plan.people[r.name], mo.m);
      var curCarry = String(row.vals[g.cols.grant - 1] || '').trim(), curGrant = String(row.vals[g.cols.grant] || '').trim();
      if (typed.carry != null && curCarry !== String(typed.carry)) g.sh.getRange(row.row, g.cols.grant).setValue(typed.carry);
      if (typed.grant != null && curGrant !== String(typed.grant)) g.sh.getRange(row.row, g.cols.grant + 1).setValue(typed.grant);
    });
  }
  mo.rows.forEach(function (r) {
    var row = g.rows[r.name];
    if (!row) { if (dry && hasOwn(r)) res.changed += diff(r, null).length; return; }
    var list = diff(r, row.vals);
    list.forEach(function (x) { if (x.clear) res.cleared++; else res.changed++; });
    var memoNow = String(row.vals[g.cols.memo] || '').trim();
    if (dry) return;
    if (list.length) {
      var line = [];
      for (var d = 0; d < n; d++) line.push(String(row.vals[d1 + d] || '').trim());
      list.forEach(function (x) { line[x.d] = x.v; });
      g.sh.getRange(row.row, d1 + 1, 1, n).setNumberFormat('@').setValues([line]);
    }
    if (r.memo && !memoNow) g.sh.getRange(row.row, g.cols.memo + 1).setNumberFormat('@').setValue(r.memo);
  });
  if (!dry) {
    delete GRID_[ym];
    if (res.added) paintMonth_(g.sh, ym, monthGrid_(ym, true).cols);
  }
  return res;
}

function oldTyped_(p, m) {
  var out = { carry: null, grant: null };
  if (!p) return out;
  if (p.first === m) {
    if (p.carry || m === 1) out.carry = p.carry || 0;
    if (m === 1) out.grant = p.janGrant;
  } else if (p.carryAt && p.carryAt[m] != null) {
    out.carry = p.carryAt[m];
  }
  return out;
}

function oldMade_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('oldMade') || '[]'); } catch (err) { return []; }
}
function oldMadeAdd_(ym) {
  var list = oldMade_();
  if (list.indexOf(ym) < 0) list.push(ym);
  PropertiesService.getScriptProperties().setProperty('oldMade', JSON.stringify(list));
}

function oldHr_(plan, dry) {
  var res = { added: 0, filled: 0 };
  if (!book_().getSheetByName(SHEETS.hr)) return res;
  if (!dry) syncHr_();
  var now = nowKst_();
  var inStaff = {};
  staff_().forEach(function (p) { inStaff[p.name] = true; });
  Object.keys(plan.people).forEach(function (name) {
    var p = plan.people[name];
    var h = hrFind_(name);
    if (h) {
      var rec = {};
      if (!h.start && p.firstDay) rec.start = p.firstDay;
      if (!h.first && p.joined) rec.first = p.firstStore;
      var fresh = p.moves.filter(function (t) { return h.moves.indexOf(t) < 0; });
      if (fresh.length) rec.moves = fresh.join(' · ') + (h.moves ? ' · ' + h.moves : '');
      if (h.state === '퇴사' && !h.end && p.quitDay) rec.end = p.quitDay;
      if (!Object.keys(rec).length) return;
      res.filled++;
      if (!dry) hrWrite_(h.row, rec);
    } else if (!inStaff[name] && p.gone) {
      res.added++;
      if (dry) return;
      var span = p.first === p.last ? p.first + '월' : p.first + '~' + p.last + '월';
      hrWrite_(0, {
        name: name, store: p.lastStore, state: '퇴사', start: p.firstDay || '', first: p.joined ? p.firstStore : '',
        moves: p.moves.join(' · '), end: p.quitDay || '',
        memo: '예전 휴무표 ' + plan.year + '년 ' + span + (p.quitDay ? (p.quitSure ? '' : ' (퇴사일은 추정)') : ' (퇴사일 모름)'),
        reg: now.date + ' 예전 휴무표에서 가져옴',
      });
    }
  });
  return res;
}


function adminIssues(cred, ym) {
  var a = auth_(cred);
  var now = nowKst_();
  ym = validYm_(ym) || now.ym;
  var by = {};
  staff_().forEach(function (p) { by[p.name] = p; });
  var see = function (name, store) {
    if (name === TEST_NAME || name === '예시직원') return false;
    if (a.role === 'admin') return true;
    return by[name] ? canSee_(a, by[name]) : !!store && canSee_(a, { store: store });
  };
  var reqs = readReqs_();
  var g = monthGrid_(ym);
  var absent = [], left = {};
  if (g) {
    Object.keys(g.rows).forEach(function (name) {
      var r = g.rows[name];
      if (!see(name, String(r.vals[g.cols.store] || '').trim())) return;
      var lv = String(r.vals[g.cols.left] || '').trim();
      for (var d = 1; d <= daysIn_(ym); d++) {
        if (String(r.vals[g.cols.day1 + d - 1] || '').trim() !== '결근?') continue;
        var date = ym + '-' + pad2_(d);
        var asked = '';
        reqs.forEach(function (q) { if (q.name === name && q.date === date && (q.state === '대기' || q.state === '수락') && !quitHidden_(q, a)) asked = KIND_NAME[q.kind] || q.kind; });
        absent.push({ name: name, store: String(r.vals[g.cols.store] || '').trim(), date: date, dow: DOW[dowOf_(date)], asked: asked });
        if (/^-?\d+(\.\d+)?$/.test(lv)) left[name] = Number(lv);
      }
    });
  }
  var noOut = [], noIn = [];
  monthRows_(ym).forEach(function (r) {
    if (!see(r.name, r.store)) return;
    if (a.set.outCheck === '함' && r.tIn && !r.tOut && r.date < now.date) noOut.push({ name: r.name, date: r.date, dow: DOW[dowOf_(r.date)], tIn: r.tIn, sOut: r.sOut });
    if (!r.tIn && r.tOut) noIn.push({ name: r.name, date: r.date, dow: DOW[dowOf_(r.date)], tOut: r.tOut, sIn: r.sIn });
  });
  var byDate = function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; };
  var block = closeBlock_(ym, now);
  var prevOpen = null, pm = prevYm_(now.ym);
  if (a.role === 'admin' && ym === now.ym && !isClosed_(pm) && monthSheet_(pm) && started_(a.set, pm + '-' + pad2_(daysIn_(pm)))) {
    var pc = closeCheck_(pm);
    prevOpen = { ym: pm, absent: pc.absent, pending: pc.pending };
  }
  return {
    ym: ym, admin: a.role === 'admin', absent: absent.sort(byDate), noOut: noOut, noIn: noIn, left: left,
    closed: closedMonths_()[ym] || '', // 마감한 때('' = 아직)
    canClose: !block && !isClosed_(ym), closeWhy: ym >= now.ym ? '' : block,
    ledger: CLOSE_TAB + ' ' + ym.slice(0, 4), prevOpen: prevOpen,
  };
}

function adminFixAbsent(pin, items, to, why) {
  adminAuth_(pin);
  to = String(to == null ? '' : to).trim();
  if (['무급', '휴무', '월차', '결근', ''].indexOf(to) < 0) throw new Error('바꿀 종류를 골라주세요.');
  why = clean_(why, 60);
  var list = [].concat(items || []).slice(0, 100);
  if (!list.length) throw new Error('바꿀 날을 골라주세요.');
  var now = nowKst_(), done = 0, ym0 = '';
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    list.forEach(function (it) {
      var name = String((it && it.name) || '').trim(), date = parseDate_(it && it.date);
      if (!name || !date || dayMark_(name, date) !== '결근?') return; // 그 사이 바뀐 칸은 건드리지 않아요
      needOpen_(date);
      ym0 = ym0 || date.slice(0, 7);
      setMark_(date, name, function () { return to; });
      var g = monthGrid_(date.slice(0, 7)), r = g && g.rows[name];
      if (r) {
        g.sh.getRange(r.row, g.cols.day1 + Number(date.slice(8))).setNote(
          mmdd_(now.date) + ' ' + now.time + ' 사장님: 결근? → ' + (to || '지움') + (why ? ' (' + why + ')' : ''));
      }
      done++;
    });
  } finally {
    lock.releaseLock();
  }
  var out = adminIssues(pin, ym0 || now.ym);
  out.done = done;
  return out;
}

function adminSetTime(pin, name, date, which, time) {
  var set = adminAuth_(pin);
  name = String(name == null ? '' : name).trim();
  date = parseDate_(date);
  var raw = String(time == null ? '' : time).trim();
  var t = /^\d{1,2}:\d{2}$/.test(raw) ? parseTime_(raw) : null;
  if (!date || t == null) throw new Error('시간을 넣어주세요. (예: 21:00)');
  needOpen_(date);
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sh = sheet_(SHEETS.log);
    var f = findLog_(sh, date, name);
    if (!f) throw new Error('그날 기록이 없어요. 새로고침 해주세요.');
    var v = f.vals.slice();
    var col = which === 'in' ? C.tIn : C.tOut, label = which === 'in' ? '출근' : '퇴근';
    var before = fmtTime_(parseTime_(v[col]));
    v[col] = fmtTime_(t);
    v[C.memo] = addMemo_(v[C.memo], '사장님이 ' + label + ' 시간 넣음: ' + fmtTime_(t) + (before ? '(이전 ' + before + ')' : ''));
    var p = findStaff_(name);
    applyCalc_(v, p ? p.wage : 0, set.grace);
    writeLog_(sh, f.row, v);
    if (which === 'in') syncLateMark_(date, name, v);
  } finally {
    lock.releaseLock();
  }
  return adminIssues(pin, date.slice(0, 7));
}

function adminLeave(cred, ym) {
  var a = auth_(cred);
  ym = validYm_(ym) || nowKst_().ym;
  var by = {};
  staff_().forEach(function (p) { by[p.name] = p; });
  var g = monthGrid_(ym), rows = [];
  var pg = monthGrid_(prevYm_(ym)), fx = {};
  if (g && !g.bad && g.sh.getLastRow() >= 3) {
    g.sh.getRange(3, g.cols.grant + 1, g.sh.getLastRow() - 2, 1).getFormulas().forEach(function (f, i) { fx[i + 3] = !!f[0]; });
  }
  if (g) {
    Object.keys(g.rows).sort(function (x, y) { return g.rows[x].row - g.rows[y].row; }).forEach(function (name) {
      var v = g.rows[name].vals, dates = [];
      var rowStore = String(v[g.cols.store] || '').trim();
      if (name === TEST_NAME || name === '예시직원' || !(a.role === 'admin' || (by[name] ? canSee_(a, by[name]) : !!rowStore && canSee_(a, { store: rowStore })))) return;
      var pr = pg && pg.cols.full >= 0 && pg.rows[name];
      for (var d = 1; d <= daysIn_(ym); d++) if (/월차/.test(String(v[g.cols.day1 + d - 1] || ''))) dates.push(d);
      var num = function (c) { var x = String(v[c] == null ? '' : v[c]).trim(); return /^-?\d+(\.\d+)?$/.test(x) ? Number(x) : null; };
      rows.push({
        name: name, store: String(v[g.cols.store] || '').trim(), carry: num(g.cols.grant - 1), grant: num(g.cols.grant),
        used: dates.length, dates: dates, left: num(g.cols.left),
        full: g.cols.full >= 0 ? String(v[g.cols.full] || '').trim().replace(/^[=-].*$/, '') : '',
        grantAuto: !!fx[g.rows[name].row], // false = 사장님이 정한 숫자
        prevFull: pr ? String(pr.vals[pg.cols.full] || '').trim().replace(/^[=-].*$/, '') : '', // 전달 만근(받음의 근거)
      });
    });
  }
  return { ym: ym, hasTab: !!g, rows: rows, admin: a.role === 'admin', closed: isClosed_(ym) };
}

function adminSetGrant(pin, ym, name, value) {
  adminAuth_(pin);
  ym = validYm_(ym);
  if (!ym) throw new Error('달을 골라주세요.');
  needOpen_(ym);
  name = String(name == null ? '' : name).trim();
  var auto = value === 'auto' || value === '' || value == null;
  var n = auto ? null : Number(value);
  if (!auto && !(n >= 0 && n <= 3 && Math.round(n * 2) === n * 2)) throw new Error('월차는 0~3개(반 개 단위)로 정해주세요.');
  var now = nowKst_();
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (!linked_(ym) && monthSheet_(prevYm_(ym))) relinkMonth_(ym);
    var g = monthGrid_(ym, true);
    var r = g && !g.bad && g.rows[name];
    if (!r) throw new Error('그 달 휴무표에 ' + name + ' 님 줄이 없어요.');
    if (g.cols.full < 0) throw new Error('그 달 휴무표에 만근 칸이 없어요. setup을 한 번 실행해 주세요.');
    var cell = g.sh.getRange(r.row, g.cols.grant + 1);
    if (auto) cell.setFormula(grantFormula_(monthName_(prevYm_(ym)), r.row)).setNote('');
    else cell.setValue(n).setNote(mmdd_(now.date) + ' ' + now.time + ' 사장님이 정함: ' + n + '개');
    delete GRID_[ym];
  } finally {
    lock.releaseLock();
  }
  return adminLeave(pin, ym);
}

function adminSupport(cred, scope) {
  var a = auth_(cred);
  var now = nowKst_();
  scope = String(scope == null ? '' : scope).trim();
  var year = validYear_(scope) || (validYm_(scope) || now.ym).slice(0, 4);
  var only = validYear_(scope) ? '' : (validYm_(scope) || now.ym);
  var data = supportDays_(year, only);
  var by = {};
  staff_().forEach(function (p) { by[p.name] = p; });
  var mine = function (store) { return a.role === 'admin' || a.stores.indexOf(store) >= 0; };
  var people = {}, into = {};
  data.forEach(function (x) {
    if (!mine(x.home) && !mine(x.to)) return;
    var p = people[x.name] = people[x.name] || { name: x.name, store: x.home, total: 0, by: {} };
    p.total++;
    var t = p.by[x.to] = p.by[x.to] || { to: x.to, n: 0, days: [] };
    t.n++;
    t.days.push(x.date.slice(5).replace('-', '/').replace(/^0/, ''));
    into[x.to] = (into[x.to] || 0) + 1;
  });
  var list = Object.keys(people).map(function (n) {
    var p = people[n];
    p.by = Object.keys(p.by).map(function (k) { return p.by[k]; }).sort(function (x, y) { return y.n - x.n; });
    p.gone = !(by[n] && by[n].active);
    return p;
  }).sort(function (x, y) { return y.total - x.total; });
  return {
    scope: only || year, year: year, month: only ? Number(only.slice(5)) : 0, total: data.filter(function (x) { return mine(x.home) || mine(x.to); }).length,
    people: list,
    stores: Object.keys(into).map(function (k) { return { store: k, n: into[k] }; }).sort(function (x, y) { return y.n - x.n; }),
  };
}

function supportDays_(year, only) {
  var names = storeNames_(), out = [];
  for (var mi = 1; mi <= 12; mi++) {
    var ym = year + '-' + pad2_(mi);
    if (only && ym !== only) continue;
    var g = monthGrid_(ym);
    if (!g) continue;
    Object.keys(g.rows).forEach(function (name) {
      if (name === TEST_NAME) return;
      var r = g.rows[name];
      var home = String(r.vals[g.cols.store] || '').trim();
      home = names[home] || home;
      for (var d = 1; d <= daysIn_(ym); d++) {
        var m = String(r.vals[g.cols.day1 + d - 1] || '').trim();
        var to = supportOf_(m, names);
        if (!to) continue;
        var dt = ym + '-' + pad2_(d), homeD = homeAt_(name, dt, home); // 달 중간에 옮겼으면 그날의 소속
        if (to !== homeD) out.push({ date: dt, name: name, home: homeD, to: to, mark: m });
      }
    });
  }
  return out.sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : x.name < y.name ? -1 : 1; });
}

function adminExportSupport(pin, year) {
  adminAuth_(pin);
  year = validYear_(year) || nowKst_().date.slice(0, 4);
  var ss = book_();
  var name = '지원 ' + year;
  var sh = ss.getSheetByName(name);
  if (sh) sh.clear(); else sh = ss.insertSheet(name);
  var days = supportDays_(year, '');
  var stores = [];
  days.forEach(function (x) { if (stores.indexOf(x.to) < 0) stores.push(x.to); });
  var order = {};
  stores_().forEach(function (st, i) { order[st.name] = i; });
  stores.sort(function (x, y) { return (order[x] == null ? 999 : order[x]) - (order[y] == null ? 999 : order[y]); });
  var per = {};
  days.forEach(function (x) {
    var p = per[x.name] = per[x.name] || { home: x.home, total: 0, by: {} };
    p.total++;
    p.home = x.home; // 가장 최근 소속
    p.by[x.to] = (p.by[x.to] || 0) + 1;
  });
  var W = Math.max(stores.length + 3, 5);
  var pad = function (r) { r = r.slice(); while (r.length < W) r.push(''); return r; };
  var out = [pad([year + '년 지원 근무 (다른 매장에서 일한 날) · 모두 ' + days.length + '번'])];
  out.push(pad(['이름', '소속 매장', '합계'].concat(stores.map(function (st) { return st + '(으)로'; }))));
  Object.keys(per).sort(function (x, y) { return per[y].total - per[x].total; }).forEach(function (n) {
    out.push(pad([n, per[n].home, per[n].total].concat(stores.map(function (st) { return per[n].by[st] || ''; }))));
  });
  out.push(pad(['지원 받은 횟수', '', days.length].concat(stores.map(function (st) { return days.filter(function (x) { return x.to === st; }).length; }))));
  var listAt = out.length + 2;
  out.push(pad([]));
  out.push(pad(['날짜', '요일', '이름', '소속 매장', '지원 간 매장']));
  days.forEach(function (x) { out.push(pad([x.date, DOW[dowOf_(x.date)], x.name, x.home, x.to])); });
  if (out.length > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), out.length - sh.getMaxRows());
  if (W > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), W - sh.getMaxColumns());
  sh.getRange(1, 1, out.length, W).setNumberFormat('@').setValues(out);
  sh.getRangeList(['A1', a1_(2, 1, 1, W), a1_(listAt, 1, 1, 5)]).setFontWeight('bold');
  sh.getRangeList([a1_(2, 1, 1, W), a1_(listAt, 1, 1, 5)]).setBackground('#eef2f7');
  sh.setFrozenRows(2);
  return { name: name, url: ss.getUrl() + '#gid=' + sh.getSheetId(), days: days.length, people: Object.keys(per).length };
}

function adminExportLeave(pin, year) {
  adminAuth_(pin);
  return exportLeave_(validYear_(year) || nowKst_().date.slice(0, 4));
}

function exportLeave_(year) {
  var ss = book_();
  var name = '월차 ' + year;
  var sh = ss.getSheetByName(name);
  if (sh) {
    if (sh.getFilter()) sh.getFilter().remove();
    sh.clear();
  } else {
    sh = ss.insertSheet(name);
  }
  var data = yearData_(year, null);
  var order = {}, storeOf = {};
  sortByStore_(staff_()).forEach(function (p, i) { order[p.name] = i; storeOf[p.name] = p.store; });
  var names = Object.keys(data).filter(function (n) { return data[n].months.some(function (m) { return m.row; }); })
    .sort(function (a, b) { return (order[a] == null ? 9999 : order[a]) - (order[b] == null ? 9999 : order[b]); });
  var head = ['이름', '매장', '지금 잔여', '올해 받음', '올해 씀', '만근 달'];
  for (var mi = 1; mi <= 12; mi++) head.push(mi + '월 잔여');
  head.push('쓴 날', '만근 못 한 달(이유)');
  var rows = names.map(function (n) {
    var d = data[n], used = [], miss = [], got = 0, spent = 0, full = 0, left = '';
    var nowYm = nowKst_().ym;
    var cells = d.months.map(function (m) {
      if (!m.row) return '';
      var past = m.ym <= nowYm; // 다음 달 탭(미리 만들어 둔 것)의 부여는 아직 안 받은 거예요
      if (past) got += m.grant || 0;
      spent += m.monthly || 0;
      if (m.full === '만근') full++;
      if (/^아님/.test(m.full || '')) miss.push(m.m + '월 ' + m.full.replace(/^아님:\s*/, ''));
      if (past && m.monthlyLeft != null) left = m.monthlyLeft;
      var g = monthGrid_(m.ym), r = g && g.rows[n];
      if (r) for (var day = 1; day <= daysIn_(m.ym); day++) if (/월차/.test(String(r.vals[g.cols.day1 + day - 1] || ''))) used.push(m.m + '/' + day);
      return m.monthlyLeft == null ? '' : m.monthlyLeft;
    });
    return [n, storeOf[n] || d.store || '', left, got, spent, full].concat(cells, [used.join(', '), miss.join(' / ')]);
  });
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#eef2f7');
  if (rows.length) {
    sh.getRange(2, 1, rows.length, 2).setNumberFormat('@');
    sh.getRange(2, head.length - 1, rows.length, 2).setNumberFormat('@');
    sh.getRange(2, 1, rows.length, head.length).setValues(rows);
    sh.getRange(1, 1, rows.length + 1, head.length).createFilter();
  }
  sh.setFrozenRows(1);
  sh.setFrozenColumns(3);
  return { name: name, url: ss.getUrl() + '#gid=' + sh.getSheetId(), people: rows.length };
}


var NOTICE_TAB = '공지';
var NOTICE_HEAD = ['번호', '올린 때', '올린 사람', '대상', '내용', '읽음', '상태'];
var NOTICE_DAYS = 60; // 이 날수가 지난 공지는 화면에 안 보여요(시트에는 남아요)

function noticeRows_() {
  return memo_('notices', function () {
    var cache = CacheService.getScriptCache();
    var hit = cache.get('notices');
    if (hit) {
      try { return JSON.parse(hit); } catch (err) { /* 다시 읽어요 */ }
    }
    var sh = book_().getSheetByName(NOTICE_TAB);
    var out = [];
    if (sh && sh.getLastRow() >= 2) {
      sh.getRange(2, 1, sh.getLastRow() - 1, NOTICE_HEAD.length).getDisplayValues().forEach(function (v, i) {
        var id = String(v[0]).trim();
        if (!id) return;
        out.push({ row: i + 2, id: id, at: String(v[1]).trim(), by: String(v[2]).trim(), to: String(v[3]).trim(), text: String(v[4]), reads: String(v[5]), state: String(v[6]).trim() });
      });
    }
    var js = JSON.stringify(out);
    if (js.length < 90000) {
      try { cache.put('notices', js, 300); } catch (err) { /* 기억 못 해도 괜찮아요 */ }
    }
    return out;
  });
}

function forgetNotices_() {
  forget_('notices');
  try { CacheService.getScriptCache().remove('notices'); } catch (err) { /* 괜찮아요 */ }
}

function noticeReaders_(text) {
  var out = {};
  String(text || '').split(' · ').forEach(function (x) {
    var m = /^(.+) (\d{2}\/\d{2} \d{1,2}:\d{2})$/.exec(x.trim());
    if (m) out[m[1]] = m[2];
  });
  return out;
}

function noticeStores_(to) { return !to || to === '전체' ? null : String(to).split(/\s*,\s*/).filter(String); }

function noticeTargets_(n) {
  var st = noticeStores_(n.to), today = nowKst_().date;
  return staff_().filter(function (p) {
    return p.active && p.name !== TEST_NAME && (!st || st.indexOf(p.store) >= 0) && employedOn_(p.name, today);
  });
}

function noticeLive_(n, today) {
  var d = parseDate_(String(n.at).slice(0, 10));
  return n.state !== '내림' && !!d && daysBetween_(d, today) <= NOTICE_DAYS;
}

function noticesFor_(p, now) {
  var out = [];
  noticeRows_().forEach(function (n) {
    var st = noticeStores_(n.to);
    if (!noticeLive_(n, now.date) || (st && st.indexOf(p.store) < 0)) return;
    out.push({ id: n.id, at: n.at, by: n.by, text: n.text, read: !!noticeReaders_(n.reads)[p.name] });
  });
  out.reverse(); // 새것부터
  return out.filter(function (x) { return !x.read; }).concat(out.filter(function (x) { return x.read; }).slice(0, 10)); // 안 읽은 건 다 보여요
}

function noticeView_(a) {
  var today = nowKst_().date;
  var mine = function (p) { return a.role === 'admin' || a.stores.indexOf(p.store) >= 0; };
  var list = [];
  noticeRows_().forEach(function (n) {
    if (!noticeLive_(n, today)) return;
    var st = noticeStores_(n.to);
    if (a.role !== 'admin' && st && !st.some(function (x) { return a.stores.indexOf(x) >= 0; })) return;
    var rd = noticeReaders_(n.reads);
    var targets = noticeTargets_(n).filter(mine);
    list.push({
      id: n.id, at: n.at, by: n.by, to: n.to, text: n.text, total: targets.length,
      read: targets.filter(function (p) { return rd[p.name]; }).map(function (p) { return p.name + ' ' + rd[p.name]; }),
      unread: targets.filter(function (p) { return !rd[p.name]; }).map(function (p) { return p.name; }),
      mine: a.role === 'admin' || n.by === a.name + ' 점장', // 내릴 수 있는지
    });
  });
  return list.reverse();
}

function adminNotices(cred) {
  var a = auth_(cred);
  return { list: noticeView_(a), stores: a.role === 'admin' ? stores_().map(function (st) { return st.name; }) : a.stores, admin: a.role === 'admin' };
}

function adminNotice(cred, text, stores) {
  var a = auth_(cred);
  text = String(text == null ? '' : text).replace(/\r\n?/g, '\n').trim().slice(0, 1000);
  if (!text) throw new Error('공지 내용을 적어주세요.');
  var all = stores_().map(function (st) { return st.name; });
  var pick = [].concat(stores || []).map(function (x) { return String(x).trim(); }).filter(function (x, i, arr) { return all.indexOf(x) >= 0 && arr.indexOf(x) === i; });
  if (a.role !== 'admin') {
    pick = pick.length ? pick.filter(function (x) { return a.stores.indexOf(x) >= 0; }) : a.stores.slice();
    if (!pick.length) throw new Error('우리 매장에만 공지를 올릴 수 있어요.');
  }
  var to = !pick.length || (a.role === 'admin' && pick.length === all.length) ? '전체' : pick.join(', ');
  var now = nowKst_();
  var n;
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sh = ensureSheet_(book_(), NOTICE_TAB, NOTICE_HEAD, [], NOTICE_HEAD.map(function () { return '@'; }));
    var id = 'N' + Date.now().toString(36).toUpperCase();
    noticeRows_().forEach(function (x) { if (x.id === id) id += '-2'; });
    var row = Math.max(sh.getLastRow(), 1) + 1;
    n = { id: id, at: now.date + ' ' + now.time, by: a.role === 'admin' ? '사장님' : a.name + ' 점장', to: to, text: text };
    sh.getRange(row, 1, 1, NOTICE_HEAD.length).setNumberFormat('@').setValues([[n.id, n.at, n.by, n.to, n.text, '', '']]);
    forgetNotices_();
  } finally {
    lock.releaseLock();
  }
  var sent = 0;
  noticeTargets_(n).forEach(function (p) {
    if (notifyStaff_(a.set, p, '새 공지 (' + n.by + ')', text.slice(0, 300) + (text.length > 300 ? '…' : '') + '\n출퇴근 앱을 열고 [확인했어요]를 눌러주세요.')) sent++;
  });
  var res = adminNotices(cred);
  res.done = '공지를 올렸어요(' + to + ').' + (sent ? ' 텔레그램으로 ' + sent + '명에게 알렸어요.' : '') + ' 직원이 앱을 열면 맨 위에 보여요.';
  return res;
}

function adminNoticeOff(cred, id) {
  var a = auth_(cred);
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    forgetNotices_();
    var n = null;
    noticeRows_().forEach(function (x) { if (x.id === String(id)) n = x; });
    if (!n) throw new Error('공지를 찾을 수 없어요. 새로고침 해주세요.');
    if (a.role !== 'admin' && n.by !== a.name + ' 점장') throw new Error('직접 올린 공지만 내릴 수 있어요.');
    book_().getSheetByName(NOTICE_TAB).getRange(n.row, 7).setNumberFormat('@').setValue('내림');
    forgetNotices_();
  } finally {
    lock.releaseLock();
  }
  var res = adminNotices(cred);
  res.done = '공지를 내렸어요. 직원 화면에서 사라져요(시트 [공지] 탭에는 남아요).';
  return res;
}

function adminNoticeRemind(cred, id) {
  var a = auth_(cred);
  var v = null;
  noticeView_(a).forEach(function (x) { if (x.id === String(id)) v = x; });
  if (!v) throw new Error('공지를 찾을 수 없어요. 새로고침 해주세요.');
  if (!v.unread.length) throw new Error('모두 읽었어요.');
  var sent = 0, no = [];
  v.unread.forEach(function (name) {
    if (notifyStaff_(a.set, findStaff_(name), '공지를 아직 안 읽었어요', v.text.slice(0, 300) + (v.text.length > 300 ? '…' : '') + '\n출퇴근 앱을 열고 [확인했어요]를 눌러주세요.')) sent++;
    else no.push(name);
  });
  var res = adminNotices(cred);
  res.done = (sent ? sent + '명에게 텔레그램으로 다시 알렸어요.' : '텔레그램으로 알릴 수 있는 사람이 없어요.') +
    (no.length ? ' 텔레그램을 안 켠 ' + no.join(', ') + ' 님에게는 직접 알려주세요.' : '');
  return res;
}

function noticeRead(name, pin, id) {
  var p = person_(name);
  checkPin_(p, pin);
  var now = nowKst_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    forgetNotices_();
    var n = null;
    noticeRows_().forEach(function (x) { if (x.id === String(id)) n = x; });
    var st = n ? noticeStores_(n.to) : null;
    if (!n || n.state === '내림' || (st && st.indexOf(p.store) < 0)) throw new Error('공지를 찾을 수 없어요. 새로고침 해주세요.');
    if (!noticeReaders_(n.reads)[p.name]) {
      var txt = (String(n.reads).trim() ? String(n.reads).trim() + ' · ' : '') + p.name + ' ' + mmdd_(now.date) + ' ' + now.time;
      book_().getSheetByName(NOTICE_TAB).getRange(n.row, 6).setNumberFormat('@').setValue(txt);
      forgetNotices_();
    }
  } finally {
    lock.releaseLock();
  }
  return noticesFor_(p, now);
}


var CLOSE_TAB = '월 마감'; // 뒤에 연도를 붙여요: '월 마감 2026'
var CLOSE_HEAD = ['월', '매장', '이름', '출근 기록(일)', '휴무', '월차 씀', '이월', '부여', '월차 남음', '지각(회)', '지각(분)', '결근', '지원(회)', '만근', '마감한 때'];

function closedMonths_() {
  return memo_('closedMonths', function () {
    try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('monthClosed') || '{}') || {}; } catch (err) { return {}; }
  });
}

function isClosed_(ym) { return !!closedMonths_()[String(ym || '').slice(0, 7)]; }

function needOpen_(date) {
  var ym = String(date || '').slice(0, 7);
  if (isClosed_(ym)) throw new Error(Number(ym.slice(5)) + '월은 마감한 달이라 바꿀 수 없어요. 꼭 고쳐야 하면 사장님 화면 [월별]에서 마감을 취소한 뒤 해주세요.');
}

function closeCheck_(ym) {
  var pending = 0, absent = 0;
  readReqs_().forEach(function (r) { if ((r.state === '대기' || r.state === '수락') && String(r.date).slice(0, 7) === ym) pending++; });
  var g = monthGrid_(ym);
  if (g) {
    Object.keys(g.rows).forEach(function (n) {
      if (n === TEST_NAME || n === '예시직원') return;
      for (var d = 1; d <= daysIn_(ym); d++) if (String(g.rows[n].vals[g.cols.day1 + d - 1] || '').trim() === '결근?') absent++;
    });
  }
  return { pending: pending, absent: absent };
}

function closeBlock_(ym, now) {
  if (ym >= now.ym) return '달이 끝난 뒤에 마감할 수 있어요.';
  if (!monthSheet_(ym)) return '그 달 휴무표 탭이 없어요.';
  var last = ym + '-' + pad2_(daysIn_(ym));
  if (addDays_(last, 1) === now.date && now.min < 6 * 60 && !PropertiesService.getScriptProperties().getProperty('close:' + last)) {
    return '어젯밤 하루 마감 정리가 아직 안 끝났어요. 아침 6시 뒤에 해주세요.';
  }
  return '';
}

function adminMonthClose(pin, ym, force) {
  adminAuth_(pin);
  var now = nowKst_();
  ym = validYm_(ym);
  if (!ym) throw new Error('마감할 달을 골라주세요.');
  var out;
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (isClosed_(ym)) throw new Error('이미 마감한 달이에요.');
    var block = closeBlock_(ym, now);
    if (block) throw new Error(block);
    var chk = closeCheck_(ym);
    if (chk.pending) throw new Error('그달 날짜로 기다리는 요청이 ' + chk.pending + '건 있어요. 먼저 승인하거나 거절한 뒤 마감해주세요.');
    if (chk.absent && !force) return { ym: ym, need: true, absent: chk.absent }; // 화면이 한 번 더 물어봐요
    var stamp = now.date + ' ' + now.time;
    out = closeBook_(ym, stamp);
    var map = closedMonths_();
    map[ym] = stamp;
    PropertiesService.getScriptProperties().setProperty('monthClosed', JSON.stringify(map));
    try { // 보호·탭 색은 꾸밈이라, 실패해도 마감은 된 거예요
      var sh = monthSheet_(ym);
      closeUnprotect_(sh);
      if (!sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).length) sh.protect().setDescription(CLOSE_TAB + ' ' + stamp).setWarningOnly(true);
      sh.setTabColor('#9ca3af');
    } catch (err) {
      console.error(err);
    }
  } finally {
    lock.releaseLock();
  }
  var res = adminIssues(pin, ym);
  res.done = Number(ym.slice(5)) + '월을 마감했어요. ' + out.people + '명의 숫자를 [' + out.name + '] 탭에 적어 뒀어요.';
  res.ledgerUrl = out.url;
  return res;
}

function adminMonthOpen(pin, ym) {
  adminAuth_(pin);
  ym = validYm_(ym);
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (!ym || !isClosed_(ym)) throw new Error('마감한 달이 아니에요.');
    var map = closedMonths_();
    delete map[ym];
    PropertiesService.getScriptProperties().setProperty('monthClosed', JSON.stringify(map));
    try {
      var sh = monthSheet_(ym);
      if (sh) { closeUnprotect_(sh); sh.setTabColor(null); }
    } catch (err) {
      console.error(err);
    }
  } finally {
    lock.releaseLock();
  }
  var res = adminIssues(pin, ym);
  res.done = Number(ym.slice(5)) + '월 마감을 취소했어요. 고친 뒤 다시 마감하면 장부도 새로 적혀요.';
  return res;
}

function closeUnprotect_(sh) {
  sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(function (pr) {
    if (String(pr.getDescription() || '').indexOf(CLOSE_TAB) === 0) pr.remove();
  });
}

function closeBook_(ym, stamp) {
  var year = ym.slice(0, 4), mi = Number(ym.slice(5));
  var data = yearData_(year, null);
  var g = monthGrid_(ym);
  var num = function (v, c) { var x = String(v[c] == null ? '' : v[c]).trim(); return /^-?\d+(\.\d+)?$/.test(x) ? Number(x) : ''; };
  var rows = [];
  Object.keys(g.rows).sort(function (a, b) { return g.rows[a].row - g.rows[b].row; }).forEach(function (n) {
    if (n === TEST_NAME || n === '예시직원') return;
    var m = data[n] && data[n].months[mi - 1];
    if (!m) return;
    var v = g.rows[n].vals;
    rows.push([ym, m.store, n, m.days, m.off, m.monthly, num(v, g.cols.grant - 1), m.grant == null ? '' : m.grant, m.monthlyLeft == null ? '' : m.monthlyLeft,
      m.lateCount, m.lateMin, m.absent, m.sup, m.full, stamp]);
  });
  var ss = book_();
  var name = CLOSE_TAB + ' ' + year;
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, CLOSE_HEAD.length).setValues([CLOSE_HEAD]).setFontWeight('bold').setBackground('#eef2f7');
    sh.setFrozenRows(1);
    sh.setFrozenColumns(3);
  }
  var head = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getDisplayValues()[0].map(function (x) { return String(x).trim(); });
  var col = CLOSE_HEAD.map(function (h) {
    var c = head.indexOf(h);
    if (c < 0) { c = head.length; head.push(h); sh.getRange(1, c + 1).setValue(h).setFontWeight('bold').setBackground('#eef2f7'); } // 지운 머리글은 끝에 다시
    return c;
  });
  var width = head.length;
  if (sh.getFilter()) sh.getFilter().remove(); // 거르기를 풀어야 줄을 빼고 붙일 수 있어요(값은 그대로)
  var last = sh.getLastRow();
  if (last >= 2) {
    var months = sh.getRange(2, col[0] + 1, last - 1, 1).getDisplayValues();
    for (var k = months.length - 1; k >= 0;) {
      if (String(months[k][0]).trim() !== ym) { k--; continue; }
      var end = k;
      while (k - 1 >= 0 && String(months[k - 1][0]).trim() === ym) k--;
      sh.deleteRows(k + 2, end - k + 1);
      k--;
    }
  }
  if (rows.length) {
    var start = Math.max(sh.getLastRow(), 1) + 1;
    if (start + rows.length - 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), rows.length + 20);
    var out = rows.map(function (r) {
      var line = [];
      for (var x = 0; x < width; x++) line.push('');
      r.forEach(function (val, i2) { line[col[i2]] = val; });
      return line;
    });
    [0, 1, 2, 13, 14].forEach(function (k) { sh.getRange(start, col[k] + 1, out.length, 1).setNumberFormat('@'); }); // 월·매장·이름·만근·마감한 때만 글자로
    sh.getRange(start, 1, out.length, width).setValues(out);
  }
  if (sh.getLastRow() >= 2) sh.getRange(1, 1, sh.getLastRow(), width).createFilter();
  return { name: name, url: ss.getUrl() + '#gid=' + sh.getSheetId(), people: rows.length };
}


function book_() { return SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet(); }

function sheetEdited(e) { onEdit(e); }

function sheet_(name) {
  var sh = book_().getSheetByName(name);
  if (!sh) throw new Error("'" + name + "' 시트가 없어요. 사장님이 [처음 설정]을 먼저 실행해야 해요.");
  return sh;
}

function snap_(name) {
  return memo_('snap:' + name, function () {
    var sh = book_().getSheetByName(name);
    return sh ? sh.getDataRange().getDisplayValues() : null;
  });
}

function rows_(name) {
  var v = snap_(name);
  if (!v) sheet_(name); // 없는 탭: 예전처럼 알아듣게 오류
  return v && v.length >= 2 ? v.slice(1) : [];
}

function ensureSheet_(ss, name, head, sample, fmts) {
  var sh = ss.getSheetByName(name);
  if (sh) {
    if (sh.getLastRow() < 1) sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#eef2f7');
    if (name !== SHEETS.staff && name !== SHEETS.hr) colFormats_(sh, 1, fmts); // [직원]·[인사]는 칸 이름으로 맞춰요(사장님이 붙인 칸은 그대로)
    return sh;
  }
  sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, head.length).setValues([head])
    .setFontWeight('bold').setBackground('#eef2f7');
  sh.setFrozenRows(1);
  colFormats_(sh, 1, fmts);
  if (sample.length) sh.getRange(2, 1, sample.length, sample[0].length).setValues(sample);
  return sh;
}

function colFormats_(sh, first, fmts) {
  var rows = sh.getMaxRows() - 1;
  if (rows < 1) return;
  for (var i = 0; i < fmts.length;) {
    var j = i;
    while (j + 1 < fmts.length && fmts[j + 1] === fmts[i]) j++;
    if (fmts[i] != null) sh.getRange(2, first + i, rows, j - i + 1).setNumberFormat(fmts[i]);
    i = j + 1;
  }
}

function a1_(r, c, nr, nc) {
  return colA1_(c) + r + ((nr || 1) > 1 || (nc || 1) > 1 ? ':' + colA1_(c + (nc || 1) - 1) + (r + (nr || 1) - 1) : '');
}

function settings_() { return memo_('set', readSettings_); }

function leaveRules_(text) {
  var out = [];
  String(text == null ? '' : text).split(/[,\n]/).forEach(function (x) {
    var m = /^(.*?\S)\s*(\d{1,3})\s*일?$/.exec(String(x).trim());
    if (m && Number(m[2]) > 0 && !out.some(function (o) { return o.name === m[1].trim(); })) out.push({ name: m[1].trim().slice(0, 20), days: Number(m[2]) });
  });
  return out;
}

function readSettings_() {
  var map = {};
  rows_(SHEETS.set).forEach(function (r) {
    var k = String(r[0]).trim();
    if (k) map[k] = String(r[1] == null ? '' : r[1]).trim();
  });
  function num(k, d) {
    var s = map[k];
    if (s === undefined || s === '') return d;
    var n = Number(s.replace(/[^\d.\-]/g, ''));
    return isNaN(n) ? d : n;
  }
  var mode = map[K.mode] || '필수';
  mode = /안/.test(mode) ? '안함' : /기록/.test(mode) ? '기록만' : '필수';
  return {
    store: map[K.store] || '출퇴근',
    adminPin: map[K.adminPin] || '',
    radius: num(K.radius, 100),
    mode: mode,
    device: /안/.test(map[K.device] || '') ? '안함' : '필수',
    grace: num(K.grace, 0),
    email: map[K.email] || '',
    alertMin: num(K.alertMin, 10),
    tgToken: map[K.tgToken] || '',
    tgChat: map[K.tgChat] || '',
    tgBot: String(map[K.tgBot] || '').replace(/^@/, ''),
    remind: num(K.remind, 20),
    mgrAlert: /끔|꺼|안|아니|off|^\s*[xn×]\s*$/i.test(map[K.mgrAlert] || '') ? '끔' : '켬', // 줄이 없어도(setup 전) 켬
    outCheck: /^\s*(함|켬|on|예|o|필수)\s*$/i.test(map[K.outCheck] || '') ? '함' : '안함', // 퇴근 안 찍음 알림·안내(기본 안함)
    wishWin: map[K.wishWin] === undefined ? '20-25' : map[K.wishWin],
    wishBlock: map[K.wishBlock] || '',
    holAdd: map[K.holAdd] || '',
    holDel: map[K.holDel] || '',
    subMode: /안/.test(map[K.subMode] || '') ? '안함' : /공휴/.test(map[K.subMode] || '') ? '휴무날·공휴일' : '휴무날만',
    startDate: parseDate_(map[K.start] || ''), // '' = 아직 시작 전
    alias: map[K.alias] === undefined ? OLD_ALIAS : map[K.alias],
    oldSrc: map[K.oldSrc] || '',
    backup: /끔|꺼|안|아니|off|^\s*[xn×]\s*$/i.test(map[K.backup] || '') ? '끔' : '켬', // 줄이 없어도(setup 전) 켬
    joinCode: String(map[K.joinCode] || '').replace(/\D/g, ''),
    staffCode: String(map[K.staffCode] || '').replace(/\D/g, ''), // 직원 화면 입장 코드('' = 안 씀)
    docsIn: map[K.docsIn] === undefined ? DOCS_IN : map[K.docsIn],
    docsOut: map[K.docsOut] === undefined ? DOCS_OUT : map[K.docsOut],
    probMonths: Math.max(0, Math.min(24, Math.floor(num(K.probMonths, 3)))), // 수습 개월(0 = 안 채움)
    leaveRules: leaveRules_(map[K.leaveRule] === undefined ? LEAVE_RULE : map[K.leaveRule]), // 경조 휴가 규정 [{name, days}]
    hrMust: /안/.test(map[K.hrMust] || '') ? '안함' : '필수', // 줄이 없어도(새 버전을 붙여넣고 setup 전) 필수
  };
}

function started_(set, date) { return !!set.startDate && date >= set.startDate; }

function clearEarlyAbsent_(set) {
  var now = nowKst_();
  var n = 0;
  var tried = {};
  if (set.startDate) {
    [prevYm_(now.ym), now.ym].forEach(function (ym) {
      logRows_(ym).forEach(function (x) {
        if (x.date && x.date < set.startDate && x.tIn) (tried[x.name + '|' + x.date] = tried[x.name + '|' + x.date] || []).push(x.tIn);
      });
    });
  }
  [prevYm_(now.ym), now.ym, nextYm_(now.ym)].forEach(function (ym) {
    var g = monthGrid_(ym, true);
    if (!g) return;
    var days = daysIn_(ym);
    Object.keys(g.rows).forEach(function (name) {
      var r = g.rows[name];
      var hit = false, vals = [];
      for (var d = 1; d <= days; d++) {
        var v = String(r.vals[g.cols.day1 + d - 1] || '');
        var date = ym + '-' + pad2_(d);
        var early = !set.startDate || date < set.startDate;
        if (early && v.trim() === '결근?') { v = ''; hit = true; n++; }
        var times = early && tried[name + '|' + date];
        if (times) {
          var words = v.split(/\s+/).filter(function (w) { return w; });
          var kept = words.filter(function (w) { return times.indexOf(w) < 0; });
          if (kept.length !== words.length) { v = kept.join(' '); hit = true; n++; }
        }
        vals.push(v);
      }
      if (hit) g.sh.getRange(r.row, g.cols.day1 + 1, 1, days).setValues([vals]);
    });
    delete GRID_[ym];
  });
  return n;
}

function adminSetStart(pin, date) {
  adminAuth_(pin);
  var raw = String(date == null ? '' : date).trim();
  var d = parseDate_(raw);
  if (raw && !d) throw new Error('날짜를 확인해주세요. (예: 2026-12-01)');
  var now = nowKst_();
  if (d && daysBetween_(now.date, d) > 366) throw new Error('시작일이 너무 먼 날짜예요. 다시 확인해주세요.');
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  var cleared = 0;
  try {
    setSetting_(K.start, d);
    cleared = clearEarlyAbsent_(settings_());
  } finally {
    lock.releaseLock();
  }
  var out = adminToday(pin);
  out.cleared = cleared;
  return out;
}

function setSetting_(key, value) {
  var sh = sheet_(SHEETS.set);
  var rows = rows_(SHEETS.set);
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === key) {
      sh.getRange(i + 2, 2).setNumberFormat('@').setValue(String(value));
      forget_('set');
      forget_('hol');
      return;
    }
  }
  sh.appendRow([key, String(value), '']);
  forget_('set');
  forget_('hol');
}

function addTailCols_(sh, head, from) {
  var extra = head.length - from;
  var rh = sh.getRange(1, 1, 1, head.length).getDisplayValues()[0];
  var clash = rh.slice(from).some(function (h, i) { h = String(h).trim(); return h && h !== head[from + i]; });
  if (!clash && !String(rh[from]).trim() && sh.getLastRow() > 1) {
    clash = sh.getRange(2, from + 1, sh.getLastRow() - 1, extra).getDisplayValues().some(function (row) {
      return row.some(function (x) { return String(x).trim(); });
    });
  }
  if (clash) {
    sh.insertColumnsBefore(from + 1, extra);
    sh.getRange(2, from + 1, sh.getMaxRows() - 1, extra).setNumberFormat('@');
    rh = sh.getRange(1, 1, 1, head.length).getDisplayValues()[0];
  }
  if (rh.some(function (h) { return !String(h).trim(); })) {
    sh.getRange(1, 1, 1, head.length).setValues([head.map(function (h, i) { return String(rh[i]).trim() || h; })])
      .setFontWeight('bold').setBackground('#eef2f7');
  }
}

function logRules_(sh) {
  var n = Math.max(sh.getMaxRows() - 1, 1), w = LOG_HEAD.length;
  var all = sh.getRange(2, 1, n, w);
  var rule = function (rg) { return SpreadsheetApp.newConditionalFormatRule().setRanges([rg]); };
  sh.setConditionalFormatRules([
    rule(sh.getRange(2, C.late + 1, n, 1)).whenFormulaSatisfied('=N($H2)>0').setFontColor('#c62828').setBold(true).build(),
    rule(sh.getRange(2, C.tOut + 1, n, 1)).whenFormulaSatisfied('=AND($F2<>"",$G2="",$A2<>"",$A2<TEXT(TODAY(),"yyyy-mm-dd"))').setBackground('#fef08a').build(),
    rule(all).whenFormulaSatisfied('=$B2="토"').setBackground('#eff6ff').build(),
    rule(all).whenFormulaSatisfied('=$B2="일"').setBackground('#fef2f2').build(),
  ]);
  sh.setColumnWidth(C.memo + 1, 260);
}

function statusRules_(sh, col, pairs) {
  var rg = sh.getRange(2, col, Math.max(sh.getMaxRows() - 1, 1), 1);
  sh.setConditionalFormatRules(pairs.map(function (x) {
    return SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(x[0]).setBackground(x[1]).setRanges([rg]).build();
  }));
}

function addHeads_(sh, heads) {
  var width = Math.max(sh.getLastColumn(), 1);
  var col = {};
  sh.getRange(1, 1, 1, width).getDisplayValues()[0].forEach(function (h, i) {
    h = String(h).trim();
    if (h && col[h] == null) col[h] = i;
  });
  heads.forEach(function (h) {
    if (col[h] != null) return;
    var c = Math.max(sh.getLastColumn(), 1) + 1;
    if (c > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), 1);
    sh.getRange(1, c).setValue(h).setFontWeight('bold').setBackground('#eef2f7');
    sh.getRange(2, c, sh.getMaxRows() - 1, 1).setNumberFormat('@');
    col[h] = c - 1;
  });
  return col;
}

function staffCols_() { return memo_('staffCols', readStaffCols_); }

function readStaffCols_() {
  var v = snap_(SHEETS.staff);
  if (!v) sheet_(SHEETS.staff);
  var col = {};
  if (!v || !v.length) return col;
  v[0].forEach(function (h, i) {
    h = String(h).trim();
    if (h && col[h] == null) col[h] = i;
  });
  return col;
}

function staff_() { return memo_('staff', readStaff_); }

function readStaff_() {
  var col = staffCols_();
  function get(r, k) { var i = col[k]; return i == null || r[i] == null ? '' : String(r[i]).trim(); }
  var out = [];
  rows_(SHEETS.staff).forEach(function (r, i) {
    var name = get(r, '이름');
    if (!name) return;
    out.push({
      row: i + 2,
      name: name,
      store: get(r, '매장'),
      pin: get(r, 'PIN'),
      wage: toNum_(get(r, '시급')),
      week: DOW.map(function (d) { return get(r, d); }), // 일(0) 월(1) … 토(6)
      active: !/^\s*(x|×|퇴사|아니오?|n)\s*$/i.test(get(r, '재직')),
      device: get(r, '등록폰'),
      deviceId: devId_(get(r, '등록폰')),
      deviceIds: devIds_(get(r, '등록폰')), // 등록된 폰(2대까지)
      request: get(r, '새폰요청'),
      agreed: !!get(r, '동의'),
      tg: get(r, '텔레그램'), // 텔레그램 채팅 번호(직원이 앱에서 알림을 켜면 채워져요)
    });
  });
  return out;
}

function setStaffCell_(row, key, value) {
  var sh = sheet_(SHEETS.staff);
  var i = staffCols_()[key];
  if (i == null) {
    i = Math.max(sh.getLastColumn(), 1);
    if (i + 1 > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), 1);
    sh.getRange(1, i + 1).setValue(key).setFontWeight('bold').setBackground('#eef2f7');
    forget_('staffCols');
  }
  sh.getRange(row, i + 1).setNumberFormat('@').setValue(value);
  forget_('staff');
}

function stores_() { return memo_('stores', readStores_); }

function readStores_() {
  var vals = snap_(SHEETS.store);
  if (!vals || vals.length < 2) return [];
  var col = {};
  vals[0].forEach(function (h, i) { h = String(h).trim(); if (h && col[h] == null) col[h] = i; });
  var at = function (k, d) { return col[k] != null ? col[k] : d; };
  var get = function (r, k, d) { var i = at(k, d); return i == null || r[i] == null ? '' : String(r[i]).trim(); };
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var r = vals[i];
    var name = get(r, '매장', 0);
    if (!name) continue;
    var lat = get(r, '위도', 3), lng = get(r, '경도', 4), max = get(r, '최대휴무');
    out.push({
      row: i + 1, name: name, open: parseTime_(get(r, '출근', 1)), close: parseTime_(get(r, '퇴근', 2)),
      lat: lat && isFinite(Number(lat)) ? Number(lat) : null,
      lng: lng && isFinite(Number(lng)) ? Number(lng) : null,
      radius: toNum_(get(r, '반경(m)', 5)) || null,
      managers: splitNames_(get(r, '점장')),
      maxOff: max === '' ? 1 : Math.max(0, Math.floor(toNum_(max))), // 0 = 제한 없음
      monthOff: Math.max(0, Math.floor(toNum_(get(r, '월휴무')))), // 0 = 제한 없음
      minStaff: get(r, '최소인원') === '' ? null : Math.max(0, Math.floor(toNum_(get(r, '최소인원')))), // null = 아무도 없을 때만 알림, 0 = 안 알림
      cLat: at('위도', 3), cLng: at('경도', 4),
    });
  }
  return out;
}

function storeOf_(name) {
  var st = null;
  stores_().forEach(function (x) { if (x.name === name) st = x; });
  return st;
}

function managersOf_(store, except) {
  var st = storeOf_(store);
  if (!st) return [];
  var active = {};
  staff_().forEach(function (p) { if (p.active) active[p.name] = true; });
  return st.managers.filter(function (n) { return active[n] && n !== except; });
}

function splitNames_(s) {
  return String(s == null ? '' : s).split(/[\s,\/·]+/).map(function (x) { return x.trim(); }).filter(String);
}

function findStaff_(name) {
  var p = null;
  staff_().forEach(function (x) { if (x.name === name && (!p || x.active || !p.active)) p = x; }); // 같은 이름이 두 줄이면 근무 중인 줄
  return p;
}

function dupNames_() {
  var n = {}, out = [];
  staff_().forEach(function (p) { if (p.active) n[p.name] = (n[p.name] || 0) + 1; });
  Object.keys(n).forEach(function (k) { if (n[k] > 1) out.push(k); });
  return out;
}

function sortByStore_(people, stores) {
  var order = {};
  (stores || stores_()).forEach(function (st, i) { order[st.name] = i; });
  return people.slice().sort(function (a, b) {
    var x = order[a.store] == null ? 999 : order[a.store], y = order[b.store] == null ? 999 : order[b.store];
    return x - y || a.row - b.row;
  });
}

function person_(name, list) {
  name = String(name == null ? '' : name).trim();
  list = list || staff_();
  for (var i = 0; i < list.length; i++) {
    if (list[i].name === name && list[i].active) return list[i];
  }
  throw new Error('직원 명단에 없는 이름이에요. 화면을 새로고침 해주세요.');
}

function schedFor_(p, date, ctx) {
  if (Array.isArray(ctx)) ctx = { changes: ctx };
  ctx = ctx || {};
  var changes = ctx.changes || changes_();
  var txt = null;
  changes.forEach(function (r) {
    if (parseDate_(r[0]) === date && String(r[1]).trim() === p.name) txt = r[2];
  });
  if (txt !== null) return parseSchedule_(txt);
  if (awayOn_(p.name, date)) return null; // 휴직 기간
  var mk = dayMark_(p.name, date);
  if (OFF_RE.test(mk) && !(ctx.absentOk && ABSENT_RE.test(mk))) return null;
  var w = String((p.week && p.week[dowOf_(date)]) || '').trim();
  if (w) return parseSchedule_(w);
  var st = null;
  (ctx.stores || stores_()).forEach(function (x) { if (x.name === p.store) st = x; });
  return st && st.open != null ? { start: st.open, end: st.close } : null;
}

function newLogRow_(date, p, s) {
  var v = LOG_HEAD.map(function () { return ''; });
  v[C.date] = date;
  v[C.dow] = DOW[dowOf_(date)];
  v[C.name] = p.name;
  v[C.sIn] = s ? fmtTime_(s.start) : '';
  v[C.sOut] = s ? fmtTime_(s.end) : '';
  v[C.store] = p.store || '';
  return v;
}

function fmtSched_(s) {
  return s ? fmtTime_(s.start) + '-' + (s.end != null ? fmtTime_(s.end) : '') : '';
}

function isDayOffKind_(k) { return k === '대타' || k === '바꾸기' || OFF_KINDS.indexOf(k) >= 0; }

function reqLive_(r) {
  if (r.state === '대기' || r.state === '수락') return true;
  if (r.state !== '승인') return false;
  var mk = dayMark_(r.name, r.date);
  if (OFF_KINDS.indexOf(r.kind) >= 0) return mk === r.kind;
  if (r.kind === '대타') return mk === '휴무';
  if (r.kind === '바꾸기') return mk === '휴무' || mk === '쉼';
  return true;
}

function setOff_(date, name, word, memo) {
  setMark_(date, name, function () { return word; });
  var last = null;
  changes_().forEach(function (c) { if (parseDate_(c[0]) === date && String(c[1]).trim() === name) last = String(c[2]); });
  if (last !== null && parseSchedule_(last)) addChange_(date, name, word, memo);
}

function moveFrom_(r) { var m = r && r.kind === '바꾸기' ? /^(\d{4}-\d{2}-\d{2}) 출근/.exec(r.what) : null; return m ? m[1] : ''; }

function logTail_(sh) {
  return memo_('logTail', function () {
    sh = sh || sheet_(SHEETS.log);
    var last = sh.getLastRow();
    if (last < 2) return { first: 2, last: last, vals: [] };
    var first = Math.max(2, last - 499);
    return { first: first, last: last, vals: sh.getRange(first, 1, last - first + 1, LOG_HEAD.length).getDisplayValues() };
  });
}

function logForget_() {
  Object.keys(MEMO_).forEach(function (k) { if (k === 'logTail' || k === 'logDates' || k.indexOf('log:') === 0) delete MEMO_[k]; });
}

function findLog_(sh, date, name) {
  var tail = logTail_(sh);
  var last = tail.last;
  if (last < 2) return null;
  var first = tail.first, vals = tail.vals;
  for (var i = vals.length - 1; i >= 0; i--) {
    if (parseDate_(vals[i][C.date]) === date && String(vals[i][C.name]).trim() === name) {
      return { row: first + i, vals: vals[i] };
    }
  }
  if (first > 2 && date < nowKst_().date) {
    var keys = sh.getRange(2, 1, first - 2, Math.max(C.date, C.name) + 1).getDisplayValues();
    for (var j = keys.length - 1; j >= 0; j--) {
      if (parseDate_(keys[j][C.date]) === date && String(keys[j][C.name]).trim() === name) {
        return { row: 2 + j, vals: sh.getRange(2 + j, 1, 1, LOG_HEAD.length).getDisplayValues()[0] };
      }
    }
  }
  return null;
}

function writeLog_(sh, row, v) {
  if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 200);
  var out = v.slice();
  [C.dIn, C.dOut].forEach(function (c) { out[c] = out[c] === '' ? '' : toNum_(out[c]); });
  var rg = sh.getRange(row, 1, 1, LOG_HEAD.length);
  rg.setNumberFormats([LOG_FMT]);
  rg.setValues([out]);
  logForget_(); // 읽어 둔 기록은 이제 옛것이에요
}

function todayOf_(v) {
  return {
    date: parseDate_(v[C.date]), // 화면이 '어느 날 기록인지' 알게(앱을 켜 둔 채 날짜가 바뀌었는지 확인)
    sIn: fmtTime_(parseTime_(v[C.sIn])), sOut: fmtTime_(parseTime_(v[C.sOut])),
    tIn: fmtTime_(parseTime_(v[C.tIn])), tOut: fmtTime_(parseTime_(v[C.tOut])),
  };
}

function applyCalc_(v, wage, grace) {
  var r = calc_(v[C.sIn], v[C.sOut], v[C.tIn], v[C.tOut], wage, grace);
  v[C.late] = r.late || '';
  v[C.early] = r.early || '';
  v[C.work] = r.work;
  v[C.deduct] = r.deduct || '';
  return v;
}

function calc_(sIn, sOut, tIn, tOut, wage, grace) {
  var a = parseTime_(sIn), b = parseTime_(sOut), i = parseTime_(tIn), o = parseTime_(tOut);
  var late = 0, early = 0, work = '';
  if (a != null && i != null && i - a > (grace || 0)) late = i - a;
  var o2 = o != null && i != null && o < i ? o + 1440 : o; // 출근보다 이른 퇴근 시각 = 자정을 넘겨 퇴근(조퇴가 아니에요)
  if (b != null && o2 != null && b > o2) early = b - o2;
  if (i != null && o != null) work = o >= i ? o - i : o + 1440 - i;
  var deduct = Math.floor((Number(wage) || 0) * (late + early) / 60);
  return { late: late, early: early, work: work, deduct: deduct };
}

function checkPin_(p, pin, allowFirst, device, held) {
  if (!p.pin) {
    if (!allowFirst) throw new Error('아직 비밀번호가 없어요. 처음 화면에서 이름을 누르고 인사 정보를 넣으면서 정해주세요.');
    var first = String(pin == null ? '' : pin).trim();
    if (!/^\d{4,6}$/.test(first)) throw new Error('처음 쓰시는군요! 앞으로 쓸 비밀번호 4자리를 정해서 넣어주세요.');
    p.newPin = first;
    return;
  }
  var given = String(pin == null ? '' : pin).trim();
  if (!given) throw new Error('비밀번호를 넣어주세요.'); // 빈칸은 틀린 횟수에 안 넣어요(잠기지 않게)
  var dev = cleanDevId_(device), key = 'pin:' + p.name + (dev && hasDev_(p, dev) ? ':' + dev : '');
  guard_(key, given === p.pin, '비밀번호가 틀렸어요. 모르면 사장님께 말하면 바로 바꿔 줘요.', function (n) {
    logSuspect_(p.name, '비밀번호 틀림', n >= 5 ? '5번째, 10분 잠김' : n + '번째');
  }, null, held);
}

function auth_(cred) {
  var set = settings_();
  if (cred && typeof cred === 'object' && String(cred.name == null ? '' : cred.name).trim()) {
    var p = person_(cred.name);
    var stores = stores_().filter(function (st) { return st.managers.indexOf(p.name) >= 0; }).map(function (st) { return st.name; });
    if (!stores.length) throw new Error(p.name + ' 님은 점장으로 등록돼 있지 않아요. 시트 [매장] 탭 점장 칸을 확인해주세요.');
    if (!p.pin) throw new Error('아직 비밀번호가 없어요. 직원 화면에서 이름을 누르고 인사 정보를 넣으면서 비밀번호를 정해주세요(점장 화면은 6자리).');
    if (!String(cred.pin == null ? '' : cred.pin).trim()) throw new Error('비밀번호를 넣어주세요.');
    if (String(p.pin).length < 6) throw new Error('점장 화면은 비밀번호 6자리가 필요해요. 직원 화면 아래 [비밀번호 바꾸기]에서 6자리로 바꾼 뒤 들어와 주세요.');
    var mdev = cleanDevId_(cred.dev), mok = String(cred.pin == null ? '' : cred.pin).trim() === p.pin;
    guardAll_('mgr:' + p.name, 10, mok, '점장 화면 비밀번호가 여러 번 틀려서 잠깐 막혔어요. 10분 뒤에 다시 해주세요.');
    guard_('mgr:' + p.name + ':' + (mdev || '-'), mok, '비밀번호가 틀렸어요.', function (n) {
      logSuspect_(p.name, '점장 화면 비밀번호 틀림', n >= 5 ? '5번째, 10분 잠김' : n + '번째');
    });
    return { set: set, role: 'manager', name: p.name, stores: stores };
  }
  var pin = cred && typeof cred === 'object' ? cred.pin : cred;
  if (!set.adminPin) throw new Error('[설정] 시트에 관리자PIN을 먼저 넣어주세요.');
  if (weakAdminPin_(set.adminPin)) {
    throw new Error('관리자 비밀번호가 너무 쉬워요(0000·123456처럼 쉽거나 6자리보다 짧아요). 시트 [설정] 탭의 관리자PIN을 6자리 이상으로 바꾼 뒤 다시 들어와 주세요.');
  }
  if (!String(pin == null ? '' : pin).trim()) throw new Error('관리자 비밀번호를 넣어주세요.');
  var adev = cred && typeof cred === 'object' ? cleanDevId_(cred.dev) : '';
  var aok = String(pin == null ? '' : pin).trim() === set.adminPin;
  guardAll_('admin', 30, aok, '관리자 비밀번호를 틀린 기록이 많아서 잠깐 막혔어요. 10분 뒤에 다시 해주세요.', function () {
    try { notify_(set, '사장님 화면 비밀번호가 여러 번 틀렸어요', '10분 동안 30번 넘게 틀렸어요. 누가 맞혀 보는 중일 수 있어요. 관리자PIN을 바꾸는 걸 권해요.'); } catch (err) { console.error(err); }
  });
  guard_('admin:' + (adev || '-'), aok, '관리자 비밀번호가 틀렸어요.', function (n) {
    logSuspect_('(사장님 화면)', '관리자 비밀번호 틀림', n >= 5 ? '5번째, 10분 잠김' : n + '번째');
  });
  adminDevNew_(set, adev); // 처음 보는 폰이면 사장님께 알려요
  return { set: set, role: 'admin', name: '', stores: null };
}

function ownerRun_(e) {
  try {
    if (e && e.triggerUid) {
      var uid = String(e.triggerUid);
      if (ScriptApp.getProjectTriggers().some(function (t) { return String(t.getUniqueId()) === uid; })) return true;
    }
  } catch (err) { console.error(err); }
  try {
    var me = Session.getEffectiveUser().getEmail();
    return !!me && Session.getActiveUser().getEmail() === me;
  } catch (err2) {
    return false;
  }
}

function weakAdminPin_(pin) {
  pin = String(pin == null ? '' : pin).trim();
  return pin.length < 6 || /^(.)\1+$/.test(pin) || ['123456', '654321', '012345', '123123', '112233', '121212', '1234567', '12345678', '123456789'].indexOf(pin) >= 0;
}

function adminAuth_(cred) {
  var a = auth_(cred);
  if (a.role !== 'admin') throw new Error('이 기능은 관리자(사장님)만 쓸 수 있어요.');
  return a.set;
}

function canSee_(a, p) { return a.role === 'admin' || a.stores.indexOf(p.store) >= 0; }

var FAIL_LOCK_MS_ = 5000;
var FAIL_BUSY_MSG_ = '지금 사람이 많아서 잠깐 밀렸어요. 다시 한 번 눌러주세요.';

function failCount_(held, fn) {
  if (held) return fn();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(FAIL_LOCK_MS_)) throw new Error(FAIL_BUSY_MSG_);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function guardAll_(key, limit, ok, lockMsg, onLimit) {
  var cache = CacheService.getScriptCache(), k = 'fail:' + key + ':all';
  var n = failCount_(false, function () {
    var m = Number(cache.get(k) || 0);
    if (m < limit && !ok) cache.put(k, String(m + 1), 600);
    return m;
  });
  if (n >= limit) throw new Error(lockMsg);
  if (!ok && n + 1 === limit && onLimit) onLimit();
}

function guard_(key, ok, msg, onFail, lockMsg, held) {
  var cache = CacheService.getScriptCache(), k = 'fail:' + key;
  var n = failCount_(held, function () {
    var m = Number(cache.get(k) || 0);
    if (m >= 5) return m;
    if (!ok) cache.put(k, String(m + 1), 600);
    else if (m) cache.remove(k);
    return m;
  });
  if (n >= 5) {
    throw new Error(lockMsg || '비밀번호를 5번 틀려서 잠겼어요. 10분 뒤에 다시 해주세요.' +
      (key.indexOf('pin:') === 0 ? ' 급하면 사장님께 말하면 바로 풀어 줄 수 있어요(사장님 화면 [설정] → 직원 관리 → [비번]).' : ''));
  }
  if (!ok) {
    if (onFail) onFail(n + 1);
    throw new Error(msg + (n + 1 >= 3 ? ' (' + (n + 1) + '/5)' : ''));
  }
}

function checkDevice_(set, p, req, people) {
  if (set.device === '안함' || p.name === TEST_NAME) return; // 테스트 직원은 폰을 등록하지 않아요(사장님 폰이 묶이지 않게)
  var id = cleanDevId_(req.device);
  var label = String(req.label || '알 수 없는 폰').replace(/[#·\n]/g, ' ').slice(0, 30).trim();
  if (!id) {
    deny_(set, p.name, '폰 확인 안 됨', label,
      '이 브라우저에서는 폰 확인이 안 돼요. 시크릿(사생활 보호) 모드를 끄고 다시 열어주세요.');
  }
  people.forEach(function (x) {
    if (x.active && x.name !== p.name && hasDev_(x, id)) { // 퇴사한 사람이 쓰던 폰(물려받은 업무폰)은 막지 않아요
      deny_(set, p.name, '다른 직원 폰', x.name + ' 님 폰으로 찍으려 함 (' + label + ')',
        '이 폰은 ' + x.name + ' 님 폰으로 등록돼 있어요. 본인 폰으로 찍어주세요.', true);
    }
  });
  var now = nowKst_();
  if (!p.deviceId) {
    setStaffCell_(p.row, '등록폰', devCell_(id, label, mmdd_(now.date) + ' 등록'));
    p.deviceId = id;
    p.deviceIds = [id];
    return;
  }
  if (hasDev_(p, id)) return; // 등록된 폰(2대까지) 가운데 하나
  var rn = renewDev_(p, id, label, now.date);
  if (rn) {
    setStaffCell_(p.row, '등록폰', rn.cell);
    if (devId_(p.request) && devLabel_(p.request) === label) setStaffCell_(p.row, '새폰요청', ''); // 같은 종류 폰으로 기다리던 요청은 필요 없어요
    p.device = rn.cell;
    p.deviceIds = devIds_(rn.cell);
    p.deviceId = p.deviceIds[0];
    p.renewed = rn.why; // 'ios' | 'pc': 직원 화면에 알려줘요
    return;
  }
  var first = devId_(p.request) !== id; // 같은 폰으로 다시 눌러도 메일은 처음 한 번만
  if (first) setStaffCell_(p.row, '새폰요청', devCell_(id, label, mmdd_(now.date) + ' ' + now.time + ' 요청'));
  deny_(set, p.name, '새 폰 승인 요청', label + ' (등록된 폰: ' + devParts_(p.device).map(devLabel_).join(', ') + ')',
    '등록된 폰이 아니에요. 사장님께 새 폰 승인을 요청했어요. 승인되면 다시 눌러주세요.\n' +
    '지금 시간(' + now.time + ')은 기록에 남아서 사장님이 출퇴근 시간을 맞춰줄 수 있어요.', first);
}

var IOS_LABEL_RE = /^(iPhone|iPad)\b/;
var PC_LABEL_RE = /^(Windows|Mac)\b/;
function renewDev_(p, id, label, date) {
  var parts = devParts_(p.device);
  if (!parts.length) return null;
  if (IOS_LABEL_RE.test(label)) {
    for (var i = 0; i < parts.length; i++) {
      if (devLabel_(parts[i]) === label) {
        parts[i] = devCell_(id, label, mmdd_(date) + ' 자동 갱신(아이폰)');
        return { cell: parts.join(' | '), why: 'ios' };
      }
    }
  }
  if (!PC_LABEL_RE.test(label) && parts.every(function (x) { return PC_LABEL_RE.test(devLabel_(x)); })) {
    return { cell: devCell_(id, label, mmdd_(date) + ' 자동 등록(PC 대신)'), why: 'pc' };
  }
  return null;
}

function checkPlace_(set, req, p, now) {
  var none = { dist: '', store: '', memo: '' };
  if (set.mode === '안함') return none;
  if (p.name === TEST_NAME) return { dist: '', store: '', memo: '테스트(위치 확인 안 함)' };
  var name = p.name;
  var stores = stores_();
  var own = null;
  stores.forEach(function (st) { if (st.name === p.store) own = st; });
  if (own && (own.lat == null || own.lng == null)) return { dist: '', store: '', memo: '매장 위치 미등록' };
  var has = typeof req.lat === 'number' && typeof req.lng === 'number' && isFinite(req.lat) && isFinite(req.lng);
  var places = stores.filter(function (st) { return st.lat != null && st.lng != null; });
  if (!places.length) {
    if (set.mode === '필수') throw new Error('사장님이 아직 매장 위치를 등록하지 않았어요. 사장님께 말씀해주세요.');
    return none;
  }
  if (!has) {
    if (set.mode === '필수' && outsideOk_(name, now.date)) return { dist: '', store: '', memo: '외근(승인)' };
    if (set.mode === '필수') {
      deny_(set, name, '위치 없음', '위치 권한이 꺼져 있거나 GPS를 못 잡음',
        '위치를 확인하지 못했어요. 휴대폰 위치(GPS)를 켜고 다시 눌러주세요. 계속 안 되면 점장님께 [대신 찍기]를 부탁하세요.');
    }
    return none;
  }
  var best = null;
  places.forEach(function (st) {
    var d = distance_(st.lat, st.lng, req.lat, req.lng);
    if (!best || d < best.d) best = { d: d, st: st };
  });
  var acc = Math.max(Number(req.acc) || 0, 0);
  if (own && own.lat != null && own.lng != null && best.st.name !== own.name) {
    var dOwn = distance_(own.lat, own.lng, req.lat, req.lng);
    if (dOwn - Math.min(acc, 100) <= (own.radius || set.radius)) best = { d: dOwn, st: own };
  }
  var radius = best.st.radius || set.radius;
  if (best.d - Math.min(acc, 100) > radius) {
    var age = Math.min(Math.max(Math.round(Number(req.age) || 0), 0), 86400);
    var where = '가장 가까운 매장(' + best.st.name + ')에서 ' + fmtDist_(best.d) + ' (GPS 오차 ' + Math.round(acc) + 'm' +
      (age >= 5 ? ', ' + (age < 60 ? age + '초' : Math.round(age / 60) + '분') + ' 전 위치' : '') + ')';
    if (outsideOk_(name, now.date)) return { dist: best.d, store: '', memo: '외근(승인)' }; // 승인된 외근·교육 날은 어디서든 찍혀요
    if (set.mode === '필수') {
      if (acc > 100) deny_(set, name, '매장 밖', where, coarseMsg_(acc));
      deny_(set, name, '매장 밖', where, best.st.name + '에서 약 ' + fmtDist_(best.d) + ' 떨어져 있어요. (허용 반경 ' + radius + 'm · GPS 오차 ±' + Math.round(acc) + 'm)\n' +
        '매장 안 창가나 문 근처에서 다시 눌러주세요.\n' +
        (acc <= 50 ? '매장 안에서 눌렀는데도 계속 이 거리가 나오면 매장 위치가 잘못 등록된 거예요. 이 화면을 점장님이나 사장님께 보여 주세요.\n' : '') +
        '두세 번 해도 안 되면 점장님께 [대신 찍기]를 부탁하거나, 나중에 [기록 정정]으로 실제 시간을 보내세요. 지금 누른 시간은 기록에 남아요.');
    }
    logSuspect_(name, '매장 밖에서 찍음', where + ', 기록만 모드라 통과');
    return { dist: best.d, store: '', memo: '' };
  }
  var memo = '';
  if (own && best.st.name !== own.name) {
    memo = '다른 매장(' + best.st.name + ')';
  }
  return { dist: best.d, store: best.st.name, memo: memo };
}

function coarseMsg_(acc) {
  return '위치 오차가 ' + fmtDist_(Math.round(acc)) + '나 돼서 매장 안인지 알 수 없어요. 휴대폰의 \'정확한 위치\'가 꺼져 있는 것 같아요.\n' +
    '· 아이폰: 설정 → 개인정보 보호 및 보안 → 위치 서비스 → 카카오톡 → \'정확한 위치\' 켜기\n' +
    '· 갤럭시: 설정 → 애플리케이션 → 카카오톡 → 권한 → 위치 → \'정확한 위치 사용\' 켜기\n' +
    '(사파리·크롬으로 열었으면 카카오톡 대신 그 앱에서 켜요.) 켠 다음 다시 눌러주세요. 그래도 안 되면 점장님께 [대신 찍기]를 부탁하세요.';
}

function outsideOk_(name, date) {
  return readReqs_().some(function (q) { return q.name === name && q.date === date && q.kind === '외근' && q.state === '승인'; });
}

function checkAgree_(p, req) {
  if (p.agreed) return;
  if (req.agree !== true) throw new Error('처음 한 번만 동의가 필요해요. 화면의 동의 칸에 체크하고 다시 눌러주세요.');
  p.newAgree = true;
}

function weakPin_(p, people) {
  var pin = p.newPin || p.pin;
  if (!pin) return false;
  if (EASY_PINS.indexOf(pin) >= 0) return true;
  var same = (people || []).filter(function (x) { return x.name !== p.name && x.pin === pin; }).length;
  return same >= 2;
}

function deny_(set, name, kind, detail, msg, alert) {
  logSuspect_(name, kind, detail);
  if (alert) notify_(set, name + ' · ' + kind, detail + '\n사장님 화면 [오늘] 탭에서 확인하세요.');
  throw new Error(msg);
}

function notify_(set, title, body, opts) {
  if (OUTBOX_) { OUTBOX_.push(function () { notify_(set, title, body, opts); }); return '나중에'; } // 밤 마감 중: 줄(잠금)을 푼 뒤에 보내요
  var now = nowKst_();
  var url = adminUrl_();
  var text = mmdd_(now.date) + ' ' + now.time + '\n' + body + (url ? '\n\n사장님 화면: ' + url : '');
  if (set.tgToken && set.tgChat) {
    try {
      var msg = {
        chat_id: set.tgChat, text: '[' + set.store + ' 출퇴근] ' + title + '\n' + text, disable_web_page_preview: true,
        disable_notification: !!(opts && opts.silent),
      };
      if (url) msg.reply_markup = { inline_keyboard: [[{ text: '사장님 화면 열기', url: url }]] }; // 알림에서 바로 승인 화면으로
      tgSend_(set.tgToken, msg, 'owner'); // 실패하면 사장님 화면에 빨간 띠
      return '텔레그램';
    } catch (err) { console.error(err); }
  }
  if (set.email) {
    try {
      MailApp.sendEmail(set.email, '[' + set.store + ' 출퇴근] ' + title, text + '\n시트: ' + book_().getUrl());
      return '메일';
    } catch (err) { console.error(err); }
  }
  return '';
}

function notifyStaff_(set, p, title, body, opts) {
  if (!set.tgToken || !p || !p.tg) return false;
  if (OUTBOX_) { OUTBOX_.push(function () { notifyStaff_(set, p, title, body, opts); }); return true; }
  try {
    tgSend_(set.tgToken, {
      chat_id: p.tg, text: '[' + set.store + '] ' + title + '\n' + body, disable_web_page_preview: true,
      disable_notification: !!(opts && opts.silent),
    }, 'staff');
    return true;
  } catch (err) {
    console.error(err);
    return false;
  }
}


function mgrTell_(set, stores, except, msg, opts) {
  try {
    set = set || settings_();
    if (set.mgrAlert === '끔' || !set.tgToken || hrExempt_(except)) return 0; // 테스트·예시 직원 소식은 안 보내요
    var to = [];
    [].concat(stores || []).forEach(function (st) {
      if (st) managersOf_(st, except).forEach(function (n) { if (to.indexOf(n) < 0) to.push(n); });
    });
    if (!to.length) return 0;
    var t = msg();
    var n = 0;
    to.forEach(function (name) { if (notifyStaff_(set, findStaff_(name), t[0], t[1], opts || { silent: true })) n++; });
    return n;
  } catch (err) {
    console.error(err);
    return 0;
  }
}

function mgrLate_(set, late, now) {
  var done = [];
  try {
    if (!late || !late.length) return done;
    if (set.mgrAlert === '끔' || !set.tgToken) return late.map(function (x) { return x.key; });
    var by = {}, order = [];
    late.forEach(function (x) {
      var st = x.at || x.p.store;
      var ms = st && !hrExempt_(x.p.name) ? managersOf_(st, x.p.name).filter(function (m) { var q = findStaff_(m); return !!(q && q.tg); }) : [];
      if (!ms.length) { done.push(x.key); return; } // 알릴 점장이 없어요(점장이 없거나 텔레그램을 안 켰어요)
      ms.forEach(function (m) {
        if (!by[m]) { by[m] = []; order.push(m); }
        by[m].push(x);
      });
    });
    order.forEach(function (m) {
      var lines = by[m].map(function (x) { return '[' + (x.at || x.p.store) + '] ' + x.p.name + ' (출근 예정 ' + fmtTime_(x.start) + (x.hint || '') + ')'; });
      if (notifyStaff_(set, findStaff_(m), '아직 출근 안 찍은 직원 ' + lines.length + '명',
        whenOf_(now.date) + ' ' + now.time + ' 기준\n' + lines.join('\n') + '\n출근했는지 확인해 주세요.')) {
        by[m].forEach(function (x) { if (done.indexOf(x.key) < 0) done.push(x.key); });
      }
    });
  } catch (err) {
    console.error(err);
  }
  return done;
}

function mgrJoin_(set, name, store, start) {
  return mgrTell_(set, store, name, function () {
    return ['새 직원 입사', '[' + store + '] ' + name + ' 님이 ' + whenOf_(start) + '부터 일해요.'];
  });
}

function mgrMove_(set, kind, name, from, to, date) {
  return mgrTell_(set, [from, to], name, function () {
    return kind === 'undo'
      ? ['지점 이동 취소', name + ' 님의 ' + to + ' → ' + from + ' 이동이 취소됐어요. 다시 ' + to + '에서 일해요.']
      : ['지점 이동', name + ' 님이 ' + whenOf_(date) + '부터 ' + to + '에서 일해요.' + (from ? ' (' + from + ' → ' + to + ')' : '')];
  });
}

function mgrRetire_(set, kind, name, store, date) {
  return mgrTell_(set, store, name, function () {
    var who = (store ? '[' + store + '] ' : '') + name + ' 님';
    if (kind === 'plan') return ['퇴사 예정', who + '이 ' + whenOf_(date) + '까지 일하고 퇴사해요.'];
    if (kind === 'done') return ['퇴사', who + '이 ' + whenOf_(date) + '까지 일하고 퇴사했어요.'];
    if (kind === 'cancel') return ['퇴사 예정 취소', who + '의 ' + (date ? whenOf_(date) + ' ' : '') + '퇴사 예정이 취소됐어요. 계속 일해요.'];
    return ['퇴사 취소', who + '의 퇴사가 취소됐어요. 다시 일해요.'];
  });
}

function mgrAlertInfo_(set, a) {
  if (a && a.role !== 'admin') return null;
  var names = [];
  stores_().forEach(function (st) {
    managersOf_(st.name).forEach(function (n) { if (names.indexOf(n) < 0) names.push(n); });
  });
  return {
    on: set.mgrAlert !== '끔', tg: !!set.tgToken, managers: names.length,
    noTg: names.filter(function (n) { var q = findStaff_(n); return q && !q.tg; }),
  };
}

var TG_WAITED_ = 0; // 이번 실행에서 텔레그램이 '잠깐 기다려'(429)라고 해서 기다린 시간(ms)
var TG_BLOCK_KEY = 'tg:until'; // 텔레그램이 '기다려'라고 한 끝 시각(ms). 그때까지는 텔레그램을 안 불러요(부르면 더 길게 막힐 수 있어요)

function tgBlocked_() {
  try {
    var until = Number(CacheService.getScriptCache().get(TG_BLOCK_KEY) || 0);
    return until > Date.now() ? Math.ceil((until - Date.now()) / 1000) : 0;
  } catch (err) { return 0; }
}

function tgCall_(token, method, payload, opts) {
  opts = opts || {};
  var left = tgBlocked_();
  if (left) throw new Error('텔레그램 오류: Too Many Requests: retry after ' + left);
  for (var tries = 0; ; tries++) {
    var res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'post', contentType: 'application/json', payload: JSON.stringify(payload || {}), muteHttpExceptions: true,
    });
    var body = {};
    try { body = JSON.parse(res.getContentText()); } catch (err) { /* 아래에서 처리 */ }
    if (body.ok) return body.result;
    var wait = body.error_code === 429 || res.getResponseCode() === 429 ? Math.max(1, Number((body.parameters && body.parameters.retry_after) || 3)) : 0;
    if (wait) {
      try { CacheService.getScriptCache().put(TG_BLOCK_KEY, String(Date.now() + wait * 1000), Math.min(21600, wait + 1)); } catch (err) { console.error(err); }
      if (opts.wait && tries < 1 && wait <= 5 && TG_WAITED_ + wait * 1000 <= 6000) {
        Utilities.sleep(wait * 1000 + 300);
        TG_WAITED_ += wait * 1000 + 300;
        try { CacheService.getScriptCache().remove(TG_BLOCK_KEY); } catch (err) { console.error(err); }
        continue;
      }
    }
    throw new Error('텔레그램 오류: ' + (body.description || ('HTTP ' + res.getResponseCode())));
  }
}

function tgBusyText_(err, again) {
  var m = /retry after (\d+)/.exec(String(err && err.message || ''));
  var sec = m ? Number(m[1]) : 10;
  return '텔레그램 서버가 이 봇을 잠깐 막았어요(' + (sec >= 120 ? '약 ' + Math.ceil(sec / 60) + '분' : sec + '초') + ' 뒤에 풀려요). ' + again +
    ' 새로 만든 봇은 텔레그램 쪽 사정으로 몇 시간 동안 이럴 수 있어요. 출퇴근은 그대로 돼요.';
}

function adminUrl_() {
  try { var u = ScriptApp.getService().getUrl(); return u ? u + '?page=admin' : ''; } catch (err) { return ''; }
}

function logSuspect_(name, kind, detail) {
  try {
    var sh = book_().getSheetByName(SHEETS.suspect);
    if (!sh) return;
    var now = nowKst_();
    sh.appendRow([now.date + ' ' + now.time, name || '', kind, detail || '']);
    delete MEMO_['suspects:' + now.date];
  } catch (err) {
    console.error(err);
  }
}

function suspectsOn_(date) {
  return suspectsAll_(date).slice().reverse().slice(0, 50); // 최근 50개만 보여요
}

function suspectsAll_(date) {
  return memo_('suspects:' + date, function () {
    var sh = book_().getSheetByName(SHEETS.suspect);
    if (!sh) return [];
    var n = sh.getLastRow();
    if (n < 2) return [];
    var from = Math.max(2, n - 499);
    return sh.getRange(from, 1, n - from + 1, Math.max(sh.getLastColumn(), 1)).getDisplayValues().filter(function (r) {
      return parseDate_(r[0]) === date;
    }).map(function (r) {
      return { time: fmtTime_(parseTime_(String(r[0]).slice(10))), name: r[1], kind: r[2], detail: r[3] };
    });
  });
}

function placeHints_(date, a) {
  var by = {};
  suspectsAll_(date).forEach(function (s) {
    if (s.kind !== '매장 밖' && s.kind !== '매장 밖에서 찍음') return;
    var m = /가장 가까운 매장\((.+?)\)에서 ([\d.]+)(k?m) \(GPS 오차 (\d+)m(?:, (\d+)(초|분) 전 위치)?\)/.exec(s.detail || '');
    if (!m) return;
    var acc = Number(m[4]);
    var age = m[5] ? Number(m[5]) * (m[6] === '분' ? 60 : 1) : 0;
    if (acc > 50 || age > 30) return;
    var d = Math.round(Number(m[2]) * (m[3] === 'km' ? 1000 : 1));
    (by[m[1]] = by[m[1]] || []).push({ d: d, acc: acc, name: s.name });
  });
  var out = [];
  Object.keys(by).forEach(function (store) {
    if (a.role !== 'admin' && a.stores.indexOf(store) < 0) return; // 점장은 자기 매장 것만
    var xs = by[store].sort(function (x, y) { return x.d - y.d; });
    var best = [];
    for (var i = 0; i < xs.length; i++) {
      var grp = xs.filter(function (x) { return x.d >= xs[i].d && x.d - xs[i].d <= Math.max(50, xs[i].d * 0.2); });
      if (grp.length > best.length) best = grp;
    }
    if (best.length < 3) return;
    var lo = best[0].d, hi = best[best.length - 1].d;
    var people = {};
    best.forEach(function (x) { people[x.name] = true; });
    var maxAcc = Math.max.apply(null, best.map(function (x) { return x.acc; }));
    out.push({
      store: store,
      text: store + ": 오늘 '매장 밖' " + best.length + '번이 모두 ' + (lo === hi ? fmtDist_(lo) : lo >= 1000 ? fmtDist_(lo) + '~' + fmtDist_(hi) : lo + '~' + fmtDist_(hi)) +
        '(GPS 오차 ' + maxAcc + 'm 이하)로 비슷해요(' + Object.keys(people).length + '명). ' +
        '매장 안에서 찍었는데 막혔다면 매장 위치가 잘못 등록됐을 수 있어요. 매장 안에서 [설정] → ' + store + ' [다시 등록]을 눌러주세요.',
    });
  });
  return out;
}


function reqSheet_() {
  return book_().getSheetByName(SHEETS.req) || ensureSheet_(book_(), SHEETS.req, REQ_HEAD, [], REQ_HEAD.map(function () { return '@'; }));
}

function readReqs_() { return memo_('reqs', readReqsNow_); }

function readReqsNow_() {
  var sh = reqSheet_();
  var n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, REQ_HEAD.length).getDisplayValues().map(function (v, i) {
    return {
      row: i + 2, id: String(v[R.id]).trim(), at: v[R.at], name: String(v[R.name]).trim(), kind: String(v[R.kind]).trim(),
      date: parseDate_(v[R.date]), what: String(v[R.what]).trim(), reason: v[R.reason], state: String(v[R.state]).trim(),
      taker: String(v[R.taker] == null ? '' : v[R.taker]).trim(), done: v[R.done],
      route: String(v[R.route] == null ? '' : v[R.route]).trim() === '점장' ? '점장' : '관리자', // 예전 줄(빈칸)은 관리자
      mgr: String(v[R.mgr] == null ? '' : v[R.mgr]).trim(),
      proof: String(v[R.proof] == null ? '' : v[R.proof]).trim(),
    };
  }).filter(function (r) { return r.id; });
}

function findReq_(id) {
  id = String(id == null ? '' : id).trim();
  var all = readReqs_();
  for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
  return null;
}

function putReq_(sh, row, r) {
  forget_('reqs');
  if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 200);
  var rg = sh.getRange(row, 1, 1, REQ_HEAD.length);
  rg.setNumberFormats([REQ_HEAD.map(function () { return '@'; })]);
  rg.setValues([[r.id, r.at, r.name, r.kind, r.date, r.what, r.reason || '', r.state, r.taker || '', r.done || '',
    r.route || '관리자', r.mgr || '', r.proof || '']]);
}

function reqView_(r, withReason) {
  var p = findStaff_(r.name);
  return {
    id: r.id, name: r.name, kind: r.kind, date: r.date, dow: DOW[dowOf_(r.date)], what: r.what,
    reason: withReason ? r.reason : '', state: r.state, taker: r.taker, at: r.at,
    store: p ? p.store : '', route: r.route, mgr: withReason ? r.mgr : '',
    mark: withReason && r.kind !== '퇴사' && (r.state === '대기' || r.state === '수락') && ABSENT_RE.test(dayMark_(r.name, r.date)) ? dayMark_(r.name, r.date) : '', // 그날 휴무표 칸(결근·무단일 때만. 퇴사 신청은 칸을 안 바꿔요)
    managers: r.route === '점장' && p ? managersOf_(p.store, p.name) : [],
    from: moveFrom_(r), // 휴무 바꾸기: 원래 쉬는 날(그날 출근)
    proof: withReason ? !!r.proof : false, // 증빙 사진을 올렸는지(본인 화면). 사장님 카드는 openReqsForAdmin_이 주소로 바꿔요
  };
}

function reqsFor_(name) {
  var today = nowKst_().date;
  var all = readReqs_();
  var endV = lastDay_(name); // 퇴사 예정이면 마지막 근무일 뒤 대타는 안 보여요
  return {
    mine: all.filter(function (r) { return r.name === name || r.taker === name; })
      .slice(-20).reverse().map(function (r) { return reqView_(r, r.name === name); }),
    swaps: all.filter(function (r) {
      return r.kind === '대타' && r.state === '대기' && r.name !== name && r.date >= today && !(endV && r.date > endV);
    }).map(function (r) { return swapView_(reqView_(r, false), name); }),
  };
}

function quitHidden_(q, a) { return !!a && a.role !== 'admin' && q.kind === '퇴사' && q.route !== '점장' && !/^올림/.test(q.mgr || ''); }

function openReqsForAdmin_(today, a) {
  var people = staff_();
  var crews = {}; // 날짜별 매장 인원(승인 카드 인원 줄을 날마다 한 번만 세요)
  return readReqs_().filter(function (r) {
    if (r.state !== '대기' && r.state !== '수락') return false;
    if (!a || a.role === 'admin') return true;
    if (quitHidden_(r, a)) return false; // 관리자에게 바로 보낸 퇴사 신청은 점장에게 안 보여요
    var p = findStaff_(r.name);
    return !!p && a.stores.indexOf(p.store) >= 0;
  }).map(function (r) {
    var v = reqView_(r, true);
    v.proof = !r.proof ? '' : !a || a.role === 'admin' ? r.proof : '있음'; // 증빙 사진: 사장님은 보기 주소, 점장은 있다는 것만(건강 서류 등)
    if (r.kind === '퇴사') v.note = quitNote_(r); // 이미 퇴사 예정이 있으면 알려요
    if ((OFF_KINDS.indexOf(r.kind) >= 0 || r.kind === '바꾸기') && r.kind !== '반차' && v.store) {
      var offs = offNames_(v.store, r.date, r.name);
      var st = storeOf_(v.store);
      if (offs.length) {
        v.note = '그날 ' + v.store + '는 이미 ' + offs.join(', ') + ' 님이 쉬어요' +
          (st && st.maxOff > 0 && offs.length >= st.maxOff ? ' (하루 최대 ' + st.maxOff + '명을 넘어요)' : '');
      }
    }
    if (r.kind === '경조') {
      var evr = null;
      settings_().leaveRules.forEach(function (x) { if (String(r.reason || '').indexOf(x.name) === 0) evr = x; });
      if (evr) v.note = (v.note ? v.note + ' · ' : '') + '규정: ' + evr.name + ' ' + evr.days + '일(근무일 기준)';
    }
    if (r.kind === '월차') {
      var mg = monthGrid_(r.date.slice(0, 7)), mr = mg && mg.rows[r.name];
      var lv = mr ? String(mr.vals[mg.cols.left] || '').trim() : '';
      if (/^-?\d+(\.\d+)?$/.test(lv)) {
        var nleft = Number(lv);
        v.left = nleft; // 여러 날 묶음이면 화면이 날 수와 견줘요
        v.note = (v.note ? v.note + ' · ' : '') + (nleft >= 1 ? '남은 월차 ' + nleft + '개' : '남은 월차가 없어요(잔여 ' + nleft + ')');
      }
    }
    if (r.kind === '정정') {
      var f = findLog_(sheet_(SHEETS.log), r.date, r.name);
      var col = r.what.indexOf('퇴근') === 0 ? C.tOut : C.tIn;
      v.before = f ? fmtTime_(parseTime_(f.vals[col])) : '';
    }
    if (r.kind === '대타' && r.taker) {
      var b = null;
      people.forEach(function (x) { if (x.name === r.taker) b = x; });
      var s = b ? schedFor_(b, r.date) : null;
      if (s) v.note = swapAway_(findStaff_(r.name), b) ? takerNote_(findStaff_(r.name), b, s) : r.taker + ' 님은 그날 원래 ' + fmtTime_(s.start) + '-' + fmtTime_(s.end) + ' 근무라서 두 시간을 합쳐요';
      var tk = dayMark_(r.taker, r.date);
      if (fullOff_(tk) && tk !== '휴무') v.note = r.taker + ' 님은 그날 휴무표에 "' + tk + '"(으)로 쉬는 날이라 승인할 수 없어요. 거절해 주세요';
      var endB = lastDay_(r.taker);
      if (endB && r.date > endB) v.note = r.taker + ' 님은 ' + whenOf_(endB) + '까지 근무해요(퇴사 예정). 승인할 수 없어요. 거절해 주세요';
    }
    if ((fullOff_(r.kind) || r.kind === '대타') && r.date <= today) {
      var came = punchedIn_(r.date, r.name);
      if (came) v.note = '그날 ' + came + '에 출근했어요. 승인할 수 없어요. 거절해 주세요';
    }
    var endQ = lastDay_(r.name), lateQ = moveFrom_(r) > r.date ? moveFrom_(r) : r.date;
    if (endQ && lateQ > endQ && r.kind !== '정정' && r.kind !== '취소' && r.kind !== '퇴사') v.note = r.name + ' 님은 ' + whenOf_(endQ) + '까지 근무해요(퇴사 예정). 그 뒤 날짜라 승인할 수 없어요. 거절해 주세요';
    v.thin = thinOnCard_(r, a, crews); // 승인하면 그날 그 매장에 몇 명이 일하는지([매장] 최소인원보다 적으면 빨갛게)
    v.past = r.kind !== '정정' && r.date < today;
    return v;
  });
}

function applyReq_(set, r) {
  needOpen_(r.date); // 마감한 달의 날짜는 승인할 수 없어요(거절은 돼요)
  if (r.kind === '퇴사') return quitApply_(r); // 퇴사 신청: 그날까지 근무하고 퇴사(자진 퇴사)
  var endR = lastDay_(r.name), lateDay = moveFrom_(r) > r.date ? moveFrom_(r) : r.date; // 휴무 바꾸기는 두 날 중 늦은 날
  if (endR && lateDay > endR && r.kind !== '정정' && r.kind !== '취소') throw new Error(r.name + ' 님은 ' + whenOf_(endR) + '까지 근무해요(퇴사 예정). 그 뒤 날짜라서 이 요청은 거절해 주세요.');
  var people = staff_();
  function find(n) { var p = null; people.forEach(function (x) { if (x.name === n) p = x; }); return p; }

  if (r.kind === '정정') {
    var m = /^(출근|퇴근)\s+(\d{1,2}:\d{2})/.exec(r.what);
    if (!m) throw new Error('요청 내용이 이상해요: ' + r.what);
    var p = find(r.name);
    var sh = sheet_(SHEETS.log);
    var f = findLog_(sh, r.date, r.name);
    var row, v;
    if (f) {
      row = f.row;
      v = f.vals.slice();
    } else {
      row = Math.max(sh.getLastRow(), 1) + 1;
      v = newLogRow_(r.date, p || { name: r.name }, p ? schedFor_(p, r.date) : null);
    }
    var col = m[1] === '출근' ? C.tIn : C.tOut;
    var before = fmtTime_(parseTime_(v[col]));
    v[col] = m[2];
    v[C.memo] = addMemo_(v[C.memo], '정정 승인: ' + m[1] + ' ' + m[2] + (before ? '(이전 ' + before + ')' : '') +
      (r.reason ? ' ' + r.reason : ''));
    applyCalc_(v, p ? p.wage : 0, set.grace);
    writeLog_(sh, row, v);
    if (col === C.tIn) syncLateMark_(r.date, r.name, v);
    else setMark_(r.date, r.name, function (old) { return old === '결근?' ? '' : old; }); // 나온 날이에요
    return;
  }

  if (r.kind === '바꾸기') {
    var from = moveFrom_(r), hours = parseSchedule_(String(r.what).replace(/^\S+ 출근 /, ''));
    var pm = find(r.name);
    if (!from || !pm) throw new Error('요청 내용이 이상해요: ' + r.what);
    needOpen_(from);
    var today0 = nowKst_().date, logSh = sheet_(SHEETS.log);
    if (from < today0) {
      var fl = findLog_(logSh, from, r.name);
      if (!fl || !fl.vals[C.tIn]) throw new Error(whenOf_(from) + '(원래 쉬는 날)이 이미 지났는데 그날 출근 기록이 없어요. 이 요청은 거절해 주세요.');
    }
    if (r.date <= today0) {
      var bl = findLog_(logSh, r.date, r.name);
      if (bl && bl.vals[C.tIn]) throw new Error(whenOf_(r.date) + '(대신 쉴 날)에 이미 출근했어요. 이 요청은 거절해 주세요.');
    }
    var nowB = schedFor_(pm, r.date);
    if (!nowB) throw new Error(whenOf_(r.date) + '은 이미 쉬는 날로 바뀌어 있어요. 이 요청은 거절해 주세요.');
    if (schedFor_(pm, from)) throw new Error(whenOf_(from) + '은 이미 근무하는 날로 바뀌어 있어요. 이 요청은 거절해 주세요.');
    readReqs_().forEach(function (q) {
      if (q.name === r.name && q.date === from && isDayOffKind_(q.kind) && q.state === '승인' && reqLive_(q)) {
        throw new Error(whenOf_(from) + '은 ' + KIND_NAME[q.kind] + ' 요청으로 받은 휴무라서 바꿀 수 없어요. 이 요청은 거절해 주세요.');
      }
    });
    var markA = dayMark_(r.name, from);
    var word = /^휴무\??$/.test(markA) ? '휴무' : '쉼';
    setOff_(r.date, r.name, word, '휴무 바꾸기 승인 (' + r.id + ')');
    setMark_(from, r.name, function (old) { return /^(휴무\??|쉼)$/.test(old) ? '' : old; });
    if (!schedFor_(pm, from)) {
      var st0 = storeOf_(pm.store);
      var hrs = nowB || hours || (st0 && st0.open != null ? { start: st0.open, end: st0.close } : null);
      addChange_(from, r.name, hrs ? fmtSched_(hrs) : '출근', '휴무 바꾸기: ' + whenOf_(r.date) + ' 대신 출근 (' + r.id + ')');
    }
    var credited = 0;
    subRows_().forEach(function (x) { if (x.date === from && x.name === r.name && /적립/.test(x.kind)) credited += x.days; });
    if (credited > 0) addSub_(from, r.name, '적립', -credited, '휴무 바꾸기 승인으로 적립 취소 (' + r.id + ')');
    resyncLog_(set, r.date, r.name);
    resyncLog_(set, from, r.name);
    return;
  }

  if (r.kind === '조퇴' || r.kind === '외출') {
    var pe = find(r.name);
    var se2 = pe ? schedFor_(pe, r.date) : null;
    if (!se2) throw new Error(whenOf_(r.date) + '은 이제 근무가 없는 날이에요. 이 요청은 거절해 주세요.');
    var mt = /^(\d{1,2}:\d{2})(?:~(\d{1,2}:\d{2}))?/.exec(r.what);
    var t1e = mt ? parseTime_(mt[1]) : null;
    if (t1e == null) throw new Error('요청 내용이 이상해요: ' + r.what);
    if (r.kind === '조퇴') {
      if (!(t1e > se2.start && (se2.end == null || t1e < se2.end))) throw new Error(whenOf_(r.date) + ' 근무가 ' + fmtSched_(se2) + '(으)로 바뀌어서 ' + mt[1] + ' 조퇴가 맞지 않아요. 거절하고 다시 보내 달라고 해 주세요.');
      addChange_(r.date, r.name, fmtSched_({ start: se2.start, end: t1e }), '조퇴 승인 (' + r.id + ')');
      resyncLog_(set, r.date, r.name);
    }
    var ewhy = clean_(String(r.reason || '').replace(/,/g, ' '), 40); // 기록 메모는 쉼표로 이어져요
    dayMemo_(r.date, r.name, (r.kind === '조퇴' ? '조퇴 승인 ' + mt[1] : '외출 승인 ' + mt[1] + '~' + mt[2]) + (ewhy ? '(' + ewhy + ')' : ''));
    return;
  }

  if (r.kind === '외근') {
    setMark_(r.date, r.name, function (old) { return old || '외근'; });
    return;
  }

  if (r.kind === '취소') {
    var was = '';
    OFF_KINDS.forEach(function (k) { if (KIND_NAME[k] + ' 취소' === r.what) was = k; });
    var now2 = dayMark_(r.name, r.date);
    if (!was || now2 !== was) throw new Error('휴무표 그날 칸이 이미 "' + (now2 || '빈칸') + '"(으)로 바뀌어 있어요. 이 요청은 거절해 주세요.');
    setMark_(r.date, r.name, function () { return ''; });
    if (WHY_KINDS.indexOf(was) >= 0) setWhy_(r.date, r.name, '');
    if (was === '대체') addSub_(r.date, r.name, '사용', -1, '대체휴무 취소 승인 (' + r.id + ')');
    var pc = find(r.name);
    if (pc && !schedFor_(pc, r.date)) {
      var prevSched = null;
      changes_().forEach(function (c) { if (parseDate_(c[0]) === r.date && String(c[1]).trim() === r.name && parseSchedule_(String(c[2]))) prevSched = String(c[2]).trim(); });
      var stc = storeOf_(pc.store);
      var back = prevSched || (stc && stc.open != null ? fmtSched_({ start: stc.open, end: stc.close }) : '');
      if (back) addChange_(r.date, r.name, back, '휴무 취소 승인: 그날 근무 (' + r.id + ')');
    }
    resyncLog_(set, r.date, r.name);
    return;
  }

  if (OFF_KINDS.indexOf(r.kind) >= 0) {
    if (fullOff_(r.kind)) {
      var wt = punchedIn_(r.date, r.name);
      if (wt) throw new Error(whenOf_(r.date) + ' ' + wt + '에 이미 출근했어요. 이 요청은 거절해 주세요.');
    }
    var wasSub = dayMark_(r.name, r.date) === '대체', usedDay = 0;
    subRows_().forEach(function (x) { if (x.date === r.date && x.name === r.name && /사용/.test(x.kind)) usedDay += x.days; });
    setOff_(r.date, r.name, r.kind, KIND_NAME[r.kind] + ' 승인 (' + r.id + ')');
    var why = clean_(r.reason, 40);
    if (WHY_KINDS.indexOf(r.kind) >= 0 && why && why !== '(안 적음)') setWhy_(r.date, r.name, why); // 병가·기타 등은 사유를 칸 메모에
    if (r.kind === '대체' && usedDay <= 0) addSub_(r.date, r.name, '사용', 1, '대체휴무 신청 승인 (' + r.id + ')');
    else if (r.kind !== '대체' && wasSub && usedDay > 0) addSub_(r.date, r.name, '사용', -1, KIND_NAME[r.kind] + ' 승인으로 대체휴무 사용 되돌림 (' + r.id + ')');
    resyncLog_(set, r.date, r.name);
    return;
  }

  var a = parseSchedule_(r.what);
  var b = find(r.taker);
  if (!a || !b) throw new Error('대타 정보가 이상해요. 시트 [요청] 탭을 확인해주세요.');
  var endB = lastDay_(b.name);
  if (endB && r.date > endB) throw new Error(b.name + ' 님은 ' + whenOf_(endB) + '까지 근무해서(퇴사 예정) ' + whenOf_(r.date) + ' 대타를 할 수 없어요. ' + b.name + ' 님이 수락을 취소하거나, 이 요청은 거절해 주세요.');
  var tk = dayMark_(r.taker, r.date); // 대타가 그날 병가·월차 같은 휴가를 받았으면 승인하지 않아요(휴가가 지워지고 그 사람이 근무로 잡혀요)
  if (fullOff_(tk) && tk !== '휴무') throw new Error(r.taker + ' 님은 그날 휴무표에 "' + tk + '"(으)로 쉬는 날이에요. 이 대타는 거절해 주세요(그래도 일하기로 했으면 그 휴가를 먼저 취소해 주세요).');
  var came = punchedIn_(r.date, r.name);
  if (came) throw new Error(r.name + ' 님이 ' + whenOf_(r.date) + ' ' + came + '에 이미 출근했어요. 이 대타는 거절해 주세요.');
  var away = swapAway_(findStaff_(r.name), b), own = away ? schedFor_(b, r.date) : null;
  var sb = away ? null : schedFor_(b, r.date);
  var start = sb ? Math.min(sb.start, a.start) : a.start;
  var end = sb && sb.end != null && a.end != null ? Math.max(sb.end, a.end) : (a.end != null ? a.end : sb ? sb.end : null);
  var had = dayMark_(r.name, r.date); // 같은 날 병가·월차 같은 휴가를 따로 받았으면([오늘 못 나가요] 뒤 대타) 그 칸을 그대로 둬요
  if (!(fullOff_(had) && had !== '휴무')) setOff_(r.date, r.name, '휴무', '대타 승인: ' + r.taker + ' 님이 대신 (' + r.id + ')');
  setMark_(r.date, r.taker, function (old) { return !old || OFF_RE.test(old) ? '대타' + (away ? ' ' + away : '') : old; });
  addChange_(r.date, r.taker, fmtSched_({ start: start, end: end }),
    r.name + ' 님 대신 대타' + (sb ? ' (원래 ' + fmtSched_(sb) + ' 근무와 합침)' : '') +
    (away ? ' (' + away + ' 근무' + (own ? ', 원래 ' + b.store + ' ' + fmtSched_(own) + ' 근무는 빠짐' : '') + ')' : ''));
  resyncLog_(set, r.date, r.name);
  resyncLog_(set, r.date, r.taker);
}

function changes_() { return memo_('change', function () { return rows_(SHEETS.change); }); }

var CHANGE_BAD_NOTE = '날짜를 못 읽었어요. 2026-11-20처럼 적어 주세요(이 줄은 지금 안 쓰여요).';
function changeEdited_(sh, rg) {
  if (rg.getColumn() > 1) return;
  var r1 = Math.max(rg.getRow(), 2), n = rg.getRow() + rg.getNumRows() - r1;
  if (n <= 0 || n > 300) return;
  var cells = sh.getRange(r1, 1, n, 1);
  var vals = cells.getDisplayValues(), notes = cells.getNotes();
  vals.forEach(function (v, i) {
    var t = String(v[0]).trim(), c = sh.getRange(r1 + i, 1);
    if (!t) { if (notes[i][0] === CHANGE_BAD_NOTE) c.setNote(''); return; }
    var d = parseDate_(t) || mdGuess_(t);
    if (d) {
      if (d !== t) c.setValue(d);
      if (notes[i][0] === CHANGE_BAD_NOTE) c.setNote('');
    } else if (notes[i][0] !== CHANGE_BAD_NOTE) c.setNote(CHANGE_BAD_NOTE);
  });
  forget_('change');
}

function addChange_(date, name, text, memo) {
  forget_('change');
  var sh = sheet_(SHEETS.change);
  var row = Math.max(sh.getLastRow(), 1) + 1;
  if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 200);
  var rg = sh.getRange(row, 1, 1, CHANGE_HEAD.length);
  rg.setNumberFormats([['@', '@', '@', '@']]);
  rg.setValues([[date, name, text, memo]]);
}

function resyncLog_(set, date, name) {
  var log = sheet_(SHEETS.log);
  var f = findLog_(log, date, name);
  if (!f) return;
  var p = null;
  staff_().forEach(function (x) { if (x.name === name) p = x; });
  var s = p ? schedFor_(p, date) : null;
  var v = f.vals.slice();
  v[C.sIn] = s ? fmtTime_(s.start) : '';
  v[C.sOut] = s ? fmtTime_(s.end) : '';
  applyCalc_(v, p ? p.wage : 0, set.grace);
  writeLog_(log, f.row, v);
  syncLateMark_(date, name, v);
}

function daysBetween_(from, to) {
  var a = from.split('-').map(Number), b = to.split('-').map(Number);
  return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 864e5);
}

function devCell_(id, label, note) { return '#' + id + ' ' + label + ' · ' + note; }
function devId_(s) { var m = String(s == null ? '' : s).match(/#([A-Za-z0-9_-]{8,64})/); return m ? m[1] : ''; }
function devIds_(s) { return (String(s == null ? '' : s).match(/#([A-Za-z0-9_-]{8,64})/g) || []).map(function (x) { return x.slice(1); }); }
function hasDev_(p, id) { return !!id && (p.deviceIds || []).indexOf(id) >= 0; }
function devParts_(s) { return String(s == null ? '' : s).split(/\s*[|\n]\s*/).filter(function (x) { return devId_(x); }); }
function devLabel_(s) { return String(s == null ? '' : s).replace(/^\s*#\S+\s*/, '').split(' · ')[0].trim(); }
function devText_(s) { return String(s == null ? '' : s).replace(/^\s*#\S+\s*/, '').trim(); }
function cleanDevId_(s) { s = String(s == null ? '' : s); return /^[A-Za-z0-9_-]{8,64}$/.test(s) ? s : ''; }
function mmdd_(date) { return date.slice(5, 7) + '/' + date.slice(8, 10); }

function info_(set, a) {
  var appUrl = '';
  try { appUrl = ScriptApp.getService().getUrl() || ''; } catch (err) { /* 배포 전 */ }
  var admin = !a || a.role === 'admin';
  var used = {}, names = {};
  staff_().forEach(function (p) {
    if (!p.active) return;
    used[p.store] = (used[p.store] || 0) + 1;
    names[p.name] = true;
  });
  var recs = placeRecs_();
  var out = {
    store: set.store,
    role: admin ? 'admin' : 'manager',
    stores: stores_().filter(function (st) { return admin || a.stores.indexOf(st.name) >= 0; }).map(function (st) {
      var pv = placeView_(st, recs, admin);
      return {
        name: st.name, hasPlace: st.lat != null && st.lng != null, lat: st.lat, lng: st.lng,
        placeBy: pv.placeBy, // '앱으로 등록 · 11/27 16:20 · 오차 12m'
        typed: pv.typed, // 등록 기록과 다른 좌표(시트에 손으로 적었거나 예전에 등록): 매장 안에서 [다시 등록]을 권해요
        radius: st.radius || set.radius, open: fmtTime_(st.open), close: fmtTime_(st.close), staff: used[st.name] || 0,
        managers: st.managers.filter(function (n) { return names[n]; }),
        badManagers: st.managers.filter(function (n) { return !names[n]; }), // [직원]에 없는 이름(오타 등)
        maxOff: st.maxOff, monthOff: st.monthOff,
        minStaff: st.minStaff, // [매장] 최소인원(null = 비움)
      };
    }),
    radius: set.radius, mode: set.mode, device: set.device, grace: set.grace, email: set.email, alertMin: set.alertMin,
    weakPin: admin && weakAdminPin_(set.adminPin), sheetUrl: admin ? book_().getUrl() : '', appUrl: appUrl,
    tg: !admin ? '' : set.tgToken ? (set.tgChat ? '연결됨' : '토큰만') : '',
    tgBot: admin ? set.tgBot : '', remind: set.remind, wishWin: set.wishWin, subMode: set.subMode,
    mgrAlert: mgrAlertInfo_(set, a), // 점장 알림 켬/끔, 텔레그램 알림을 안 켠 점장(사장님 화면만)
    joinCode: admin ? set.joinCode : '', // 입사 코드(신입에게 알려 주는 숫자)
    staffCode: admin ? set.staffCode : '', // 직원 화면 입장 코드
  };
  if (admin) out.inv = invInfo_(); // 재고 서버 연결 상태(키 자체는 안 넣어요)
  return out;
}

function adminSetJoinCode(pin, code) {
  adminAuth_(pin);
  code = String(code == null ? '' : code).replace(/\D/g, '');
  if (code && !/^\d{4,6}$/.test(code)) throw new Error('입사 코드는 숫자 4~6자리로 정해주세요.');
  setSetting_(K.joinCode, code);
  CacheService.getScriptCache().remove('fail:joincode:all');
  var jp = PropertiesService.getScriptProperties();
  jp.setProperty('joinGen', String((Number(jp.getProperty('joinGen')) || 0) + 1)); // 폰마다 걸린 잠금도 풀려요
  return adminToday(pin);
}

function monthRows_(ym) { return liveRows_(logRows_(ym)); }

function liveRows_(rows) {
  var sd = settings_().startDate;
  return sd ? rows.filter(function (r) { return !r.date || r.date >= sd; }) : rows;
}

function logRows_(prefix) {
  return memo_('log:' + prefix, function () { return logRows0_(prefix); });
}

function logPick_(prefix) {
  if (prefix.length === 10 && prefix >= addDays_(nowKst_().date, -1)) {
    return logTail_().vals.filter(function (v) { return parseDate_(v[C.date]) === prefix; });
  }
  var idx = memo_('logDates', function () {
    var sh = sheet_(SHEETS.log), n = sh.getLastRow();
    return { sh: sh, d: n < 2 ? [] : sh.getRange(2, C.date + 1, n - 1, 1).getDisplayValues().map(function (r) { return parseDate_(r[0]) || ''; }) };
  });
  var runs = [], a = -1, b = -1;
  idx.d.forEach(function (d, i) {
    if (!d || d.indexOf(prefix) !== 0) return;
    if (a >= 0 && i - b <= 50) { b = i; return; }
    if (a >= 0) runs.push([a, b]);
    a = b = i;
  });
  if (a >= 0) runs.push([a, b]);
  var out = [];
  runs.forEach(function (r) { out = out.concat(idx.sh.getRange(2 + r[0], 1, r[1] - r[0] + 1, LOG_HEAD.length).getDisplayValues()); });
  return out;
}

function logRows0_(prefix) {
  var ym = prefix;
  return logPick_(prefix).map(function (v) {
    return {
      date: parseDate_(v[C.date]), dow: String(v[C.dow] || ''), name: String(v[C.name]).trim(),
      sIn: fmtTime_(parseTime_(v[C.sIn])), sOut: fmtTime_(parseTime_(v[C.sOut])),
      tIn: fmtTime_(parseTime_(v[C.tIn])), tOut: fmtTime_(parseTime_(v[C.tOut])),
      late: toNum_(v[C.late]), early: toNum_(v[C.early]), work: toNum_(v[C.work]),
      deduct: toNum_(v[C.deduct]), memo: String(v[C.memo] || ''), place: String(v[C.place] || ''),
      store: String(v[C.store] || '').trim(),
    };
  }).filter(function (r) {
    return r.date && r.date.indexOf(ym) === 0 && r.name;
  }).sort(function (a, b) {
    return a.date < b.date ? -1 : a.date > b.date ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
}

function total_(rows, today) {
  var t = { days: 0, work: 0, lateCount: 0, lateMin: 0, earlyMin: 0, deduct: 0, noOut: 0, noIn: 0 };
  rows.forEach(function (r) {
    if (r.tIn || r.tOut) t.days++;
    t.work += r.work;
    if (r.late > 0) { t.lateCount++; t.lateMin += r.late; }
    t.earlyMin += r.early;
    t.deduct += r.deduct;
    if (r.tIn && !r.tOut && r.date !== today) t.noOut++;
    if (!r.tIn && r.tOut) t.noIn++;
  });
  return t;
}

function monthData_(ym, only) {
  var keep = function (n) { return n !== TEST_NAME && (!only || only.indexOf(n) >= 0); }; // 테스트 직원은 월별·정산에서 빼요
  var rows = monthRows_(ym).filter(function (r) { return keep(r.name); });
  var today = nowKst_().date;
  var people = staff_().filter(function (p) { return keep(p.name); });
  var names = people.map(function (p) { return p.name; });
  rows.forEach(function (r) { if (names.indexOf(r.name) < 0) names.push(r.name); });
  var mg = monthGrid_(ym); // 그 달 휴무표에 줄이 있는 사람(그 달에 퇴사한 사람, [직원] 줄을 지운 사람 포함)
  if (mg) Object.keys(mg.rows).forEach(function (n) { if (keep(n) && n !== '예시직원' && names.indexOf(n) < 0) names.push(n); });
  var storeOf = {};
  sortByStore_(people).forEach(function (p, i) { storeOf[p.name] = { store: p.store, i: i }; });
  names.sort(function (a, b) {
    return (storeOf[a] ? storeOf[a].i : 9999) - (storeOf[b] ? storeOf[b].i : 9999);
  });
  var staff = names.map(function (n) {
    var mine = rows.filter(function (r) { return r.name === n; });
    var t = total_(mine, today);
    t.name = n;
    t.store = storeOf[n] ? storeOf[n].store : mg && mg.rows[n] ? String(mg.rows[n].vals[mg.cols.store] || '').trim() : ''; // [직원] 줄을 지운 퇴사자는 휴무표 줄의 매장
    return t;
  }).filter(function (t) {
    return t.days || t.noIn || people.some(function (p) { return p.name === t.name && p.active; }) || !!(mg && mg.rows[t.name]);
  });
  return { ym: ym, staff: staff, rows: rows };
}

function exportMonth_(ym) {
  var ss = book_();
  var name = '정산 ' + ym;
  var sh = ss.getSheetByName(name);
  if (sh) sh.clear(); else sh = ss.insertSheet(name);
  var data = monthData_(ym);

  var head = ['이름', '매장', '근무일', '근무시간', '지각(회)', '지각(분)', '조퇴(분)', '차감 참고액(확인 필요)', '퇴근 누락', '출근 누락'];
  var sum = data.staff.map(function (s) {
    return [s.name, s.store, s.days, hm_(s.work), s.lateCount, s.lateMin, s.earlyMin, s.deduct, s.noOut, s.noIn];
  });
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#eef2f7');
  var DEDUCT_NOTE = '차감 참고액은 늦게 온·일찍 간 시간 × 시급으로 센 참고 숫자예요. 더 일한 시간·휴게시간·사장님이 일찍 보낸 날은 빼지 않았어요. 급여에 반영하기 전에 꼭 확인하세요.';
  sh.getRange(1, 8).setNote(DEDUCT_NOTE);
  sh.getRange(1, head.length + 2).setValue(DEDUCT_NOTE).setFontColor('#b91c1c');
  if (sum.length) {
    sh.getRange(2, 1, sum.length, 2).setNumberFormat('@');
    sh.getRange(2, 1, sum.length, head.length).setValues(sum);
    sh.getRange(2, 8, sum.length, 1).setNumberFormat('#,##0');
    storeLines_(sh, 2, sum.map(function (r) { return r[1]; }), head.length);
  }

  var top = sum.length + 3;
  sh.getRange(top, 1, 1, LOG_HEAD.length).setValues([LOG_HEAD]).setFontWeight('bold').setBackground('#eef2f7');
  if (data.rows.length) {
    var storeOf = {};
    staff_().forEach(function (p) { storeOf[p.name] = p.store; });
    var detail = data.rows.map(function (r) {
      return [r.date, r.dow, r.name, r.sIn, r.sOut, r.tIn, r.tOut,
        r.late || '', r.early || '', r.work || '', r.deduct || '', '', '', r.memo, r.place, r.store || storeOf[r.name] || ''];
    });
    var rg = sh.getRange(top + 1, 1, detail.length, LOG_HEAD.length);
    rg.setNumberFormats(detail.map(function () { return LOG_FMT; }));
    rg.setValues(detail);
  }
  sh.setFrozenRows(1);
  return { name: name, url: ss.getUrl() + '#gid=' + sh.getSheetId() };
}


var GRID_ = {}; // 한 번 실행하는 동안 읽은 휴무표를 기억해요
var OUTBOX_ = null; // 밤 마감처럼 줄(잠금)을 오래 잡는 동안 보낼 알림을 모아 두는 곳(null이면 바로 보내요)
var MEMO_ = {}; // 한 번 실행하는 동안 읽은 설정·직원·매장·근무변경을 기억해요(시트 읽기 횟수를 줄여서 빨라져요)

function memo_(key, fn) {
  if (!Object.prototype.hasOwnProperty.call(MEMO_, key)) MEMO_[key] = fn();
  return MEMO_[key];
}
var SNAP_OF_ = { staff: '직원', staffCols: '직원', set: '설정', hol: '설정', stores: '매장', storeNames: '매장', change: '근무변경', hr: '인사', hrCols: '인사', hrDates: '인사' };
function forget_(key) {
  delete MEMO_[key];
  if (SNAP_OF_[key]) delete MEMO_['snap:' + SNAP_OF_[key]];
}

function monthName_(ym) { return String(ym).slice(2, 4) + '.' + String(ym).slice(5, 7); }
function oldMonthName_(ym) { return MONTH_PREFIX + ym; }

function tabYm_(name) {
  name = String(name == null ? '' : name).trim();
  var m = /^(\d{2})\.(\d{2})$/.exec(name);
  if (m) return Number(m[2]) >= 1 && Number(m[2]) <= 12 ? '20' + m[1] + '-' + m[2] : '';
  return name.indexOf(MONTH_PREFIX) === 0 ? validYm_(name.slice(MONTH_PREFIX.length)) : '';
}

function monthSheet_(ym) {
  var ss = book_();
  return ss.getSheetByName(monthName_(ym)) || ss.getSheetByName(oldMonthName_(ym));
}

function monthRename_() {
  if (RENAMED_) return 0;
  RENAMED_ = true;
  var ss = book_(), n = 0, y0 = Number(nowKst_().ym.slice(0, 4)) - 1;
  for (var i = 0; i < 36; i++) {
    var ym = (y0 + Math.floor(i / 12)) + '-' + pad2_(i % 12 + 1);
    var old = ss.getSheetByName(oldMonthName_(ym));
    if (!old || ss.getSheetByName(monthName_(ym))) continue;
    try { old.setName(monthName_(ym)); delete GRID_[ym]; n++; } catch (err) { console.error(err); }
  }
  return n;
}

function nextYm_(ym) {
  var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) + 1;
  if (m > 12) { y++; m = 1; }
  return y + '-' + pad2_(m);
}

function daysIn_(ym) {
  return new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();
}

function colA1_(c) { // 1 → A, 27 → AA
  var s = '';
  for (; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + (c - 1) % 26) + s;
  return s;
}

function ensureMonth_(ym, onlyIfMissing, only) { // only: 이 사람 줄만 넣어요(마지막 근무일 고치기)
  monthRename_();
  var ss = book_();
  var sh = monthSheet_(ym);
  if (sh && onlyIfMissing) return sh;
  var created = !sh;
  if (created) {
    sh = ss.insertSheet(monthName_(ym), 0);
    buildMonth_(sh, ym);
    linked_(ym, true); // 새 버전이 만든 탭: 이월·부여가 처음부터 수식이라 '숫자 → 수식' 바꾸기가 필요 없어요
  }
  if (!created && sh.getLastRow() === 0) {
    buildMonth_(sh, ym);
    linked_(ym, true);
    created = true;
  }
  var g = monthGrid_(ym, true);
  if (g.bad) return sh; // 1행에 머리글이 없는 탭은 건드리지 않아요(10분 검사가 사장님께 알려요)
  if (g.narrow) {
    sh.insertColumnsAfter(sh.getMaxColumns(), g.cols.day1 + 32 - sh.getMaxColumns());
    g = monthGrid_(ym, true);
  }
  if (g.cols.full < 0) {
    addFullCol_(g, ym); // 예전 탭: 만근 칸 끼워 넣기
    g = monthGrid_(ym, true);
  }
  var hd = hrDates_();
  var leftIn = function (n) { var d = hd[n]; return !!(d && d.end && d.end.slice(0, 7) >= ym); }; // 퇴사일이 이 달이나 뒤
  var cand = staff_().filter(function (p) { return p.active || (leftIn(p.name) && findStaff_(p.name) === p); });
  hrRows_().forEach(function (h) { if (h.state === '퇴사' && leftIn(h.name) && !findStaff_(h.name)) cand.push({ name: h.name, store: h.store, row: 1e6 }); });
  var seen = {};
  var people = sortByStore_(cand.filter(function (p) { if ((only && p.name !== only) || seen[p.name] || g.rows[p.name] || !employedIn_(p.name, ym)) return false; return (seen[p.name] = true); }));
  if (people.length) {
    var have = Object.keys(g.rows).map(function (n) {
      return { row: g.rows[n].row, store: String(g.rows[n].vals[g.cols.store] || '').trim() };
    });
    if (!have.length) {
      var start = Math.max(sh.getLastRow(), 2) + 1;
      if (start + people.length - 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), people.length + 50);
      var rows = people.map(function (p, i) { return monthRow_(start + i, p, ym, g.cols); });
      sh.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
    } else {
      people.forEach(function (p) { insertMonthRow_(sh, g, have, p, ym); });
    }
  }
  delete GRID_[ym];
  if (created || people.length) {
    var g2 = monthGrid_(ym, true);
    paintMonth_(sh, ym, g2.cols);
    if (created) monthRules_(sh, g2.cols.day1, g2.cols);
  }
  if (created && monthSheet_(nextYm_(ym))) relinkMonth_(nextYm_(ym));
  return sh;
}

function insertMonthRow_(sh, g, have, p, ym) {
  var order = {};
  stores_().forEach(function (st, i) { order[st.name] = i; });
  var idx = function (st) { return order[st] == null ? 999 : order[st]; };
  var after = 2;
  have.forEach(function (h) { if (idx(h.store) <= idx(p.store) && h.row > after) after = h.row; });
  sh.insertRowsAfter(after, 1);
  have.forEach(function (h) { if (h.row > after) h.row++; });
  var w = g.cols.day1 + 32;
  sh.getRange(after + 1, 1, 1, w).setFontWeight('normal').setBackground(null);
  sh.getRange(after + 1, g.cols.store + 1, 1, 2).setNumberFormat('@');
  sh.getRange(after + 1, g.cols.day1 + 1, 1, 32).setNumberFormat('@');
  var row = monthRow_(after + 1, p, ym, g.cols);
  sh.getRange(after + 1, 1, 1, row.length).setValues([row]);
  have.push({ row: after + 1, store: p.store });
  return after + 1;
}

function paintMonth_(sh, ym, cols) {
  var day1 = cols.day1, n = daysIn_(ym), hol = holidaysIn_(ym);
  markHolidays_(sh, ym, day1);
  var last = sh.getLastRow();
  var rows = Math.max(Math.min(Math.max(last, 3) - 2 + 30, sh.getMaxRows() - 2), 1);
  var line = [];
  for (var d = 1; d <= 31; d++) {
    var date = ym + '-' + pad2_(d), dow = d <= n ? dowOf_(date) : -1;
    line.push(d > n ? '#e5e7eb' : hol[date] || dow === 0 ? '#fef2f2' : dow === 6 ? '#eff6ff' : null);
  }
  var bgs = [];
  for (var i = 0; i < rows; i++) bgs.push(line);
  sh.getRange(3, day1 + 1, rows, 31).setBackgrounds(bgs);
  if (day1 > cols.name + 1) sh.getRange(3, cols.name + 2, rows, day1 - cols.name - 1).setBackground('#f8fafc');
  if (last < 3) return;
  var width = Math.max(sh.getLastColumn(), day1 + 32);
  if (String(sh.getRange(1, 1).getDisplayValue()).trim() === 'No') sh.getRange(3, 1, last - 2, 1).setFormula('=ROW()-2');
  var stores = sh.getRange(3, cols.store + 1, last - 2, 1).getDisplayValues().map(function (r) { return String(r[0]).trim(); });
  sh.getRange(3, 1, last - 2, width).setBorder(false, false, false, false, false, false);
  storeLines_(sh, 3, stores, width);
  var colors = [], weights = [];
  stores.forEach(function (st, i) {
    var first = i === 0 || stores[i - 1] !== st;
    colors.push([first ? '#111827' : '#cbd5e1']);
    weights.push([first ? 'bold' : 'normal']);
  });
  sh.getRange(3, cols.store + 1, stores.length, 1).setFontColors(colors).setFontWeights(weights);
}

function storeLines_(sh, row, stores, width) {
  var list = [];
  stores.forEach(function (st, i) {
    if (i === stores.length - 1 || stores[i + 1] !== st) list.push(a1_(row + i, 1, 1, width));
  });
  if (list.length) sh.getRangeList(list).setBorder(null, null, true, null, null, null, '#475569', SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
}

function monthRow_(r, p, ym, cols) {
  cols = cols || MT;
  var d1 = cols.day1;
  var days = colA1_(d1 + 1) + r + ':' + colA1_(d1 + 31) + r;
  var prev = monthName_(prevYm_(ym));
  var row = [
    '=ROW()-2', p.store, p.name,
    '=COUNTIF(' + days + ',"*휴무*")+COUNTIF(' + days + ',"*휴가*")+0.5*COUNTIF(' + days + ',"*반차*")',
    '=COUNTIF(' + days + ',"*월차*")',
    carryFormula_(ym, prev, r),
    grantFormula_(prev, r),
    '=F' + r + '+G' + r + '-E' + r,
    '=SUMPRODUCT(--ISNUMBER(SEARCH(":",' + days + ')))',
  ];
  while (row.length < cols.full) row.push(''); // 예전 '아웃' 칸이 끼어 있는 탭
  row.push(fullFormula_(ym, r, d1));
  return row;
}

function carryFormula_(ym, prev, r) {
  if (ym.slice(5) === '01') return 0;
  return "=IFERROR(VLOOKUP($C" + r + ",'" + prev + "'!$C:$H,6,FALSE),0)";
}

function grantFormula_(prev, r) {
  var q = "'" + prev + "'";
  return '=IF(LEFT(IFERROR(INDEX(' + q + '!$A:$AZ,MATCH($C' + r + ',' + q + '!$C:$C,0),MATCH("만근",' + q + '!$1:$1,0)),""),2)="만근",1,0)';
}

function fullFormula_(ym, r, d1) {
  var a = colA1_(d1 + 1), b = colA1_(d1 + 31);
  var days = a + r + ':' + b + r, head = '$' + a + '$1:$' + b + '$1';
  return '=IF(SUMPRODUCT(--REGEXMATCH(' + days + '&"","' + FULL_BREAK + '")),"아님: "&IFERROR(TEXTJOIN(", ",TRUE,FILTER(TEXT(' + head + ',"m/d")&" "&' + days +
    ',REGEXMATCH(' + days + '&"","' + FULL_BREAK + '"))),"결근"),' +
    'IF(SUMPRODUCT(--REGEXMATCH(' + days + '&"","' + AWAY_MARK + '")),"아님: ' + AWAY_MARK + ' "&SUMPRODUCT(--REGEXMATCH(' + days + '&"","' + AWAY_MARK + '"))&"일",' +
    'IF(TODAY()<=DATE(' + Number(ym.slice(0, 4)) + ',' + Number(ym.slice(5, 7)) + ',' + daysIn_(ym) + '),"만근 예정","만근")))';
}

function addFullCol_(g, ym) {
  var sh = g.sh, c = g.cols.day1 + 1; // 1부터: 지금 첫 날짜 칸
  sh.insertColumnsBefore(c, 1);
  sh.getRange(1, c, 2, 1).setValues([['만근'], ['이번 달']]);
  sh.getRange(1, c).setNote(FULL_NOTE);
  sh.setColumnWidth(c, 110);
  sh.getRange(1, g.cols.grant, 1, 2).setNotes([[CARRY_NOTE, GRANT_NOTE]]);
  delete GRID_[ym];
  relinkMonth_(ym);
}

function relinkMonth_(ym) {
  var g = monthGrid_(ym, true);
  if (!g || g.bad || g.cols.full < 0) return 0;
  var sh = g.sh, last = sh.getLastRow();
  if (last < 3) return 0;
  var prev = monthName_(prevYm_(ym));
  var pg = monthGrid_(prevYm_(ym));
  var hasPrev = !!pg, prevFull = !!(pg && pg.cols.full >= 0);
  var jan = ym.slice(5) === '01';
  var c0 = g.cols.grant - 1, width = g.cols.full - c0 + 1; // 이월 칸부터 만근 칸까지
  var rg = sh.getRange(3, c0 + 1, last - 2, width);
  var fx = rg.getFormulas(), vals = rg.getValues();
  var at = {};
  Object.keys(g.rows).forEach(function (n) { at[g.rows[n].row] = true; });
  var kept = 0;
  var num = function (x) { return x === '' || x == null ? '' : Number(x); };
  var first = !linked_(ym);
  var out = vals.map(function (v, i) {
    var r = i + 3;
    var row = v.map(function (x, j) { return fx[i][j] || x; }); // 수식은 수식대로
    if (!at[r]) return row;
    var cv = fx[i][0] ? '' : num(v[0]);
    if (jan) {
      if (fx[i][0] || cv === '' || (first && cv === 0)) row[0] = 0; else if (cv !== 0) kept++;
    } else if (fx[i][0] || cv === '' || (first && hasPrev && cv === 0)) row[0] = carryFormula_(ym, prev, r);
    else kept++;
    var gv = fx[i][1] ? '' : num(v[1]);
    if (fx[i][1] || gv === '' || (first && prevFull && (gv === 0 || gv === 1))) row[1] = grantFormula_(prev, r);
    else kept++;
    var fv = v[width - 1];
    if (fx[i][width - 1] || fv === '' || fv == null) row[width - 1] = fullFormula_(ym, r, g.cols.day1);
    return row;
  });
  rg.setValues(out);
  if (prevFull) sh.getRange(2, g.cols.grant + 1).setValue('전달 만근');
  if (first && hasPrev) linked_(ym, true); // 앞 달 탭과 한 번 이었어요(이제부터 숫자는 사장님 것)
  delete GRID_[ym];
  return kept;
}

function linked_(ym, set) {
  var props = PropertiesService.getScriptProperties();
  if (set) { props.setProperty('linked:' + ym, '1'); return true; }
  return !!props.getProperty('linked:' + ym);
}

function buildMonth_(sh, ym) {
  var n = daysIn_(ym), m = Number(ym.slice(5, 7));
  var head1 = ['No', '매장', '이름', '휴무', '월차', '이월', '부여', '잔여', '지각', '만근'];
  var head2 = ['', '', '', '반차 0.5', '사용', '지난달', '전달 만근', '남은 월차', '회', '이번 달'];
  for (var d = 1; d <= 31; d++) {
    head1.push(d <= n ? m + '/' + d : '');
    head2.push(d <= n ? DOW[dowOf_(ym + '-' + pad2_(d))] : '');
  }
  head1.push('메모');
  head2.push('');
  var width = head1.length; // 42 (새 탭은 26칸뿐이라 늘려요)
  if (sh.getMaxColumns() < width) sh.insertColumnsAfter(sh.getMaxColumns(), width - sh.getMaxColumns());
  var rows = sh.getMaxRows();
  sh.getRange(1, 1, 2, width).setValues([head1, head2]).setFontWeight('bold').setBackground('#eef2f7').setHorizontalAlignment('center');
  sh.setFrozenRows(2);
  sh.setFrozenColumns(3);
  sh.getRange(3, 2, rows - 2, 2).setNumberFormat('@');
  sh.getRange(3, MT.day1 + 1, rows - 2, 31).setNumberFormat('@').setHorizontalAlignment('center');
  sh.getRange(3, MT.memo + 1, rows - 2, 1).setNumberFormat('@');
  sh.setColumnWidth(1, 36);
  sh.setColumnWidth(2, 80);
  sh.setColumnWidth(3, 70);
  sh.setColumnWidths(4, MT.full - 3, 52); // 집계 칸
  sh.setColumnWidth(MT.full + 1, 110); // 만근(아니면 이유)
  sh.setColumnWidths(MT.day1 + 1, 31, 46); // 날짜 칸
  sh.setColumnWidth(MT.memo + 1, 220);
  if (n < 31) sh.getRange(1, MT.day1 + n + 1, rows, 31 - n).setBackground('#e5e7eb'); // 그달에 없는 날
  sh.getRange(1, MT.day1 + 1).setNote(
    '칸에 쓰는 말: 휴무, 월차, 반차, 휴가, 무급, 명절(추석·설날), 대체(대체휴무 쓰는 날)\n' +
    '지각은 앱이 출근 시간을 11:08 처럼 자동으로 적어요(빨간 글씨).\n' +
    '대타는 앱이 "대타"라고 적어요(다른 매장 동료가 대타면 "대타 왕십리"처럼 간 매장 이름도).\n' +
    '휴무? = 직원이 앱에서 고른 다음 달 휴무(사장님 화면에서 확정하면 휴무)\n' +
    '결근? = 근무하는 날인데 출퇴근 기록이 없어서 밤에 앱이 적은 것. 확인하고 고쳐주세요\n' +
    '빨간 날짜 = 일요일·공휴일(요일 칸에 메모로 이름)\n' +
    '휴무 = 휴무 + 휴가 + 반차×0.5 / 월차 잔여 = 이월 + 부여 − 사용 / 지각 = 시간이 적힌 칸 수');
  sh.getRange(1, MT.carry + 1, 1, 5).setNotes([[CARRY_NOTE, GRANT_NOTE, '', '', FULL_NOTE]]);
}

function markHolidays_(sh, ym, day1) {
  var n = daysIn_(ym);
  var hol = holidaysIn_(ym);
  var colors = [[], []], notes = [[]];
  for (var d = 1; d <= n; d++) {
    var date = ym + '-' + pad2_(d);
    var dow = dowOf_(date);
    var c = hol[date] || dow === 0 ? '#dc2626' : dow === 6 ? '#2563eb' : '#000000';
    colors[0].push(c);
    colors[1].push(c);
    notes[0].push(hol[date] ? whenOf_(date) + ' ' + hol[date] : '');
  }
  sh.getRange(1, day1 + 1, 2, n).setFontColors(colors);
  sh.getRange(2, day1 + 1, 1, n).setNotes(notes);
}

function monthRules_(sh, day1, cols) {
  var n = Math.max(sh.getMaxRows() - 2, 1);
  var days = sh.getRange(3, day1 + 1, n, 31);
  var extra = [
    SpreadsheetApp.newConditionalFormatRule().setRanges([sh.getRange(1, day1 + 1, 2, 31)])
      .whenFormulaSatisfied('=TEXT(' + colA1_(day1 + 1) + '$1,"M/D")=TEXT(TODAY(),"M/D")').setBackground('#fde68a').setBold(true).build(),
  ];
  if (cols && cols.full >= 0) {
    var fr = sh.getRange(3, cols.full + 1, n, 1);
    extra.push(SpreadsheetApp.newConditionalFormatRule().setRanges([fr]).whenTextStartsWith('아님').setBackground('#fee2e2').setFontColor('#b91c1c').build());
    extra.push(SpreadsheetApp.newConditionalFormatRule().setRanges([fr]).whenTextStartsWith('만근').setFontColor('#15803d').build());
  }
  if (cols && cols.left >= 0) {
    extra.push(SpreadsheetApp.newConditionalFormatRule().setRanges([sh.getRange(3, cols.left + 1, n, 1)])
      .whenNumberLessThan(0).setBackground('#fee2e2').setFontColor('#b91c1c').build());
  }
  markRules_(sh, days, colA1_(day1 + 1) + '3', extra);
}

function monthGrid_(ym, fresh) {
  if (!fresh && GRID_[ym] !== undefined) return GRID_[ym];
  var sh = monthSheet_(ym);
  var g = null;
  if (sh) {
    var width = Math.max(sh.getLastColumn(), MT.memo + 1), maxCols = 0;
    var head;
    try {
      head = sh.getRange(1, 1, 1, width).getDisplayValues()[0];
    } catch (err) {
      maxCols = sh.getMaxColumns();
      width = maxCols;
      head = sh.getRange(1, 1, 1, width).getDisplayValues()[0];
    }
    head = head.map(function (h) { return String(h).trim(); });
    var day1 = -1;
    head.forEach(function (h, i) { if (day1 < 0 && /^\d{1,2}\/1$/.test(h)) day1 = i; });
    var cols = {
      name: head.indexOf('이름') >= 0 ? head.indexOf('이름') : MT.name,
      day1: day1 >= 0 ? day1 : MT.day1,
      left: head.indexOf('잔여') >= 0 ? head.indexOf('잔여') : MT.left,
      store: head.indexOf('매장') >= 0 ? head.indexOf('매장') : MT.store,
      grant: head.indexOf('부여') >= 0 ? head.indexOf('부여') : MT.grant,
      full: head.indexOf('만근'), // 예전 탭은 -1
    };
    cols.memo = head.indexOf('메모') > cols.day1 ? head.indexOf('메모') : cols.day1 + 31;
    g = { sh: sh, rows: {}, cols: cols };
    g.bad = head.indexOf('이름') < 0 && day1 < 0 && sh.getLastRow() > 0;
    g.narrow = !!maxCols && maxCols < cols.day1 + 32; // 맨 오른쪽 칸(메모 등)을 지운 탭: 줄을 넣기 전에 칸을 채워요
    var last = g.bad ? 0 : sh.getLastRow();
    if (last >= 3) {
      var wide = Math.max(width, cols.day1 + 31);
      sh.getRange(3, 1, last - 2, maxCols ? Math.min(wide, maxCols) : wide).getDisplayValues().forEach(function (v, i) {
        var n = String(v[cols.name]).trim();
        if (n && !g.rows[n]) g.rows[n] = { row: i + 3, vals: v };
      });
    }
  }
  GRID_[ym] = g;
  return g;
}

function inMonth_(date) {
  var d = Number(String(date || '').slice(8, 10));
  return /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) && d >= 1 && d <= daysIn_(date.slice(0, 7));
}

function dayMark_(name, date) {
  if (!inMonth_(date)) return '';
  var g = monthGrid_(date.slice(0, 7));
  var r = g && g.rows[name];
  return r ? String(r.vals[g.cols.day1 + Number(date.slice(8)) - 1] || '').trim() : '';
}

function setMark_(date, name, fn) {
  if (!inMonth_(date)) return; // 날짜 칸 밖(메모 칸 등)은 절대 안 건드려요
  var ym = date.slice(0, 7);
  var g = monthGrid_(ym);
  if (!g || !g.rows[name]) {
    ensureMonth_(ym);
    g = monthGrid_(ym, true);
  }
  var r = g && g.rows[name];
  if (!r) return; // 퇴사자 등
  if (String(g.sh.getRange(r.row, g.cols.name + 1).getDisplayValue()).trim() !== name) {
    g = monthGrid_(ym, true);
    r = g && g.rows[name];
    if (!r) return;
  }
  var idx = g.cols.day1 + Number(date.slice(8)) - 1;
  var old = String(r.vals[idx] || '').trim();
  var res = fn(old);
  var nv = String(res == null ? '' : res).trim();
  if (nv === old) return;
  g.sh.getRange(r.row, idx + 1).setNumberFormat('@').setValue(nv);
  r.vals[idx] = nv;
}

function syncLateMark_(date, name, v) {
  var sd = settings_().startDate;
  if (sd && date < sd) return; // 앱 시작일 전(시험) 출근은 휴무표에 안 적어요(지각으로 세지 않게)
  var late = toNum_(v[C.late]);
  var tIn = fmtTime_(parseTime_(v[C.tIn]));
  var place = String(v[C.place] || '').trim(), home = String(v[C.store] || '').trim();
  var sup = tIn && place && home && place !== home ? place : '';
  var names = storeNames_();
  var placeName = names[place] || place;
  setMark_(date, name, function (old) {
    var txt = ' ' + String(old || '') + ' ';
    if (placeName) {
      Object.keys(names).forEach(function (k) { if (/\s/.test(k)) txt = txt.split(' ' + k + ' ').join(' '); }); // 띄어 쓴 매장 이름
    }
    var rest = txt.split(/\s+/).filter(function (w) {
      return w && !/^\d{1,2}:\d{2}$/.test(w) && !(placeName && names[w]) && !(w === '결근?' && tIn);
    });
    var out = rest.slice();
    if (sup && supportOf_(rest.join(' '), names) !== (names[sup] || sup)) out.push(sup);
    if (late > 0 && tIn) {
      var offWord = rest.some(function (w) { return OFF_RE.test(w) && !/^대타/.test(w); });
      if (!offWord) out.push(tIn);
    }
    return out.join(' ');
  });
}

function offDayKnown_(p, date, changes) {
  var chg = null;
  (changes || changes_()).forEach(function (r) {
    if (parseDate_(r[0]) === date && String(r[1]).trim() === p.name) chg = String(r[2] == null ? '' : r[2]).trim();
  });
  if (chg !== null) return !parseSchedule_(chg) && (OFF_RE.test(chg) || /off/i.test(chg));
  var mark = dayMark_(p.name, date);
  if (mark) return OFF_RE.test(mark) && !/반차/.test(mark) && !WISH_RE.test(mark); // 고른 것('휴무?'·'병가?' 등)은 아직 확정 전
  var w = String(p.week[dowOf_(date)] || '').trim();
  return !!w && (OFF_RE.test(w) || /off/i.test(w));
}


var GRID_MARKS = ['휴무', '월차', '반차', '무급', '대체', '휴가', '병가', '경조', '예비군', '기타', '결근'];

function adminGrid(cred, ym, store) {
  var a = auth_(cred);
  var admin = a.role === 'admin';
  var now = nowKst_();
  ym = normYm_(ym) || now.ym;
  var n = daysIn_(ym), first = ym + '-01', last = ym + '-' + pad2_(n);
  var g = monthGrid_(ym, true);
  var ok = !!g && !g.bad;
  var groups = [], by = {};
  var group = function (name) {
    if (!by[name]) { by[name] = { name: name, rows: [] }; groups.push(by[name]); }
    return by[name];
  };
  stores_().forEach(function (st) { if (canSee_(a, { store: st.name })) group(st.name); });
  var hd = hrDates_(), subs = admin ? subTotals_() : {};
  var notes = null;
  if (ok && Object.keys(g.rows).some(function (nm) {
    for (var i = 1; i <= n; i++) if (WHY_KINDS.indexOf(String(g.rows[nm].vals[g.cols.day1 + i - 1] || '').trim().replace(/\?$/, '')) >= 0) return true;
    return false;
  })) notes = g.sh.getRange(1, g.cols.day1 + 1, g.sh.getLastRow(), n).getNotes();
  if (ok) {
    Object.keys(g.rows).sort(function (x, y) { return g.rows[x].row - g.rows[y].row; }).forEach(function (name) {
      if (name === TEST_NAME || name === '예시직원') return;
      var v = g.rows[name].vals;
      var st = String(v[g.cols.store] || '').trim() || '(매장 없음)';
      if (!by[st] && !admin) return;
      var p = findStaff_(name), d = hd[name] || {};
      var from = d.start && d.start > first ? (d.start > last ? n + 1 : Number(d.start.slice(8))) : 1;
      var to = d.end && d.end < last ? (d.end < first ? 0 : Number(d.end.slice(8))) : n;
      var cells = [], reg = [], off = 0, why = {}, nrow = notes && notes[g.rows[name].row - 1];
      for (var i = 1; i <= n; i++) {
        var t = String(v[g.cols.day1 + i - 1] || '').trim();
        var w = p ? String(p.week[dowOf_(ym + '-' + pad2_(i))] || '').trim() : '';
        cells.push(t);
        if (nrow && WHY_KINDS.indexOf(t.replace(/\?$/, '')) >= 0) { var y = noteWhy_(nrow[i - 1]); if (y) why[i] = y; }
        if (!t && i >= from && i <= to && w && (OFF_RE.test(w) || /off/i.test(w))) reg.push(i);
        off += (/휴무/.test(t) ? 1 : 0) + (/휴가/.test(t) ? 1 : 0) + (/반차/.test(t) ? 0.5 : 0); // 휴무표 '휴무' 칸 수식과 같게
      }
      var lv = String(v[g.cols.left] || '').trim();
      group(st).rows.push({
        name: name, cells: cells, from: from, to: to, reg: reg, off: off, why: why, // why = {날: 사유}(병가·기타 등)
        left: admin && /^-?\d+(\.\d+)?$/.test(lv) ? Number(lv) : null, // 남은 월차(관리자만, 칸 고르는 창에 보여요)
        sub: admin ? subs[name] || 0 : null, // 남은 대체휴무
      });
    });
  }
  var out = groups.map(function (gr) {
    var st = storeOf_(gr.name), count = [];
    for (var i = 1; i <= n; i++) {
      var c = 0;
      gr.rows.forEach(function (r) {
        var t = r.cells[i - 1];
        if (i >= r.from && i <= r.to && ((t && OFF_RE.test(t) && !/반차/.test(t)) || r.reg.indexOf(i) >= 0)) c++;
      });
      count.push(c);
    }
    return { name: gr.name, maxOff: st ? st.maxOff : 0, rows: gr.rows, offCount: count };
  });
  store = String(store == null ? '' : store).trim();
  if (!by[store]) {
    var withRows = out.filter(function (s) { return s.rows.length; })[0];
    store = withRows ? withRows.name : out.length ? out[0].name : '';
  }
  return {
    ym: ym, today: now.date, days: n, firstDow: dowOf_(first), holidays: holidaysIn_(ym),
    admin: admin, closed: isClosed_(ym), hasTab: ok, bad: !!(g && g.bad), marks: GRID_MARKS.slice(),
    store: store, stores: out,
    url: admin && g ? book_().getUrl() + '#gid=' + g.sh.getSheetId() : '',
  };
}

function adminSetMark(cred, ym, name, day, value, seen, why) {
  var set = adminAuth_(cred);
  ym = normYm_(ym);
  if (!ym) throw new Error('달을 골라주세요.');
  day = Number(day);
  if (!(day >= 1 && day <= daysIn_(ym) && Math.floor(day) === day)) throw new Error('날짜를 다시 골라주세요.');
  var date = ym + '-' + pad2_(day);
  name = String(name == null ? '' : name).trim();
  value = String(value == null ? '' : value).trim();
  if (value && GRID_MARKS.indexOf(value) < 0) throw new Error('고를 수 있는 말은 ' + GRID_MARKS.join('·') + '·지우기예요.');
  needOpen_(date);
  var now = nowKst_(), who = name + ' ' + whenOf_(date);
  var p = findStaff_(name);
  var old = '', fin = '', store = '', subMsg = '';
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var g = monthGrid_(ym, true);
    var r = g && !g.bad && name !== TEST_NAME && name !== '예시직원' ? g.rows[name] : null;
    if (!r) throw new Error(Number(ym.slice(5)) + '월 휴무표에 ' + (name || '그 사람') + ' 님 줄이 없어요. 새로고침 해 주세요.');
    if (!employedOn_(name, date)) {
      var hd = hrDates_()[name] || {};
      throw new Error(hd.start && date < hd.start ? who + '은 입사 전이에요(입사일 ' + hd.start + ').' : who + '은 퇴사한 뒤예요(마지막 근무일 ' + (hd.end || '') + ').');
    }
    store = String(r.vals[g.cols.store] || '').trim() || '(매장 없음)';
    old = String(r.vals[g.cols.day1 + day - 1] || '').trim();
    var stale = seen != null && String(seen).trim() !== old;
    if (!stale && old !== value && !value) {
      if (old === AWAY_MARK && awayOn_(name, date)) throw new Error(who + "은 휴직 기간이라 칸을 지워도 10분 안에 다시 '휴직'이 적혀요. 휴직을 줄이거나 끝내려면 인사 카드에서 [휴직 끝내기]를 눌러 주세요.");
      var swapHours = ''; // 그날 [근무변경] 마지막 줄이 대타 승인 줄이면 그 시간
      changes_().forEach(function (c) { if (parseDate_(c[0]) === date && String(c[1]).trim() === name) swapHours = /님 대신 대타/.test(String(c[3] || '')) ? String(c[2]).trim() : ''; });
      if (/^대타/.test(old) && swapHours) throw new Error(who + '은 승인된 대타 날이에요(' + swapHours + ' 근무). 칸만 지우면 대타 시간이 그대로 남아요. 쉬게 하려면 휴무 같은 쉬는 말을 고르고, 대타를 없애려면 시트 [근무변경] 탭에서 그날 대타 줄을 지운 뒤 칸을 지워 주세요.');
    }
    if (!stale && old !== value) {
      if (value && value !== '결근') {
        setOff_(date, name, value, '사장님이 근무표에서 ' + markRo_(value) + ' 바꿈');
      } else {
        setMark_(date, name, function () { return value; });
        if (p && !schedFor_(p, date)) {
          var hours = null; // 그날 [근무변경]에 따로 정해 둔 근무 시간(마지막 것)
          changes_().forEach(function (c) { if (parseDate_(c[0]) === date && String(c[1]).trim() === name && parseSchedule_(String(c[2]))) hours = parseSchedule_(String(c[2])); });
          hours = hours || schedFor_(p, date, { changes: [] }); // 요일로 쉬는 날·휴직이면 null(근무로 안 바꿔요)
          if (hours) addChange_(date, name, fmtSched_(hours), '사장님이 근무표에서 ' + (value ? markRo_(value) + ' 바꿈' : '칸을 지움'));
        }
      }
      if (value === '대체') {
        addSub_(date, name, '사용', 1, '사장님이 근무표에서 대체로 바꿈');
        subMsg = '대체휴무 1일을 쓴 걸로 적었어요(남은 대체휴무 ' + fmtDays_(subBalance_(name).left) + '일).';
      } else if (old === '대체') {
        var used = 0;
        subRows_().forEach(function (x) { if (x.date === date && x.name === name && /사용/.test(x.kind)) used += x.days; });
        if (used > 0) {
          addSub_(date, name, '사용', -1, '사장님이 근무표에서 대체를 ' + (value ? markRo_(value) + ' 바꿈' : '지움'));
          subMsg = '쓴 대체휴무 1일을 되돌렸어요(남은 대체휴무 ' + fmtDays_(subBalance_(name).left) + '일).';
        }
      }
      if (date <= now.date) resyncLog_(set, date, name); // 앞날은 출퇴근 기록이 없어요
      var g2 = monthGrid_(ym), r2 = g2 && g2.rows[name];
      if (r2) {
        var cell = g2.sh.getRange(r2.row, g2.cols.day1 + day);
        var prev = String(cell.getNotes()[0][0] || '').trim();
        var line = mmdd_(now.date) + ' ' + now.time + ' 사장님: ' + (old || '빈칸') + ' → ' + (value || '지움');
        var hist = prev.split('\n').filter(function (l) { return l.trim() && !/^사유: /.test(l); }).concat([line]).slice(-5).join('\n');
        var keep = WHY_KINDS.indexOf(value) >= 0 ? clean_(why, 40) || (old.replace(/\?$/, '') === value ? noteWhy_(prev) : '') : '';
        cell.setNote(noteWithWhy_(hist, keep));
        fin = String(r2.vals[g2.cols.day1 + day - 1] || '').trim();
      }
    }
  } finally {
    lock.releaseLock();
  }
  var res;
  if (stale || old === value) {
    res = adminGrid(cred, ym, store);
    res.done = stale ? who + " 칸이 그사이 '" + (old || '빈칸') + "'(으)로 바뀌어서 그대로 뒀어요. 확인하고 다시 골라 주세요."
      : who + '은 이미 ' + (value ? markRo_(value) + ' 적혀 있어요.' : '빈칸이에요.');
    res.told = false;
    res.stale = stale;
    return res;
  }
  var told = false, tell = date >= now.date;
  if (tell && p) {
    var after = schedFor_(p, date);
    told = notifyStaff_(set, p, '근무표가 바뀌었어요',
      (value ? whenOf_(date) + ' ' + markRo_(value) + ' 바뀌었어요.' : whenOf_(date) + " '" + old + "' 표시를 지웠어요." + (after ? ' 그날은 ' + fmtSched_(after) + ' 근무예요.' : '')) +
      '\n앱 [근무표 · 휴무]에서 볼 수 있어요.', { silent: true });
  }
  var done = value ? who + ' ' + markRo_(value) + ' 바꿨어요.' : who + ' 칸을 지웠어요.';
  if (fin && fin !== value) done += " 그날 출근 기록이 있어서 칸에는 '" + fin + "'(으)로 적혀 있어요.";
  if (subMsg) done += ' ' + subMsg;
  if (told) done += ' 본인에게 텔레그램으로 알렸어요.';
  else if (tell) done += p && p.tg ? ' 본인에게 텔레그램을 못 보냈어요. 따로 알려 주세요.' : ' 본인이 텔레그램 알림을 안 켜서 따로 알려 주세요.';
  res = adminGrid(cred, ym, store);
  res.done = done;
  res.told = told;
  res.stale = false;
  return res;
}

function markRo_(w) {
  w = String(w == null ? '' : w);
  var c = w.charCodeAt(w.length - 1) - 0xac00;
  return w + (c >= 0 && c < 11172 && c % 28 && c % 28 !== 8 ? '으로' : '로');
}


function holidays_() {
  return memo_('hol', function () {
    var set = settings_();
    var out = {};
    Object.keys(HOLIDAYS).forEach(function (d) { out[d] = HOLIDAYS[d]; });
    String(set.holAdd || '').split(/[,\n;]+/).forEach(function (t) {
      var d = parseDate_(t);
      if (!d) return;
      out[d] = String(t).replace(/^\s*\d{4}\D+\d{1,2}\D+\d{1,2}\.?\s*/, '').trim() || '휴일';
    });
    String(set.holDel || '').split(/[,\n;]+/).forEach(function (t) {
      var d = parseDate_(t);
      if (d) delete out[d];
    });
    return out;
  });
}

function holidaysIn_(ym) {
  var all = holidays_(), out = {};
  Object.keys(all).forEach(function (d) { if (d.indexOf(ym) === 0) out[d] = all[d]; });
  return out;
}


function wishOpen_(set, now, name) {
  var ym = nextYm_(now.ym);
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('wishOpen:' + now.date)) {
    return { open: true, ym: ym, text: '오늘만(사장님이 열어 둠)', msg: '', forced: true };
  }
  var until = name ? props.getProperty('wishFor:' + name) : '';
  if (until && until >= now.date) {
    return { open: true, ym: ym, text: mmdd_(until) + '까지, 새로 오신 분', msg: '', forced: true };
  }
  var nums = String(set.wishWin || '').match(/\d{1,2}/g); // '20-25', '20일~25일', '20일부터 25일까지'
  if (!nums) return { open: true, ym: ym, text: '언제든', msg: '' };
  var from = Number(nums[0]), to = nums[1] ? Number(nums[1]) : daysIn_(now.ym);
  var day = Number(now.date.slice(8));
  var text = Number(now.ym.slice(5)) + '/' + from + '~' + Number(now.ym.slice(5)) + '/' + to;
  return {
    open: day >= from && day <= to, ym: ym, from: from, to: to, text: text,
    msg: Number(ym.slice(5)) + '월 휴무는 ' + text + '에만 고를 수 있어요.' + (day > to ? ' 고를 기간이 지났어요. 사장님께 말씀해주세요.' : ''),
  };
}

function blockedDay_(set, date) {
  return String(set.wishBlock || '').split(/[,\n;\s]+/).some(function (t) {
    t = t.trim();
    if (!t) return false;
    var full = /^\d{4}\D/.test(t) ? parseDate_(t) : '';
    if (full) return full === date;
    var m = /^(\d{1,2})\D(\d{1,2})$/.exec(t);
    return !!m && Number(m[1]) === Number(date.slice(5, 7)) && Number(m[2]) === Number(date.slice(8));
  });
}

function blockedList_(set, ym) {
  var out = [];
  for (var d = 1; d <= daysIn_(ym); d++) if (blockedDay_(set, ym + '-' + pad2_(d))) out.push(d);
  return out;
}

function offNames_(store, date, except) {
  var out = [];
  staff_().forEach(function (q) {
    if (!q.active || q.store !== store || q.name === except) return;
    var m = dayMark_(q.name, date);
    var w = String(q.week[dowOf_(date)] || '').trim();
    var off = m ? OFF_RE.test(m) && !/반차/.test(m) : !!w && OFF_RE.test(w);
    if (off) out.push(q.name);
  });
  return out;
}

function monthOffCount_(name, ym) {
  var g = monthGrid_(ym);
  var r = g && g.rows[name];
  var n = 0;
  if (!r) return 0;
  for (var d = 1; d <= daysIn_(ym); d++) if (/휴무/.test(String(r.vals[g.cols.day1 + d - 1] || ''))) n++;
  return n;
}


function needStaff_(st) { return st && st.minStaff != null ? st.minStaff : 1; }

function workAt_(p, date, ctx) {
  if (!p || !p.active || hrExempt_(p.name) || !employedOn_(p.name, date)) return null;
  var mv = hrPlan_().move[p.name];
  var home = mv && mv.store && mv.date && date >= mv.date && date > nowKst_().date && storeOf_(mv.store) ? mv.store : p.store;
  var w = workAt0_(p, date, ctx || {}, home);
  w.home = home;
  return w;
}
function workAt0_(p, date, ctx, home) {
  if (awayOn_(p.name, date)) return { at: '', why: '휴직' };
  var mk = dayMark_(p.name, date);
  var sup = supportOf_(mk, storeNames_());
  if (sup && sup !== home) return { at: sup, why: '' };
  if (mk && OFF_RE.test(mk)) return { at: '', why: OFF_KINDS.indexOf(mk) >= 0 ? KIND_NAME[mk] : clean_(mk, 10) };
  if (/^외근/.test(mk)) return { at: '', why: '외근' };
  if (schedFor_(p, date, ctx)) return { at: home, why: '' };
  var chg = null;
  (ctx.changes || changes_()).forEach(function (c) { if (parseDate_(c[0]) === date && String(c[1]).trim() === p.name) chg = String(c[2] == null ? '' : c[2]).trim(); });
  if (chg !== null) return { at: '', why: clean_(chg, 10) || '쉼' }; // [근무변경]에 쉬는 날로 적힘
  var w = String((p.week && p.week[dowOf_(date)]) || '').trim();
  return { at: '', why: w && OFF_RE.test(w) ? clean_(w, 10) : '쉬는 날', plain: true }; // 요일 칸이 쉬는 날이거나 근무 시간이 없어요
}

function crewOn_(date, ctx) {
  var out = [], seen = {};
  staff_().forEach(function (p) {
    if (!p.active || seen[p.name]) return;
    var w = workAt_(p, date, ctx);
    if (!w) return;
    seen[p.name] = true;
    w.p = p;
    out.push(w);
  });
  return out;
}

function staffOn_(store, date, opts) {
  opts = opts || {};
  var ctx = opts.ctx || { changes: changes_(), stores: stores_() };
  var crew = opts.crew || crewOn_(date, ctx);
  var st = null;
  (ctx.stores || stores_()).forEach(function (x) { if (x.name === store) st = x; });
  var c = { store: store, date: date, count: 0, need: needStaff_(st), min: st ? st.minStaff : null, work: [], off: [] };
  crew.forEach(function (w) {
    var mine = (w.home || w.p.store) === store;
    if (opts.except && w.p.name === opts.except) {
      if (mine || w.at === store) c.off.push({ name: w.p.name, why: opts.why || '쉼' });
      return;
    }
    if (w.at === store) { c.count++; c.work.push(w.p.name); }
    else if (mine) c.off.push({ name: w.p.name, why: w.at ? w.at + ' 지원' : w.why, plain: !!w.plain });
  });
  c.below = c.count < c.need;
  c.closed = !c.count && (!!holidays_()[date] || c.off.every(function (x) { return x.plain; }));
  return c;
}

function thinText_(c) { return c.store + ' ' + c.count + '명 근무' + (c.min ? '(최소 ' + c.min + '명)' : ''); }

function thinLines_(date, ctx) {
  ctx = ctx || { changes: changes_(), stores: stores_() };
  var now = nowKst_();
  var label = date === now.date ? '오늘' : date === addDays_(now.date, 1) ? '내일' : whenOf_(date);
  var crew = crewOn_(date, ctx), out = [];
  (ctx.stores || stores_()).forEach(function (st) {
    var c = staffOn_(st.name, date, { ctx: ctx, crew: crew });
    if (!c.below || c.closed) return;
    out.push(label + ' ' + thinText_(c) + (c.off.length ? ' · ' + c.off.map(function (x) { return x.name + ' ' + x.why; }).join(', ') : ''));
  });
  return out;
}

function thinOnCard_(r, a, crews) {
  var off = OFF_KINDS.indexOf(r.kind) >= 0 || r.kind === '바꾸기' || r.kind === '외근';
  if ((!off && !(r.kind === '대타' && r.taker)) || !r.date || r.date < nowKst_().date) return null;
  var p = findStaff_(off ? r.name : r.taker);
  if (!p || !p.active || (!off && !swapAway_(findStaff_(r.name), p))) return null; // 같은 매장 대타는 인원이 그대로예요
  var ctx = { changes: changes_(), stores: stores_() };
  var crew = (crews && crews[r.date]) || crewOn_(r.date, ctx), me = null;
  if (crews) crews[r.date] = crew;
  crew.forEach(function (w) { if (w.p.name === p.name) me = w; });
  if (!off && !(me && me.at === (me.home || p.store))) return null; // 대타가 그날 자기 매장 근무가 없으면 그 매장 인원은 그대로
  var store = me && me.at ? me.at : p.store; // 그날 다른 매장에 지원 가는 날이면 그 매장
  if (!storeOf_(store) || (a && a.role !== 'admin' && (a.stores || []).indexOf(store) < 0)) return null;
  var c = staffOn_(store, r.date, { ctx: ctx, crew: crew, except: p.name, why: off ? KIND_NAME[r.kind] || r.kind : '대타' });
  var more = 0;
  if (off) {
    readReqs_().forEach(function (q) {
      if (q.id === r.id || q.name === p.name || q.date !== r.date || (q.state !== '대기' && q.state !== '수락')) return;
      if ((OFF_KINDS.indexOf(q.kind) >= 0 || q.kind === '바꾸기' || q.kind === '외근') && c.work.indexOf(q.name) >= 0) more++;
    });
  }
  return {
    store: store, count: c.count, need: c.need, min: c.min, below: c.below, line: thinText_(c), more: more,
    text: '승인하면 그날 ' + thinText_(c) + (r.kind === '반차' ? ' · 반차는 빼고 셌어요' : '') + (more ? ' · 같은 날 쉬겠다는 요청 ' + more + '건 더 있어요' : ''),
  };
}

function swapAway_(asker, taker) {
  return asker && taker && asker.store && taker.store && asker.store !== taker.store ? asker.store : '';
}

function takerNote_(asker, b, s) {
  return b.name + ' 님은 그날 원래 ' + b.store + ' ' + fmtSched_(s) + ' 근무예요. 승인하면 ' + b.store + ' 근무는 빠지고 ' + swapAway_(asker, b) + '에서 일해요';
}

function swapView_(v, viewer) {
  var me = findStaff_(viewer);
  if (!me || !me.store || !v.store) return v;
  var w = workAt_(me, v.date, {});
  var home = (w && w.home) || me.store; // 그날의 내 지점(지점 이동을 예약해 뒀으면 그날부터 새 지점)
  if (home === v.store) return v;
  var s = w && w.at === home ? schedFor_(me, v.date) : null;
  if (s) v.clash = { store: home, hours: fmtSched_(s) };
  return v;
}

function swapNobody_(set, now) {
  if (now.min < 7 * 60 || now.min >= 23 * 60) return 0;
  var props = PropertiesService.getScriptProperties();
  var tomorrow = addDays_(now.date, 1), due = [];
  readReqs_().forEach(function (r) {
    if (r.kind !== '대타' || r.state !== '대기' || r.taker) return;
    if (r.date !== now.date && !(r.date === tomorrow && now.min >= 18 * 60)) return;
    var s = parseSchedule_(r.what);
    if (r.date === now.date && s && now.min >= s.start) return;
    var at = Date.parse(String(r.at || '').replace(' ', 'T') + ':00+09:00');
    if (at && Date.now() - at < 3600e3) return; // 방금 올린 요청: 동료들이 볼 시간을 줘요
    var key = 'dm:' + r.date + ':swap:' + r.id; // 날짜가 지나고 3일 뒤 저절로 지워져요
    if (props.getProperty(key)) return;
    props.setProperty(key, '1');
    due.push(r);
  });
  var lines = [];
  due.forEach(function (r) {
    var p = findStaff_(r.name) || { name: r.name, store: '' };
    var day = (r.date === now.date ? '오늘' : '내일') + '(' + mmdd_(r.date) + ')';
    var line = day + ' ' + r.name + ' 대타를 아직 아무도 안 받았어요';
    var where = (p.store ? p.store + ' ' : '') + r.what + ' 근무예요.';
    lines.push(line + '\n  ' + where);
    var asked = offAsked_(r.name, r.date); // [오늘 못 나가요]처럼 그날 쉬겠다는 요청도 보냈으면 '원래대로 출근' 안내는 빼요
    notifyStaff_(set, p, '대타를 아직 못 구했어요', day + ' ' + r.what + ' 대타를 아직 아무도 안 받았어요.\n' +
      (asked ? '' : '못 구하면 그날은 원래대로 출근해야 해요' + (started_(set, r.date) ? '(안 나오면 휴무표에 결근?으로 적혀요)' : '') + '. ') + '점장님이나 동료에게 직접 부탁해 보세요.');
    if (p.store) managersOf_(p.store, p.name).forEach(function (n) {
      notifyStaff_(set, findStaff_(n), '[' + p.store + '] 대타를 아직 못 구했어요', line + '\n' + where + ' 대신 일할 사람을 같이 찾아 주세요.');
    });
  });
  if (lines.length) notify_(set, '대타를 아직 못 구했어요' + (lines.length > 1 ? ' ' + lines.length + '건' : ''), lines.join('\n') + '\n대신 일할 동료가 직원 화면에서 [제가 할게요]를 누르면 돼요.');
  return due.length;
}


function mateMark_(m) {
  m = String(m || '').trim();
  if (!m) return '';
  if (/^대타/.test(m)) return '대타';
  if (ABSENT_RE.test(m) || !OFF_RE.test(m)) return '';
  if (/반차/.test(m)) return '반차';
  if (WISH_RE.test(m)) return '휴무?'; // 다음 달 휴무 고르기에서 겹치지 않게 보여줘요(확정 전. 월차·병가 같은 종류는 가려요)
  return '쉼';
}

function schedule_(p, ym, now) {
  var set = settings_();
  var g = monthGrid_(ym);
  var n = daysIn_(ym);
  var st = storeOf_(p.store);
  var cells = function (q) {
    var r = g && g.rows[q.name], out = [];
    for (var d = 1; d <= n; d++) {
      var m = r ? String(r.vals[g.cols.day1 + d - 1] || '').trim() : '';
      if (!m && OFF_RE.test(String(q.week[dowOf_(ym + '-' + pad2_(d))] || ''))) m = '쉼';
      out.push(m);
    }
    return out;
  };
  var mineRaw = cells(p);
  var me = mineRaw.map(function (m) {
    if (/^\d{1,2}:\d{2}$/.test(m)) return '지각';
    if (/^대타/.test(m)) return '대타';
    return m;
  });
  var hd4 = null;
  var ended = function (nm) { if (!hd4) hd4 = hrDates_(); var d = hd4[nm]; return d && d.end && d.end.slice(0, 7) >= ym ? d.end : ''; };
  var mates = staff_().filter(function (q) {
    if (q.store !== p.store || q.name === p.name) return false;
    if (q.active) return true;
    return !!(g && g.rows[q.name]) && findStaff_(q.name) === q && !!ended(q.name);
  });
  if (g) Object.keys(g.rows).forEach(function (nm) { // [직원] 줄을 지운 그달 퇴사자(휴무표 줄의 매장으로)
    if (nm === p.name || nm === TEST_NAME || nm === '예시직원' || findStaff_(nm)) return;
    if (String(g.rows[nm].vals[g.cols.store] || '').trim() === p.store && ended(nm)) mates.push({ name: nm, active: false, week: [] });
  });
  var others = mates.map(function (q) {
    var end = q.active ? '' : ended(q.name);
    return {
      name: q.name,
      days: cells(q).map(function (m, i) { return end && ym + '-' + pad2_(i + 1) > end ? '' : mateMark_(m); }), // 동료에게는 '쉼'·'반차'·'대타'·'휴무?'만(병가·무단·휴직 같은 사정은 본인과 사장님만)
    };
  });
  var count = [];
  for (var d = 0; d < n; d++) {
    var c = 0;
    [me].concat(others.map(function (o) { return o.days; })).forEach(function (days) {
      if (days[d] && OFF_RE.test(days[d]) && !/반차/.test(days[d])) c++;
    });
    count.push(c);
  }
  var offDays = 0, used = 0, wishes = 0, mwishes = 0, ewishes = 0;
  mineRaw.forEach(function (m) {
    if (/휴무|휴가/.test(m)) offDays++;
    else if (/반차/.test(m)) offDays += 0.5;
    if (/월차/.test(m)) used++;
    if (m === '휴무?') wishes++;
    else if (m === '월차?') mwishes++;
    else if (WISH_RE.test(m)) ewishes++;
  });
  var mineRow = g && g.rows[p.name];
  var why = mineRaw.map(function () { return ''; });
  if (mineRow && mineRaw.some(function (m) { return WHY_KINDS.indexOf(m.replace(/\?$/, '')) >= 0; })) {
    g.sh.getRange(mineRow.row, g.cols.day1 + 1, 1, n).getNotes()[0].forEach(function (nt, i) {
      if (WHY_KINDS.indexOf(mineRaw[i].replace(/\?$/, '')) >= 0) why[i] = noteWhy_(nt);
    });
  }
  var left = mineRow ? String(mineRow.vals[g.cols.left] || '').trim() : '';
  var full = mineRow && g.cols.full >= 0 ? String(mineRow.vals[g.cols.full] || '').trim() : '';
  var grant = mineRow ? String(mineRow.vals[g.cols.grant] || '').trim() : '';
  var sub = subBalance_(p.name);
  var w = wishOpen_(set, now, p.name);
  return {
    ym: ym, today: now.date, store: p.store, days: n, firstDow: dowOf_(ym + '-01'), hasTab: !!g,
    holidays: holidaysIn_(ym), me: me, why: why, others: others, count: count,
    sum: {
      off: offDays, monthly: used, monthlyLeft: /^-?\d+(\.\d+)?$/.test(left) ? Number(left) : null, wishes: wishes, mwishes: mwishes, ewishes: ewishes,
      full: /^(만근|아님)/.test(full) ? full : '', grant: /^-?\d+(\.\d+)?$/.test(grant) ? Number(grant) : null,
      sub: sub.left, subPending: sub.pending,
    },
    wish: ym === w.ym ? {
      open: w.open, text: w.text, msg: w.msg, maxOff: st ? st.maxOff : 1, monthOff: st ? st.monthOff : 0,
      blocked: blockedList_(set, ym),
    } : null,
  };
}


function subRows_() {
  return memo_('sub', function () {
    var sh = book_().getSheetByName(SHEETS.sub);
    if (!sh || sh.getLastRow() < 2) return [];
    return sh.getRange(2, 1, sh.getLastRow() - 1, SUB_HEAD.length).getDisplayValues().map(function (v) {
      return { date: parseDate_(v[0]), name: String(v[1]).trim(), kind: String(v[2]).trim(), days: toNum_(v[3]) };
    }).filter(function (r) { return r.name; });
  });
}

function subBalance_(name) {
  var got = 0, used = 0;
  subRows_().forEach(function (r) {
    if (r.name !== name) return;
    if (/적립/.test(r.kind)) got += r.days;
    else if (/사용/.test(r.kind)) used += r.days;
  });
  var pending = readReqs_().filter(function (q) {
    return q.name === name && q.kind === '대체' && (q.state === '대기' || q.state === '수락');
  }).length;
  return { got: got, used: used, left: Math.round((got - used) * 10) / 10, pending: pending };
}

function subTotals_() {
  var out = {};
  subRows_().forEach(function (r) {
    var k = /적립/.test(r.kind) ? 1 : /사용/.test(r.kind) ? -1 : 0;
    out[r.name] = Math.round(((out[r.name] || 0) + k * r.days) * 10) / 10;
  });
  return out;
}

function addSub_(date, name, kind, days, why) {
  var sh = book_().getSheetByName(SHEETS.sub) || ensureSheet_(book_(), SHEETS.sub, SUB_HEAD, [], SUB_FMT);
  var now = nowKst_();
  sh.appendRow([date, name, kind, days, why, now.date + ' ' + now.time]);
  forget_('sub');
}

function openedStores_(logs) {
  var out = {};
  logs.forEach(function (r) {
    if (!r.tIn) return;
    var q = findStaff_(r.name);
    out[r.place || (q ? q.store : '')] = true;
    if (q) out[q.store] = true;
  });
  return out;
}

function subCredited_(date, name) {
  return subRows_().some(function (r) { return r.date === date && r.name === name && /적립/.test(r.kind); });
}

function addSubOnce_(date, name, days, why) {
  if (subCredited_(date, name)) return false;
  addSub_(date, name, '적립', days, why);
  return true;
}

function fmtDays_(n) { return String(Math.round(n * 10) / 10); }

function addDays_(date, n) {
  var p = date.split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
  return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
}


function pad2_(n) { return (n < 10 ? '0' : '') + n; }

function nowKst_() {
  var d = new Date(Date.now() + 9 * 3600 * 1000);
  var date = d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
  var min = d.getUTCHours() * 60 + d.getUTCMinutes();
  return { date: date, min: min, time: fmtTime_(min), ym: date.slice(0, 7), dow: d.getUTCDay() };
}

function parseTime_(v) {
  if (typeof v === 'number' && v >= 0 && v < 1) return Math.round(v * 1440);
  var s = String(v == null ? '' : v).trim();
  if (!s) return null;
  if (/^0?\.\d{3,}$/.test(s)) return Math.round(Number(s) * 1440);
  var hm = /^(\d{1,2})(\d{2})$/.exec(s); // '1030' → 10:30, '930' → 9:30
  if (hm) return Number(hm[1]) <= 24 && Number(hm[2]) <= 59 ? Number(hm[1]) * 60 + Number(hm[2]) : null;
  var m = s.match(/(\d{1,2})(?:\s*([:시.])\s*(\d{1,2}))?/); // '10:30', '10시 30분', '10.30'
  if (!m) return null;
  var h = Number(m[1]);
  var mi = Number(m[3] || 0);
  if (m[2] === '.' && m[3] && m[3].length === 1) mi *= 10; // 숫자 칸에 10.30을 적으면 10.3으로 보여요 → 10:30
  if (/오후|pm/i.test(s) && h < 12) h += 12;
  if (/오전|am/i.test(s) && h === 12) h = 0;
  if (h > 24 || mi > 59) return null;
  return h * 60 + mi;
}

function fmtTime_(min) {
  if (min == null || min === '') return '';
  return pad2_(Math.floor(min / 60) % 24) + ':' + pad2_(min % 60);
}

function parseSchedule_(v) {
  var s = String(v == null ? '' : v).trim();
  if (!s || OFF_RE.test(s) || /off/i.test(s)) return null;
  var parts = s.split(/\s*[-~–—]\s*/);
  var a = parseTime_(parts[0]);
  if (a == null || parts.length > 2) return null;
  var b = parts.length === 2 && parts[1] !== '' ? parseTime_(parts[1]) : null;
  if (parts.length === 2 && parts[1] !== '' && b == null) return null;
  return { start: a, end: b };
}

function parseDate_(v) {
  var m = String(v == null ? '' : v).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  if (!m) return '';
  var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return '';
  return m[1] + '-' + pad2_(mo) + '-' + pad2_(d);
}

function dowOf_(date) {
  var p = date.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
}

function validYm_(ym) {
  return /^\d{4}-\d{2}$/.test(String(ym || '')) ? String(ym) : '';
}

function normYm_(v) {
  var m = /^\s*(\d{4})\s*[-.\/년]?\s*(\d{1,2})\s*월?\s*$/.exec(String(v == null ? '' : v));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return '';
  return m[1] + '-' + pad2_(Number(m[2]));
}

function monthsBetween_(a, b) {
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
}

function prevYm_(ym) {
  var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1;
  if (m === 0) { y--; m = 12; }
  return y + '-' + pad2_(m);
}

function toNum_(v) {
  if (typeof v === 'number') return v;
  var s = String(v == null ? '' : v).trim();
  if (!s) return 0;
  var n = Number(s.replace(/[^\d.\-]/g, ''));
  return isNaN(n) ? 0 : n;
}

function hm_(min) {
  min = Math.round(min || 0);
  var h = Math.floor(min / 60), m = min % 60;
  return h ? h + '시간' + (m ? ' ' + m + '분' : '') : m + '분';
}

function addMemo_(memo, text) {
  memo = String(memo || '');
  if (memo.indexOf(text) >= 0) return memo;
  return memo ? memo + ', ' + text : text;
}

function distance_(lat1, lng1, lat2, lng2) {
  var R = 6371000, rad = Math.PI / 180;
  var dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

function fmtDist_(m) {
  return m >= 1000 ? (m / 1000).toFixed(1) + 'km' : m + 'm';
}

/* ───────────── 화면 HTML (Index.html, Admin.html 를 그대로 담음) ───────────── */
var PAGES = {
  Index:
    "<!DOCTYPE html>\n<html lang=\"ko\">\n<head>\n<base target=\"_top\">\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>출퇴근</title>\n<style>\n  :root {\n    --bg: #f4f5f7; --card: #ffffff; --text: #15171c; --muted: #6b7280; --line: #e4e7ec;\n    --chip: #eef1f5; --in: #0b8a4c; --in-bg: #e7f6ee; --out: #2557d6; --out-bg: #e9effd;\n    --warn: #b45309; --warn-bg: #fdf3e3; --bad: #c62828; --bad-bg: #fdecec;\n  }\n  @media (prefers-color-scheme: dark) {\n    :root {\n      --bg: #0f1115; --card: #181b21; --text: #eceef2; --muted: #9aa1ad; --line: #2a2f38;\n      --chip: #22262e; --in: #3ccf86; --in-bg: #14271d; --out: #7aa2ff; --out-bg: #18213a;\n      --warn: #f2b45a; --warn-bg: #2b2215; --bad: #ff7b7b; --bad-bg: #2d1717;\n    }\n  }\n  * { box-sizing: border-box; }\n  body {\n    margin: 0; background: var(--bg); color: var(--text);\n    font: 16px/1.5 -apple-system, BlinkMacSystemFont, \"Apple SD Gothic Neo\", \"Noto Sans KR\", \"Malgun Gothic\", sans-serif;\n    -webkit-tap-highlight-color: transparent;\n  }\n  .wrap { max-width: 440px; margin: 0 auto; padding: 20px 16px 40px; }\n  header { text-align: center; padding: 8px 0 20px; }\n  .store { font-size: 15px; font-weight: 600; color: var(--muted); }\n  .clock { font-size: 52px; font-weight: 700; letter-spacing: -1px; font-variant-numeric: tabular-nums; line-height: 1.15; }\n  .date { color: var(--muted); }\n  .card { background: var(--card); border-radius: 18px; padding: 20px; box-shadow: 0 1px 2px rgba(0,0,0,.06), 0 4px 16px rgba(0,0,0,.04); }\n  h2 { font-size: 17px; margin: 0 0 14px; }\n  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }\n  .group { font-size: 13px; font-weight: 700; color: var(--muted); margin: 16px 0 8px; }\n  .group:first-child { margin-top: 0; }\n  .pinhint { font-size: 13px; color: var(--warn); background: var(--warn-bg); border-radius: 10px; padding: 8px 10px; margin: 0 0 8px; }\n  .notice { background: var(--warn-bg); color: var(--warn); border-radius: 12px; padding: 10px 12px; font-size: 14px; margin: 0 0 12px; }\n  .notice .sbtn { margin-top: 8px; display: block; }\n  .todo { margin-top: 14px; }\n" +
    "  .gate { background: var(--warn-bg); color: var(--text); border-radius: 14px; padding: 14px; margin-top: 14px; line-height: 1.5; font-size: 15px; }\n  .gate p { margin: 0; }\n  .gate .send { margin-top: 12px; }\n  .ntc { background: var(--out-bg); color: var(--text); }\n  .ntc .nt { border-top: 1px solid var(--line); padding-top: 8px; margin-top: 8px; }\n  .ntc .nt:first-child { border-top: 0; padding-top: 0; margin-top: 0; }\n  .ntc .nh { font-size: 12px; color: var(--muted); }\n  .ntc .nb { white-space: pre-wrap; word-break: break-word; margin: 2px 0 0; }\n  .ntc .old { color: var(--muted); }\n  .row2 { display: flex; justify-content: space-between; align-items: center; gap: 8px; }\n  .row2 .check { margin-top: 10px; }\n  .link.small { font-size: 13px; padding-top: 10px; }\n  .pinchange { background: var(--chip); border-radius: 12px; padding: 12px; margin-top: 10px; }\n  .agree { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; color: var(--text); background: var(--out-bg); border-radius: 12px; padding: 10px 12px; margin-top: 12px; line-height: 1.45; }\n  .agree input { margin-top: 3px; width: 18px; height: 18px; flex: none; }\n  .storetag { font-size: 14px; font-weight: 500; color: var(--muted); margin-left: 6px; }\n  .name {\n    height: 56px; border: 1px solid var(--line); background: var(--card); color: var(--text);\n    border-radius: 14px; font: inherit; font-size: 18px; font-weight: 600;\n  }\n  .name:active { background: var(--chip); }\n  .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }\n  .who { font-size: 22px; font-weight: 700; }\n  .link { background: none; border: 0; color: var(--out); font: inherit; font-size: 15px; padding: 6px 0; cursor: pointer; }\n  .today { margin: 6px 0 16px; color: var(--muted); }\n  .today b { color: var(--text); font-weight: 600; }\n  label.pin { display: block; font-size: 14px; color: var(--muted); margin-bottom: 6px; }\n  input.pin {\n    width: 100%; height: 52px; border: 1px solid var(--line); border-radius: 12px; background: var(--bg);\n    color: var(--text); font-size: 24px; letter-spacing: 8px; text-align: center; font-family: inherit;\n  }\n  input.pin:focus { outline: 2px solid var(--out); border-color: transparent; }\n  .check { display: flex; align-items: center; gap: 6px; font-size: 14px; color: var(--muted); margin: 10px 0 0; }\n  .btns { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 18px; }\n  .big {\n    height: 96px; border: 0; border-radius: 18px; font: inherit; font-size: 26px; font-weight: 700;\n    color: #fff; cursor: pointer; transition: transform .05s, opacity .2s;\n  }\n  .big:active { transform: scale(.98); }\n  .big.in { background: var(--in); }\n" +
    "  .big.out { background: var(--out); }\n  .big:disabled { opacity: .3; }\n  .result { margin-top: 16px; border-radius: 14px; padding: 14px 16px; }\n  .result .t { font-size: 20px; font-weight: 700; }\n  #rs { white-space: pre-line; } /* '· 아이폰: …' 같은 줄바꿈은 그대로 */\n  .gpsline { margin: 8px 4px 0; font-size: 14px; color: var(--muted); }\n  .gpsline b { color: var(--text); margin-right: 4px; }\n  .gpsline.ok { color: var(--in); }\n  .gpsline.bad { color: var(--bad); }\n  /* 위치 켜기 도우미: 막혔을 때 그 폰에 맞는 순서 */\n  .geohelp { margin-top: 10px; border: 2px solid var(--bad); border-radius: 14px; padding: 12px 14px; background: var(--bg); color: var(--text); font-size: 15px; }\n  .geohelp .gh-t { display: block; font-size: 17px; margin-bottom: 6px; color: var(--bad); }\n  .geohelp ol { margin: 0 0 10px; padding-left: 22px; }\n  .geohelp li { margin: 6px 0; line-height: 1.5; }\n  .geohelp .tile { display: inline-flex; align-items: center; gap: 4px; padding: 2px 10px; border-radius: 999px; background: #1a73e8; color: #fff; font-weight: 700; white-space: nowrap; }\n  .geohelp .sbtn { width: 100%; height: 48px; font-size: 16px; }\n  .geohelp .fine { margin: 8px 0 0; font-size: 13px; color: var(--muted); }\n  .result.ok { background: var(--in-bg); color: var(--in); }\n  .result.warn { background: var(--warn-bg); color: var(--warn); }\n  .result.bad { background: var(--bad-bg); color: var(--bad); }\n  .result.busy { background: var(--chip); color: var(--muted); }\n  /* 출근 전에 미리 알리기: [늦어요] · [오늘 못 나가요] (다 숨으면 자리를 안 차지해요) */\n  .aheadbtns { display: flex; gap: 10px; margin-top: 12px; }\n  .aheadbtns .sbtn { flex: 1; height: 40px; }\n  .aheadform { background: var(--chip); border-radius: 12px; padding: 12px; margin-top: 10px; }\n  .aheadform .fine { margin: 0 0 8px; }\n  .picks { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 6px; margin-bottom: 8px; }\n  .picks button { height: 42px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); color: var(--text); font: inherit; font-size: 15px; font-weight: 600; cursor: pointer; }\n  .picks button.on { background: var(--out); border-color: var(--out); color: #fff; }\n  .picks button:disabled { opacity: .35; cursor: default; }\n  .aheadform input[type=text] { width: 100%; height: 42px; border: 1px solid var(--line); border-radius: 10px; padding: 0 10px; font: inherit; font-size: 15px; background: var(--bg); color: var(--text); }\n  .aheadform .send { height: 46px; margin-top: 10px; }\n  .askswap { background: var(--out-bg); border-radius: 12px; padding: 12px; margin-top: 10px; font-size: 15px; }\n  .askswap .row2 { justify-content: flex-start; margin-top: 8px; }\n  #ahead .rmsg { margin-top: 10px; }\n  @media (prefers-color-scheme: dark) { .picks button.on { color: #0f1115; } }\n  .mine-btn { display: block; margin: 18px auto 0; }\n  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; }\n  .chip { background: var(--chip); border-radius: 999px; padding: 4px 10px; font-size: 13px; }\n  .chip.red { background: var(--bad-bg); color: var(--bad); }\n" +
    "  table { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }\n  th { text-align: left; color: var(--muted); font-weight: 500; font-size: 12px; padding: 6px 4px; border-bottom: 1px solid var(--line); }\n  td { padding: 8px 4px; border-bottom: 1px solid var(--line); }\n  td.late { color: var(--bad); }\n  th.num, td.num { text-align: right; white-space: nowrap; }\n  .scroll { overflow-x: auto; }\n  .abs + .abs { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line); }\n  .abs .two { justify-content: flex-start; gap: 8px; flex-wrap: wrap; }\n  .memo { font-size: 12px; color: var(--muted); }\n  .note { text-align: center; color: var(--muted); font-size: 14px; margin-top: 16px; }\n  .inapp { background: var(--warn-bg); color: var(--warn); border-radius: 14px; padding: 12px 14px; font-size: 14px; margin-bottom: 14px; }\n  .inapp .row2 { justify-content: flex-end; }\n  #reqCard { margin-top: 14px; }\n  h3 { font-size: 14px; color: var(--muted); font-weight: 600; margin: 20px 0 6px; }\n  .seg { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; background: var(--chip); border-radius: 12px; padding: 4px; }\n  .seg button { height: 40px; border: 0; background: none; border-radius: 9px; font: inherit; font-size: 14px; font-weight: 600; color: var(--muted); cursor: pointer; }\n  .seg button.on { background: var(--card); color: var(--text); box-shadow: 0 1px 3px rgba(0,0,0,.08); }\n  .hint { color: var(--muted); font-size: 13px; margin: 12px 0 0; }\n  .f { margin-top: 12px; }\n  .f > label { display: block; font-size: 13px; color: var(--muted); margin-bottom: 4px; }\n  .f input[type=text], .f input[type=date], .f input[type=time], .f select {\n    width: 100%; height: 46px; border: 1px solid var(--line); border-radius: 12px; background: var(--bg); color: var(--text);\n    font: inherit; font-size: 16px; padding: 0 12px; -webkit-appearance: none; appearance: none;\n  }\n  .radios { display: flex; flex-wrap: wrap; gap: 4px 16px; min-height: 40px; align-items: center; }\n  .radios label { display: flex; gap: 6px; align-items: center; font-size: 16px; }\n  #offMore { flex-basis: 100%; min-height: 0; }\n  .send { width: 100%; height: 50px; margin-top: 14px; border: 0; border-radius: 12px; background: var(--out); color: #fff; font: inherit; font-weight: 700; font-size: 16px; cursor: pointer; }\n  .send:disabled { opacity: .5; }\n  .rmsg { margin: 12px 0 0; padding: 10px 12px; border-radius: 10px; font-size: 14px; background: var(--in-bg); color: var(--in); }\n  .rmsg.bad { background: var(--bad-bg); color: var(--bad); }\n  .item { display: flex; align-items: center; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--line); font-size: 15px; }\n  .btncol { display: flex; flex-direction: column; gap: 6px; flex-shrink: 0; }\n  .btncol:empty { display: none; }\n  .item:last-child { border-bottom: 0; }\n  .item .what { flex: 1; min-width: 0; }\n  .item .sub { font-size: 12px; color: var(--muted); }\n  .sbtn { height: 36px; padding: 0 12px; border: 0; border-radius: 10px; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; white-space: nowrap; }\n  .sbtn.go { background: var(--out); color: #fff; }\n  .sbtn.ghost { background: var(--chip); color: var(--text); }\n" +
    "  .swapbox { background: var(--out-bg); border-radius: 14px; padding: 4px 14px; margin-bottom: 14px; }\n  .swapbox .t { font-size: 13px; font-weight: 700; color: var(--out); padding-top: 8px; }\n  .badge { font-size: 12px; font-weight: 700; padding: 2px 8px; border-radius: 999px; background: var(--chip); color: var(--muted); white-space: nowrap; }\n  .badge.wait { background: var(--warn-bg); color: var(--warn); }\n  .badge.ok { background: var(--in-bg); color: var(--in); }\n  .badge.no { background: var(--bad-bg); color: var(--bad); }\n  .two { display: flex; justify-content: center; gap: 20px; margin-top: 14px; }\n  .two .link { padding: 6px 0; }\n  .ymseg { display: inline-grid; grid-template-columns: repeat(3, auto); gap: 4px; background: var(--chip); border-radius: 10px; padding: 3px; flex: none; }\n  .ymseg button { height: 32px; padding: 0 12px; border: 0; background: none; border-radius: 8px; font: inherit; font-size: 14px; font-weight: 600; color: var(--muted); cursor: pointer; }\n  .ymseg button.on { background: var(--card); color: var(--text); box-shadow: 0 1px 3px rgba(0,0,0,.08); }\n  #schedCard, #tgCard { margin-top: 14px; }\n  .cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; margin-top: 12px; align-items: start; }\n  .cal .h { text-align: center; font-size: 12px; color: var(--muted); padding: 2px 0; }\n  .cal .h.sun { color: var(--bad); }\n  .cal .h.sat { color: var(--out); }\n  .cal .d { height: 58px; min-width: 0; overflow: hidden; border: 1px solid var(--line); border-radius: 10px; background: var(--card); color: var(--text); padding: 4px 1px 3px; font: inherit; display: flex; flex-direction: column; align-items: center; gap: 2px; cursor: pointer; }\n  .cal .d .n { font-size: 13px; font-weight: 700; line-height: 1.2; }\n  .cal .d.sun .n, .cal .d.hol .n { color: var(--bad); }\n  .cal .d.sat .n { color: var(--out); }\n  .cal .d .m { font-size: 10px; font-weight: 700; line-height: 1.5; border-radius: 5px; padding: 0 3px; max-width: 100%; overflow: hidden; white-space: nowrap; }\n  .cal .d .o { font-size: 10px; color: var(--muted); line-height: 1.2; }\n  .cal .d.full .o { color: var(--bad); font-weight: 700; }\n  .cal .d.now { border-color: var(--text); box-shadow: inset 0 0 0 1px var(--text); }\n  .cal .d.sel { background: var(--chip); }\n  .cal .d.block { opacity: .4; }\n  .cal .gap { height: 58px; }\n  .m.off { background: var(--out-bg); color: var(--out); }\n  .m.wish { background: var(--warn-bg); color: var(--warn); }\n  .m.wishm { background: #dcfce7; color: #166534; }\n  .m.wishe { background: #ffedd5; color: #9a3412; }\n  .ekinds { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 6px; }\n  .ekinds button { height: 36px; padding: 0 12px; border: 1px solid var(--line); border-radius: 18px; background: var(--card); color: var(--text); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }\n  .ekinds button.on { background: #9a3412; border-color: #9a3412; color: #fff; }\n  .wishwhy { width: 100%; height: 40px; border-radius: 10px; border: 1px solid var(--line); padding: 0 10px; font: inherit; font-size: 15px; background: var(--bg); color: var(--text); }\n  .cal .d.pend { outline: 2px dashed var(--accent, #2563eb); outline-offset: -3px; }\n  .wishmode { display: inline-grid; grid-template-columns: 1fr 1fr 1fr; gap: 4px; background: var(--chip); border-radius: 10px; padding: 3px; margin: 8px 0 2px; width: 100%; }\n  .wishmode button { height: 38px; border: 0; background: none; border-radius: 8px; font: inherit; font-size: 15px; font-weight: 700; color: var(--muted); cursor: pointer; }\n  .wishmode button.on { background: var(--card); color: var(--text); box-shadow: 0 1px 3px rgba(0,0,0,.08); }\n  .wishsave { position: sticky; bottom: 8px; z-index: 5; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 10px 0 0; padding: 10px 12px; border-radius: 12px; background: var(--card); border: 2px solid var(--accent, #2563eb); box-shadow: 0 4px 14px rgba(0,0,0,.12); }\n" +
    "  .wishsave span { flex: 1 1 100%; font-size: 14px; font-weight: 600; }\n  .wishsave .sbtn { flex: 1 1 0; }\n  .m.late, .m.absent { background: var(--bad-bg); color: var(--bad); }\n  .m.swap { background: var(--in-bg); color: var(--in); }\n  .dayinfo { font-size: 14px; margin-top: 10px; background: var(--chip); border-radius: 10px; padding: 8px 10px; }\n  .dayinfo .red { color: var(--bad); }\n  .hint.red { color: var(--bad); }\n  .legend { font-size: 12px; color: var(--muted); margin: 8px 0 0; }\n  a.send { display: flex; align-items: center; justify-content: center; text-decoration: none; }\n  .f input[type=tel], .f input[type=password] {\n    width: 100%; height: 46px; border: 1px solid var(--line); border-radius: 12px; background: var(--bg); color: var(--text);\n    font: inherit; font-size: 16px; padding: 0 12px; -webkit-appearance: none; appearance: none;\n  }\n  .rrn { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: 6px; align-items: center; }\n  .fine { font-size: 12px; color: var(--muted); margin: 4px 0 0; }\n  .ferr { font-size: 13px; color: var(--bad); margin: 4px 0 0; }\n  .f input.bad, .f select.bad { border-color: var(--bad); }\n  .rrnrow { display: flex; gap: 8px; align-items: center; }\n  .rrnrow .rrn { flex: 1; }\n  .ph2 { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr) 44px; gap: 6px; align-items: center; }\n  .ph2 .xdel { height: 46px; border: 0; border-radius: 12px; background: var(--chip); color: var(--text); font: inherit; font-size: 18px; cursor: pointer; }\n  #jPhoneAdd { display: block; padding: 8px 0 0; font-size: 14px; }\n  .joinlink { display: block; margin: 16px auto 0; font-size: 15px; }\n  .pickmode { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; background: var(--chip); border-radius: 12px; padding: 4px; margin-bottom: 14px; }\n  .pickmode button { height: 48px; border: 0; background: none; border-radius: 9px; font: inherit; font-size: 16px; font-weight: 700; color: var(--muted); cursor: pointer; }\n  .pickmode button.on { background: var(--card); color: var(--text); box-shadow: 0 1px 3px rgba(0,0,0,.08); }\n  #joinCard, #waitCard { margin-top: 0; }\n  .two + .two { margin-top: 2px; }\n  [hidden] { display: none !important; }\n  /* 다크 모드: 밝은 초록·파랑 버튼 위 흰 글씨는 잘 안 보여요(대비 2:1쯤) → 어두운 글씨로 */\n  @media (prefers-color-scheme: dark) {\n    .big, .send, .sbtn.go { color: #0f1115; }\n  }\n</style>\n</head>\n<body>\n<main class=\"wrap\">\n  <header>\n    <div class=\"store\" id=\"store\">출퇴근</div>\n    <div class=\"clock\" id=\"clock\">--:--:--</div>\n" +
    "    <div class=\"date\" id=\"date\">&nbsp;</div>\n  </header>\n\n  <!-- 이 앱은 카카오톡에서 링크를 눌러 여는 게 기본이에요. 다른 브라우저로 열면 '새 폰'으로 보여서 경고해요(paintInapp) -->\n  <div class=\"inapp\" id=\"inapp\" hidden>\n    <span id=\"inappText\"></span>\n    <div class=\"row2\" style=\"margin-top:8px\"><button class=\"sbtn ghost\" id=\"inappOk\" type=\"button\">알겠어요</button></div>\n  </div>\n\n  <!-- 직원 코드: [설정] 직원코드를 정해 두면 링크만 알아서는 이름 목록이 안 보여요(등록된 폰은 바로 내 화면) -->\n  <section class=\"card\" id=\"lockCard\" hidden>\n    <h2>직원 코드를 넣어주세요</h2>\n    <p class=\"hint\" style=\"margin-top:0\">점장님·사장님께 받은 숫자예요. 이 폰에서 한 번만 넣으면 돼요.</p>\n    <form id=\"lockForm\" autocomplete=\"off\"><div class=\"row2\"><input type=\"tel\" id=\"scode\" inputmode=\"numeric\" pattern=\"[0-9]*\" maxlength=\"6\" placeholder=\"숫자 4자리\" aria-label=\"직원 코드\" style=\"flex:1;min-width:0;height:48px;border-radius:12px;border:1px solid var(--line);padding:0 12px;font:inherit;font-size:18px;background:var(--bg);color:var(--text)\"><button class=\"sbtn go\" id=\"scodeGo\" type=\"submit\" style=\"height:48px;padding:0 18px;font-size:16px\">들어가기</button></div></form>\n    <p class=\"rmsg\" id=\"lockMsg\" hidden></p>\n    <button class=\"link joinlink\" id=\"lockJoin\" type=\"button\">새로 입사했어요 → <b>입사 등록</b></button>\n    <p class=\"fine\" style=\"margin:14px 0 0\">맨 위 회색 글(“Google Apps Script 사용자가 만든 앱” 같은 말)은 구글이 모든 앱에 붙이는 안내예요. 신경 쓰지 않아도 돼요.</p>\n  </section>\n\n  <section class=\"card\" id=\"pick\" hidden>\n    <!-- 처음: 기존 직원(명단에서 이름 고르기)인지 새로 입사했는지 먼저 골라요 -->\n    <div class=\"pickmode\" id=\"pickMode\"><button type=\"button\" data-pm=\"old\" class=\"on\">기존 직원이에요</button><button type=\"button\" data-pm=\"new\">새로 입사했어요</button></div>\n    <h2>본인 이름을 눌러주세요</h2>\n    <div id=\"names\"></div>\n    <button class=\"link joinlink\" id=\"joinBtn\" type=\"button\">명단에 내 이름이 없어요 → <b>등록하기</b></button>\n    <p class=\"fine\" style=\"margin:14px 0 0\">맨 위 회색 글(“Google Apps Script 사용자가 만든 앱” 같은 말)은 구글이 모든 앱에 붙이는 안내예요. 신경 쓰지 않아도 돼요.</p>\n  </section>\n\n  <!-- 입사 등록(처음 온 직원) · 내 인사 정보(이미 일하는 직원) -->\n  <section class=\"card\" id=\"joinCard\" hidden>\n    <h2 id=\"jTitle\">입사 등록</h2>\n    <p class=\"hint\" id=\"jHint\" style=\"margin-top:0\"></p>\n    <div class=\"notice\" id=\"jInapp\" hidden><b>카카오톡에서 받은 링크로 열어서 등록해 주세요.</b> 이 앱은 카톡 안에서 쓰는 게 기본이에요.\n      여기(다른 브라우저)서 등록하면 카톡에서 열 때 \"새 폰\"으로 보여서 사장님 승인을 다시 받아야 해요.</div>\n    <p class=\"notice\" id=\"jDraft\" hidden></p>\n    <form id=\"joinForm\" autocomplete=\"off\" novalidate>\n      <div class=\"f\" id=\"wjCode\" hidden><label for=\"jCode\">입사 코드 <span class=\"fine\">(점장님·사장님이 알려준 숫자)</span></label><input type=\"tel\" id=\"jCode\" inputmode=\"numeric\" pattern=\"[0-9]*\" maxlength=\"6\" autocomplete=\"off\"></div>\n      <div class=\"f\" id=\"wjKind\"><label>구분</label>\n        <div class=\"radios\"><label><input type=\"radio\" name=\"jkind\" value=\"new\" checked> 신규 입사</label>\n          <label><input type=\"radio\" name=\"jkind\" value=\"old\"> 기존 직원 <span class=\"fine\">(예전부터 일했는데 명단에 없어요)</span></label></div></div>\n" +
    "      <div class=\"f\" id=\"wjName\"><label for=\"jName\">이름</label><input type=\"text\" id=\"jName\" maxlength=\"20\"></div>\n      <div class=\"f\"><label for=\"jRrn1\">주민등록번호</label>\n        <div class=\"rrnrow\"><div class=\"rrn\"><input type=\"text\" id=\"jRrn1\" inputmode=\"numeric\" pattern=\"[0-9]*\" maxlength=\"6\" placeholder=\"앞 6자리\" aria-label=\"주민등록번호 앞 6자리\"><span>-</span><input type=\"password\" id=\"jRrn2\" inputmode=\"numeric\" pattern=\"[0-9]*\" maxlength=\"7\" placeholder=\"뒤 7자리\" aria-label=\"주민등록번호 뒤 7자리\"></div>\n          <button class=\"link small\" id=\"jRrnShow\" type=\"button\">보기</button></div>\n        <p class=\"fine\" id=\"jRrnNote\">암호로 바꿔 보관하고, 시트에는 앞자리만 보여요. 전체 번호는 사장님만 봐요.</p></div>\n      <div class=\"f\"><label for=\"jPhone\">휴대폰</label><input type=\"tel\" id=\"jPhone\" maxlength=\"16\" placeholder=\"010-0000-0000\"></div>\n      <div id=\"jPhones\"></div>\n      <button class=\"link\" id=\"jPhoneAdd\" type=\"button\">+ 휴대폰이 더 있어요 (번호 추가)</button>\n      <div class=\"f\"><label for=\"jAddr\">주소</label><input type=\"text\" id=\"jAddr\" maxlength=\"120\"></div>\n      <label class=\"check\" id=\"wjCash\" style=\"margin-top:12px\"><input type=\"checkbox\" id=\"jCash\"> 계좌가 없어요 — 급여를 <b>현금</b>으로 받아요</label>\n      <div class=\"f\" id=\"wjCashUntil\" hidden><label for=\"jCashUntil\">언제까지 현금으로 받나요 <span class=\"fine\">(계좌를 만들어 알려줄 날)</span></label><input type=\"date\" id=\"jCashUntil\"></div>\n      <div class=\"f\"><label for=\"jBank\">급여 받을 은행</label><input type=\"text\" id=\"jBank\" maxlength=\"20\" list=\"bankList\" placeholder=\"예: 국민\"></div>\n      <div class=\"f\"><label for=\"jAccount\">계좌번호</label><input type=\"text\" id=\"jAccount\" inputmode=\"numeric\" maxlength=\"30\"></div>\n      <div class=\"f\"><label for=\"jHolder\">예금주 (본인이면 비워두세요)</label><input type=\"text\" id=\"jHolder\" maxlength=\"20\"></div>\n      <div class=\"f\"><label for=\"jEmergency\">비상연락처 <span class=\"fine\">(가족 등 급할 때 연락할 사람)</span></label><input type=\"text\" id=\"jEmergency\" maxlength=\"60\" placeholder=\"010-0000-0000 어머니\"></div>\n      <div class=\"f\" id=\"wjStore\"><label for=\"jStore\">근무 지점</label><select id=\"jStore\"></select></div>\n      <div class=\"f\" id=\"wjStart\"><label for=\"jStart\">입사일 <span class=\"fine\" id=\"jStartNote\">(처음 출근한 날)</span></label><input type=\"date\" id=\"jStart\"></div>\n      <div id=\"wjPin\">\n        <div class=\"f\"><label for=\"jPin\">앞으로 출근 찍을 때 쓸 비밀번호 (숫자 4자리)</label><input type=\"password\" id=\"jPin\" inputmode=\"numeric\" pattern=\"[0-9]*\" maxlength=\"6\"></div>\n        <div class=\"f\"><label for=\"jPin2\">비밀번호 한 번 더</label><input type=\"password\" id=\"jPin2\" inputmode=\"numeric\" pattern=\"[0-9]*\" maxlength=\"6\"></div>\n      </div>\n      <label class=\"agree\"><input type=\"checkbox\" id=\"jAgree\">\n        <span><b>개인정보 수집·이용 동의(필수)</b> 근로계약, 급여 지급, 4대보험·세금 신고, 인사 관리를 위해 위 정보(이름, 주민등록번호, 휴대폰, 주소, 계좌, 비상연락처)를 회사 시트에 보관해요.\n          주민등록번호는 법(소득세법·4대보험법)에 따라 꼭 필요해서 암호로 바꿔 보관해요. 급여·4대보험 신고를 위해 세무사·노무사에게 맡길 수 있어요. 퇴사 후에는 법에서 정한 기간(근로자 명부 3년, 세금 자료 5년) 동안만 보관하고 지워요.\n          동의하지 않을 수 있지만, 그러면 이 앱으로는 등록할 수 없으니 사장님께 직접 말씀해 주세요.</span></label>\n      <label class=\"agree\" id=\"jAgreeJoin\"><input type=\"checkbox\" id=\"jAgreeLoc\">\n        <span><b>출퇴근 확인 동의(따로)</b> 출근·퇴근을 누를 때만 휴대폰 위치(GPS)로 매장까지 거리를 계산하고, 찍은 시간·매장까지 거리·폰 종류·잘못 찍은 시도(비밀번호 틀림, 매장 밖)를 기록해요. 위치 좌표는 저장하지 않고, 퇴사 후 3년까지 보관해요.\n          지금 체크하지 않으면 첫 출근 때 다시 물어봐요. 끝내 동의하지 않으면 점장님·사장님이 대신 찍어 줘요.</span></label>\n      <button class=\"send\" id=\"jSend\" type=\"submit\">등록하기</button>\n    </form>\n    <p class=\"rmsg\" id=\"joinMsg\" hidden></p>\n    <button class=\"link\" id=\"joinBack\" type=\"button\" style=\"margin-top:8px\">← 돌아가기</button>\n  </section>\n  <datalist id=\"bankList\"><option>국민</option><option>신한</option><option>우리</option><option>하나</option><option>농협</option><option>기업</option><option>카카오뱅크</option><option>토스뱅크</option><option>케이뱅크</option><option>새마을금고</option><option>우체국</option><option>신협</option><option>수협</option><option>SC제일</option><option>부산</option><option>대구</option><option>경남</option><option>광주</option><option>전북</option></datalist>\n\n  <section class=\"card\" id=\"waitCard\" hidden>\n    <h2>사장님 승인을 기다려요</h2>\n    <p id=\"waitText\" style=\"margin:0\"></p>\n    <button class=\"send\" id=\"waitCheck\" type=\"button\">승인됐는지 확인</button>\n    <div class=\"two\"><button class=\"link\" id=\"waitEdit\" type=\"button\">입력한 정보 고쳐서 다시 보내기</button></div>\n" +
    "    <div class=\"two\"><button class=\"link\" id=\"waitBack\" type=\"button\">처음 화면</button></div>\n  </section>\n\n  <section class=\"card\" id=\"me\" hidden>\n    <div class=\"row\">\n      <div class=\"who\" id=\"who\"></div>\n      <button class=\"link\" id=\"change\">다른 사람</button>\n    </div>\n    <div class=\"today\" id=\"today\">&nbsp;</div>\n\n    <div id=\"pinBox\">\n      <p class=\"pinhint\" id=\"pinHint\" hidden>처음이에요! 앞으로 쓸 <b>비밀번호 4자리</b>를 정해서 넣고 출근을 누르세요. 다음부터는 이 번호로 찍어요.</p>\n      <label class=\"pin\" for=\"pin\" id=\"pinLabel\">비밀번호</label>\n      <input class=\"pin\" id=\"pin\" type=\"password\" inputmode=\"numeric\" pattern=\"[0-9]*\" maxlength=\"8\" autocomplete=\"off\">\n      <div class=\"row2\">\n        <label class=\"check\"><input type=\"checkbox\" id=\"remember\" checked> 이 폰에서 비밀번호 기억하기</label>\n        <button class=\"link small\" id=\"pinChangeBtn\" type=\"button\" hidden>비밀번호 바꾸기</button>\n      </div>\n      <form class=\"pinchange\" id=\"pinChange\" hidden>\n        <label class=\"pin\" for=\"newPin\">새 비밀번호 (숫자 4~6자리)</label>\n        <input class=\"pin\" id=\"newPin\" type=\"password\" inputmode=\"numeric\" pattern=\"[0-9]*\" maxlength=\"6\" autocomplete=\"off\">\n        <label class=\"pin\" for=\"newPin2\" style=\"margin-top:8px\">한 번 더</label>\n        <input class=\"pin\" id=\"newPin2\" type=\"password\" inputmode=\"numeric\" pattern=\"[0-9]*\" maxlength=\"6\" autocomplete=\"off\">\n        <button class=\"send\" type=\"submit\" id=\"pinChangeSend\">바꾸기</button>\n        <p class=\"rmsg\" id=\"pinChangeMsg\" hidden></p>\n      </form>\n      <label class=\"agree\" id=\"agreeBox\" hidden><input type=\"checkbox\" id=\"agree\">\n        <span><b>처음 한 번 동의가 필요해요.</b> 출근·퇴근을 누를 때만 휴대폰 위치(GPS)로 매장까지 거리를 계산하고, <b>찍은 시간, 매장까지 거리, 폰 종류·이 폰의 등록 번호, 잘못 찍은 시도</b>(비밀번호 틀림, 매장 밖)를 회사 시트에 기록하는 데 동의해요.\n          위치 좌표는 저장하지 않고, 기록은 퇴사 후 3년까지 보관해요. 동의하지 않아도 돼요. 그때는 점장님·사장님이 대신 찍어 줘요.</span></label>\n    </div>\n\n    <!-- 인사 정보를 다 넣기 전에는 출근 버튼 대신 이 안내가 보여요([설정] 인사정보필수) -->\n    <div class=\"gate\" id=\"hrGate\" hidden><p id=\"hrGateText\"></p><button class=\"send\" id=\"hrGateGo\" type=\"button\"></button></div>\n\n    <div class=\"btns\">\n      <button class=\"big in\" id=\"btnIn\">출근</button>\n      <button class=\"big out\" id=\"btnOut\">퇴근</button>\n    </div>\n\n    <!-- 출근 전에 미리 알리기: 근무하는 날, 출근을 찍기 전에만 보여요(renderAhead) -->\n" +
    "    <div id=\"ahead\">\n      <div class=\"aheadbtns\" id=\"ahBtns\" hidden>\n        <button class=\"sbtn ghost\" id=\"ahLate\" type=\"button\">늦어요</button>\n        <button class=\"sbtn ghost\" id=\"ahOff\" type=\"button\">오늘 못 나가요</button>\n      </div>\n      <p class=\"rmsg\" id=\"ahLateNote\" hidden></p>\n      <form class=\"aheadform\" id=\"ahLateForm\" hidden>\n        <p class=\"fine\" id=\"ahLateHint\"></p>\n        <div class=\"picks\" id=\"ahMins\"><button type=\"button\" data-min=\"10\">10분</button><button type=\"button\" data-min=\"20\">20분</button><button type=\"button\" data-min=\"30\">30분</button><button type=\"button\" data-min=\"60\">1시간</button></div>\n        <input type=\"text\" id=\"ahLateWhy\" maxlength=\"40\" placeholder=\"이유 (안 적어도 돼요) 예: 지하철 지연\" aria-label=\"늦는 이유\">\n        <button class=\"send\" id=\"ahLateGo\" type=\"submit\">점장님·사장님께 알리기</button>\n      </form>\n      <form class=\"aheadform\" id=\"ahOffForm\" hidden>\n        <p class=\"fine\" id=\"ahOffHint\"></p>\n        <div class=\"picks\" id=\"ahKinds\"><button type=\"button\" data-off=\"병가\">병가</button><button type=\"button\" data-off=\"월차\">월차</button><button type=\"button\" data-off=\"무급\">무급</button><button type=\"button\" data-off=\"기타\">기타</button></div>\n        <input type=\"text\" id=\"ahOffWhy\" maxlength=\"100\" placeholder=\"이유 (안 적어도 돼요) 예: 몸살\" aria-label=\"쉬는 이유\">\n        <button class=\"send\" id=\"ahOffGo\" type=\"submit\">오늘 쉰다고 보내기</button>\n      </form>\n      <p class=\"rmsg\" id=\"ahMsg\" hidden></p>\n      <div class=\"askswap\" id=\"ahSwap\" hidden><b>대타도 구할까요?</b> [네]를 누르면 오늘 날짜로 [대타 구하기]가 열려요.\n        <div class=\"row2\"><button class=\"sbtn go\" id=\"ahSwapYes\" type=\"button\">네, 구할게요</button><button class=\"sbtn ghost\" id=\"ahSwapNo\" type=\"button\">아니요</button></div></div>\n    </div>\n\n    <div class=\"result\" id=\"result\" hidden><div class=\"t\" id=\"rt\"></div><div id=\"rs\"></div></div>\n    <p class=\"gpsline\" id=\"gpsLine\" hidden role=\"status\"><b>위치</b><span id=\"gpsText\"></span></p><!-- 측정 횟수·오차, 찍히면 '가산까지 35m' -->\n    <div class=\"notice\" id=\"iosTip\" hidden><b>아이폰 안내</b> 아이폰이 이 앱에 저장해 둔 정보를 지워서, 폰 번호를 새로 맞췄어요(승인 없이 됐어요).\n      다음에 직원 코드·비밀번호를 또 묻지 않게 <b>내 전용 주소</b>를 카톡 '나와의 채팅'에 보내 두고, 앞으로 그 링크로 여세요.\n      <div class=\"row2\" style=\"margin-top:8px\"><button class=\"sbtn go\" type=\"button\" id=\"iosTipGo\">내 전용 주소 받기</button><button class=\"sbtn ghost\" type=\"button\" id=\"iosTipNo\">다음에</button></div></div>\n    <div class=\"geohelp\" id=\"geoHelp\" hidden role=\"alert\"></div><!-- 위치가 안 잡혀서 막혔을 때: 켜는 순서 + [다시 출근 누르기] -->\n    <div class=\"notice\" id=\"lateBox\" hidden><span id=\"lateIntro\">늦은 이유를 남길 수 있어요(사장님이 봐요).</span><span id=\"lateDone\" hidden></span>\n      <div class=\"row2\" id=\"lateRow\" style=\"margin-top:8px\"><input type=\"text\" id=\"lateText\" maxlength=\"60\" placeholder=\"예: 지하철 지연\" style=\"flex:1;min-width:0;height:40px;border-radius:10px;border:1px solid var(--line);padding:0 10px;font:inherit;font-size:15px;background:var(--bg);color:var(--text)\"><button class=\"sbtn go\" type=\"button\" id=\"lateSend\">남기기</button></div></div>\n\n    <!-- 할 일 띠: 출근·퇴근 버튼 아래에 둬요(띠가 여러 개 떠도 출근 버튼이 첫 화면에 보이게) -->\n    <div class=\"todo\">\n    <div class=\"notice\" id=\"missOut\" hidden></div>\n    <div class=\"notice\" id=\"absBar\" hidden></div>\n    <div class=\"notice ntc\" id=\"noticeBar\" hidden></div>\n    <div class=\"notice\" id=\"testNote\" hidden><b>테스트 직원이에요.</b> 어디서든 찍히고 폰 등록·위치 확인을 안 해요. 월별·정산에서 빠지고, 사장님이 [테스트 지우기]로 기록을 지울 수 있어요.</div>\n    <div class=\"notice\" id=\"wishBar\" hidden></div>\n    <div class=\"notice\" id=\"hrBar\" hidden><b>인사 정보를 넣어 주세요.</b> <span id=\"hrBarText\">급여·4대보험에 필요한 주민등록번호·연락처·계좌예요.</span>\n" +
    "      <button class=\"sbtn ghost\" id=\"hrGo\" type=\"button\">입력하기</button></div>\n    <div class=\"notice\" id=\"weakPin\" hidden>비밀번호가 <b>1234처럼 쉽거나 다른 직원과 같아요.</b> 남이 대신 찍을 수 있으니 바꿔주세요.\n      <button class=\"sbtn ghost\" id=\"weakGo\" type=\"button\">비밀번호 바꾸기</button></div>\n    </div>\n\n    <div class=\"two\">\n      <button class=\"link\" id=\"mineBtn\">이번 달 내 기록</button>\n      <button class=\"link\" id=\"schedBtn\">근무표 · 휴무</button>\n    </div>\n    <div class=\"two\"><button class=\"link\" id=\"myInfoBtn\">내 인사 정보</button><button class=\"link\" id=\"myLinkBtn\" type=\"button\">내 전용 주소</button></div>\n    <div class=\"notice\" id=\"myLinkBox\" hidden></div>\n    <div id=\"mine\" hidden></div>\n  </section>\n\n  <section class=\"card\" id=\"schedCard\" hidden>\n    <div class=\"row\">\n      <h2 style=\"margin:0\">근무표<span class=\"storetag\" id=\"schedStore\"></span></h2>\n      <div class=\"ymseg\" id=\"ymSeg\"><button data-off=\"-1\">지난달</button><button data-off=\"0\" class=\"on\">이번 달</button><button data-off=\"1\">다음 달</button></div>\n    </div>\n    <div class=\"chips\" id=\"schedSum\"></div>\n    <p class=\"hint\" id=\"fullLine\" hidden style=\"margin:0 0 8px\"></p>\n    <div class=\"notice\" id=\"wishInfo\" hidden></div>\n    <div class=\"cal\" id=\"cal\"></div>\n    <div class=\"wishsave\" id=\"wishSave\" hidden>\n      <span id=\"wishSaveText\"></span>\n      <button class=\"sbtn go\" type=\"button\" id=\"wishSaveGo\">저장</button>\n      <button class=\"sbtn ghost\" type=\"button\" id=\"wishUndo\">되돌리기</button>\n    </div>\n    <div class=\"dayinfo\" id=\"dayInfo\" hidden></div>\n    <p class=\"rmsg\" id=\"schedMsg\" hidden></p>\n    <p class=\"legend\">날짜 아래 숫자 = 그날 쉬는 동료 수 · <b>휴무?</b>·<b>월차?</b>·<b>병가?</b> 등 = 고른 날(사장님 확정 전) · 날짜를 누르면 누가 쉬는지 보여요</p>\n    <button class=\"link\" id=\"leaveBtn\" type=\"button\" style=\"margin-top:6px\">내 월차 내역 보기</button>\n    <div id=\"leaveBox\" hidden></div>\n  </section>\n\n  <section class=\"card\" id=\"reqCard\" hidden>\n    <h2>요청 · 대타</h2>\n    <div id=\"swaps\"></div>\n    <div class=\"seg\" id=\"kinds\">\n      <button data-kind=\"fix\">기록 정정</button>\n" +
    "      <button data-kind=\"off\">휴무 신청</button>\n      <button data-kind=\"move\">휴무 바꾸기</button>\n      <button data-kind=\"swap\">대타 구하기</button>\n      <button data-kind=\"out\">외근·교육</button>\n      <button data-kind=\"early\">조퇴·외출</button>\n      <button data-kind=\"quit\">퇴사 신청</button>\n    </div>\n    <form id=\"reqForm\" hidden>\n      <p class=\"hint\" id=\"fHint\"></p>\n      <div class=\"f\" id=\"wDateFix\"><label for=\"fDateFix\">날짜</label><select id=\"fDateFix\"></select></div>\n      <div class=\"f\" id=\"wDateFrom\" hidden><label for=\"fDateFrom\">출근할 날 <span class=\"fine\">(원래 쉬는 날)</span></label><input type=\"date\" id=\"fDateFrom\"></div>\n      <div class=\"f\" id=\"wDate\"><label for=\"fDate\" id=\"fDateLabel\">날짜</label><input type=\"date\" id=\"fDate\"></div>\n      <div class=\"f\" id=\"wDateTo\" hidden><label for=\"fDateTo\">며칠 동안 쉬면 마지막 날 <span class=\"fine\">(하루만이면 비워두세요)</span></label><input type=\"date\" id=\"fDateTo\"></div>\n      <div class=\"f\" id=\"wOff\">\n        <label>무엇으로</label>\n        <div class=\"radios\">\n          <label><input type=\"radio\" name=\"foff\" value=\"휴무\" checked> 휴무</label>\n          <label><input type=\"radio\" name=\"foff\" value=\"월차\"> 월차</label>\n          <label><input type=\"radio\" name=\"foff\" value=\"반차\"> 반차</label>\n          <label><input type=\"radio\" name=\"foff\" value=\"대체\"> 대체휴무</label>\n          <label><input type=\"radio\" name=\"foff\" value=\"무급\"> 무급</label>\n          <button class=\"link small\" type=\"button\" id=\"offMoreBtn\">다른 휴가 ▾</button>\n          <span class=\"radios\" id=\"offMore\" hidden>\n            <label><input type=\"radio\" name=\"foff\" value=\"휴가\"> 휴가</label>\n            <label><input type=\"radio\" name=\"foff\" value=\"병가\"> 병가</label>\n            <label><input type=\"radio\" name=\"foff\" value=\"경조\"> 경조</label>\n            <label><input type=\"radio\" name=\"foff\" value=\"예비군\"> 예비군</label>\n            <label><input type=\"radio\" name=\"foff\" value=\"기타\"> 기타(직접 적기)</label>\n          </span>\n        </div>\n        <p class=\"fine\" id=\"offDesc\"></p>\n        <p class=\"fine\" id=\"offLeft\" hidden></p>\n      </div>\n      <div class=\"f\" id=\"wEvent\" hidden><label for=\"fEvent\">어떤 경조사</label><select id=\"fEvent\"></select><p class=\"fine\" id=\"eventHint\"></p></div>\n      <div class=\"f\" id=\"wType\">\n        <label>무엇을</label>\n        <div class=\"radios\">\n          <label><input type=\"radio\" name=\"ftype\" value=\"in\"> 출근</label>\n          <label><input type=\"radio\" name=\"ftype\" value=\"out\" checked> 퇴근</label>\n        </div>\n" +
    "      </div>\n      <div class=\"f\" id=\"wEarly\" hidden>\n        <label>무엇을</label>\n        <div class=\"radios\">\n          <label><input type=\"radio\" name=\"fearly\" value=\"조퇴\" checked> 조퇴 (일찍 퇴근)</label>\n          <label><input type=\"radio\" name=\"fearly\" value=\"외출\"> 외출 (나갔다 와요)</label>\n        </div>\n      </div>\n      <div class=\"f\" id=\"wTime\"><label for=\"fTime\" id=\"fTimeLabel\">실제 시간</label><input type=\"time\" id=\"fTime\"></div>\n      <div class=\"f\" id=\"wTime2\" hidden><label for=\"fTime2\">돌아올 시각</label><input type=\"time\" id=\"fTime2\"></div>\n      <div class=\"f\"><label for=\"fReason\" id=\"fReasonLabel\">사유</label><input type=\"text\" id=\"fReason\" maxlength=\"100\"></div>\n      <div class=\"f\" id=\"wProof\" hidden><label for=\"fProof\">증빙 사진 <span class=\"fine\">(선택 · 진단서·통지서·청첩장 등, 사장님만 봐요)</span></label><input type=\"file\" id=\"fProof\" accept=\"image/*\"></div>\n      <div class=\"f\" id=\"wTo\" hidden>\n        <label>누구에게 보낼까요</label>\n        <div class=\"radios\">\n          <label><input type=\"radio\" name=\"fto\" value=\"mgr\" checked> <span id=\"toMgr\">점장에게</span></label>\n          <label><input type=\"radio\" name=\"fto\" value=\"admin\"> 관리자에게 바로</label>\n        </div>\n      </div>\n      <button class=\"send\" id=\"fSend\" type=\"submit\">요청 보내기</button>\n    </form>\n    <p class=\"rmsg\" id=\"reqMsg\" hidden></p>\n    <h3>내 요청</h3>\n    <div id=\"myReqs\"><p class=\"hint\">불러오는 중…</p></div>\n    <input type=\"file\" id=\"proofFile\" accept=\"image/*\" hidden>\n  </section>\n\n  <section class=\"card\" id=\"tgCard\" hidden>\n    <div class=\"row\"><h2 style=\"margin:0\">텔레그램 알림</h2><span class=\"badge\" id=\"tgState\"></span></div>\n    <p class=\"hint\" id=\"tgHint\"></p>\n    <button class=\"send\" id=\"tgStart\" type=\"button\">텔레그램 알림 켜기</button>\n    <div id=\"tgStep\" hidden>\n      <a class=\"send\" id=\"tgOpen\" href=\"#\" target=\"_blank\" rel=\"noopener\">① 텔레그램 열고 [시작] 누르기</a>\n      <button class=\"send\" id=\"tgCheck\" type=\"button\" style=\"background:var(--in)\">② 돌아와서 연결 확인</button>\n    </div>\n    <p class=\"fine\" id=\"tgPre\" hidden></p>\n    <div class=\"row2\" style=\"margin-top:12px;justify-content:flex-start\"><button class=\"sbtn ghost\" id=\"tgTest\" type=\"button\" hidden>시험 알림 받기</button><button class=\"sbtn ghost\" id=\"tgOff\" type=\"button\" hidden>알림 끄기</button></div>\n    <p class=\"rmsg\" id=\"tgMsg\" hidden></p>\n  </section>\n\n" +
    "  <p class=\"note\" id=\"note\" hidden></p>\n</main>\n\n<script>\n  var $ = function (id) { return document.getElementById(id); };\n  var mem = {\n    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },\n    set: function (k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} },\n  };\n  var S = { info: null, me: null, today: null, busy: false, loadedAt: 0, triedAt: 0, pinFromMem: false };\n\n  function call(fn) {\n    var args = Array.prototype.slice.call(arguments, 1);\n    return new Promise(function (ok, no) {\n      var r = google.script.run.withSuccessHandler(ok).withFailureHandler(function (e) {\n        // 구글(V8)은 서버 오류 글 앞에 'Error: '·'Exception: '를 붙여서 보내요. 화면에는 우리 안내만 보이게 떼요\n        // (안 떼면 '인사 정보를 먼저…'처럼 글 첫머리로 알아보는 안내가 안 열려요)\n        no(new Error(String((e && e.message) || e || '').replace(/^(?:Error|Exception):\\s*/, '')));\n      });\n      r[fn].apply(r, args);\n    });\n  }\n  function esc(s) {\n    return String(s == null ? '' : s).replace(/[&<>\"']/g, function (c) {\n      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', \"'\": '&#39;' }[c];\n    });\n  }\n  /* 이 폰의 고유 번호: 처음 열 때 한 번 만들어서 폰에 저장해요. 저장이 안 되는 브라우저면 ''. */\n  function deviceId() {\n    var id = mem.get('att:device');\n    if (id && /^[0-9a-f]{16}$/.test(id)) return id;\n    // 저장된 폰 번호가 없는데(아이폰이 저장 정보를 지웠거나 처음) '내 전용 주소'로 열었으면 주소에 든 번호를 써요\n    if (typeof LINK !== 'undefined' && /^[0-9a-f]{16}$/.test(LINK.d || '')) { mem.set('att:device', LINK.d); return LINK.d; }\n    try {\n      var a = new Uint8Array(8);\n      crypto.getRandomValues(a);\n      id = Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');\n    } catch (e) { return ''; }\n    mem.set('att:device', id);\n    return mem.get('att:device') === id ? id : '';\n" +
    "  }\n  function deviceLabel() {\n    var ua = navigator.userAgent;\n    var os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' :\n      /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : '기타';\n    var br = /KAKAOTALK/i.test(ua) ? '카톡' : /NAVER/.test(ua) ? '네이버앱' : /SamsungBrowser/.test(ua) ? '삼성인터넷' :\n      /CriOS|Chrome/.test(ua) ? '크롬' : /Safari/.test(ua) ? '사파리' : '브라우저';\n    var standalone = navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);\n    return os + ' ' + br + (standalone ? '(홈화면)' : '');\n  }\n  /* 이 앱은 카카오톡 대화방에서 링크를 눌러 여는 게 기본이에요(폰은 브라우저마다 따로 기억돼서, 다른 브라우저로 열면 '새 폰'으로 보여요).\n     카톡 안: '다른 브라우저로 열기'를 누르지 말라고 한 번 알려요([알겠어요]를 누르면 다시 안 떠요).\n     카톡 밖(사파리·크롬·네이버앱 등) 폰: 이 브라우저에서 아직 이름을 고른 적이 없으면 카톡 링크로 열라고 알려요 */\n  var KAKAO = /KAKAOTALK/i.test(navigator.userAgent);\n  var OTHER_BROWSER = /iPhone|iPad|Android/i.test(navigator.userAgent) && !KAKAO;\n  function paintInapp() {\n    var text = '';\n    if (KAKAO && !mem.get('att:kakaoTip')) {\n      text = '<b>카톡 안에서 그대로 쓰세요.</b> 오른쪽 위(또는 아래) ⋯ 메뉴의 <b>\"다른 브라우저로 열기\"는 누르지 마세요.</b> 다른 브라우저로 열면 \"새 폰\"으로 보여서 사장님 승인을 다시 받아야 해요.';\n    } else if (OTHER_BROWSER && !mem.get('att:name') && !mem.get('att:brOk')) {\n      text = '<b>카카오톡에서 받은 링크로 열어 주세요.</b> 이 앱은 카톡 안에서 쓰는 게 기본이에요. 여기(다른 브라우저)서 쓰면 카톡에서 열 때 \"새 폰\"으로 보여서 사장님 승인을 다시 받아야 해요. 카톡 대화방의 링크를 눌러 다시 열어 주세요.';\n    }\n    $('inapp').hidden = !text;\n    $('inappText').innerHTML = text;\n  }\n  $('inappOk').addEventListener('click', function () {\n    mem.set(KAKAO ? 'att:kakaoTip' : 'att:brOk', '1');\n    paintInapp();\n  });\n\n  function toMin(t) { var m = /^(\\d{1,2}):(\\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; }\n  /* 화면의 '오늘 기록'이 지난 날짜 것인지(앱을 켜 둔 채 다음 날이 된 경우) */\n  function staleDay() {\n    var t = S.today, d = kstDate();\n    return !!(t && t.date && d && t.date !== d);\n  }\n  function nowMin() {\n    var p = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' }).format(new Date());\n    return toMin(p);\n  }\n" +
    "  function hm(min) {\n    min = Math.round(min || 0);\n    var h = Math.floor(min / 60), m = min % 60;\n    return h ? h + '시간' + (m ? ' ' + m + '분' : '') : m + '분';\n  }\n  function won(n) { return Number(n || 0).toLocaleString('ko-KR') + '원'; }\n\n  function tick() {\n    var d = new Date();\n    $('clock').textContent = d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Asia/Seoul' });\n    $('date').textContent = d.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long', timeZone: 'Asia/Seoul' });\n  }\n\n  function show(id) {\n    if (id === 'pick' && S.info && S.info.locked) id = 'lock'; // 직원 코드를 안 넣었으면 이름 목록 대신 코드 넣기\n    $('lockCard').hidden = id !== 'lock';\n    $('pick').hidden = id !== 'pick';\n    $('me').hidden = id !== 'me';\n    $('reqCard').hidden = id !== 'me';\n    $('joinCard').hidden = id !== 'join';\n    $('waitCard').hidden = id !== 'wait';\n    if (id !== 'me') { $('schedCard').hidden = true; $('tgCard').hidden = true; }\n  }\n  function note(text) { $('note').hidden = !text; $('note').textContent = text || ''; }\n\n  function result(kind, title, sub) {\n    var box = $('result');\n    box.className = 'result ' + kind;\n    box.hidden = false;\n    S.resultAt = Date.now();\n    $('rt').textContent = title;\n    $('rs').textContent = sub || '';\n  }\n\n  function renderNames() {\n    var list = S.info.staff;\n    if (!list.length) return ($('names').innerHTML = '<p class=\"note\">[직원] 시트에 이름을 먼저 넣어주세요.</p>');\n    var groups = [], by = {};\n    list.forEach(function (p) {\n      var k = p.store || '기타';\n" +
    "      if (!by[k]) { by[k] = []; groups.push(k); }\n      by[k].push(p);\n    });\n    $('names').innerHTML = groups.map(function (g) {\n      return (groups.length > 1 ? '<div class=\"group\">' + esc(g) + '</div>' : '') + '<div class=\"grid\">' +\n        by[g].map(function (p) { return '<button class=\"name\" data-name=\"' + esc(p.name) + '\">' + esc(p.name) + '</button>'; }).join('') +\n        '</div>';\n    }).join('');\n  }\n\n  function renderPinBox() {\n    var first = !S.me.pin;\n    $('pinHint').hidden = !first;\n    $('pinLabel').textContent = first ? '새 비밀번호 (숫자 4자리)' : '비밀번호';\n    $('pinChangeBtn').hidden = first;\n    $('agreeBox').hidden = !!S.me.agreed;\n  }\n\n  function pick(name) {\n    var p = null;\n    S.info.staff.forEach(function (x) { if (x.name === name) p = x; });\n    if (!p) return show('pick');\n    S.me = p;\n    S.today = null;\n    mem.set('att:name', name);\n    paintInapp(); // 이 브라우저에서 이름을 골랐으면 '카톡 링크로 열어 주세요'는 접어요\n    $('who').innerHTML = esc(name) + (p.store ? '<span class=\"storetag\">' + esc(p.store) + '</span>' : '');\n    $('pin').value = mem.get('att:pin:' + name) || '';\n    S.pinFromMem = !!$('pin').value; // 폰에 기억된 번호를 채운 것(틀리면 지워요)\n    renderPinBox();\n    $('result').hidden = true;\n    gpsLine('');\n    $('iosTip').hidden = true;\n    $('geoHelp').hidden = true;\n    $('mine').hidden = true;\n    $('missOut').hidden = true;\n    $('weakPin').hidden = true;\n    $('wishBar').hidden = true;\n    $('hrBar').hidden = true;\n    S.gate = null;\n" +
    "    renderGate();\n    $('myInfoBtn').hidden = !!p.test;\n    $('testNote').hidden = !p.test;\n    $('pinChange').hidden = true;\n    $('schedCard').hidden = true;\n    $('tgCard').hidden = true;\n    $('absBar').hidden = true;\n    $('noticeBar').hidden = true;\n    S.notices = [];\n    $('myLinkBox').hidden = true;\n    $('lateBox').hidden = true;\n    resetAhead();\n    $('leaveBox').hidden = true;\n    $('leaveBtn').textContent = '내 월차 내역 보기';\n    S.leave = null;\n    SCH.data = null;\n    show('me');\n    closeForm();\n    REQ.data = null;\n    loadHome();\n  }\n\n  /* 오늘 근무·요청·퇴근 누락·쉬운 비밀번호를 한 번에 불러와요 */\n  function loadHome() {\n    $('today').textContent = '오늘 기록 불러오는 중…';\n    var pin = $('pin').value.trim();\n    var at = Date.now(), who = S.me.name;\n    return call('getHome', S.me.name, S.me.pin ? pin : '').then(function (h) {\n      if (!S.me || S.me.name !== who) return;\n      // 불러오는 사이에 출근·퇴근을 찍었으면(또는 찍는 중이면) 오늘 기록은 그 결과가 맞아요\n      if (!S.busy && S.loadedAt <= at) {\n        S.today = keepTimes(h.today);\n        S.loadedAt = Date.now();\n        renderToday();\n      } else if (!S.today) {\n        S.today = h.today; // 찍는 중이에요: 찍기가 실패해도 화면이 '불러오는 중'에 멈추지 않게 넣어만 둬요\n      }\n      S.homePartial = !h.requests; // 비밀번호 없이·틀린 채로 불러왔어요(퇴근 누락·인사 정보 안내 등이 빠져 있어요)\n      S.pinOk = !!h.requests && $('pin').value.trim() === pin; // 이 번호가 맞다고 확인됐어요\n      if (h.pinWrong && S.pinFromMem && $('pin').value.trim() === pin) {\n" +
    "        // 폰에 기억된 옛 비밀번호예요(사장님이 바꿔 줬거나 본인이 다른 폰에서 바꿈). 지워서 열 때마다 틀린 횟수가 쌓이지 않게 해요\n        mem.set('att:pin:' + S.me.name, null);\n        $('pin').value = '';\n        S.pinFromMem = false;\n        h.pinError = '이 폰에 기억된 비밀번호가 지금 비밀번호와 달라요. 새 비밀번호를 넣어주세요. (모르면 사장님께 물어보세요)';\n      }\n      $('weakPin').hidden = !h.weakPin;\n      renderMissOut(h.missingOut);\n      S.absent = h.absent || [];\n      renderAbsent(S.absent);\n      S.leave = h.leave || null;\n      S.late = h.late || null; // [늦어요]로 오늘 알린 것\n      renderNotices(h.notices || []);\n      renderWishBar(h.wish);\n      renderTg(h.tg, h.pre || null);\n      if ('hr' in h) S.gate = { first: !!h.first, hr: !!h.hr, missing: h.hrMissing || [], wait: !!h.hrWait, block: h.hrBlock !== false };\n      renderGate();\n      if (h.requests) renderReqs(h.requests);\n      else if (h.pinError) {\n        $('myReqs').innerHTML = '<p class=\"hint\">' + esc(h.pinError) + '</p>';\n        $('swaps').innerHTML = '';\n      } else loadReqs();\n    }).catch(function (e) { $('today').textContent = e.message; });\n  }\n  function loadToday() { return loadHome(); }\n\n  /* 인사 정보를 다 넣기 전에는 출근 버튼 대신 안내(서버도 막아요). 퇴근 버튼은 그대로(그날 출근 기록을 닫을 때만 찍혀요) */\n  function renderGate() {\n    var gt = S.gate || {};\n    var block = !!gt.block && (gt.hr || gt.wait);\n    var firstForm = block && gt.hr && !(S.me && S.me.pin); // 비밀번호가 없는 처음 온 직원: 양식에서 비밀번호도 정해요\n    $('hrGate').hidden = !block;\n    if (block) {\n      if (gt.wait) {\n        $('hrGateText').innerHTML = '<b>사장님 확인이 필요해요.</b> 같은 이름의 예전 기록이 있어서, 사장님이 확인하기 전에는 출근이 안 찍혀요. 사장님께 말씀해 주세요.';\n        $('hrGateGo').hidden = false;\n        $('hrGateGo').textContent = '다시 확인';\n      } else if (firstForm) {\n        $('hrGateText').innerHTML = '<b>처음이에요! 출근하기 전에 인사 정보를 한 번 넣어주세요(3분쯤).</b> 앞으로 쓸 비밀번호도 여기서 정해요. 준비물: 주민등록번호, 급여 받을 통장(계좌번호)';\n        $('hrGateGo').hidden = false;\n" +
    "        $('hrGateGo').textContent = '시작하기';\n      } else {\n        $('hrGateText').innerHTML = '<b>출근 전에 인사 정보를 다 넣어주세요.</b> 다 넣어야 출근이 찍혀요.' + (gt.missing && gt.missing.length ? ' 아직: ' + esc(gt.missing.join(', ')) : '') +\n          '<br>매장에 왔으면 [출근]을 먼저 눌러 두세요. 누른 시각을 기억했다가 1시간 안에 다 넣으면 그 시각으로 찍혀요.';\n        $('hrGateGo').hidden = false;\n        $('hrGateGo').textContent = '인사 정보 넣기';\n      }\n    }\n    $('pinBox').hidden = firstForm;\n    $('pinHint').hidden = block || !!(S.me && S.me.pin); // '비밀번호를 정하고 출근을 누르세요'는 막혀 있지 않을 때만\n    $('btnIn').hidden = block && !(gt.hr && !gt.wait && S.me && S.me.pin); // 비밀번호가 있으면 눌러 볼 수 있어요(서버가 막고 처음 누른 시각을 기억해요)\n    $('btnOut').hidden = firstForm;\n    var soft = !!gt.hr && !gt.block; // [설정]에서 막지 않기로 했을 때: 안내만\n    $('hrBar').hidden = !soft;\n    if (soft) $('hrBarText').textContent = gt.missing && gt.missing.length ? '아직: ' + gt.missing.join(', ') : '급여·4대보험에 필요한 정보예요.';\n    renderAhead(); // 출근이 막혀 있으면 [늦어요]는 숨겨요\n  }\n  $('hrGateGo').addEventListener('click', function () {\n    if (S.gate && S.gate.wait) return loadHome(); // 사장님이 확인했는지 다시 봐요\n    openJoin(S.me && S.me.pin ? 'mine' : 'first');\n  });\n\n  function renderMissOut(m) {\n    var box = $('missOut');\n    box.hidden = !m;\n    if (!m) return;\n    box.innerHTML = '<b>' + esc(m.date.slice(5).replace('-', '/')) + '(' + esc(m.dow) + ') 퇴근을 안 찍었어요.</b> 출근 ' + esc(m.tIn) +\n      '. 실제 퇴근 시간을 사장님께 알려주세요.<button class=\"sbtn go\" type=\"button\" id=\"missGo\">퇴근 시간 알려주기</button>';\n    $('missGo').onclick = function () {\n      if (REQ.kind) closeForm(); // 열려 있던 양식이 닫히지 않고 새로 열리게\n      openForm('fix');\n      $('fDateFix').value = m.date;\n      var out = document.querySelector('input[name=ftype][value=out]');\n      if (out) out.checked = true;\n      $('fReason').value = '퇴근 찍는 걸 깜빡함';\n      $('fTime').focus();\n      $('reqCard').scrollIntoView({ behavior: 'smooth', block: 'start' });\n    };\n  }\n\n" +
    "  /* 공지: 안 읽은 것은 펼쳐 두고 [확인했어요], 읽은 것은 '지난 공지'로 접어 둬요 */\n  function renderNotices(list) {\n    S.notices = list;\n    var box = $('noticeBar');\n    var fresh = list.filter(function (n) { return !n.read; }), old = list.filter(function (n) { return n.read; });\n    box.hidden = !list.length;\n    if (!list.length) { box.innerHTML = ''; return; }\n    var item = function (n, btn) {\n      return '<div class=\"nt\"><div class=\"nh\"><b>공지</b> · ' + esc(n.by) + ' · ' + esc(String(n.at).slice(5, 10).replace('-', '/')) + '</div>' +\n        '<p class=\"nb\">' + esc(n.text) + '</p>' + (btn ? '<button class=\"sbtn go\" type=\"button\" data-nread=\"' + esc(n.id) + '\">확인했어요</button>' : '') + '</div>';\n    };\n    box.innerHTML = fresh.map(function (n) { return item(n, true); }).join('') +\n      (old.length ? '<details class=\"nt old\"' + (fresh.length ? '' : ' style=\"border-top:0;padding-top:0;margin-top:0\"') + '><summary>지난 공지 ' + old.length + '개</summary>' +\n        old.map(function (n) { return item(n, false); }).join('') + '</details>' : '');\n  }\n  $('noticeBar').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-nread]');\n    if (!b) return;\n    var pin = $('pin').value.trim();\n    if (!pin) { alert('비밀번호를 먼저 넣어주세요.'); $('pin').focus(); return; }\n    b.disabled = true;\n    call('noticeRead', S.me.name, pin, b.getAttribute('data-nread')).then(renderNotices)\n      .catch(function (err) { b.disabled = false; alert(err.message); });\n  });\n\n  /* 휴무표에 '결근?'으로 적힌 날: 일했으면 기록 정정, 못 나왔으면 월차·무급으로 바꿔 달라고 요청 */\n  function renderAbsent(list) {\n    var box = $('absBar');\n    box.hidden = !list.length;\n    if (!list.length) return;\n    box.innerHTML = list.map(function (a) {\n      var day = a.date.slice(5).replace('-', '/') + '(' + esc(a.dow) + ')';\n      return '<div class=\"abs\"><b>' + day + '이 휴무표에 \\'결근?\\'으로 적혔어요.</b> ' + a.until.slice(5).replace('-', '/') + '까지 알려주세요(그대로 두면 이번 달 만근이 깨져요).' +\n        '<div class=\"two\" style=\"margin-top:8px\"><button class=\"sbtn go\" type=\"button\" data-abs-fix=\"' + esc(a.date) + '\">일했어요 (시간 알려주기)</button>' +\n        '<button class=\"sbtn ghost\" type=\"button\" data-abs-off=\"' + esc(a.date) + '\">못 나왔어요 (월차·무급으로)</button></div></div>';\n    }).join('');\n  }\n  $('absBar').addEventListener('click', function (e) {\n    var fix = e.target.closest('[data-abs-fix]'), off = e.target.closest('[data-abs-off]');\n    if (!fix && !off) return;\n" +
    "    if (REQ.kind) closeForm();\n    if (fix) {\n      openForm('fix');\n      $('fDateFix').value = fix.getAttribute('data-abs-fix');\n      var inEl = document.querySelector('input[name=ftype][value=in]');\n      if (inEl) inEl.checked = true; // 결근?은 출근 기록이 없어서 생겨요. 출근 시간을 알려줘야 지워져요\n      $('fReason').value = '출근 찍는 걸 깜빡함';\n      $('fTime').focus();\n    } else {\n      openForm('off');\n      // 남은 월차가 있으면 월차, 없으면 무급을 먼저 골라 둬요(바꿀 수 있어요)\n      var want = S.leave && S.leave.monthly > 0 ? '월차' : '무급';\n      var radio = document.querySelector('input[name=foff][value=\"' + want + '\"]');\n      if (radio) { radio.checked = true; radio.dispatchEvent(new Event('change')); }\n      $('fDate').min = kstDate(-14);\n      $('fDate').value = off.getAttribute('data-abs-off');\n      $('fReason').focus();\n    }\n    $('reqCard').scrollIntoView({ behavior: 'smooth', block: 'start' });\n  });\n\n  function renderToday() {\n    var t = S.today;\n    renderAhead(); // [늦어요]·[오늘 못 나가요]: 근무하는 날 출근 전에만\n    if (staleDay()) {\n      // 앱을 켜 둔 채 날짜가 바뀌었어요. 어제 기록 때문에 출근 버튼이 잠기면 안 돼요\n      $('today').textContent = '날짜가 바뀌었어요. 오늘 기록을 다시 불러오는 중…';\n      $('btnIn').disabled = false;\n      $('btnOut').disabled = false;\n      return;\n    }\n    var parts = [t.sIn ? '오늘 근무 <b>' + esc(t.sIn) + (t.sOut ? ' ~ ' + esc(t.sOut) : ' 출근') + '</b>' : '오늘은 쉬는 날이에요'];\n    if (t.tIn) parts.push('출근 <b>' + esc(t.tIn) + '</b>');\n    if (t.tOut) parts.push('퇴근 <b>' + esc(t.tOut) + '</b>');\n    $('today').innerHTML = parts.join(' · ');\n    $('btnIn').disabled = !!t.tIn;\n    $('btnOut').disabled = false;\n  }\n\n  /*\n" +
    "   * 다른 앱에 갔다 오거나 화면을 켜 둔 채 시간이 지나면 오늘 기록을 다시 불러와요.\n   *  - 날짜가 바뀌었으면: 바로(어제 출근·퇴근이 '오늘'처럼 보이고 출근 버튼이 잠기는 걸 막아요)\n   *  - 불러온 지 5분이 넘었으면: 조용히 오늘 기록만\n   * 쓰던 요청 양식은 건드리지 않아요.\n   */\n  /* 비밀번호 확인 전(가린) 오늘 기록이면, 같은 날 이미 받아 둔 출근·퇴근 시각은 그대로 둬요 */\n  function keepTimes(t) {\n    if (t && t.masked && S.today && S.today.date === t.date) { t.tIn = S.today.tIn; t.tOut = S.today.tOut; }\n    return t;\n  }\n  function freshen() {\n    if (!S.me || S.busy || document.hidden || $('me').hidden) return;\n    var stale = staleDay();\n    var gated = !!(S.gate && S.gate.block && (S.gate.hr || S.gate.wait)); // 인사 정보 때문에 출근이 막혀 있어요\n    if (!stale && !gated && Date.now() - S.loadedAt < 5 * 60 * 1000) return;\n    if (Date.now() - S.triedAt < 20000) return; // 너무 자주 안 불러요\n    S.triedAt = Date.now();\n    if (gated && $('reqForm').hidden && $('pinChange').hidden) { loadHome(); return; } // 사장님이 인사 카드를 채웠는지 다시 봐요\n    if (stale) {\n      renderToday();\n      if (Date.now() - (S.resultAt || 0) > 5 * 60 * 1000) $('result').hidden = true; // 방금 띄운 결과(자정 넘긴 퇴근 안내 등)는 그대로 둬요\n      if ($('reqForm').hidden && $('pinChange').hidden) { loadHome(); return; }\n    }\n    var who = S.me.name;\n    // 출근·퇴근 시각은 비밀번호가 맞을 때만 와요. 맞다고 확인된 번호만 보내요(틀린 번호로 몇 번씩 불러 잠기지 않게)\n    call('getToday', who, S.pinOk ? $('pin').value.trim() : '').then(function (t) {\n      if (!S.me || S.me.name !== who || S.busy) return;\n      S.today = keepTimes(t);\n      S.loadedAt = Date.now();\n      renderToday();\n    }).catch(function () { /* 다음에 다시 해요 */ });\n  }\n  $('pin').addEventListener('input', function () { S.pinFromMem = false; S.pinOk = false; }); // 직접 넣은 번호는 '기억된 번호'가 아니에요(맞는지도 아직 몰라요)\n  document.addEventListener('visibilitychange', freshen);\n  window.addEventListener('pageshow', freshen);\n  window.addEventListener('focus', freshen);\n  setInterval(freshen, 60000);\n\n  /*\n   * 위치: 지금 새로 잡은 위치만 써요. 예전에 잡아 둔 위치(1~2분 전, 매장 오기 전 길에서 잡은 것)를 쓰면\n" +
    "   * 매장 안인데도 '매장 밖'이 나와요. 몇 초 동안 여러 번 받아서, 서로 가까운 값이 많은 쪽에서 고르고 혼자 튄 값은 빼요(pickFix).\n   *  - 오차 25m 안의 값이 두 번 비슷하게 잡히면 바로\n   *  - 2초가 지나면 오차 25m 안 한 번이라도, 3초가 지나면 오차 60m 안이면 그때\n   *  - 8초까지 안 되면 지금까지 가장 나은 값, 하나도 없으면 대략 위치(와이파이·기지국)로 한 번 더\n   * onFix(고른 값, 받은 횟수): 화면에 '측정 2회 · 오차 ±14m'를 보여줘요.\n   * age: 그 위치를 잡은 지 몇 초 지났는지(서버가 '매장 밖' 기록에 같이 남겨요). n: 받은 횟수.\n   */\n  function fixOf(p) {\n    var age = Math.round((Date.now() - p.timestamp) / 1000);\n    if (!isFinite(age) || age < 0 || age > 86400) age = 0; // 폰 시계가 이상하면 나이는 안 봐요\n    return { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, age: age, at: p.timestamp };\n  }\n  function gapM(a, b) {\n    var dy = (a.lat - b.lat) * 111320, dx = (a.lng - b.lng) * 111320 * Math.cos(a.lat * Math.PI / 180);\n    return Math.sqrt(dx * dx + dy * dy);\n  }\n  // 오차 good m 안의 값들(없으면 전부) 가운데, 서로 가까운(두 오차를 더한 거리, 최대 50m) 값이 가장 많은 것 → 같으면 오차가 작은 것 → 같으면 나중 것\n  function pickFix(list, good) {\n    var pool = list.filter(function (f) { return f.acc <= good; });\n    if (!pool.length) pool = list;\n    var best = null, top = -1;\n    pool.forEach(function (f) {\n      var votes = pool.filter(function (g) { return gapM(f, g) <= Math.min(50, f.acc + g.acc); }).length;\n      if (votes > top || (votes === top && (f.acc < best.acc || (f.acc === best.acc && f.at > best.at)))) { best = f; top = votes; }\n    });\n    return best ? { fix: best, votes: top } : null;\n  }\n  function locate(onFix) {\n    return new Promise(function (ok, no) {\n      var geo = navigator.geolocation;\n      if (!geo) return no({ code: 0 });\n      var list = [], done = false, id = null, timers = [], t2 = false, t3 = false;\n      function stop() {\n        done = true;\n        if (id != null) geo.clearWatch(id);\n        timers.forEach(clearTimeout);\n      }\n      function give(f) { var o = {}; for (var k in f) o[k] = f[k]; o.n = Math.max(list.length, 1); ok(o); }\n      function finish() {\n        if (done) return;\n" +
    "        stop();\n        var b = pickFix(list, 25);\n        if (b) return give(b.fix);\n        // 정밀 위치를 못 잡았어요: 대략 위치로 한 번 더(10초 안에 잡은 것까지만)\n        geo.getCurrentPosition(function (p) { give(fixOf(p)); }, no, { enableHighAccuracy: false, timeout: 8000, maximumAge: 10000 });\n      }\n      function check() {\n        if (done) return;\n        var b = pickFix(list, 25);\n        if (!b) return;\n        if ((b.votes >= 2 && b.fix.acc <= 25) || (t2 && b.fix.acc <= 25) || (t3 && b.fix.acc <= 60)) finish();\n      }\n      id = geo.watchPosition(function (p) {\n        if (done) return;\n        var f = fixOf(p);\n        if (f.age > 15) return; // 예전에 잡아 둔 위치는 안 써요\n        if (list.some(function (g) { return g.at === f.at && g.lat === f.lat && g.lng === f.lng; })) return; // 같은 값이 또 왔어요\n        list.push(f);\n        if (list.length > 12) list.shift();\n        var b = pickFix(list, 25);\n        if (onFix && b) onFix(b.fix, list.length);\n        check();\n      }, function (e) {\n        if (done) return;\n        if (e && e.code === 1) { stop(); return no(e); } // 권한 거부는 다시 물어도 소용없어요\n        finish(); // 위치를 못 잡음·시간 초과: 지금까지 가장 나은 값, 없으면 대략 위치로\n      }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });\n      timers.push(setTimeout(function () { t2 = true; check(); }, 2000), setTimeout(function () { t3 = true; check(); }, 3000), setTimeout(finish, 8000));\n    });\n  }\n  /* 위치 줄: 측정 중이면 '재는 중… 측정 2회 · 오차 ±14m', 찍히면 '가산까지 35m · 오차 ±12m', 막히면 거리·허용 반경 */\n  function gpsLine(text, kind) {\n    var el = $('gpsLine');\n    el.hidden = !text;\n    el.className = 'gpsline' + (kind ? ' ' + kind : '');\n    $('gpsText').textContent = text || '';\n  }\n  var IOS = /iPhone|iPad/.test(navigator.userAgent);\n  function geoError(e) {\n    // 자세한 켜는 순서는 결과 칸 아래 '위치 켜기 도우미'(geoHelp)에 그 폰에 맞게 나와요\n" +
    "    if (e && e.code === 1) return ['위치 권한이 꺼져 있어요', (KAKAO ? '카카오톡' : '이 브라우저') + '이 위치를 못 쓰게 돼 있어요. 아래 순서대로 켜고 다시 눌러주세요.'];\n    if (e && e.code === 3) return ['위치 확인이 오래 걸려요', '창가 쪽이나 문 근처에서 다시 눌러주세요. 두세 번 해도 안 되면 점장님께 대신 찍어 달라고 하세요.'];\n    return ['위치를 확인하지 못했어요', '휴대폰 위치(GPS)가 꺼져 있는 것 같아요. 아래 순서대로 켜고 다시 눌러주세요.'];\n  }\n\n  /*\n   * 위치 켜기 도우미: 웹 앱은 폰 설정(위치)을 직접 켤 수 없어요(카톡·크롬 모두 폰 보안으로 막혀 있어요).\n   * 그래서 위치 때문에 막히면 그 폰에 맞는 켜는 순서를 크게 보여 주고, 켠 뒤 [다시 출근 누르기] 한 번으로 다시 해요.\n   * 안드로이드는 화면 맨 위를 두 번 내려 '위치' 버튼만 누르면 돼요. type: 'in'|'out'(빈 값이면 감춰요), err: 위치 오류(code 1 권한, 3 시간 초과)\n   */\n  var PIN_SVG = '<svg viewBox=\"0 0 24 24\" width=\"15\" height=\"15\" aria-hidden=\"true\"><path fill=\"currentColor\" d=\"M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z\"/></svg>';\n  function geoHelp(type, err) {\n    var box = $('geoHelp');\n    if (!type) { box.hidden = true; return; }\n    var code = err && err.code, title, steps;\n    if (code === 3) {\n      title = '위치 잡는 데 오래 걸렸어요';\n      steps = ['매장 안 <b>창가</b>나 <b>문 근처</b>로 가요', '와이파이를 켜 두면 더 빨리 잡혀요', '아래 버튼을 눌러요'];\n    } else if (code === 1) {\n      title = '위치 권한 켜는 법';\n      steps = IOS\n        ? ['아이폰 <b>설정</b> 앱을 열어요', '<b>개인정보 보호 및 보안</b> → <b>위치 서비스</b>', KAKAO ? '<b>카카오톡</b>을 눌러요' : '<b>Safari 웹 사이트</b>를 눌러요', '<b>앱을 사용하는 동안</b>을 고르고 <b>정확한 위치</b>를 켜요']\n        : KAKAO\n          ? ['폰 <b>설정</b> → <b>애플리케이션</b> → <b>카카오톡</b>', '<b>권한</b> → <b>위치</b>', '<b>앱 사용 중에만 허용</b>을 고르고 <b>정확한 위치 사용</b>을 켜요']\n          : ['주소창 왼쪽 아이콘(자물쇠)을 눌러요', '<b>권한</b> → <b>위치</b>를 <b>허용</b>으로 바꿔요'];\n    } else {\n      title = '폰 위치 켜는 법';\n      steps = IOS\n        ? ['아이폰 <b>설정</b> 앱을 열어요', '<b>개인정보 보호 및 보안</b> → <b>위치 서비스</b>', '맨 위 <b>위치 서비스</b>를 켜요(초록색)', '그 아래 목록의 <b>' + (KAKAO ? '카카오톡' : 'Safari 웹 사이트') + '</b>가 <b>앱을 사용하는 동안</b>인지 봐요']\n        : ['화면 <b>맨 위</b>에서 손가락으로 <b>아래로 두 번</b> 쓸어내려요', '나온 버튼들 가운데 <span class=\"tile\">' + PIN_SVG + '위치</span>를 눌러 <b>켜요</b>(색이 진해져요)', '버튼이 안 보이면: 폰 <b>설정</b> → <b>위치</b> → 켜기'];\n    }\n    box.innerHTML = '<b class=\"gh-t\">' + title + '</b><ol>' + steps.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ol>' +\n      '<button class=\"sbtn go\" type=\"button\" id=\"geoRetry\">' + (code === 3 ? '다시 ' : '켰어요, 다시 ') + (type === 'in' ? '출근' : '퇴근') + ' 누르기</button>' +\n      '<p class=\"fine\">앱이 폰 설정을 직접 켤 수는 없어요(폰 보안 때문에). 한 번 켜 두면 다음부터는 바로 돼요. 그래도 안 되면 점장님께 [대신 찍기]를 부탁하세요.</p>';\n    box.hidden = false;\n    $('geoRetry').onclick = function () { box.hidden = true; punch(type); };\n  }\n\n  function setBusy(on) {\n    S.busy = on;\n" +
    "    $('btnIn').disabled = on || !!(S.today && S.today.tIn && !staleDay());\n    $('btnOut').disabled = on;\n  }\n\n  function punch(type) {\n    if (S.busy) return;\n    var pin = $('pin').value.trim();\n    if (!pin) { result('bad', S.me.pin ? '비밀번호를 넣어주세요' : '앞으로 쓸 비밀번호 4자리를 정해서 넣어주세요'); $('pin').focus(); return; }\n    if (!S.me.agreed && !$('agree').checked) { result('bad', '아래 동의 칸에 체크해주세요', '처음 한 번만 하면 돼요.'); $('agreeBox').scrollIntoView({ block: 'center' }); return; }\n    if (!S.me.pin && !confirm(S.me.name + ' 님 맞아요?\\n지금 정한 비밀번호로 이 이름이 내 것으로 등록돼요. 다른 사람 이름이면 [취소]를 누르세요.')) return;\n    var t = staleDay() ? null : S.today; // 지난 날짜 기록으로는 묻지 않아요\n    if (type === 'out' && t && t.sOut && !t.tOut && (t.tIn || nowMin() >= 300)) { // 새벽 5시 전에 오늘 출근 없이 찍는 퇴근은 어제 근무의 퇴근이에요\n      var end = toMin(t.sOut), now = nowMin();\n      if (end != null && now != null && now < end &&\n          !confirm('퇴근 예정 시간(' + t.sOut + ')보다 일찍이에요.\\n지금 퇴근을 찍을까요?')) return;\n    }\n    if (type === 'out' && t && t.tOut &&\n        !confirm('오늘 ' + t.tOut + '에 이미 퇴근을 찍었어요.\\n지금 시간으로 다시 찍을까요?')) return;\n\n    setBusy(true);\n    var label = type === 'in' ? '출근' : '퇴근';\n    // 테스트 직원은 위치를 안 봐요(사장님이 어디서든 시험해 볼 수 있게)\n    var fix = null; // 이번에 잰 위치(막혔을 때 위치 줄에 보여요)\n    var geoFail = null; // 위치를 못 잡아서 막혔으면 그 오류(아래에 켜는 순서를 보여요)\n    gpsLine('');\n    geoHelp('');\n    var getPos = S.info.mode === '안함' || S.me.test ? Promise.resolve(null) : (result('busy', '위치 확인 중…'), gpsLine('재는 중…'), locate(function (f, n) {\n      var t = '측정 ' + n + '회 · 오차 ±' + Math.round(f.acc) + 'm';\n      result('busy', '위치 확인 중…', t);\n      gpsLine('재는 중… ' + t);\n    }));\n    getPos.then(function (pos) { fix = pos; return pos; }, function (err) {\n      gpsLine(geoError(err)[0], 'bad');\n      if (S.info.mode === '필수') { geoFail = err || { code: 0 }; var m = geoError(err); throw new Error(m[0] + '\\n' + m[1]); }\n      return null;\n    }).then(function (pos) {\n      result('busy', label + ' 기록 중…');\n      var body = {\n        name: S.me.name, pin: pin, type: type,\n        lat: pos ? pos.lat : null, lng: pos ? pos.lng : null, acc: pos ? pos.acc : null, age: pos ? pos.age : null,\n" +
    "        device: deviceId(), label: deviceLabel(), agree: S.me.agreed || $('agree').checked,\n        scode: mem.get('att:scode') || '', // 비밀번호가 없는 이름을 처음 찍을 때 직원 코드\n      };\n      // 11시처럼 사람이 몰려서 밀리면 1초 뒤 한 번 더 자동으로 보내요\n      var send = function (b) {\n        return call('punch', b).catch(function (err) {\n          if (!/잠깐 밀렸어요/.test(err.message)) throw err;\n          result('busy', '사람이 많아서 다시 보내는 중…');\n          return new Promise(function (r) { setTimeout(r, 1200); }).then(function () { return call('punch', b); });\n        });\n      };\n      return send(body).catch(function (err) {\n        // '매장에서 약 1.1km 떨어져 있어요': 폰이 처음 잡은 위치가 튀었을 수 있어요(아산: 1.1km로 막히고 1분 뒤 다시 누르니 17m).\n        // 위치를 한 번 더 새로 재서, 처음과 30m 넘게 다른 자리가 잡히면 그 위치로 한 번만 다시 보내요. 같은 자리면 그대로 안내해요\n        if (!pos || !/떨어져 있어요/.test(err.message)) throw err;\n        result('busy', '위치를 한 번 더 재는 중…', '처음 잡힌 위치가 튀었을 수 있어서 다시 확인해요.');\n        gpsLine('다시 재는 중…');\n        return new Promise(function (r) { setTimeout(r, 1500); }).then(function () {\n          return locate(function (f, n) { gpsLine('다시 재는 중… 측정 ' + n + '회 · 오차 ±' + Math.round(f.acc) + 'm'); });\n        }).then(function (pos2) {\n          if (!pos2 || gapM(pos2, pos) <= 30) throw err;\n          fix = pos2;\n          result('busy', label + ' 기록 중…');\n          var b2 = {};\n          for (var k in body) b2[k] = body[k];\n          b2.lat = pos2.lat; b2.lng = pos2.lng; b2.acc = pos2.acc; b2.age = pos2.age;\n          return send(b2);\n        }, function () { throw err; });\n      });\n    }).then(function (r) {\n      mem.set('att:pin:' + S.me.name, $('remember').checked && pin ? pin : null);\n      S.pinOk = $('pin').value.trim() === pin;\n      var firstTime = !S.me.pin;\n      if (!S.me.pin || !S.me.agreed) { S.me.pin = true; S.me.agreed = true; renderPinBox(); }\n      $('weakPin').hidden = !r.weakPin;\n      S.today = r.today;\n      S.loadedAt = Date.now();\n      S.pinFromMem = false;\n      var sub;\n      if (r.type === 'in') {\n" +
    "        sub = r.late ? r.late + '분 지각으로 기록됐어요.' : '정상 출근으로 기록됐어요.';\n      } else {\n        sub = r.work != null ? '오늘 ' + hm(r.work) + ' 근무했어요.' : '출근 기록이 없어서 사장님께 표시돼요.';\n        if (r.early) sub += ' (예정보다 ' + r.early + '분 일찍 퇴근)';\n      }\n      if (r.prevDay) sub += ' 자정을 넘겨서 어제(' + r.prevDay.slice(5).replace('-', '/') + ') 근무의 퇴근으로 기록했어요.';\n      if (r.gps) gpsLine(r.gps.store + '까지 ' + r.gps.dist + 'm · 오차 ±' + r.gps.acc + 'm' + (fix && fix.n > 1 ? ' · 측정 ' + fix.n + '회' : ''), 'ok');\n      else gpsLine('');\n      if (S.me.test) sub += ' 테스트라 위치는 안 봤어요.';\n      else if (r.support) sub += ' ' + r.support + '에서 찍었어요(지원 근무로 적었어요. 지각은 ' + r.support + ' 시간 기준이에요).';\n      else if (r.place) sub += ' ' + r.place + '에서 찍었어요.';\n      if (r.renewed === 'pc') sub += ' PC 대신 이 폰을 내 폰으로 등록했어요.';\n      // 내 전용 주소(d=)로 열었으면 번호가 안 바뀌어요. 그런데도 바뀐 건 다른 링크로 연 거라 안내해요\n      $('iosTip').hidden = r.renewed !== 'ios' || !!(typeof LINK !== 'undefined' && LINK.d && LINK.d === deviceId());\n      if (firstTime) sub += ' 비밀번호가 등록됐어요.';\n      if (r.first) sub += ' 아까 출근을 처음 누른 시각으로 적었어요.';\n      result(r.late || r.early ? 'warn' : 'ok', label + ' 완료 · ' + r.time + (r.first ? ' (처음 누른 시각)' : ''), sub);\n      $('lateBox').hidden = !(r.type === 'in' && r.late > 0);\n      if (r.type === 'in') { $('lateText').value = (S.late && S.late.why) || ''; $('lateIntro').hidden = false; $('lateRow').hidden = false; $('lateDone').hidden = true; }\n      if (!$('mine').hidden) loadMine();\n      if (S.homePartial) loadHome(); // 처음에 비밀번호 없이 열었으면 안내·요청을 이제 다 불러와요\n      else if (!REQ.data || firstTime) loadReqs();\n    }).catch(function (e) {\n      var msg = String(e.message);\n      // 매장 밖: '가산에서 약 235m 떨어져 있어요. (허용 반경 70m · GPS 오차 ±14m)'를 위치 줄에도 짧게 남겨요\n      var far = /^(.+?)에서 약 ([\\d.]+k?m) 떨어져 있어요\\. \\(허용 반경 (\\d+)m · GPS 오차 ±(\\d+)m\\)/.exec(msg);\n      if (far) gpsLine(far[1] + '까지 ' + far[2] + ' · 오차 ±' + far[4] + 'm · 허용 ' + far[3] + 'm 밖' + (fix && fix.n > 1 ? ' · 측정 ' + fix.n + '회' : ''), 'bad');\n      else if (fix) gpsLine('측정 ' + fix.n + '회 · 오차 ±' + Math.round(fix.acc) + 'm');\n      if (/^인사 정보를 먼저 다 넣어야/.test(msg)) {\n        var lm = /아직 안 넣은 것: ([^\\n]+?)\\.(?:\\n|$)/.exec(msg); // 뒤에 '처음 누른 시각은 기억해 둘게요' 줄이 붙을 수 있어요\n        S.gate = { first: !S.me.pin, hr: true, missing: lm ? lm[1].split(', ') : [], wait: false, block: true };\n        renderGate();\n      } else if (/^인사 정보를 먼저 확인해야/.test(msg)) {\n        S.gate = { hr: false, missing: [], wait: true, block: true };\n        renderGate();\n      }\n      // 첫 문장은 크게, 나머지는 작게('· 아이폰:'처럼 점으로 시작하는 줄은 줄을 바꿔서)\n      if (geoFail) geoHelp(type, geoFail); // 위치 때문에 막혔으면 켜는 순서 + [다시 출근 누르기]\n      var m = /^(.+?[.!?])[\\s\\n]+([\\s\\S]+)$/.exec(msg) || /^(.+?)\\n([\\s\\S]+)$/.exec(msg);\n      if (!m) return result('bad', msg);\n" +
    "      result('bad', m[1], m[2].replace(/\\n(?!· |\\()/g, ' '));\n    }).then(function () {\n      setBusy(false);\n      if (S.today) renderToday();\n    });\n  }\n\n  /* 내 전용 주소: 아이폰이 저장 정보를 지워서 자꾸 '새 폰'이라고 나올 때, 이 주소로 열면 같은 폰으로 알아봐요 */\n  $('myLinkBtn').addEventListener('click', function () {\n    if (!$('myLinkBox').hidden) { $('myLinkBox').hidden = true; return; }\n    showMyLink();\n  });\n  $('iosTipGo').addEventListener('click', function () {\n    $('iosTip').hidden = true;\n    showMyLink();\n    $('myLinkBox').scrollIntoView({ block: 'center' });\n  });\n  $('iosTipNo').addEventListener('click', function () { $('iosTip').hidden = true; });\n  function showMyLink() {\n    var box = $('myLinkBox');\n    var id = deviceId(), base = (S.info && S.info.appUrl) || '';\n    if (!id || !base) { box.hidden = false; box.textContent = '지금은 주소를 만들 수 없어요. 사장님께 말씀해주세요.'; return; }\n    var url = base + (base.indexOf('?') >= 0 ? '&' : '?') + 'd=' + id + '&n=' + encodeURIComponent(S.me.name);\n    box.hidden = false;\n    box.innerHTML = '<b>내 전용 주소</b> 앱을 열 때마다 직원 코드·비밀번호를 다시 묻거나 \"새 폰\"이라고 나오면(아이폰에서 자주 그래요) 이 주소로 여세요. 이 폰을 알아봐요.' +\n      '<br>① [주소 복사] ② 카톡 <b>나와의 채팅</b>에 붙여넣어 보내기 ③ 앞으로 출근할 때 그 링크를 눌러 열기. (사파리에서 열어 <b>홈 화면에 추가</b>해도 돼요.) 이 주소는 남에게 보내지 마세요.' +\n      '<input type=\"text\" id=\"myLinkUrl\" readonly style=\"width:100%;margin-top:8px;height:40px;border-radius:10px;border:1px solid var(--line);padding:0 10px;font-size:13px;background:var(--bg);color:var(--text)\">' +\n      '<button class=\"sbtn go\" type=\"button\" id=\"myLinkCopy\">주소 복사</button>';\n    $('myLinkUrl').value = url;\n    $('myLinkCopy').onclick = function () {\n      var el = $('myLinkUrl');\n      el.select();\n      var done = function () { $('myLinkCopy').textContent = '복사됐어요'; };\n      if (navigator.clipboard) navigator.clipboard.writeText(el.value).then(done, function () { document.execCommand('copy'); done(); });\n      else { document.execCommand('copy'); done(); }\n    };\n  }\n\n  $('lateSend').addEventListener('click', function () {\n    var t = $('lateText').value.trim();\n" +
    "    if (!t) return $('lateText').focus();\n    $('lateSend').disabled = true;\n    call('lateNote', S.me.name, $('pin').value.trim(), t).then(function () {\n      $('lateIntro').hidden = true;\n      $('lateRow').hidden = true;\n      $('lateDone').hidden = false;\n      $('lateDone').textContent = '지각 사유를 남겼어요: ' + t;\n    }).catch(function (e) { alert(e.message); }).then(function () { $('lateSend').disabled = false; });\n  });\n\n  /* ───── 출근 전에 미리 알리기: [늦어요] · [오늘 못 나가요] ─────\n     근무하는 날, 출근을 찍기 전에만 보여요(테스트 직원·비밀번호를 정하기 전·쉬는 날·출근 뒤·오늘 쉬겠다고 보낸 뒤에는 숨겨요).\n     인사 정보 때문에 출근이 막혀 있으면 [늦어요]는 숨기고 [오늘 못 나가요]만 보여요(늦는다고 알려도 출근을 못 찍어서요). 서버도 같은 기준으로 막아요 */\n  var AHEAD = { min: 0, off: '', swapWhy: '' };\n  var AHEAD_OFF = ['휴무', '월차', '반차', '대체', '무급', '휴가', '병가', '경조', '예비군', '기타', '바꾸기'];\n  function aheadClock(m) { return pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60); }\n  /* 오늘 쉬겠다는 요청(기다리는 중)을 이미 보냈는지. 대타는 받은 동료가 있을 때만(서버 offAsked_와 같은 기준) */\n  function aheadAsked() {\n    var today = kstDate(0), me = S.me ? S.me.name : '';\n    return ((REQ.data && REQ.data.mine) || []).some(function (r) {\n      return r.name === me && r.date === today && (r.state === '대기' || r.state === '수락') &&\n        (AHEAD_OFF.indexOf(r.kind) >= 0 || (r.kind === '대타' && !!r.taker));\n    });\n  }\n  /* 아직 고를 수 있는 늦는 시간: 예정 출근 + 분이 지금보다 뒤인 것만 */\n  function aheadLeft() {\n    var st = toMin(S.today && S.today.sIn), now = nowMin();\n    if (st == null || now == null) return [];\n    return [10, 20, 30, 60].filter(function (m) { return st + m > now; });\n  }\n  function aheadMsg(text, bad) {\n    $('ahMsg').hidden = !text;\n    $('ahMsg').className = 'rmsg' + (bad ? ' bad' : '');\n    $('ahMsg').textContent = text || '';\n  }\n  function renderAhead() {\n    if (!$('ahead')) return;\n    var t = S.today, me = S.me, gt = S.gate || {};\n    var stale = staleDay();\n    // 비밀번호를 아직 안 넣어 출근 시각이 가려져 있어도 보여요(늦을 때 바로 찾게). 보낼 때 비밀번호를 묻고, 이미 출근했으면 서버가 알려줘요\n" +
    "    var on = !!(me && !me.test && me.pin && t && !stale && t.sIn && !t.tIn) && !aheadAsked();\n    var lateOn = on && !(gt.block && (gt.hr || gt.wait)) && aheadLeft().length > 0;\n    $('ahBtns').hidden = !on;\n    $('ahLate').hidden = !lateOn;\n    if (!lateOn) $('ahLateForm').hidden = true;\n    if (!on) $('ahOffForm').hidden = true;\n    var lt = S.late;\n    $('ahLateNote').hidden = !(lateOn && lt);\n    if (lt) {\n      $('ahLateNote').textContent = (lt.who ? lt.who + '께 ' : '') + '\"약 ' + hm(lt.min) + ' 늦어요\"를 ' + (lt.who ? '알렸어요' : '보냈어요') +\n        '(' + lt.until + '쯤 도착). 시간이 바뀌면 [늦어요]를 다시 눌러주세요.';\n    }\n    if (t && t.tIn && !stale) { $('ahSwap').hidden = true; $('ahMsg').hidden = true; } // 출근을 찍었으면 다 접어요\n    if (on && AHEAD.offSent) { AHEAD.offSent = false; $('ahSwap').hidden = true; $('ahMsg').hidden = true; } // 보낸 요청을 취소해서 버튼이 다시 보이면 '보냈어요'도 접어요\n    if (!$('ahLateForm').hidden) paintAheadLate();\n  }\n  function paintAheadLate() {\n    var left = aheadLeft(), st = toMin(S.today && S.today.sIn);\n    if (left.indexOf(AHEAD.min) < 0) AHEAD.min = 0;\n    Array.prototype.forEach.call($('ahMins').querySelectorAll('[data-min]'), function (b) {\n      var m = +b.getAttribute('data-min');\n      b.disabled = left.indexOf(m) < 0;\n      b.classList.toggle('on', m === AHEAD.min);\n    });\n    $('ahLateHint').textContent = AHEAD.min && st != null\n      ? S.today.sIn + ' 출근 → ' + aheadClock(st + AHEAD.min) + '쯤 도착이라고 알려요.'\n      : '얼마나 늦어요? 점장님과 사장님께 바로 알려요. 지각은 출근을 찍을 때 평소처럼 적혀요.';\n  }\n  function paintAheadOff() {\n    Array.prototype.forEach.call($('ahKinds').querySelectorAll('[data-off]'), function (b) {\n      b.classList.toggle('on', b.getAttribute('data-off') === AHEAD.off);\n    });\n    var k = AHEAD.off, L = S.leave;\n    var text = k ? (OFF_DESC[k] || '') : '무엇으로 쉬어요? 오늘 쉬겠다는 요청을 보내고, 점장님과 사장님께 바로 알려요.';\n    if (k === '월차' && L && L.monthly != null) text += L.monthly > 0 ? ' 남은 월차 ' + L.monthly + '개.' : ' 남은 월차가 없어요(사장님이 승인하면 마이너스로 적혀요).';\n    $('ahOffHint').textContent = text;\n    $('ahOffWhy').placeholder = k === '기타' ? '이유를 꼭 적어주세요 예: 아이가 아파요' : '이유 (안 적어도 돼요) 예: 몸살';\n  }\n  function resetAhead() {\n    AHEAD.min = 0; AHEAD.off = ''; AHEAD.swapWhy = '';\n" +
    "    S.late = null;\n    ['ahLateForm', 'ahOffForm', 'ahSwap', 'ahMsg', 'ahLateNote'].forEach(function (id) { $(id).hidden = true; });\n  }\n  /* 보낼 때 쓰는 비밀번호(없으면 위 칸으로 안내) */\n  function aheadPin() {\n    var pin = $('pin').value.trim();\n    if (!pin) { aheadMsg('위에 비밀번호를 먼저 넣어주세요.', true); $('pin').focus(); }\n    return pin;\n  }\n  $('ahLate').addEventListener('click', function () {\n    var open = $('ahLateForm').hidden;\n    $('ahOffForm').hidden = true;\n    $('ahSwap').hidden = true;\n    aheadMsg('');\n    $('ahLateForm').hidden = !open;\n    if (!open) return;\n    AHEAD.min = 0;\n    $('ahLateWhy').value = (S.late && S.late.why) || '';\n    paintAheadLate();\n  });\n  $('ahOff').addEventListener('click', function () {\n    var open = $('ahOffForm').hidden;\n    $('ahLateForm').hidden = true;\n    $('ahSwap').hidden = true;\n    aheadMsg('');\n    $('ahOffForm').hidden = !open;\n    if (!open) return;\n    AHEAD.off = '';\n    $('ahOffWhy').value = '';\n    paintAheadOff();\n  });\n  $('ahMins').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-min]');\n    if (!b || b.disabled) return;\n    AHEAD.min = +b.getAttribute('data-min');\n    aheadMsg(''); // '골라주세요' 같은 말은 고르면 지워요\n    paintAheadLate();\n  });\n  $('ahKinds').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-off]');\n" +
    "    if (!b) return;\n    AHEAD.off = b.getAttribute('data-off');\n    aheadMsg('');\n    paintAheadOff();\n  });\n  $('ahLateForm').addEventListener('submit', function (e) {\n    e.preventDefault();\n    if (!AHEAD.min) return aheadMsg('몇 분 늦는지 골라주세요.', true);\n    var pin = aheadPin();\n    if (!pin) return;\n    var who = S.me.name;\n    $('ahLateGo').disabled = true;\n    aheadMsg('');\n    call('lateNotice', who, pin, AHEAD.min, $('ahLateWhy').value.trim(), deviceId()).then(function (r) {\n      if (!S.me || S.me.name !== who) return;\n      var told = r.mgr && r.owner ? '점장님과 사장님' : r.mgr ? '점장님' : r.owner ? '사장님' : '';\n      S.late = { min: r.late.min, until: r.late.until, why: r.late.why, who: r.again ? (S.late && S.late.who) || '' : told };\n      $('ahLateForm').hidden = true;\n      if (!r.again && !told) aheadMsg('알림을 받을 사람이 없어서(텔레그램 연결 전) 아무에게도 안 갔어요. 점장님께 전화해 주세요.', true);\n      renderAhead();\n    }).catch(function (err) { aheadMsg(err.message, true); }).then(function () { $('ahLateGo').disabled = false; });\n  });\n  $('ahOffForm').addEventListener('submit', function (e) {\n    e.preventDefault();\n    if (!AHEAD.off) return aheadMsg('병가·월차·무급·기타 가운데 골라주세요.', true);\n    if (AHEAD.off === '기타' && !$('ahOffWhy').value.trim()) { $('ahOffWhy').focus(); return aheadMsg('기타는 이유를 꼭 적어주세요. (예: 아이가 아파요, 가족 일)', true); }\n    var pin = aheadPin();\n    if (!pin) return;\n    var who = S.me.name, kind = AHEAD.off, why = $('ahOffWhy').value.trim();\n    $('ahOffGo').disabled = true;\n    aheadMsg('');\n    call('offToday', who, pin, kind, why, deviceId()).then(function (r) {\n      if (!S.me || S.me.name !== who) return;\n      $('ahOffForm').hidden = true;\n      AHEAD.swapWhy = (KIND[kind] || kind) + (why ? ' · ' + why : '');\n      if (r.reqs) renderReqs(r.reqs); // 내 요청에 바로 보이고, 두 버튼은 숨어요\n      aheadMsg('오늘 ' + (KIND[kind] || kind) + ' 요청을 보냈어요. ' + (r.route === '점장' ? '점장님이 확인하고 사장님이 승인해요.' : '사장님이 승인해요.') +\n        (r.nobody ? ' 그런데 알림을 받을 사람이 없어서(텔레그램 연결 전) 아직 아무도 몰라요. 점장님께 전화해 주세요.' : ''), !!r.nobody);\n      AHEAD.offSent = true;\n      $('ahSwap').hidden = false;\n" +
    "    }).catch(function (err) { aheadMsg(err.message, true); }).then(function () { $('ahOffGo').disabled = false; });\n  });\n  /* 대타도 구할까요? → [대타 구하기]를 오늘 날짜로 열어요(오늘은 병가·월차·무급 요청과 같이 보낼 수 있어요) */\n  $('ahSwapYes').addEventListener('click', function () {\n    $('ahSwap').hidden = true;\n    if (REQ.kind) closeForm();\n    openForm('swap');\n    $('fDate').value = kstDate(0);\n    $('fReason').value = AHEAD.swapWhy || '';\n    $('reqCard').scrollIntoView({ behavior: 'smooth', block: 'start' });\n  });\n  $('ahSwapNo').addEventListener('click', function () { $('ahSwap').hidden = true; });\n\n  function loadMine() {\n    var box = $('mine');\n    box.hidden = false;\n    box.innerHTML = '<p class=\"note\">불러오는 중…</p>';\n    call('getMyMonth', S.me.name, $('pin').value.trim(), '').then(function (r) {\n      var t = r.total;\n      var chips = [\n        '근무 ' + t.days + '일', '총 ' + hm(t.work),\n        '<span class=\"chip' + (t.lateCount ? ' red' : '') + '\">지각 ' + t.lateCount + '회' + (t.lateMin ? ' · ' + t.lateMin + '분' : '') + '</span>',\n      ];\n      var html = '<div class=\"chips\">' + chips.map(function (c) { return c.indexOf('<span') === 0 ? c : '<span class=\"chip\">' + c + '</span>'; }).join('') + '</div>';\n      if (!r.rows.length) return (box.innerHTML = html + '<p class=\"note\">이번 달 기록이 아직 없어요.</p>');\n      html += '<table><thead><tr><th>날짜</th><th>출근</th><th>퇴근</th><th>지각</th></tr></thead><tbody>';\n      r.rows.slice().reverse().forEach(function (x) {\n        html += '<tr><td>' + esc(x.date.slice(5).replace('-', '/')) + ' ' + esc(x.dow) +\n          (x.memo ? '<div class=\"memo\">' + esc(x.memo) + '</div>' : '') + '</td><td>' + esc(x.tIn || '-') + '</td><td>' +\n          esc(x.tOut || '-') + '</td><td class=\"' + (x.late ? 'late' : '') + '\">' + (x.late ? x.late + '분' : '') + '</td></tr>';\n      });\n      box.innerHTML = html + '</tbody></table>';\n    }).catch(function (e) { box.innerHTML = '<p class=\"note\">' + esc(e.message) + '</p>'; });\n  }\n\n  $('names').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-name]');\n    if (b) pick(b.getAttribute('data-name'));\n  });\n  $('change').addEventListener('click', function () { mem.set('att:name', null); show('pick'); });\n" +
    "  $('btnIn').addEventListener('click', function () { punch('in'); });\n  $('btnOut').addEventListener('click', function () { punch('out'); });\n  $('mineBtn').addEventListener('click', function () {\n    if ($('mine').hidden) loadMine(); else $('mine').hidden = true;\n  });\n  $('schedBtn').addEventListener('click', function () {\n    if ($('schedCard').hidden) openSched(0); else $('schedCard').hidden = true;\n  });\n\n  /* ───── 근무표 · 다음 달 휴무 고르기 ───── */\n  var SCH = { off: 0, data: null, sel: 0, busy: false, mode: '휴무', ekind: '병가', why: '', picks: {}, whys: {} }; // picks: 저장 전에 고른 날 {일: '휴무'|'월차'|'병가'…|''(빼기)}, whys: {일: 이유}\n  // [기타 고르기]에서 고르는 종류(휴무표에 '병가?'처럼 적혀요). 기타는 이유를 꼭 적어요\n  var WISH_EXTRA = ['병가', '경조', '예비군', '휴가', '무급', '기타'];\n  var WISH_RE = /^(휴무|월차|휴가|병가|경조|예비군|무급|기타)\\?$/;\n  var WHY_KINDS = ['휴가', '병가', '경조', '예비군', '무급', '기타'];\n  function wishKind(m) { return WISH_RE.test(m || '') ? m.slice(0, -1) : ''; }\n  function pad(n) { return (n < 10 ? '0' : '') + n; }\n  function ymOf(off) {\n    var d = new Date(Date.now() + 9 * 3600e3);\n    var y = d.getUTCFullYear(), m = d.getUTCMonth() + off;\n    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;\n    return y + '-' + pad(m + 1);\n  }\n  function schedMsg(text, bad) {\n    $('schedMsg').hidden = !text;\n    $('schedMsg').className = 'rmsg' + (bad ? ' bad' : '');\n    $('schedMsg').textContent = text || '';\n  }\n  function renderWishBar(w) {\n    var box = $('wishBar');\n    box.hidden = !(w && w.open);\n    if (box.hidden) return;\n    var m = Number(w.ym.slice(5));\n    box.innerHTML = '<b>' + m + '월 휴무 고르는 기간이에요</b> (' + esc(w.text) + '). 근무표에서 쉬고 싶은 날을 눌러 골라주세요.' +\n      '<button class=\"sbtn go\" type=\"button\" id=\"wishGo\">' + m + '월 휴무 고르기</button>';\n    $('wishGo').onclick = function () { openSched(1); };\n  }\n  function openSched(off) {\n    $('schedCard').hidden = false;\n    loadSched(off);\n" +
    "    $('schedCard').scrollIntoView({ behavior: 'smooth', block: 'start' });\n  }\n  function pendingCount() { return Object.keys(SCH.picks).length; }\n  function loadSched(off) {\n    if (pendingCount() && !confirm('고른 날을 아직 저장 안 했어요. 저장하지 않고 넘어갈까요?')) return;\n    SCH.picks = {};\n    SCH.whys = {};\n    SCH.off = off;\n    SCH.sel = 0;\n    Array.prototype.forEach.call(document.querySelectorAll('#ymSeg button'), function (b) {\n      b.classList.toggle('on', +b.getAttribute('data-off') === off);\n      b.textContent = Number(ymOf(+b.getAttribute('data-off')).slice(5)) + '월';\n    });\n    schedMsg('');\n    $('dayInfo').hidden = true;\n    var pin = $('pin').value.trim();\n    if (!S.me.pin) { $('cal').innerHTML = ''; $('schedSum').innerHTML = ''; $('wishInfo').hidden = true; return schedMsg('처음 인사 정보를 넣으면서 비밀번호를 정하면 근무표를 볼 수 있어요.', true); }\n    if (!pin) { $('cal').innerHTML = ''; $('schedSum').innerHTML = ''; $('wishInfo').hidden = true; return schedMsg('위에 비밀번호를 먼저 넣어주세요.', true); }\n    $('cal').innerHTML = '<p class=\"hint\" style=\"grid-column:1/-1\">불러오는 중…</p>';\n    call('getSchedule', S.me.name, pin, ymOf(off)).then(renderSched).catch(function (e) {\n      $('cal').innerHTML = '';\n      schedMsg(e.message, true);\n    });\n  }\n  function isOff(m) { return !!m && m !== '대타' && m !== '지각' && m !== '결근?' && !/반차/.test(m); }\n  function markClass(m) {\n    if (!m) return '';\n    if (m === '휴무?') return 'wish';\n    if (m === '월차?') return 'wishm';\n    if (WISH_RE.test(m)) return 'wishe';\n    if (m === '지각') return 'late';\n    if (m === '결근?') return 'absent';\n    if (m === '대타') return 'swap';\n    return 'off';\n  }\n  // 그날 내 칸: 저장 전에 고른 것이 있으면 그것(화면에만), 없으면 휴무표 그대로\n  function effMark(sd, d) {\n    if (Object.prototype.hasOwnProperty.call(SCH.picks, d)) return SCH.picks[d] ? SCH.picks[d] + '?' : '';\n    return sd.me[d - 1];\n  }\n" +
    "  function renderSched(sd) {\n    SCH.data = sd;\n    $('schedStore').textContent = sd.store || '';\n    var u = sd.sum, chips = [];\n    chips.push('휴무 ' + u.off + '일');\n    if (u.monthlyLeft != null) chips.push('월차 남음 ' + u.monthlyLeft + '일');\n    else if (u.monthly) chips.push('월차 ' + u.monthly + '일');\n    if (u.sub || u.subPending) chips.push('대체휴무 ' + u.sub + '일' + (u.subPending ? ' (신청 중 ' + u.subPending + ')' : ''));\n    var ew = 0, em = 0, ee = 0;\n    for (var dd = 1; dd <= sd.days; dd++) { var em0 = effMark(sd, dd); if (em0 === '휴무?') ew++; else if (em0 === '월차?') em++; else if (WISH_RE.test(em0 || '')) ee++; }\n    if (ew) chips.push('<b>고른 휴무 ' + ew + '일</b>');\n    if (em) chips.push('<b>고른 월차 ' + em + '일</b>');\n    if (ee) chips.push('<b>고른 기타 ' + ee + '일</b>');\n    $('schedSum').innerHTML = chips.map(function (c) { return '<span class=\"chip\">' + c + '</span>'; }).join('');\n    // 월차: 이번 달 만근이면 다음 달에 1개(결근이 있으면 이유)\n    var fl = $('fullLine'), fu = u.full || '';\n    fl.hidden = !fu;\n    fl.className = 'hint' + (/^아님/.test(fu) ? ' red' : '');\n    fl.textContent = !fu ? '' : /^만근/.test(fu)\n      ? '이 달 ' + fu + ' → 다음 달 월차 1개' + (u.grant ? ' · 이 달 받은 월차 ' + u.grant + '개' : '')\n      : '이 달 만근 아님(' + fu.replace(/^아님:\\s*/, '') + ') → 다음 달 월차 없음.' +\n        (/결근|무단/.test(fu) ? ' 실제로 일했으면 [기록 정정]을, 못 나왔으면 그날을 월차·대체휴무·무급으로 바꿔 달라고 [휴무] 요청을 보내주세요(14일 안).' : '');\n    var w = sd.wish;\n    var info = $('wishInfo');\n    info.hidden = !w;\n    if (w) {\n      var m = Number(sd.ym.slice(5));\n      var rules = [w.maxOff ? '하루 최대 ' + w.maxOff + '명' : '', w.monthOff ? '한 달 최대 ' + w.monthOff + '일' : ''].filter(String).join(' · ');\n      info.innerHTML = w.open\n        ? '<b>' + m + '월 휴무 고르기</b> (' + esc(w.text) + ')<br>① 아래에서 <b>휴무</b>·<b>월차</b>·<b>기타</b>를 고르고 ② 날짜를 누르세요(한 번 더 누르면 빠져요) ③ 다 고르면 맨 아래 <b>[저장]</b>을 눌러야 들어가요.' +\n          (rules ? ' ' + rules + '.' : '') + (u.monthlyLeft != null ? ' 이 달에 쓸 수 있는 월차 ' + Math.max(0, wishPool(sd)) + '개.' : '') + ' 사장님이 확정하면 \\'?\\'가 빠져요.' +\n          '<div class=\"wishmode\" id=\"wishMode\"><button type=\"button\" data-mode=\"휴무\"' + (SCH.mode === '휴무' ? ' class=\"on\"' : '') + '>휴무 고르기</button>' +\n          '<button type=\"button\" data-mode=\"월차\"' + (SCH.mode === '월차' ? ' class=\"on\"' : '') + '>월차 고르기</button>' +\n          '<button type=\"button\" data-mode=\"기타\"' + (SCH.mode === '기타' ? ' class=\"on\"' : '') + '>기타 고르기</button></div>' +\n          (SCH.mode === '기타'\n            ? '<div class=\"ekinds\" id=\"wishKinds\">' + WISH_EXTRA.map(function (k) {\n                return '<button type=\"button\" data-ekind=\"' + k + '\"' + (SCH.ekind === k ? ' class=\"on\"' : '') + '>' + (k === '경조' ? '경조사' : k === '예비군' ? '예비군·민방위' : k) + '</button>';\n              }).join('') + '</div>' +\n              '<input type=\"text\" class=\"wishwhy\" id=\"wishWhy\" maxlength=\"40\" value=\"' + esc(SCH.why) + '\" placeholder=\"' + (SCH.ekind === '기타' ? '이유를 꼭 적어주세요 (예: 이사, 가족 일)' : '이유 (예: 치과 수술, 동생 결혼식)') + '\" aria-label=\"쉬는 이유\">' +\n              '<p class=\"fine\">종류와 이유를 정하고 날짜를 누르세요. 이유는 사장님(점장)만 보고, 동료에게는 \\'휴무?\\'로만 보여요. 이런 날은 하루 최대 인원이 차도 고를 수 있어요(사장님이 보고 정해요).</p>'\n" +
    "            : '')\n        : esc(w.msg);\n    }\n    var hol = sd.holidays || {};\n    var html = '일월화수목금토'.split('').map(function (d, i) {\n      return '<div class=\"h' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '') + '\">' + d + '</div>';\n    }).join('');\n    for (var g = 0; g < sd.firstDow; g++) html += '<div class=\"gap\"></div>';\n    for (var d = 1; d <= sd.days; d++) {\n      var date = sd.ym + '-' + pad(d);\n      var dow = (sd.firstDow + d - 1) % 7;\n      var mine = effMark(sd, d);\n      var pend = Object.prototype.hasOwnProperty.call(SCH.picks, d);\n      var others = sd.others.filter(function (o) { return isOff(o.days[d - 1]); }).length;\n      var full = w && w.open && w.maxOff && sd.count[d - 1] >= w.maxOff && !isOff(sd.me[d - 1]) && !isOff(mine);\n      var cls = ['d', dow === 0 ? 'sun' : dow === 6 ? 'sat' : '', hol[date] ? 'hol' : '', date === sd.today ? 'now' : '',\n        SCH.sel === d ? 'sel' : '', full ? 'full' : '', w && w.blocked.indexOf(d) >= 0 ? 'block' : '', pend ? 'pend' : ''].filter(String).join(' ');\n      html += '<button type=\"button\" class=\"' + cls + '\" data-d=\"' + d + '\"><span class=\"n\">' + d + '</span>' +\n        (mine ? '<span class=\"m ' + markClass(mine) + '\">' + esc(mine) + '</span>' : '') +\n        (others ? '<span class=\"o\">' + others + '명</span>' : '') + '</button>';\n    }\n    $('cal').innerHTML = html;\n    renderWishSave();\n    if (SCH.sel) showDay(SCH.sel);\n  }\n  // 이 달에 쓸 수 있는 월차(다음 달 잔여 + 이미 적힌 월차). 모르면 큰 수\n  function wishPool(sd) {\n    if (sd.sum.monthlyLeft == null) return 99;\n    return sd.sum.monthlyLeft + sd.me.filter(function (m) { return /월차/.test(m || ''); }).length;\n  }\n  function renderWishSave() {\n    var n = pendingCount(), sd = SCH.data;\n    $('wishSave').hidden = !n;\n    if (!n || !sd) return;\n    var add = {}, del = 0, order = [];\n    Object.keys(SCH.picks).forEach(function (d) {\n      var k = SCH.picks[d];\n      if (!k) { del++; return; }\n      if (!add[k]) { add[k] = 0; order.push(k); }\n      add[k]++;\n" +
    "    });\n    var parts = ['휴무', '월차'].concat(WISH_EXTRA).filter(function (k) { return add[k]; }).map(function (k) { return k + ' ' + add[k] + '일'; });\n    if (del) parts.push('뺌 ' + del + '일');\n    $('wishSaveText').textContent = '저장 전: ' + parts.join(' · ') + ' (아직 안 들어갔어요)';\n  }\n  function showDay(d) {\n    var sd = SCH.data;\n    var date = sd.ym + '-' + pad(d);\n    var parts = ['<b>' + dayLabel(date) + '</b>'];\n    if (sd.holidays[date]) parts.push('<span class=\"red\">' + esc(sd.holidays[date]) + '</span>');\n    if (sd.me[d - 1]) parts.push('나: ' + esc(sd.me[d - 1]) + (sd.why && sd.why[d - 1] ? ' (사유: ' + esc(sd.why[d - 1]) + ')' : ''));\n    if (Object.prototype.hasOwnProperty.call(SCH.picks, d)) parts.push('저장 전: ' + (SCH.picks[d] ? esc(SCH.picks[d]) + '?' + (SCH.whys[d] ? ' (사유: ' + esc(SCH.whys[d]) + ')' : '') : '뺌'));\n    var offs = sd.others.filter(function (o) { return o.days[d - 1]; }).map(function (o) { return esc(o.name) + '(' + esc(o.days[d - 1]) + ')'; });\n    parts.push(offs.length ? offs.join(', ') : '쉬는 동료 없음');\n    var mine = sd.me[d - 1];\n    // 승인된 내 휴무(오늘부터): 그날 일하게 됐으면 취소해 달라고 요청할 수 있어요\n    var can = ['휴무', '월차', '반차', '대체', '무급', '휴가', '병가', '경조', '예비군', '기타'].indexOf(mine) >= 0 && date >= sd.today;\n    $('dayInfo').innerHTML = parts.join(' · ') +\n      (can ? '<div><button class=\"sbtn ghost\" type=\"button\" data-cancel-off=\"' + date + '\" style=\"margin-top:8px\">이 날 ' + esc(KIND[mine] || mine) + ' 취소 요청 (근무할게요)</button></div>' : '');\n    $('dayInfo').hidden = false;\n  }\n  $('dayInfo').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-cancel-off]');\n    if (!b) return;\n    var date = b.getAttribute('data-cancel-off');\n    if (!confirm(dayLabel(date) + ' 휴무를 취소해 달라고 요청할까요?\\n승인되면 그날은 근무하는 날이 돼요.')) return;\n    b.disabled = true;\n    schedMsg('보내는 중…');\n    call('makeRequest', { name: S.me.name, pin: $('pin').value.trim(), kind: 'cancel', date: date, reason: '', to: 'mgr', device: deviceId() }).then(function (r) {\n      renderReqs(r);\n      schedMsg(dayLabel(date) + ' 휴무 취소 요청을 보냈어요. 승인되면 근무표에서 빠져요.');\n    }).catch(function (err) { b.disabled = false; schedMsg(err.message, true); });\n  });\n\n  /* 내 월차 내역: 달마다 부여·사용(쓴 날)·잔여·만근 */\n  $('leaveBtn').addEventListener('click', function () {\n    var box = $('leaveBox');\n    if (!box.hidden) { box.hidden = true; $('leaveBtn').textContent = '내 월차 내역 보기'; return; }\n    box.hidden = false;\n    $('leaveBtn').textContent = '내 월차 내역 접기';\n" +
    "    box.innerHTML = '<p class=\"hint\">불러오는 중…</p>';\n    call('getLeave', S.me.name, $('pin').value.trim(), '').then(function (L) {\n      var rows = L.months.map(function (m) {\n        var why = /^아님/.test(m.full || '') ? m.full.replace(/^아님:\\s*/, '') : '';\n        return '<tr><td>' + m.m + '월</td><td class=\"num\">' + (m.grant == null ? '-' : '+' + m.grant) + '</td>' +\n          '<td>' + (m.used ? m.used + '개 (' + m.dates.map(function (d) { return m.m + '/' + d; }).join(', ') + ')' : '-') + '</td>' +\n          '<td class=\"num\"><b>' + (m.left == null ? '-' : m.left) + '</b></td>' +\n          '<td>' + (why ? '<span style=\"color:var(--bad)\">아님: ' + esc(why) + '</span>' : esc(m.full || '')) + '</td></tr>';\n      }).join('');\n      var tip = '';\n      if (L.thisYear && L.left > 0 && L.month >= 10) tip = '<p class=\"hint red\">남은 월차가 ' + L.left + '개 있어요. 쓸 날을 미리 신청해 주세요.</p>';\n      box.innerHTML = '<p class=\"hint\" style=\"margin-top:8px\"><b>' + L.year + '년 월차</b> · 지금 남은 월차 <b>' + (L.left == null ? '?' : L.left) + '개</b>' + (L.sub ? ' · 대체휴무 ' + L.sub + '일' : '') +\n        '<br>그 달에 결근이 없으면(만근) 다음 달에 1개가 생겨요.</p>' + tip +\n        (rows ? '<div class=\"scroll\"><table class=\"leave\"><thead><tr><th>달</th><th class=\"num\">받음</th><th>쓴 날</th><th class=\"num\">남음</th><th>만근</th></tr></thead><tbody>' + rows + '</tbody></table></div>'\n          : '<p class=\"hint\">아직 휴무표 기록이 없어요.</p>');\n    }).catch(function (err) { box.innerHTML = '<p class=\"hint red\">' + esc(err.message) + '</p>'; });\n  });\n  $('ymSeg').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-off]');\n    if (b) loadSched(+b.getAttribute('data-off'));\n  });\n  $('cal').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-d]');\n    var sd = SCH.data;\n    if (!b || !sd || SCH.busy) return;\n    var d = +b.getAttribute('data-d');\n    SCH.sel = d;\n    var orig = sd.me[d - 1];\n    var w = sd.wish;\n    if (w && w.open && (!orig || WISH_RE.test(orig))) {\n      // 화면에서만 바꿔요(빨라요). [저장]을 눌러야 휴무표에 들어가요\n      var date = sd.ym + '-' + pad(d), label = dayLabel(date);\n      var origKind = wishKind(orig), origWhy = (sd.why && sd.why[d - 1]) || '';\n      var cur = effMark(sd, d), curKind = wishKind(cur);\n      var curWhy = Object.prototype.hasOwnProperty.call(SCH.picks, d) ? SCH.whys[d] || '' : origWhy;\n      var target = SCH.mode === '기타' ? SCH.ekind : SCH.mode;\n      var why = WHY_KINDS.indexOf(target) >= 0 ? SCH.why.trim() : '';\n      // 같은 종류를 다시 누르면 빼요(기타 종류는 이유를 바꿨으면 새 이유로 바꿔요)\n      var next = curKind === target && (WHY_KINDS.indexOf(target) < 0 || why === curWhy || !why) ? '' : target;\n      if (next === '기타' && !why) { renderSched(sd); $('wishWhy') && $('wishWhy').focus(); return schedMsg('기타는 이유를 먼저 적어주세요. (예: 이사, 가족 일)', true); }\n" +
    "      if (next === '휴무' || next === '월차') {\n        var counts = { '휴무': 0, '월차': 0 };\n        for (var x = 1; x <= sd.days; x++) {\n          if (x === d) continue;\n          var mx = effMark(sd, x) || '';\n          if (/휴무/.test(mx)) counts['휴무']++;\n          if (/월차/.test(mx)) counts['월차']++;\n        }\n        var bad = '';\n        if (w.blocked && w.blocked.indexOf(d) >= 0) bad = label + '은 휴무를 고를 수 없는 날이에요(사장님이 막아 둔 날).';\n        else if (!curKind && !isOff(orig) && w.maxOff && sd.count[d - 1] >= w.maxOff) bad = label + '은 이미 ' + sd.count[d - 1] + '명이 쉬어요(하루 최대 ' + w.maxOff + '명).';\n        else if (next === '휴무' && w.monthOff && counts['휴무'] >= w.monthOff) bad = '한 달에 휴무는 ' + w.monthOff + '일까지 고를 수 있어요. 고른 날을 하나 빼고 골라주세요.';\n        else if (next === '월차' && counts['월차'] >= wishPool(sd)) bad = '쓸 수 있는 월차가 ' + Math.max(0, wishPool(sd)) + '개라서 더 고를 수 없어요.';\n        if (bad) { renderSched(sd); return schedMsg(bad, true); }\n      }\n      if (next === origKind && (!next || why === origWhy || WHY_KINDS.indexOf(next) < 0)) { delete SCH.picks[d]; delete SCH.whys[d]; }\n      else { SCH.picks[d] = next; SCH.whys[d] = next ? why : ''; }\n      renderSched(sd);\n      schedMsg(label + (next ? ' ' + next + '?를 골랐어요' + (why ? '(이유: ' + why + ')' : '') + '.' : ' 뺐어요.') + ' 다 고르면 맨 아래 [저장]을 눌러주세요.');\n      return;\n    }\n    renderSched(sd);\n  });\n\n  $('wishSave').addEventListener('click', function (e) {\n    var sd = SCH.data;\n    if (!sd) return;\n    if (e.target.closest('#wishUndo')) {\n      SCH.picks = {};\n      SCH.whys = {};\n      renderSched(sd);\n      return schedMsg('고른 것을 되돌렸어요.');\n    }\n    if (!e.target.closest('#wishSaveGo') || SCH.busy) return;\n    var list = Object.keys(SCH.picks).map(function (d) { return { date: sd.ym + '-' + pad(+d), v: SCH.picks[d], why: SCH.whys[d] || '' }; });\n    if (!list.length) return;\n    SCH.busy = true;\n    $('wishSaveGo').disabled = true;\n    $('wishSaveText').textContent = '저장하는 중…';\n    call('wishSave', S.me.name, $('pin').value.trim(), list, deviceId()).then(function (r) {\n" +
    "      SCH.picks = {};\n      SCH.whys = {};\n      renderSched(r.sched);\n      var add = r.saved.filter(function (x) { return x.v; }), del = r.saved.length - add.length;\n      var msg = r.saved.length ? '저장했어요' + (add.length ? ': ' + add.map(function (x) { return dayLabel(x.date) + ' ' + x.v + '?'; }).join(', ') : '') + (del ? (add.length ? ', ' : ': ') + '뺀 날 ' + del + '일' : '') + '. 사장님이 확정하면 \\'?\\'가 빠져요.' : '';\n      if (r.errors.length) msg += (msg ? ' · ' : '') + '안 된 날: ' + r.errors.map(function (x) { return x.msg; }).join(' / ');\n      schedMsg(msg || '바뀐 것이 없어요.', !!r.errors.length);\n    }).catch(function (err) {\n      renderWishSave();\n      schedMsg(err.message, true);\n    }).then(function () { SCH.busy = false; $('wishSaveGo').disabled = false; });\n  });\n  $('wishInfo').addEventListener('click', function (e) {\n    var k = e.target.closest('[data-ekind]');\n    if (k && SCH.data) {\n      if (SCH.ekind !== k.getAttribute('data-ekind')) SCH.why = ''; // 종류를 바꾸면 이유도 새로 적어요\n      SCH.ekind = k.getAttribute('data-ekind');\n      renderSched(SCH.data);\n      return schedMsg(SCH.ekind + (SCH.ekind === '기타' ? '는 이유를 꼭 적고' : '를 고를 차례예요. 이유를 적고') + ' 날짜를 눌러주세요.');\n    }\n    var b = e.target.closest('[data-mode]');\n    if (!b || !SCH.data) return;\n    SCH.mode = b.getAttribute('data-mode');\n    renderSched(SCH.data);\n    schedMsg(SCH.mode === '기타' ? '병가·경조사·예비군 같은 종류를 고르고 이유를 적은 뒤 날짜를 눌러주세요.' : (SCH.mode === '월차' ? '월차' : '휴무') + '를 고를 차례예요. 날짜를 눌러주세요.');\n  });\n  $('wishInfo').addEventListener('input', function (e) { if (e.target.id === 'wishWhy') SCH.why = e.target.value; });\n  // 고른 날을 저장하지 않고 화면을 닫으려 하면 한 번 물어봐요\n  window.addEventListener('beforeunload', function (e) {\n    if (pendingCount()) { e.preventDefault(); e.returnValue = ''; }\n  });\n\n  /* ───── 텔레그램 알림 (직원) ───── */\n  function tgMsg(text, bad) {\n    $('tgMsg').hidden = !text;\n    $('tgMsg').className = 'rmsg' + (bad ? ' bad' : '');\n    $('tgMsg').textContent = text || '';\n  }\n  function renderTg(state, pre) {\n    $('tgCard').hidden = !state;\n" +
    "    if (!state) return;\n    var on = state === 'on';\n    // 오늘 출근 전 알림: 보냈는지·언제 오는지(서버 preView_)\n    if (pre !== undefined) S.pre = pre;\n    var pv = on ? S.pre : null;\n    $('tgPre').hidden = !pv;\n    $('tgPre').textContent = !pv ? '' : pv.sent ? '오늘 출근 전 알림: ' + pv.sent + '에 보냈어요.'\n      : pv.early ? '오늘은 알림 전에 출근을 찍어서 출근 전 알림을 안 보냈어요.'\n      : pv.none ? '오늘은 근무가 없어서 출근 전 알림이 없어요.'\n      : '오늘 출근 전 알림은 ' + pv.from + '~' + pv.start + ' 사이에 와요(10분마다 확인해요. 그 전에 출근을 찍으면 안 와요).';\n    $('tgTest').hidden = !on;\n    $('tgState').className = 'badge' + (on ? ' ok' : '');\n    $('tgState').textContent = on ? '켜짐' : '꺼짐';\n    $('tgHint').textContent = on\n      ? '요청 결과, 동료 대타 구함, 출근 전 알림, 퇴근 안 찍음 알림이 텔레그램으로 와요.'\n      : '텔레그램 앱이 있으면 켜보세요. 요청 결과, 동료 대타 구함, 출근 전 알림을 받을 수 있어요. (무료)';\n    $('tgStart').hidden = on;\n    $('tgStep').hidden = true;\n    $('tgOff').hidden = !on;\n  }\n  $('tgStart').addEventListener('click', function () {\n    var pin = $('pin').value.trim();\n    if (!pin) return tgMsg('위에 비밀번호를 먼저 넣어주세요.', true);\n    $('tgStart').disabled = true;\n    tgMsg('');\n    call('staffTgStart', S.me.name, pin).then(function (r) {\n      $('tgOpen').href = r.url;\n      $('tgStep').hidden = false;\n      $('tgStart').hidden = true;\n      tgMsg('①을 눌러 텔레그램에서 @' + r.bot + ' 봇의 [시작]을 누른 뒤, 이 화면으로 돌아와 ②를 눌러주세요.');\n    }).catch(function (e) { tgMsg(e.message, true); }).then(function () { $('tgStart').disabled = false; });\n  });\n  $('tgCheck').addEventListener('click', function () {\n    $('tgCheck').disabled = true;\n    call('staffTgCheck', S.me.name, $('pin').value.trim()).then(function (r) {\n      renderTg(r.tg);\n      tgMsg('연결됐어요! 텔레그램에 시험 메시지를 보냈어요.');\n    }).catch(function (e) { tgMsg(e.message, true); }).then(function () { $('tgCheck').disabled = false; });\n  });\n  $('tgTest').addEventListener('click', function () {\n" +
    "    var pin = $('pin').value.trim();\n    if (!pin) return tgMsg('위에 비밀번호를 먼저 넣어주세요.', true);\n    $('tgTest').disabled = true;\n    call('staffTgTest', S.me.name, pin, deviceId()).then(function () {\n      tgMsg('텔레그램으로 시험 알림을 보냈어요. 안 왔으면 텔레그램에서 봇 대화방을 열어 [시작]을 눌렀는지 확인해 주세요.');\n    }).catch(function (e) { tgMsg(e.message, true); }).then(function () { $('tgTest').disabled = false; });\n  });\n  $('tgOff').addEventListener('click', function () {\n    if (!confirm('텔레그램 알림을 끌까요?')) return;\n    call('staffTgOff', S.me.name, $('pin').value.trim()).then(function (r) {\n      renderTg(r.tg);\n      tgMsg('알림을 껐어요.');\n    }).catch(function (e) { tgMsg(e.message, true); });\n  });\n\n  /* ───── 요청 · 대타 ───── */\n  var REQ = { kind: '', data: null };\n  var KIND = { '정정': '기록 정정', '휴무': '휴무', '월차': '월차', '반차': '반차', '대체': '대체휴무', '무급': '무급', '대타': '대타', '취소': '휴무 취소',\n    '휴가': '휴가', '병가': '병가', '경조': '경조 휴가', '예비군': '예비군', '기타': '기타', '외근': '외근·교육', '바꾸기': '휴무 바꾸기', '조퇴': '조퇴', '외출': '외출' };\n  // '올림 11/16 15:00 박점장 · 한마디' → {who: '박점장', note: '한마디'}\n  function mgrNote(t) {\n    var parts = String(t || '').split(' · ');\n    return { who: (parts[0].split(' ')[3] || '점장'), note: parts.slice(1).join(' · ') };\n  }\n\n  function kstDate(plusDays) {\n    return new Date(Date.now() + 9 * 3600e3 + (plusDays || 0) * 864e5).toISOString().slice(0, 10);\n  }\n  function dayLabel(date) {\n    var p = date.split('-').map(Number);\n    var dow = '일월화수목금토'.charAt(new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay());\n    return p[1] + '/' + p[2] + '(' + dow + ')';\n  }\n  function reqMsg(text, bad) {\n    $('reqMsg').hidden = !text;\n    $('reqMsg').className = 'rmsg' + (bad ? ' bad' : '');\n    $('reqMsg').textContent = text || '';\n  }\n\n  function loadReqs() {\n" +
    "    var pin = $('pin').value.trim();\n    if (!S.me.pin) {\n      $('myReqs').innerHTML = '<p class=\"hint\">처음 비밀번호를 정하면 요청 기능을 쓸 수 있어요(인사 정보를 넣으면서, 또는 첫 출근 때 정해요).</p>';\n      $('swaps').innerHTML = '';\n      return;\n    }\n    if (!pin) {\n      $('myReqs').innerHTML = '<p class=\"hint\">비밀번호를 넣으면 내 요청과 대타 구함이 보여요.</p>';\n      $('swaps').innerHTML = '';\n      return;\n    }\n    call('getRequests', S.me.name, pin).then(renderReqs).catch(function (e) {\n      $('myReqs').innerHTML = '<p class=\"hint\">' + esc(e.message) + '</p>';\n    });\n  }\n\n  function stateBadge(r) {\n    var me = S.me.name;\n    var step = r.route === '점장' ? '점장 확인 중' : /^올림/.test(r.mgr || '') ? '점장 확인 · 관리자 승인 대기' : '관리자 승인 대기';\n    if (r.state === '대기') return '<span class=\"badge wait\">' + (r.kind === '대타' ? '대타 구하는 중' : step) + '</span>';\n    if (r.state === '수락') return '<span class=\"badge wait\">' + (r.name === me ? esc(r.taker) + ' 수락 · ' + step : '내가 대타 · 승인 대기') + '</span>';\n    if (r.state === '승인') return '<span class=\"badge ok\">승인' + (r.taker === me ? ' · 내가 대타' : '') + '</span>';\n    if (r.state === '거절') return '<span class=\"badge no\">거절</span>';\n    if (r.state === '돌려보냄') return '<span class=\"badge no\">점장이 돌려보냄</span>';\n    return '<span class=\"badge\">' + esc(r.state) + '</span>';\n  }\n\n  function renderReqs(d) {\n    REQ.data = d;\n    var me = S.me.name;\n    $('swaps').innerHTML = d.swaps.length ? '<div class=\"swapbox\"><div class=\"t\">동료가 대타를 구해요</div>' + d.swaps.map(function (r) {\n      // 어느 매장 대타인지 앞에 보여줘요. 다른 매장인데 그날 내 매장 근무가 있으면(clash) 누를 때 한 번 더 물어봐요\n      return '<div class=\"item\"><div class=\"what\">' + (r.store ? '<span class=\"badge' + (r.store !== S.me.store ? ' wait' : '') + '\">' + esc(r.store) + '</span> ' : '') +\n        '<b>' + dayLabel(r.date) + '</b> <span style=\"white-space:nowrap\">' + esc(r.what) + '</span>' +\n        '<div class=\"sub\">' + esc(r.name) + ' 님 대신' + (r.clash ? ' · 그날 내 근무: ' + esc(r.clash.store) + ' ' + esc(r.clash.hours) : '') + '</div></div>' +\n        '<button class=\"sbtn go\" data-take=\"' + esc(r.id) + '\">제가 할게요</button></div>';\n    }).join('') + '</div>' : '';\n    $('myReqs').innerHTML = d.mine.length ? d.mine.map(function (r) {\n      var what = r.kind === '정정' || r.kind === '취소' || r.kind === '퇴사' || r.kind === '조퇴' || r.kind === '외출' ? r.what : r.kind === '외근' ? ''\n        : r.kind === '바꾸기' ? '쉬고 ' + (r.from ? dayLabel(r.from) : '') + ' 출근' : r.what + ' ' + (KIND[r.kind] || r.kind);\n" +
    "      var who = r.name === me ? '' : '<div class=\"sub\">' + esc(r.name) + ' 님 대신 근무</div>';\n      var canCancel = (r.name === me && (r.state === '대기' || r.state === '수락')) || (r.taker === me && r.state === '수락');\n      // 증빙 사진: 내 요청(기다리는 중·승인)에 올리거나 바꿔요. 대타·퇴사 신청은 빼요\n      var canProof = r.name === me && /^(대기|수락|승인)$/.test(r.state) && PROOF_KINDS.indexOf(r.kind) >= 0;\n      var mn = r.mgr ? mgrNote(r.mgr) : null;\n      var mgrLine = !mn ? '' : r.state === '돌려보냄'\n        ? '<div class=\"sub\" style=\"color:var(--bad)\">' + esc(mn.who) + ' 점장: ' + esc(mn.note) + ' · 고쳐서 다시 보낼 수 있어요</div>'\n        : '<div class=\"sub\">' + esc(mn.who) + ' 점장 확인' + (mn.note ? ': ' + esc(mn.note) : '') + '</div>';\n      return '<div class=\"item\"><div class=\"what\"><b>' + esc(KIND[r.kind] || r.kind) + '</b> ' + dayLabel(r.date) + ' ' + esc(what) +\n        who + (r.reason ? '<div class=\"sub\">' + esc(r.reason) + '</div>' : '') + mgrLine + '<div style=\"margin-top:4px\">' + stateBadge(r) +\n        (r.proof ? ' <span class=\"badge\">증빙 ✓</span>' : '') + '</div></div>' +\n        '<div class=\"btncol\">' + (canCancel ? '<button class=\"sbtn ghost\" data-cancel=\"' + esc(r.id) + '\">' + (r.name === me ? '취소' : '수락 취소') + '</button>' : '') +\n        (canProof ? '<button class=\"sbtn ghost\" data-proof=\"' + esc(r.id) + '\">' + (r.proof ? '증빙 바꾸기' : '증빙 올리기') + '</button>' : '') + '</div></div>';\n    }).join('') : '<p class=\"hint\">아직 보낸 요청이 없어요.</p>';\n    renderAhead(); // 오늘 쉬겠다는 요청을 보냈으면(또는 취소했으면) [늦어요]·[오늘 못 나가요]를 다시 맞춰요\n  }\n\n  // 증빙 사진을 붙일 만한 요청(진단서·통지서·청첩장·교육 안내 등)\n  var PROOF_KINDS = ['병가', '경조', '예비군', '휴가', '무급', '기타', '조퇴', '외출', '외근'];\n  /* 증빙 사진: 폰 사진을 긴 쪽 1600px JPEG로 줄여서 보내요(빨리 올라가고 드라이브 공간도 덜 써요) */\n  function shrinkPhoto(file) {\n    return new Promise(function (ok, bad) {\n      if (!file || (file.type && !/^image\\//.test(file.type))) return bad(new Error('사진 파일만 올릴 수 있어요.'));\n      var rd = new FileReader();\n      rd.onerror = function () { bad(new Error('사진을 읽지 못했어요. 다른 사진을 골라주세요.')); };\n      rd.onload = function () {\n        var img = new Image();\n        img.onerror = function () { bad(new Error('사진을 읽지 못했어요. 다른 사진을 골라주세요.')); };\n        img.onload = function () {\n          var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, k = Math.min(1, 1600 / Math.max(w, h, 1));\n          var c = document.createElement('canvas');\n          c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));\n          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);\n          ok(c.toDataURL('image/jpeg', 0.8));\n        };\n        img.src = rd.result;\n      };\n      rd.readAsDataURL(file);\n    });\n  }\n" +
    "  // 같은 묶음(여러 날 신청: R….1, R….2 …)의 내 요청 번호들\n  function proofGroup(id) {\n    var base = String(id).replace(/\\.\\d+$/, '');\n    var mine = ((REQ.data && REQ.data.mine) || []).filter(function (r) { return r.name === S.me.name && (r.id === id || (r.id !== base && r.id.replace(/\\.\\d+$/, '') === base)); });\n    return mine.length ? mine.map(function (r) { return r.id; }) : [id];\n  }\n  function sendProof(ids, file, pin) {\n    reqMsg('증빙 사진을 올리는 중…');\n    return shrinkPhoto(file).then(function (data) {\n      return call('reqProof', S.me.name, pin || $('pin').value.trim(), ids, data, deviceId());\n    }).then(function (d) {\n      renderReqs(d);\n      reqMsg('증빙 사진을 올렸어요. 사장님만 볼 수 있어요.');\n    }).catch(function (err) { reqMsg('증빙 사진을 못 올렸어요: ' + err.message + ' (요청 목록의 [증빙 올리기]로 다시 해 주세요)', true); });\n  }\n  $('myReqs').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-proof]');\n    if (!b) return;\n    if (!$('pin').value.trim()) { reqMsg('위에 비밀번호를 먼저 넣어주세요.', true); return; }\n    REQ.proofIds = proofGroup(b.getAttribute('data-proof'));\n    $('proofFile').value = '';\n    $('proofFile').click();\n  });\n  $('proofFile').addEventListener('change', function () {\n    var f = $('proofFile').files && $('proofFile').files[0];\n    if (f && REQ.proofIds) sendProof(REQ.proofIds, f);\n  });\n\n  var HINT = {\n    fix: '출근이나 퇴근을 깜빡했거나 잘못 찍었을 때 실제 시간을 알려주세요. 승인되면 기록이 고쳐져요.',\n    off: '쉬고 싶은 날과 종류를 골라주세요. 결근으로 적힌 지난 날(14일 안)을 월차·대체휴무·무급으로 바꿔 달라는 것도 여기서 해요. 일했는데 찍기만 깜빡했다면 [기록 정정]이에요.',\n    swap: '대신 일해줄 동료를 구해요. 동료가 [제가 할게요]를 누르고 승인되면 근무표가 바뀌어요.',\n    out: '교육·회의·외근처럼 매장 밖에서 일하는 날을 미리 알려주세요. 승인되면 그날은 어디서든 출근·퇴근을 찍을 수 있어요.',\n    move: '원래 쉬는 날에 출근하고, 대신 근무하는 다른 날에 쉬고 싶을 때 보내요. 승인되면 두 날이 근무표에서 맞바뀌어요. 그날 쉬는 동료 수는 근무표 날짜 아래 숫자로 볼 수 있어요.',\n    early: '병원·은행처럼 일찍 퇴근하거나(조퇴) 잠깐 나갔다 와야 할 때(외출) 미리 보내요. 조퇴가 승인되면 그날 예정 퇴근이 그 시각으로 바뀌어서 조퇴로 안 잡혀요. 이미 다녀왔으면 14일 안에 보내도 돼요.',\n  };\n  function earlyType() { var c = document.querySelector('input[name=fearly]:checked'); return c ? c.value : '조퇴'; }\n  function showEarly() {\n    var early = REQ.kind === 'early';\n    $('wEarly').hidden = !early;\n" +
    "    $('wTime2').hidden = !(early && earlyType() === '외출');\n    if (early) $('fTimeLabel').textContent = '나갈 시각';\n  }\n  Array.prototype.forEach.call(document.querySelectorAll('input[name=fearly]'), function (el) { el.addEventListener('change', showEarly); });\n  /* 우리 매장 점장이 있고 내가 점장이 아니면 '누구에게'를 보여줘요 */\n  function myManager() {\n    var m = (S.info.mgr || {})[S.me.store] || '';\n    return m && m.split(', ').indexOf(S.me.name) < 0 ? m : '';\n  }\n  function openForm(kind) {\n    if (REQ.kind === kind) return closeForm();\n    REQ.kind = kind;\n    Array.prototype.forEach.call(document.querySelectorAll('#kinds button'), function (b) {\n      b.classList.toggle('on', b.getAttribute('data-kind') === kind);\n    });\n    var fix = kind === 'fix';\n    $('reqForm').hidden = false;\n    $('fHint').textContent = HINT[kind];\n    $('wDateFix').hidden = !fix;\n    $('wType').hidden = !fix;\n    $('wTime').hidden = !fix && kind !== 'early';\n    $('fTimeLabel').textContent = '실제 시간';\n    $('fTime').value = '';\n    $('fTime2').value = '';\n    $('wDate').hidden = fix;\n    $('wDateFrom').hidden = kind !== 'move';\n    $('fDateLabel').textContent = kind === 'move' ? '쉴 날 (원래 일하는 날)' : '날짜';\n    $('wOff').hidden = kind !== 'off';\n    if (fix) {\n      var opts = '';\n      for (var i = 0; i <= 14; i++) {\n        var d = kstDate(-i);\n        opts += '<option value=\"' + d + '\">' + dayLabel(d) + (i === 0 ? ' 오늘' : i === 1 ? ' 어제' : '') + '</option>';\n      }\n      $('fDateFix').innerHTML = opts;\n      $('fTime').value = '';\n    } else {\n      $('fDate').min = kstDate(backOk() ? -14 : 0);\n      $('fDate').max = kstDate(60);\n      $('fDate').value = kstDate(1);\n" +
    "    }\n    var mg = myManager();\n    $('wTo').hidden = !mg;\n    $('toMgr').textContent = mg ? mg + ' 점장에게' : '점장에게';\n    var toMgr = document.querySelector('input[name=fto][value=mgr]');\n    if (toMgr) toMgr.checked = true;\n    $('fReasonLabel').textContent = kind === 'swap' ? '사유 (선택, 점장·관리자만 봐요)' : '사유 (점장·관리자만 봐요)';\n    $('fReason').placeholder = { fix: '예: 퇴근 찍는 걸 깜빡함', off: '예: 개인 사정, 집안 행사', swap: '예: 집안 행사', out: '예: 본사 교육, 거래처 방문', move: '예: 가족 모임이 목요일로 바뀜', early: '예: 병원, 은행' }[kind];\n    $('fReason').value = '';\n    $('fSend').textContent = kind === 'swap' ? '대타 구하기' : '요청 보내기';\n    if (kind === 'out') { $('fDate').min = kstDate(0); $('fDate').value = kstDate(0); $('fReasonLabel').textContent = '어디서 무엇을 (점장·관리자만 봐요)'; }\n    if (kind === 'move') { $('fDateFrom').min = kstDate(0); $('fDateFrom').max = kstDate(60); $('fDateFrom').value = ''; $('fDate').min = kstDate(0); $('fDate').value = ''; }\n    if (kind === 'early') { $('fDate').min = kstDate(-14); $('fDate').value = kstDate(0); }\n    $('fEvent').value = '';\n    $('wProof').hidden = kind !== 'off' && kind !== 'early' && kind !== 'out';\n    $('fProof').value = '';\n    showEarly();\n    showOffLeft();\n    $('fDateTo').value = '';\n    $('fDateTo').max = kstDate(60);\n    showDateTo();\n    if (kind === 'quit') quitForm();\n    reqMsg('');\n  }\n  function offType() {\n    var c = document.querySelector('input[name=foff]:checked');\n    return c ? c.value : '휴무';\n  }\n  /* 월차·대체휴무를 고르면 남은 개수를 보여줘요 */\n  /* 휴무 종류마다 한 줄 설명(휴무 일수 = 휴무 + 휴가 + 반차×0.5, 휴무표 수식과 같아요) */\n  var OFF_DESC = {\n    '휴무': '한 달에 정해진 쉬는 날을 써요.', '월차': '만근해서 생긴 월차를 써요.', '반차': '반나절만 쉬어요(휴무 0.5일로 세요).',\n    '대체': '쉬는 날 일해서 쌓인 대체휴무를 써요.', '무급': '그날만큼 월급이 빠지는 쉬는 날이에요(만근은 안 깨져요).',\n    '휴가': '사장님과 따로 정한 휴가예요(휴무 일수에 같이 세요).', '병가': '아파서 쉬는 날이에요(휴무 일수에는 안 세요).',\n    '경조': '결혼·장례·출산 같은 경조사로 쉬어요(휴무 일수에는 안 세요). 사유는 안 적어도 돼요.', '예비군': '예비군·민방위 훈련으로 쉬어요(휴무 일수에는 안 세요).',\n    '기타': '위에 없는 사정으로 쉬어요(가족 일·이사 등). 사유를 꼭 적어주세요(휴무 일수에는 안 세요).',\n  };\n  /* 경조: [설정] 경조휴가 규정에서 경조사를 골라요(근무하는 날 기준 그 일수까지). 규정이 없으면 안 보여요 */\n  function leaveRules() { return (S.info && S.info.leaveRules) || []; }\n  function plusDays(d, n) { return new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }\n" +
    "  function showEvent() {\n    var rules = leaveRules();\n    var on = REQ.kind === 'off' && offType() === '경조' && rules.length > 0;\n    $('wEvent').hidden = !on;\n    // 경조사로 채운 마지막 날은 다른 종류로 바꾸면 지워요(모르고 여러 날이 신청되지 않게)\n    if (!on && REQ.autoTo && $('fDateTo').value === REQ.autoTo) $('fDateTo').value = '';\n    if (!on) { REQ.autoTo = ''; return; }\n    var sig = JSON.stringify(rules);\n    if ($('fEvent').getAttribute('data-sig') !== sig) {\n      $('fEvent').innerHTML = '<option value=\"\">골라주세요</option>' + rules.map(function (r) { return '<option value=\"' + esc(r.name) + '\">' + esc(r.name) + ' (' + r.days + '일)</option>'; }).join('');\n      $('fEvent').setAttribute('data-sig', sig);\n    }\n    var r = rules.filter(function (x) { return x.name === $('fEvent').value; })[0];\n    $('eventHint').textContent = r ? r.name + '은 근무하는 날 기준 ' + r.days + '일까지 쉴 수 있어요. 여러 날이면 아래 마지막 날을 골라주세요(사이의 쉬는 날은 빠져요).'\n      : '경조사를 고르면 쉴 수 있는 날 수가 나와요.';\n  }\n  $('fEvent').addEventListener('change', function () {\n    showEvent();\n    var r = leaveRules().filter(function (x) { return x.name === $('fEvent').value; })[0];\n    if (r && r.days > 1 && $('fDate').value && !$('fDateTo').value) {\n      var to = plusDays($('fDate').value, r.days - 1), max = $('fDateTo').max;\n      $('fDateTo').value = max && to > max ? max : to; // 달력 날짜로 채워요(사이의 쉬는 날은 서버가 빼요). 고쳐도 돼요\n      REQ.autoTo = $('fDateTo').value;\n    }\n  });\n  function showOffDesc() {\n    showEvent();\n    var t = offType();\n    $('offDesc').textContent = OFF_DESC[t] || '';\n    if (document.querySelector('#offMore input:checked')) $('offMore').hidden = false; // 다른 휴가를 골라 둔 상태면 펼쳐 둬요\n    $('offMoreBtn').hidden = !$('offMore').hidden;\n  }\n  $('offMoreBtn').addEventListener('click', function () { $('offMore').hidden = false; $('offMoreBtn').hidden = true; });\n  function showOffLeft() {\n    showOffDesc();\n    var el = $('offLeft'), t = offType(), L = S.leave;\n    var text = '';\n    if (REQ.kind === 'off' && L) {\n      if (t === '월차' && L.monthly != null) text = L.monthly > 0 ? '남은 월차 ' + L.monthly + '개' : '남은 월차가 없어요(지금 ' + L.monthly + '개). 사장님이 승인하면 마이너스로 적혀요.';\n      if (t === '대체') text = L.sub > 0 ? '남은 대체휴무 ' + L.sub + '일' : '쓸 수 있는 대체휴무가 없어요.';\n" +
    "    }\n    el.hidden = !text;\n    el.textContent = text;\n    el.style.color = /없어요/.test(text) ? 'var(--bad)' : '';\n  }\n  /* 지난 날짜도 고를 수 있는 종류: 결근으로 적힌 날을 바꿔 달라는 요청(무급·월차·대체휴무·휴무). 맞는 날인지는 서버가 봐요 */\n  function backOk() { return REQ.kind === 'off' && offType() !== '반차'; }\n  /* 여러 날 한 번에: 반차 말고는 마지막 날을 고를 수 있어요 */\n  function showDateTo() { $('wDateTo').hidden = !(REQ.kind === 'off' && offType() !== '반차'); if ($('wDateTo').hidden) $('fDateTo').value = ''; }\n  Array.prototype.forEach.call(document.querySelectorAll('input[name=foff]'), function (el) {\n    el.addEventListener('change', function () { $('fDate').min = kstDate(backOk() ? -14 : 0); showOffLeft(); showDateTo(); });\n  });\n  /* 퇴사 신청: 마지막 근무일(오늘부터 60일 안)과 이유를 사장님께(점장이 있으면 점장이 확인하고 올려요) */\n  KIND['퇴사'] = '퇴사 신청';\n  HINT.quit = '그만두려는 마지막 근무일(오늘부터 60일 안)과 이유를 적어 보내요. 사장님이 승인하면 퇴사 예정이 되고, 그날까지는 출퇴근을 찍을 수 있어요. 승인 전에는 [취소]할 수 있어요.';\n  function quitForm() {\n    $('fDateLabel').textContent = '마지막 근무일';\n    $('fDate').min = kstDate(0);\n    $('fDate').max = kstDate(60);\n    $('fDate').value = '';\n    $('fReasonLabel').textContent = '그만두는 이유 (받는 사람만 봐요)';\n    $('fReason').placeholder = '예: 학업, 이사, 개인 사정';\n    $('fSend').textContent = '퇴사 신청 보내기';\n  }\n  function quitOk(viaMgr) {\n    var d = $('fDate').value;\n    if (!d) { reqMsg('마지막 근무일을 골라주세요.', true); return false; }\n    return confirm('퇴사 신청을 보낼까요?\\n마지막 근무일: ' + dayLabel(d) + '\\n' + (viaMgr ? '점장이 확인하고 ' : '') + '사장님이 승인하면 퇴사 예정이 돼요.');\n  }\n  function closeForm() {\n    REQ.kind = '';\n    $('reqForm').hidden = true;\n    Array.prototype.forEach.call(document.querySelectorAll('#kinds button'), function (b) { b.classList.remove('on'); });\n  }\n\n  $('kinds').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-kind]');\n    if (b) openForm(b.getAttribute('data-kind'));\n  });\n  $('reqForm').addEventListener('submit', function (e) {\n" +
    "    e.preventDefault();\n    var pin = $('pin').value.trim();\n    if (!S.me.pin) { reqMsg(S.gate && S.gate.block && S.gate.hr ? '먼저 위의 [시작하기]로 인사 정보를 넣으면서 비밀번호를 정해주세요.' : '먼저 출근을 한 번 찍어서 비밀번호를 정해주세요.', true); return; }\n    if (!pin) { reqMsg('위에 비밀번호를 먼저 넣어주세요.', true); return; }\n    var kind = REQ.kind;\n    if (kind === 'move' && (!$('fDateFrom').value || !$('fDate').value)) { reqMsg('출근할 날과 쉴 날을 둘 다 골라주세요.', true); return; }\n    var typeEl = document.querySelector('input[name=ftype]:checked');\n    var offEl = document.querySelector('input[name=foff]:checked');\n    var toEl = document.querySelector('input[name=fto]:checked');\n    var viaMgr = !!myManager() && (!toEl || toEl.value === 'mgr');\n    if (kind === 'quit' && !quitOk(viaMgr)) return;\n    if (kind === 'off' && !$('wEvent').hidden && !$('fEvent').value) { reqMsg('어떤 경조사인지 골라주세요.', true); $('fEvent').focus(); return; }\n    if (kind === 'early' && !$('fTime').value) { reqMsg('나갈 시각을 넣어주세요.', true); return; }\n    if (kind === 'early' && earlyType() === '외출' && !$('fTime2').value) { reqMsg('돌아올 시각을 넣어주세요.', true); return; }\n    if (kind === 'off' && offEl && offEl.value === '기타' && !$('fReason').value.trim()) { reqMsg('기타는 사유를 꼭 적어주세요. (예: 가족 일, 이사)', true); $('fReason').focus(); return; }\n    var body = {\n      name: S.me.name, pin: pin, kind: kind,\n      date: kind === 'fix' ? $('fDateFix').value : $('fDate').value,\n      dateTo: kind === 'off' ? $('fDateTo').value : '',\n      dateFrom: kind === 'move' ? $('fDateFrom').value : '',\n      type: typeEl ? typeEl.value : 'out', time: $('fTime').value, time2: $('fTime2').value, earlyType: earlyType(), reason: $('fReason').value,\n      event: $('wEvent').hidden ? '' : $('fEvent').value,\n      offType: offEl ? offEl.value : '휴무', to: viaMgr ? 'mgr' : 'admin', device: deviceId(),\n    };\n    $('fSend').disabled = true;\n    var proofPick = !$('wProof').hidden && $('fProof').files && $('fProof').files[0];\n    call('makeRequest', body).then(function (d) {\n      renderReqs(d);\n      closeForm();\n      if (proofPick && d.made && d.made.length) sendProof(d.made, proofPick, body.pin); // 요청은 이미 갔어요. 사진은 뒤에서 올려요\n      // 그 날짜의 '결근?' 띠는 요청을 보냈으니 접어요\n      S.absent = (S.absent || []).filter(function (a) { return a.date !== body.date; });\n      renderAbsent(S.absent);\n      var path = viaMgr ? '점장이 확인하고 관리자에게 올리면' : '관리자가';\n      reqMsg(kind === 'swap' ? '대타 구함을 올렸어요. 동료가 수락하면 ' + (viaMgr ? '점장 확인 뒤 ' : '') + '관리자가 승인해요.'\n        : '요청을 보냈어요. ' + path + ' 승인해요.');\n    }).catch(function (err) { reqMsg(err.message, true); })\n      .then(function () { $('fSend').disabled = false; });\n  });\n  $('reqCard').addEventListener('click', function (e) {\n" +
    "    var t = e.target.closest('[data-take],[data-cancel]');\n    if (!t) return;\n    var pin = $('pin').value.trim();\n    var take = t.hasAttribute('data-take');\n    var id = t.getAttribute(take ? 'data-take' : 'data-cancel');\n    // 다른 매장 대타인데 그날 내 매장 근무가 있으면: 승인되면 내 매장 근무가 빠진다고 알려줘요\n    var sw = take ? ((REQ.data && REQ.data.swaps) || []).filter(function (x) { return x.id === id; })[0] : null;\n    var ask = !take ? '이 요청을 취소할까요?' : sw && sw.clash\n      ? '그날 ' + sw.clash.store + ' 근무가 있어요. 대타를 하면 ' + sw.clash.store + ' 근무가 빠져요. 그래도 할까요?'\n      : '이 날 대신 근무할까요? 승인되면 근무표가 바뀌어요.';\n    if (!confirm(ask)) return;\n    t.disabled = true;\n    call(take ? 'takeSwap' : 'cancelRequest', S.me.name, pin, id, deviceId()).then(function (d) {\n      renderReqs(d);\n      reqMsg(take ? '대타를 수락했어요. 승인되면 근무표가 바뀌어요.' : '취소했어요.');\n    }).catch(function (err) { t.disabled = false; reqMsg(err.message, true); });\n  });\n  $('pin').addEventListener('change', function () { if (S.homePartial && $('pin').value.trim()) loadHome(); else if (!REQ.data) loadReqs(); });\n\n  /* 비밀번호 바꾸기 */\n  function openPinChange() {\n    $('pinChange').hidden = !$('pinChange').hidden;\n    $('pinChangeMsg').hidden = true;\n    $('newPin').value = '';\n    $('newPin2').value = '';\n    if (!$('pinChange').hidden) $('newPin').focus();\n  }\n  $('pinChangeBtn').addEventListener('click', openPinChange);\n  $('weakGo').addEventListener('click', function () { $('pinChange').hidden = true; openPinChange(); });\n  $('pinChange').addEventListener('submit', function (e) {\n    e.preventDefault();\n    var msg = $('pinChangeMsg');\n    var cur = $('pin').value.trim(), a = $('newPin').value.trim(), b = $('newPin2').value.trim();\n    var bad = function (t) { msg.hidden = false; msg.className = 'rmsg bad'; msg.textContent = t; };\n    if (!cur) return bad('위의 비밀번호 칸에 지금 비밀번호를 먼저 넣어주세요.');\n    if (a !== b) return bad('새 비밀번호 두 개가 달라요.');\n    $('pinChangeSend').disabled = true;\n    call('changePin', S.me.name, cur, a).then(function () {\n      $('pin').value = a;\n      if ($('remember').checked) mem.set('att:pin:' + S.me.name, a);\n" +
    "      $('weakPin').hidden = true;\n      msg.hidden = false;\n      msg.className = 'rmsg';\n      msg.textContent = '바꿨어요. 다음부터 새 비밀번호로 찍어요.';\n      setTimeout(function () { $('pinChange').hidden = true; }, 1500);\n    }).catch(function (err) { bad(err.message); })\n      .then(function () { $('pinChangeSend').disabled = false; });\n  });\n\n  /* 입사 등록(처음 온 직원)과 내 인사 정보(이미 일하는 직원) — 같은 칸을 써요 */\n  var JOIN = { mode: 'join' };\n  // 입사 등록 링크: 주소 끝에 ?join=지점이름(&code=입사코드)가 붙어 있으면 양식을 바로 열고 지점·코드를 채워요\n  var LINK = { join: false, store: '', code: '', d: '', n: '' };\n  try {\n    google.script.url.getLocation(function (loc) {\n      var q = (loc && loc.parameter) || {};\n      if (q.join != null) { LINK.join = true; LINK.store = String(q.join || '').trim(); }\n      // 내 전용 주소(?d=폰번호&n=이름): 아이폰이 저장 정보를 지워도 이 주소로 열면 같은 폰으로 알아봐요\n      if (/^[A-Za-z0-9_-]{8,64}$/.test(q.d || '')) LINK.d = q.d;\n      if (q.n) LINK.n = String(q.n).trim();\n      if (q.code) LINK.code = String(q.code).replace(/\\D/g, '').slice(0, 6);\n    });\n  } catch (e) { /* 주소를 못 읽어도 괜찮아요 */ }\n  /* 추가 휴대폰(2개까지): 번호 + 메모(업무용 등) */\n  function phoneRowCount() { return $('jPhones').querySelectorAll('.xph').length; }\n  function addPhoneRow(num, memo) {\n    if (phoneRowCount() >= 2) return;\n    var row = document.createElement('div');\n    row.className = 'f xph';\n    row.innerHTML = '<label>추가 휴대폰</label><div class=\"ph2\">' +\n      '<input type=\"tel\" class=\"xnum\" maxlength=\"16\" placeholder=\"010-0000-0000\" aria-label=\"추가 휴대폰 번호\">' +\n      '<input type=\"text\" class=\"xmemo\" maxlength=\"10\" placeholder=\"메모 (예: 업무용)\" aria-label=\"추가 휴대폰 메모\">' +\n      '<button type=\"button\" class=\"xdel\" aria-label=\"이 번호 지우기\">×</button></div>';\n    row.querySelector('.xnum').value = num || '';\n    row.querySelector('.xmemo').value = memo || '';\n    $('jPhones').appendChild(row);\n    $('jPhoneAdd').hidden = phoneRowCount() >= 2;\n  }\n  function setPhoneRows(text) {\n    $('jPhones').innerHTML = '';\n" +
    "    $('jPhoneAdd').hidden = false;\n    String(text || '').split(',').forEach(function (t) {\n      t = t.trim();\n      if (!t) return;\n      var i = t.indexOf(' ');\n      addPhoneRow(i < 0 ? t : t.slice(0, i), i < 0 ? '' : t.slice(i + 1));\n    });\n  }\n  function phoneRows() {\n    return Array.prototype.map.call($('jPhones').querySelectorAll('.xph'), function (row) {\n      var num = row.querySelector('.xnum').value.trim(), memo = row.querySelector('.xmemo').value.trim();\n      return num ? num + (memo ? ' ' + memo : '') : '';\n    }).filter(String);\n  }\n  $('jPhoneAdd').addEventListener('click', function () {\n    addPhoneRow('', '');\n    var rows = $('jPhones').querySelectorAll('.xnum');\n    rows[rows.length - 1].focus();\n  });\n  $('jPhones').addEventListener('click', function (e) {\n    var b = e.target.closest('.xdel');\n    if (!b) return;\n    b.closest('.xph').remove();\n    $('jPhoneAdd').hidden = phoneRowCount() >= 2;\n  });\n  var JF = ['jCode', 'jName', 'jRrn1', 'jRrn2', 'jPhone', 'jAddr', 'jBank', 'jAccount', 'jHolder', 'jEmergency', 'jStart', 'jPin', 'jPin2'];\n  function joinMsg(text, bad) {\n    var m = $('joinMsg');\n    m.hidden = !text;\n    m.className = 'rmsg' + (bad ? ' bad' : '');\n    m.textContent = text || '';\n  }\n  /* 쓰던 내용 임시 저장(입사 등록만): 전화가 오거나 앱을 바꿨다 와도 안 날아가요. 주민번호·비밀번호·입사 코드는 저장하지 않아요 */\n  var DRAFT = ['jName', 'jPhone', 'jAddr', 'jBank', 'jAccount', 'jHolder', 'jEmergency', 'jStart'];\n  function saveDraft() {\n    if (JOIN.mode !== 'join' || $('joinCard').hidden) return;\n    var d = { store: $('jStore').value, cash: $('jCash').checked, cashUntil: $('jCashUntil').value, kind: joinKind(), phones: phoneRows(), at: Date.now() };\n    DRAFT.forEach(function (id) { d[id] = $(id).value; });\n    mem.set('att:draft', JSON.stringify(d));\n  }\n" +
    "  function loadDraft() {\n    var d = null;\n    try { d = JSON.parse(mem.get('att:draft') || 'null'); } catch (e) { d = null; }\n    // 하루가 지난 임시 저장은 버려요(점장 폰에서 대신 써 준 남의 계좌·주소가 다음 사람에게 보이지 않게)\n    if (d && !(d.at && Date.now() - d.at < 24 * 3600 * 1000)) { mem.set('att:draft', null); return null; }\n    return d;\n  }\n  function clearErrs() {\n    Array.prototype.forEach.call(document.querySelectorAll('#joinForm .ferr'), function (el) { el.parentNode.removeChild(el); });\n    Array.prototype.forEach.call(document.querySelectorAll('#joinForm .bad'), function (el) { el.classList.remove('bad'); });\n  }\n  /* 틀린 칸 아래에 한 줄 안내 */\n  function setErr(id, msg) {\n    var el = $(id);\n    el.classList.add('bad');\n    var p = document.createElement('p');\n    p.className = 'ferr';\n    p.textContent = msg;\n    // 동의 칸(label.agree)은 가로로 늘어선 칸이라 안에 넣으면 글씨가 세로로 깨져요 → 그 칸 바로 아래에 붙여요\n    var lab = el.closest('label.agree');\n    if (lab) { lab.insertAdjacentElement('afterend', p); return; }\n    var box = el.closest('.f') || el.closest('label') || el.parentNode;\n    box.appendChild(p);\n  }\n  /* 계좌 없음(현금): 체크하면 은행·계좌 칸을 잠그고 '언제까지' 칸을 보여줘요 */\n  function setLater() {\n    var cash = $('jCash').checked;\n    ['jBank', 'jAccount', 'jHolder'].forEach(function (id) { $(id).disabled = cash; if (cash) $(id).value = ''; });\n    $('wjCashUntil').hidden = !cash;\n    if (cash) $('jCashUntil').min = kstDate(0);\n  }\n  function joinKind() { var c = document.querySelector('input[name=jkind]:checked'); return c ? c.value : 'new'; }\n  /* 입사 구분: 기존 직원이면 입사일은 예전 날짜(처음 입사한 날) */\n  function setKind() {\n    if (JOIN.mode !== 'join') return;\n    $('jStartNote').textContent = joinKind() === 'old' ? '(처음 입사한 날. 예전 날짜도 돼요)' : '(처음 출근하는 날)';\n  }\n  Array.prototype.forEach.call(document.querySelectorAll('input[name=jkind]'), function (el) { el.addEventListener('change', function () { setKind(); saveDraft(); }); });\n  var EASY = ['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321', '0123', '1212', '1004', '2580'];\n  /* 보내기 전에 모든 칸을 한꺼번에 확인해요. 틀린 칸: [{id, msg}] */\n" +
    "  function joinCheck() {\n    var bad = [], join = JOIN.mode === 'join', first = JOIN.mode === 'first';\n    var v = function (id) { return $(id).value.trim(); };\n    var digits = function (id) { return $(id).value.replace(/\\D/g, ''); };\n    if (join && !$('wjCode').hidden && !digits('jCode')) bad.push({ id: 'jCode', msg: '입사 코드를 넣어주세요. 점장님이나 사장님께 물어보면 알려줘요.' });\n    if (join && !/^[가-힣A-Za-z][가-힣A-Za-z0-9 ]{0,19}$/.test(v('jName'))) bad.push({ id: 'jName', msg: '이름을 한글이나 영문으로 적어주세요.' });\n    var r1 = digits('jRrn1'), r2 = digits('jRrn2');\n    if (join || !JOIN.hasRrn || r1 || r2) {\n      if (r1.length !== 6) bad.push({ id: 'jRrn1', msg: '앞자리는 생년월일 6자리예요(예: 950101). 지금 ' + r1.length + '자리예요.' });\n      else if (r2.length !== 7) bad.push({ id: 'jRrn2', msg: '뒤 7자리 중 ' + r2.length + '자리만 들어갔어요.' });\n      else if (!/^[1-8]/.test(r2) || +r1.slice(2, 4) < 1 || +r1.slice(2, 4) > 12 || +r1.slice(4) < 1 || +r1.slice(4) > 31) bad.push({ id: 'jRrn1', msg: '주민등록번호를 다시 확인해주세요.' });\n    }\n    var ph = digits('jPhone');\n    if (!/^01\\d{8,9}$/.test(ph) || (ph.slice(0, 3) === '010' && ph.length !== 11)) bad.push({ id: 'jPhone', msg: '휴대폰 번호를 확인해주세요(010으로 시작하는 11자리). 지금 ' + ph.length + '자리예요.' });\n    if (!v('jAddr')) bad.push({ id: 'jAddr', msg: '주소를 적어주세요(동·호수까지).' });\n    if ($('jCash').checked) {\n      if (!$('jCashUntil').value) bad.push({ id: 'jCashUntil', msg: '언제까지 현금으로 받는지(계좌를 만들어 알려줄 날) 골라주세요.' });\n      else if ($('jCashUntil').value < kstDate(0)) bad.push({ id: 'jCashUntil', msg: '오늘이나 앞날로 골라주세요.' });\n    } else {\n      if (!v('jBank')) bad.push({ id: 'jBank', msg: '급여 받을 은행을 적어주세요.' });\n      if (digits('jAccount').length < 8) bad.push({ id: 'jAccount', msg: '계좌번호를 확인해주세요. 계좌가 없으면 위의 \"현금으로 받아요\"에 체크하세요.' });\n    }\n    if (digits('jEmergency').length < 9) bad.push({ id: 'jEmergency', msg: '비상연락처(가족 등 급할 때 연락할 사람의 전화번호)를 넣어주세요.' });\n    if (join && !$('jStore').value) bad.push({ id: 'jStore', msg: '근무할 지점을 골라주세요.' });\n    if ((join || !JOIN.hasStart) && !$('jStart').value) bad.push({ id: 'jStart', msg: '입사일(첫 출근 날)을 골라주세요.' });\n    if (join || first) {\n      var pin = v('jPin');\n      if (!/^\\d{4,6}$/.test(pin)) bad.push({ id: 'jPin', msg: '비밀번호는 숫자 4자리로 정해주세요.' });\n      else if (EASY.indexOf(pin) >= 0) bad.push({ id: 'jPin', msg: '너무 쉬운 번호예요(1234, 0000 같은). 다른 번호로 정해주세요.' });\n      else if (pin !== v('jPin2')) bad.push({ id: 'jPin2', msg: '위에 넣은 비밀번호와 달라요.' });\n    }\n    if (!$('jAgree').checked) bad.push({ id: 'jAgree', msg: '동의에 체크해야 보낼 수 있어요.' });\n    return bad;\n  }\n\n  function openJoin(mode) {\n    var first = mode === 'first'; // 비밀번호가 없는 처음 온 직원: 인사 정보를 넣으면서 비밀번호를 정해요\n    var mine = mode === 'mine' || first;\n    JOIN.mode = mode;\n    var miss = (S.gate && S.gate.missing) || [];\n" +
    "    JOIN.hasRrn = first ? false : !mine; // 처음 차지할 때는 주민등록번호를 꼭 넣어요(사장님이 넣어 둔 것과 같아야 해요)\n    JOIN.hasStart = first ? miss.indexOf('입사일') < 0 : false;\n    $('jStart').readOnly = false;\n    $('jStartNote').textContent = '(처음 출근한 날)';\n    JF.forEach(function (id) { $(id).value = ''; });\n    setPhoneRows('');\n    clearErrs();\n    $('jAgree').checked = false;\n    $('jAgreeLoc').checked = false;\n    $('jCash').checked = false;\n    $('jCashUntil').value = '';\n    var kNew = document.querySelector('input[name=jkind][value=' + (JOIN.kind === 'old' ? 'old' : 'new') + ']');\n    if (kNew) kNew.checked = true;\n    $('jRrn2').type = 'password';\n    $('jTitle').textContent = first ? '처음 시작하기 · 인사 정보' : mine ? '내 인사 정보' : '입사 등록';\n    $('jHint').innerHTML = first\n      ? '<b>' + esc(S.me.name) + '</b> 님, 출근하기 전에 한 번만 넣어요(3분쯤). <b>준비물: 주민등록번호, 급여 받을 통장(계좌번호).</b> 앞으로 출근 찍을 때 쓸 비밀번호도 여기서 정해요. 모든 칸을 다 넣어야 출근이 찍혀요.'\n      : mine\n        ? '급여·4대보험에 필요한 정보예요. 모든 칸을 다 넣어야 출근이 찍혀요. 바뀐 게 있으면 고쳐서 저장하세요. 주민등록번호는 바꿀 때만 넣으면 돼요.'\n        : '처음 한 번만 입력해요(3분쯤). <b>준비물: 주민등록번호, 급여 받을 통장(계좌번호).</b> 사장님이 확인하고 승인하면 이 폰에서 바로 출근을 찍어요.';\n    $('wjName').hidden = mine;\n    $('wjStore').hidden = mine;\n    $('wjPin').hidden = mine && !first;\n    $('wjKind').hidden = mine;\n    $('wjCode').hidden = mine || !(S.info && S.info.joinCode);\n    $('jInapp').hidden = (mine && !first) || !OTHER_BROWSER; // 카톡 밖에서 등록하려 하면 카톡 링크로 열라고\n    $('jDraft').hidden = true;\n    $('jAgreeJoin').hidden = mine && !(first && !S.me.agreed);\n    $('jSend').textContent = first ? '저장하고 시작하기' : mine ? '저장하기' : '등록하기';\n    if (first) $('jPin').value = $('jPin2').value = '';\n    $('jRrn1').placeholder = '앞 6자리';\n    joinMsg('');\n    if (first) {\n      setLater(); // 비밀번호가 아직 없어서 불러올 건 없어요(사장님이 미리 넣은 칸이 있으면 비워 둬도 그대로예요)\n      if (JOIN.hasStart) $('jStartNote').textContent = '(사장님이 이미 넣었어요. 비워 둬도 돼요)';\n    } else if (mine) {\n      setLater();\n      joinMsg('불러오는 중…');\n      call('hrGet', S.me.name, $('pin').value.trim(), deviceId(), deviceLabel()).then(function (h) {\n        joinMsg('');\n" +
    "        JOIN.hasRrn = !!h.rrn;\n        JOIN.hasStart = !!h.start;\n        if (h.start) { $('jStart').readOnly = true; $('jStartNote').textContent = '(사장님이 정한 날이에요. 틀리면 사장님께)'; }\n        // 불러오는 사이에 직원이 먼저 적은 칸은 덮어쓰지 않아요\n        var put = function (id, v) { if (!$(id).value && v) $(id).value = v; };\n        put('jPhone', h.phone); put('jAddr', h.addr); put('jBank', h.bank); put('jAccount', h.account);\n        if (!phoneRowCount()) setPhoneRows(h.phone2);\n        put('jHolder', h.holder === S.me.name ? '' : h.holder); put('jEmergency', h.emergency); put('jStart', h.start);\n        if (h.cash && !$('jBank').value && !$('jAccount').value) { $('jCash').checked = true; $('jCashUntil').value = h.cashUntil || ''; setLater(); }\n        if (h.rrn) $('jRrn1').placeholder = h.rrn.slice(0, 6) + ' (그대로)';\n      }).catch(function (e) { joinMsg(e.message, true); });\n    } else {\n      // 지점은 저절로 골라지지 않게 빈 칸부터(링크에 지점이 있으면 그 지점)\n      $('jStore').innerHTML = '<option value=\"\">지점을 골라주세요</option>' + S.info.stores.map(function (st) { return '<option>' + esc(st) + '</option>'; }).join('');\n      $('jName').value = mem.get('att:join') || '';\n      $('jStart').value = kstDate(0);\n      $('jCode').value = LINK.code || '';\n      var d = loadDraft();\n      if (d) {\n        DRAFT.forEach(function (id) { if (d[id]) $(id).value = d[id]; });\n        if (d.phones) setPhoneRows(d.phones);\n        if (d.store && S.info.stores.indexOf(d.store) >= 0) $('jStore').value = d.store;\n        $('jCash').checked = !!d.cash;\n        if (d.cashUntil) $('jCashUntil').value = d.cashUntil;\n        if (d.kind) { var kd = document.querySelector('input[name=jkind][value=' + (d.kind === 'old' ? 'old' : 'new') + ']'); if (kd) kd.checked = true; }\n        $('jDraft').hidden = false;\n        $('jDraft').textContent = '쓰던 내용을 불러왔어요. 주민등록번호와 비밀번호만 다시 넣어주세요.';\n      }\n      if (LINK.store && S.info.stores.indexOf(LINK.store) >= 0 && !$('jStore').value) $('jStore').value = LINK.store;\n      setLater();\n      setKind();\n    }\n    show('join');\n    window.scrollTo(0, 0);\n  }\n  $('jCash').addEventListener('change', function () { setLater(); saveDraft(); });\n  $('joinForm').addEventListener('input', saveDraft);\n  $('joinForm').addEventListener('change', saveDraft);\n  $('jRrnShow').addEventListener('click', function () {\n    // 뒤 7자리를 5초 동안 보여줘요(잘못 눌렀는지 확인)\n" +
    "    var el = $('jRrn2');\n    el.type = 'text';\n    clearTimeout(JOIN.showTimer);\n    JOIN.showTimer = setTimeout(function () { el.type = 'password'; }, 5000);\n  });\n  // 명단에 이름이 없어요 → 등록(기존 직원으로 골라 둬요) · [새로 입사했어요] → 등록(신규 입사)\n  $('joinBtn').addEventListener('click', function () { JOIN.kind = 'old'; openJoin('join'); });\n  $('pickMode').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-pm]');\n    if (!b || b.getAttribute('data-pm') !== 'new') return;\n    JOIN.kind = 'new';\n    openJoin('join');\n  });\n  $('hrGo').addEventListener('click', function () { openJoin(S.me && S.me.pin ? 'mine' : 'first'); });\n  $('myInfoBtn').addEventListener('click', function () { openJoin(S.me && S.me.pin ? 'mine' : 'first'); });\n  $('joinBack').addEventListener('click', function () {\n    JF.forEach(function (id) { $(id).value = ''; }); // 주민번호를 화면에 남기지 않아요\n    setPhoneRows('');\n    clearErrs();\n    if (JOIN.mode === 'mine' || JOIN.mode === 'first') return pick(S.me.name);\n    show(mem.get('att:join') ? 'wait' : 'pick');\n  });\n  $('joinForm').addEventListener('submit', function (e) {\n    e.preventDefault();\n    var r1 = $('jRrn1').value.replace(/\\D/g, ''), r2 = $('jRrn2').value.replace(/\\D/g, '');\n    var f = {\n      rrn: r1 || r2 ? r1 + '-' + r2 : '', phone: $('jPhone').value, phone2: phoneRows(), addr: $('jAddr').value, bank: $('jBank').value,\n      account: $('jAccount').value, holder: $('jHolder').value, emergency: $('jEmergency').value, start: $('jStart').value,\n      agree: $('jAgree').checked, agreeLoc: $('jAgreeLoc').checked,\n      cash: $('jCash').checked, cashUntil: $('jCash').checked ? $('jCashUntil').value : '',\n      scode: mem.get('att:scode') || '', // 처음 이름을 차지할 때 직원 코드\n    };\n    var join = JOIN.mode === 'join';\n    clearErrs();\n    var bad = joinCheck();\n    if (bad.length) {\n      bad.forEach(function (x) { setErr(x.id, x.msg); });\n      joinMsg('고칠 칸이 ' + bad.length + '개 있어요. 빨간 글씨를 확인해주세요.', true);\n      $(bad[0].id).scrollIntoView({ block: 'center' });\n      return;\n" +
    "    }\n    if (join) {\n      f.name = $('jName').value.trim();\n      f.store = $('jStore').value;\n      f.pin = $('jPin').value.trim();\n      f.device = deviceId();\n      f.label = deviceLabel();\n      f.code = $('jCode').value.trim();\n      f.kind = joinKind();\n      // 보내기 전에 한 번 더 확인\n      if (!confirm('이대로 보낼까요?\\n\\n구분: ' + (f.kind === 'old' ? '기존 직원' : '신규 입사') + '\\n이름: ' + f.name + '\\n지점: ' + f.store + '\\n입사일: ' + f.start + '\\n휴대폰: ' + f.phone +\n        '\\n계좌: ' + ($('jCash').checked ? '없음 — 현금으로 받아요(' + $('jCashUntil').value + '까지)' : f.bank + ' ' + f.account) + '\\n\\n틀린 곳이 있으면 [취소]를 누르고 고쳐주세요.')) return;\n    }\n    var first = JOIN.mode === 'first', newPin = $('jPin').value.trim();\n    if (first && !confirm(S.me.name + ' 님 맞아요?\\n지금 정한 비밀번호와 이 폰으로 이 이름이 내 것으로 등록돼요. 다른 사람 이름이면 [취소]를 누르세요.')) return;\n    $('jSend').disabled = true;\n    joinMsg(join ? '보내는 중…' : '저장하는 중…');\n    if (!join) { f.device = deviceId(); f.label = deviceLabel(); }\n    var hrPin = first ? newPin : $('pin').value.trim(); // 처음 누른 시각으로 출근이 찍히면 이 번호를 화면에 다시 넣어 둬요(triedDone)\n    (join ? call('joinSubmit', f) : call('hrSave', S.me.name, first ? newPin : $('pin').value.trim(), f)).then(function (r) {\n      $('jRrn1').value = ''; $('jRrn2').value = '';\n      if (join) {\n        mem.set('att:join', r.name);\n        mem.set('att:name', r.name);\n        mem.set('att:pin:' + r.name, f.pin); // 승인되면 바로 찍을 수 있게 이 폰에 기억(나중에 끌 수 있어요)\n        showWait(r.name, r.store);\n      } else if (first) {\n        // 비밀번호가 정해졌고 이 폰이 등록됐어요. 이제 출근을 찍어요\n        var who = S.me.name;\n        S.me.pin = true;\n        if (f.agreeLoc) S.me.agreed = true;\n        if ($('remember').checked) mem.set('att:pin:' + who, newPin);\n        $('jPin').value = $('jPin2').value = '';\n        pick(who);\n        if ($('pin').value.trim() !== newPin) { $('pin').value = newPin; loadHome(); }\n        note('저장했어요. 비밀번호가 정해졌어요. 이제 출근을 누르세요.');\n      } else {\n        pick(S.me.name);\n        note('인사 정보를 저장했어요.');\n      }\n" +
    "      if (!join && r.punched) triedDone(r.punched, hrPin); // 인사 정보 때문에 막혔던 출근을 처음 누른 시각으로 찍었어요(60분 안)\n    }).catch(function (err) {\n      if (/님 폰으로 등록돼 있어요/.test(err.message)) mem.set('att:draft', null); // 남의 폰이었어요: 쓰던 내용을 이 폰에 남기지 않아요\n      joinMsg(err.message, true);\n    }).then(function () { $('jSend').disabled = false; });\n  });\n  /* 인사 정보를 다 넣었더니, 아까 막혔던 출근이 처음 누른 시각으로 찍혔어요(서버가 60분 안·같은 폰·매장 근처인지 봐요) */\n  function triedDone(t, pin) {\n    S.today = t.today;\n    S.loadedAt = Date.now();\n    renderToday();\n    if (pin && $('pin').value.trim() !== pin) {\n      // 맞는 비밀번호예요(저장이 됐으니까). 직접 출근을 찍었을 때처럼 넣어 두고, 요청 등 나머지도 다시 불러와요\n      $('pin').value = pin;\n      S.pinFromMem = false;\n      mem.set('att:pin:' + S.me.name, $('remember').checked ? pin : null);\n      loadHome();\n    }\n    note('인사 정보를 저장했어요.');\n    result(t.late ? 'warn' : 'ok', '출근 완료 · ' + t.time + ' (처음 누른 시각)',\n      (t.late ? t.late + '분 지각으로 기록됐어요. ' : '정상 출근으로 기록됐어요. ') + '아까 출근을 처음 누른 시각으로 적었어요.' +\n      (t.support ? ' ' + t.support + '에서 찍었어요(지원 근무).' : ''));\n    $('lateBox').hidden = !(t.late > 0);\n    if (t.late > 0) { $('lateText').value = ''; $('lateIntro').hidden = false; $('lateRow').hidden = false; $('lateDone').hidden = true; }\n  }\n  function showWait(name, store) {\n    $('waitText').innerHTML = '<b>' + esc(name) + '</b> 님' + (store ? '(' + esc(store) + ')' : '') +\n      ' 입사 등록을 보냈어요. 사장님이 승인하면 이 화면에서 바로 출근을 찍을 수 있어요.';\n    show('wait');\n  }\n  /* 승인됐으면 출근 화면으로, 아직이면 기다리는 화면, 없으면(거절) 처음 화면 */\n  function checkJoin(quiet) {\n    var name = mem.get('att:join');\n    if (!name) return show('pick');\n    return call('joinStatus', name, deviceId()).then(function (r) {\n      if (r.name && r.name !== name) {\n        // 사장님이 이름을 바꿔 승인했어요(같은 이름이 있어서 구분을 붙임). 이 폰에 기억된 이름·비밀번호도 새 이름으로\n        mem.set('att:pin:' + r.name, mem.get('att:pin:' + name));\n        mem.set('att:pin:' + name, null);\n        if (r.state === 'wait') mem.set('att:join', r.name);\n" +
    "        name = r.name;\n      }\n      if (r.state === 'ok') {\n        mem.set('att:join', null);\n        mem.set('att:draft', null); // 승인됐으니 쓰던 내용은 지워요\n        return staffList().then(function (info) {\n          S.info = info;\n          renderNames();\n          pick(name);\n          note('승인됐어요! 이제 이 화면에서 출근·퇴근을 찍으면 돼요.');\n        });\n      }\n      if (r.state === 'wait') {\n        showWait(name, r.store);\n        if (!quiet) note('아직 승인 전이에요. 승인되면 다시 눌러주세요.');\n        return;\n      }\n      mem.set('att:join', null);\n      if (r.state === 'no') {\n        // 반려: 이유를 보여주고, 쓰던 내용으로 다시 보낼 수 있게 양식을 열어요\n        openJoin('join');\n        $('jName').value = name;\n        joinMsg('입사 등록이 반려됐어요.' + (r.reason ? ' 이유: ' + r.reason : '') + ' 고쳐서 다시 보내주세요.', true);\n        return;\n      }\n      show('pick');\n      note('입사 등록이 없어요. 지워졌을 수 있어요. 사장님께 확인해주세요.');\n    }).catch(function (e) { note(e.message); });\n  }\n  $('waitCheck').addEventListener('click', function () { note(''); checkJoin(false); });\n  $('waitEdit').addEventListener('click', function () { openJoin('join'); });\n  $('waitBack').addEventListener('click', function () { show('pick'); });\n  // 기다리는 화면을 켜 두면 30초마다(다른 앱에 갔다 오면 바로) 승인됐는지 저절로 확인해요\n  function autoJoinCheck() { if (!$('waitCard').hidden && !document.hidden && mem.get('att:join')) checkJoin(true); }\n  setInterval(autoJoinCheck, 30000);\n  document.addEventListener('visibilitychange', autoJoinCheck);\n\n  /* 이름 목록 받기: 이 폰에 넣어 둔 직원 코드와 이 폰 번호를 같이 보내요(등록된 폰이면 코드 없이 내 이름만 와요) */\n  function staffList(code) {\n    return call('getStaffList', code != null ? code : mem.get('att:scode') || '', mem.get('att:device') || LINK.d || '');\n" +
    "  }\n  $('lockForm').addEventListener('submit', function (e) {\n    e.preventDefault();\n    var code = $('scode').value.replace(/\\D/g, '');\n    var m = $('lockMsg');\n    m.hidden = false;\n    m.className = 'rmsg';\n    if (code.length < 4) { m.className = 'rmsg bad'; m.textContent = '직원 코드 숫자를 넣어주세요.'; return; }\n    $('scodeGo').disabled = true;\n    m.textContent = '확인하는 중…';\n    staffList(code).then(function (info) {\n      if (info.locked) {\n        m.className = 'rmsg bad';\n        m.textContent = info.tooMany ? '여러 번 틀려서 10분 동안 막혔어요. 잠시 뒤에 다시 해 주세요.' : '직원 코드가 달라요. 점장님·사장님께 다시 확인해 주세요.';\n        return;\n      }\n      mem.set('att:scode', code);\n      m.hidden = true;\n      $('scode').value = '';\n      S.info = info;\n      try { mem.set('att:info', JSON.stringify(info)); } catch (err) { /* 저장 공간이 모자라면 안 해요 */ }\n      renderNames();\n      show('pick');\n    }).catch(function (err) { m.className = 'rmsg bad'; m.textContent = err.message; })\n      .then(function () { $('scodeGo').disabled = false; });\n  });\n  $('lockJoin').addEventListener('click', function () { JOIN.kind = 'new'; openJoin('join'); });\n\n  tick();\n  setInterval(tick, 1000);\n  paintInapp();\n  /* 빠르게 열기: 지난번에 받은 이름 목록이 있고 이 폰에서 고른 이름이 있으면, 목록을 다시 받기 전에 바로 내 화면을 열어요\n     (내 오늘 기록과 이름 목록을 동시에 받아요). 새 목록이 오면 바뀐 것만 맞춰요 */\n  var early = null;\n  try { early = JSON.parse(mem.get('att:info') || 'null'); } catch (e) { early = null; }\n  var earlyName = mem.get('att:name') || LINK.n;\n  if (early && early.staff && earlyName && !mem.get('att:join') && early.staff.some(function (p) { return p.name === earlyName; })) {\n    S.info = early;\n    $('store').textContent = early.store;\n    document.title = early.store + ' 출퇴근';\n" +
    "    renderNames();\n    pick(earlyName);\n  } else early = null;\n  var bootDev = mem.get('att:device') || LINK.d || '';\n  staffList().then(function (info) {\n    // 내 전용 주소(?d=폰번호)를 늦게 읽어서 폰 번호 없이 물어봤으면 한 번 더(등록된 폰이면 코드 없이 열려요)\n    if (info.locked && !bootDev && (mem.get('att:device') || LINK.d)) return staffList();\n    return info;\n  }).then(function (info) {\n    if (info.codeBad) mem.set('att:scode', null); // 사장님이 코드를 바꿨어요: 새 코드를 다시 넣어요\n    // 잠겨 있으면(코드 없음·바뀜) 예전에 받아 둔 이름 목록도 지워요\n    try { mem.set('att:info', info.locked ? null : JSON.stringify(info)); } catch (e) { /* 저장 공간이 모자라면 안 해요 */ }\n    S.info = info;\n    $('store').textContent = info.store;\n    document.title = info.store + ' 출퇴근';\n    renderNames();\n    if (early && S.me) {\n      // 이미 내 화면을 열었어요: 내 정보(매장·비밀번호 유무·테스트)가 바뀌었을 때만 다시 열어요\n      var meNow = null;\n      info.staff.forEach(function (p) { if (p.name === S.me.name) meNow = p; });\n      if (!meNow) return show('pick');\n      if (meNow.store !== S.me.store || meNow.pin !== S.me.pin || meNow.test !== S.me.test) return pick(meNow.name);\n      if (meNow.agreed && !S.me.agreed) { S.me.agreed = true; renderPinBox(); } // 다른 폰에서 동의했으면\n      return;\n    }\n    var saved = mem.get('att:name');\n    var join = mem.get('att:join');\n    if (join && !info.staff.some(function (p) { return p.name === join; })) return checkJoin(true);\n    if (join) mem.set('att:join', null);\n    if (!saved && LINK.n) saved = LINK.n; // 내 전용 주소로 열었으면 이름도 주소에서\n    if (info.only && info.staff.length === 1 && !info.staff.some(function (p) { return p.name === saved; })) saved = info.staff[0].name; // 이 폰에 등록된 사람\n    if (saved && info.staff.some(function (p) { return p.name === saved; })) pick(saved);\n    else if (LINK.join) openJoin('join'); // 입사 등록 링크(?join=지점)로 처음 온 사람은 바로 양식으로\n    else show('pick');\n  }).catch(function (e) { note(e.message); });\n</script>\n</body>\n</html>\n",
  Admin:
    "<!DOCTYPE html>\n<html lang=\"ko\">\n<head>\n<base target=\"_top\">\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>출퇴근 관리</title>\n<style>\n  :root {\n    --bg: #f4f5f7; --card: #ffffff; --text: #15171c; --muted: #6b7280; --line: #e4e7ec;\n    --chip: #eef1f5; --accent: #2557d6; --accent-bg: #e9effd; --ok: #0b8a4c; --ok-bg: #e7f6ee;\n    --warn: #b45309; --warn-bg: #fdf3e3; --bad: #c62828; --bad-bg: #fdecec;\n  }\n  @media (prefers-color-scheme: dark) {\n    :root {\n      --bg: #0f1115; --card: #181b21; --text: #eceef2; --muted: #9aa1ad; --line: #2a2f38;\n      --chip: #22262e; --accent: #7aa2ff; --accent-bg: #18213a; --ok: #3ccf86; --ok-bg: #14271d;\n      --warn: #f2b45a; --warn-bg: #2b2215; --bad: #ff7b7b; --bad-bg: #2d1717;\n    }\n  }\n  * { box-sizing: border-box; }\n  body {\n    margin: 0; background: var(--bg); color: var(--text);\n    font: 15px/1.5 -apple-system, BlinkMacSystemFont, \"Apple SD Gothic Neo\", \"Noto Sans KR\", \"Malgun Gothic\", sans-serif;\n    -webkit-tap-highlight-color: transparent;\n  }\n  .wrap { max-width: 720px; margin: 0 auto; padding: 20px 16px 48px; }\n  h1 { font-size: 22px; margin: 0; }\n  .sub { color: var(--muted); font-size: 14px; }\n  .card { background: var(--card); border-radius: 16px; padding: 18px; margin-top: 14px; box-shadow: 0 1px 2px rgba(0,0,0,.06), 0 4px 16px rgba(0,0,0,.04); }\n  .card h2 { font-size: 16px; margin: 0 0 10px; }\n  .tabs { display: flex; background: var(--chip); border-radius: 12px; padding: 4px; margin-top: 16px; }\n  .tabs button { flex: 1; height: 40px; border: 0; background: none; border-radius: 9px; font: inherit; font-weight: 600; color: var(--muted); cursor: pointer; }\n  .tabs button.on { background: var(--card); color: var(--text); box-shadow: 0 1px 3px rgba(0,0,0,.08); }\n  .btn { height: 44px; padding: 0 16px; border: 0; border-radius: 12px; background: var(--accent); color: #fff; font: inherit; font-weight: 600; cursor: pointer; }\n  .btn.ghost { background: var(--chip); color: var(--text); }\n  a.btn, a.btn:visited { display: inline-flex; align-items: center; justify-content: center; text-decoration: none; color: #fff; }\n  a.btn[hidden] { display: none; }\n  .btn:disabled { opacity: .5; }\n  .btn.wide { width: 100%; }\n" +
    "  input.field, select.field { width: 100%; height: 48px; border: 1px solid var(--line); border-radius: 12px; background: var(--bg); color: var(--text); font: inherit; font-size: 18px; padding: 0 14px; }\n  input.field:focus, select.field:focus { outline: 2px solid var(--accent); border-color: transparent; }\n  .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }\n  .stat { background: var(--chip); border-radius: 12px; padding: 10px; text-align: center; }\n  .stat b { display: block; font-size: 22px; font-variant-numeric: tabular-nums; }\n  .stat span { font-size: 12px; color: var(--muted); }\n  .person { display: flex; align-items: center; gap: 12px; padding: 12px 0; border-bottom: 1px solid var(--line); }\n  .person:last-child { border-bottom: 0; }\n  .person .n { font-weight: 700; min-width: 64px; }\n  .person .d { flex: 1; color: var(--muted); font-size: 14px; font-variant-numeric: tabular-nums; }\n  .person .d b { color: var(--text); font-weight: 600; }\n  .badge { font-size: 12px; font-weight: 700; padding: 3px 9px; border-radius: 999px; white-space: nowrap; background: var(--chip); color: var(--muted); }\n  .checks { display: flex; flex-wrap: wrap; gap: 6px 14px; padding: 4px 0; }\n  .f label.chk { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 500; color: var(--text); min-height: 32px; white-space: nowrap; margin: 0; }\n  .f .chk input { width: 18px; height: 18px; min-height: 0; padding: 0; margin: 0; flex: none; border-radius: 4px; }\n  .badge.ok { background: var(--ok-bg); color: var(--ok); }\n  .badge.accent { background: var(--accent-bg); color: var(--accent); }\n  .badge.warn { background: var(--warn-bg); color: var(--warn); }\n  .badge.bad { background: var(--bad-bg); color: var(--bad); }\n  .red { color: var(--bad); }\n  .monthnav { display: flex; align-items: center; justify-content: space-between; }\n  .monthnav b { font-size: 18px; }\n  .monthnav button { width: 44px; height: 44px; border: 0; border-radius: 12px; background: var(--chip); color: var(--text); font-size: 20px; cursor: pointer; }\n  .scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }\n  table { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }\n  th { text-align: left; color: var(--muted); font-weight: 500; font-size: 12px; padding: 8px 6px; border-bottom: 1px solid var(--line); white-space: nowrap; }\n  td { padding: 10px 6px; border-bottom: 1px solid var(--line); white-space: nowrap; }\n  tr.pick { cursor: pointer; }\n  tr.pick.on td { background: var(--accent-bg); }\n  td.num, th.num { text-align: right; }\n  .memo { font-size: 12px; color: var(--muted); white-space: normal; }\n  .small { font-size: 12px; color: var(--muted); font-weight: 400; margin-top: 2px; }\n  .small.red, .red .small { color: var(--bad); }\n  td { vertical-align: top; }\n  .kv { display: grid; grid-template-columns: 110px 1fr; gap: 8px 12px; font-size: 14px; }\n  .kv dt { color: var(--muted); }\n  .kv dd { margin: 0; }\n  .alert { background: var(--warn-bg); color: var(--warn); border-radius: 12px; padding: 12px 14px; font-size: 14px; margin-top: 14px; }\n  .alert.bad { background: var(--bad-bg); color: var(--bad); font-weight: 600; word-break: keep-all; }\n  #health .btn { display: inline-flex; align-items: center; margin: 8px 0 0; font-weight: 600; }\n" +
    "  .msg { margin-top: 10px; font-size: 14px; color: var(--muted); }\n  .msg.bad { color: var(--bad); }\n  .row { display: flex; gap: 8px; align-items: center; }\n  .row .field { flex: 1; font-size: 13px; height: 44px; }\n  .center { text-align: center; }\n  .card.pending { outline: 2px solid var(--warn); }\n  .req { display: flex; align-items: center; gap: 8px; padding: 10px 0; border-bottom: 1px solid var(--line); }\n  .req:last-child { border-bottom: 0; }\n  .req .who { flex: 1; min-width: 0; }\n  .req.join { flex-wrap: wrap; }\n  .issue { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--line); font-size: 15px; }\n  .issue input[type=checkbox] { width: 20px; height: 20px; }\n  .field.tiny { width: 120px; flex: 0 0 auto; height: 36px; padding: 0 8px; font-size: 14px; }\n  .btn.tiny { height: 36px; padding: 0 10px; font-size: 14px; }\n  .jmore { flex: 0 0 100%; order: 3; font-size: 14px; }\n  .jfirst { flex: 0 0 100%; order: 2; display: flex; gap: 6px; align-items: center; margin-top: 2px; }\n  .jmore summary { cursor: pointer; color: var(--accent); padding: 4px 0; }\n  .jmore .kvs { color: var(--muted); line-height: 1.6; margin: 4px 0 8px; }\n  .jmore .row { margin-top: 6px; }\n  .jmore .days { display: flex; flex-wrap: wrap; gap: 6px 12px; margin-top: 6px; }\n  .jmore .days label { display: flex; gap: 4px; align-items: center; }\n  textarea.field { width: 100%; min-height: 150px; padding: 10px 12px; font-size: 14px; line-height: 1.5; resize: vertical; }\n  .req .btn { height: 38px; padding: 0 12px; font-size: 14px; }\n  .sus { display: flex; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--line); font-size: 14px; }\n  .sus:last-child { border-bottom: 0; }\n  .sus .t { color: var(--muted); font-variant-numeric: tabular-nums; min-width: 42px; }\n  .sus .k { font-weight: 600; }\n  .dev { display: flex; justify-content: space-between; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--line); font-size: 14px; }\n  .dev:last-child { border-bottom: 0; }\n  .st { display: flex; align-items: center; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--line); }\n  .st:last-child { border-bottom: 0; }\n  .st .w { flex: 1; min-width: 0; }\n  .st .btn { height: 36px; padding: 0 12px; font-size: 13px; }\n  .chips { display: flex; gap: 6px; overflow-x: auto; padding: 12px 2px 0; -webkit-overflow-scrolling: touch; }\n  .chips button { flex: none; height: 32px; padding: 0 12px; border-radius: 999px; border: 1px solid var(--line); background: var(--card); color: var(--text); font: inherit; font-size: 13px; cursor: pointer; }\n  .chips button.on { background: var(--text); color: var(--card); border-color: var(--text); }\n  .mem { display: flex; align-items: center; gap: 8px; padding: 10px 0; border-bottom: 1px solid var(--line); }\n  .mem:last-child { border-bottom: 0; }\n  .mem .w { flex: 1; min-width: 0; }\n  .mem .btn { height: 34px; padding: 0 10px; font-size: 13px; }\n" +
    "  .grp { font-size: 13px; font-weight: 700; color: var(--muted); padding: 14px 0 2px; }\n  .grp:first-child { padding-top: 0; }\n  .rq { padding: 12px 0; border-bottom: 1px solid var(--line); }\n  .rq:last-child { border-bottom: 0; }\n  .rq .top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }\n  .rq .acts { display: flex; gap: 8px; margin-top: 10px; }\n  .rq .acts .btn { height: 38px; flex: 1; font-size: 14px; }\n  .steps { margin: 0 0 12px; padding-left: 20px; font-size: 14px; color: var(--muted); }\n  .steps li { margin-bottom: 4px; }\n  a { color: var(--accent); }\n  #refresh { flex: none; white-space: nowrap; }\n  h3.mini { font-size: 14px; margin: 18px 0 6px; }\n  h3.mini:first-of-type { margin-top: 4px; }\n  .preview { white-space: pre-wrap; background: var(--chip); border-radius: 12px; padding: 12px; font: inherit; font-size: 13px; margin: 10px 0 0; }\n  .row.btnrow { flex-wrap: wrap; }\n  .row .btn { flex: none; }\n  input.field[type=month] { font-size: 16px; }\n  .linkbtn { background: none; border: 0; color: var(--accent); font: inherit; font-size: 14px; padding: 10px 0 0; cursor: pointer; }\n  select.field { font-size: 16px; -webkit-appearance: none; appearance: none; }\n  .route { margin-top: 6px; font-size: 13px; }\n  .mgr .adminOnly { display: none !important; }\n  .f { margin-top: 10px; }\n  .f > label { display: block; font-size: 13px; color: var(--muted); margin-bottom: 4px; }\n  .f input, .f textarea { width: 100%; min-height: 44px; border: 1px solid var(--line); border-radius: 12px; background: var(--bg); color: var(--text); font: inherit; font-size: 16px; padding: 10px 12px; }\n  .f textarea { resize: vertical; }\n  .f .row input { flex: 1; min-width: 0; }\n  .hrp { width: 100%; text-align: left; background: none; border: 0; border-bottom: 1px solid var(--line); color: inherit; font: inherit; cursor: pointer; }\n  .hrp .d { min-width: 0; }\n  .hrmeta { font-size: 14px; color: var(--muted); line-height: 1.6; margin: 0 0 4px; word-break: keep-all; }\n  .hrmeta b { color: var(--text); font-weight: 600; }\n  a.btn { display: flex; align-items: center; justify-content: center; text-decoration: none; margin-top: 8px; }\n  .row.wrap2 { flex-wrap: wrap; }\n  .row.wrap2 .field { min-width: 120px; }\n  .offrow { padding: 10px 0; border-bottom: 1px solid var(--line); font-size: 14px; }\n  .offrow:last-child { border-bottom: 0; }\n  .offrow .days { color: var(--muted); font-size: 13px; margin-top: 2px; }\n  .offrow .days b { color: var(--warn); }\n  .grp .btn { height: 32px; padding: 0 12px; font-size: 13px; margin-left: 8px; }\n  /* 근무표 탭: 사람 × 날짜. 칸 색은 휴무표 탭 색칠 규칙과 같아요(먼저 맞는 규칙 하나만) */\n  :root {\n" +
    "    --g-sun: #fef2f2; --g-sat: #eff6ff; --g-sunt: #dc2626; --g-satt: #2563eb; --g-today: #fde68a; --g-todayt: #111827; --g-todayl: #f59e0b;\n    --g-late: #c62828; --g-abs: #fecaca; --g-sub: #fef3c7; --g-half: #ede9fe; --g-mon: #dcfce7; --g-alt: #cffafe; --g-wish: #f1f5f9; --g-off: #dbeafe; --g-out: #e5e7eb; --g-etc: #ffedd5;\n  }\n  @media (prefers-color-scheme: dark) {\n    :root {\n      --g-sun: #2a1618; --g-sat: #141d33; --g-sunt: #ff7b7b; --g-satt: #7aa2ff; --g-today: #a16207; --g-todayt: #ffffff;\n      --g-late: #ff7b7b; --g-abs: #5b1d1d; --g-sub: #4a3a10; --g-half: #352a5c; --g-mon: #163d26; --g-alt: #0f3d45; --g-wish: #262b33; --g-off: #1b2f55; --g-out: #2a2f38; --g-etc: #4a2a12;\n    }\n  }\n  .tabs button { padding: 0 2px; white-space: nowrap; }\n  @media (max-width: 360px) { .tabs button { font-size: 14px; } }\n  .gwrap { overflow-x: auto; -webkit-overflow-scrolling: touch; border: 1px solid var(--line); border-radius: 12px; }\n  table.gtab { width: auto; border-collapse: separate; border-spacing: 0; font-size: 12px; }\n  .gtab th, .gtab td { padding: 0; border: 0; border-right: 1px solid var(--line); border-bottom: 1px solid var(--line); text-align: center; vertical-align: middle; white-space: normal; color: var(--text); }\n  .gtab thead th { font-size: 12px; font-weight: 700; line-height: 1.15; padding: 5px 0 4px; min-width: 42px; }\n  .gtab thead th .dw { display: block; font-size: 10px; font-weight: 500; opacity: .8; }\n  .gtab .nm { position: sticky; left: 0; z-index: 1; background: var(--card); text-align: left; padding: 4px 6px 4px 8px; min-width: 76px; max-width: 96px; font-size: 13px; font-weight: 700; word-break: keep-all; }\n  .gtab .nm .small { margin: 0; }\n  .gtab tfoot > tr > * { border-bottom: 0; }\n  .gtab tr > :last-child { border-right: 0; }\n  .gtab td.c { min-width: 42px; height: 38px; padding: 2px; font-size: 11px; font-weight: 600; line-height: 1.15; word-break: keep-all; overflow-wrap: anywhere; }\n  .gtab td.edit { cursor: pointer; }\n  .gtab td.edit:active, .gtab td.picked { outline: 2px solid var(--accent); outline-offset: -2px; }\n  .gtab th.sun { color: var(--g-sunt); }\n  .gtab th.sat { color: var(--g-satt); }\n  .gtab th.today { background: var(--g-today); color: var(--g-todayt); }\n  .gtab td.sun { background: var(--g-sun); }\n  .gtab td.sat { background: var(--g-sat); }\n  .gtab td.today { box-shadow: inset 2px 0 var(--g-todayl), inset -2px 0 var(--g-todayl); }\n  .gtab td.k-late { color: var(--g-late); font-weight: 700; }\n  .gtab td.k-abs { background: var(--g-abs); font-weight: 800; }\n  .gtab td.k-sub { background: var(--g-sub); }\n  .gtab td.k-half { background: var(--g-half); }\n  .gtab td.k-mon { background: var(--g-mon); }\n  .gtab td.k-alt { background: var(--g-alt); }\n  .gtab td.k-wish { background: var(--g-wish); font-style: italic; }\n  .gtab td.k-off { background: var(--g-off); }\n  .gtab td.k-etc { background: var(--g-etc); }\n  .gtab td.k-q { font-style: italic; }\n  .gtab td.why { text-decoration: underline dotted; }\n" +
    "  .gtab td.reg { color: var(--muted); font-weight: 400; }\n  .gtab td.out { background: var(--g-out); color: var(--muted); font-weight: 400; }\n  .gtab tfoot th, .gtab tfoot td { font-size: 11px; font-weight: 400; color: var(--muted); height: 28px; }\n  .gtab tfoot td.over { color: var(--bad); font-weight: 800; }\n  .glegend { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 12px; color: var(--muted); margin-top: 10px; }\n  .glegend i { display: inline-block; width: 12px; height: 12px; border-radius: 3px; border: 1px solid var(--line); vertical-align: -2px; margin-right: 4px; }\n  .gpick { position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 50; background: rgba(0,0,0,.35); display: flex; align-items: flex-end; justify-content: center; }\n  .gpick-box { width: 100%; max-width: 480px; background: var(--card); border-radius: 18px 18px 0 0; padding: 18px 16px calc(16px + env(safe-area-inset-bottom)); box-shadow: 0 -4px 24px rgba(0,0,0,.18); }\n  .gpick-btns { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 14px; }\n  .gpick-btns .btn { padding: 0 4px; }\n  .gpick-btns .btn.now { outline: 2px solid var(--accent); outline-offset: -2px; opacity: 1; }\n  [hidden] { display: none !important; }\n  @media (max-width: 420px) { .stat b { font-size: 19px; } .person .n { min-width: 52px; } }\n  /* 마지막으로 본 [오늘]을 먼저 보여 주는 동안: 누르는 것은 잠깐 막아요(최신 내용이 오면 풀려요) */\n  body.stale #tab-today button, body.stale #tab-today a.btn, body.stale .tabs { pointer-events: none; opacity: .55; }\n  #staleBar { margin: 0 4px 10px; }\n  #perfLine { margin: 14px 4px 0; color: var(--muted, #6b7280); font-size: 12px; }\n</style>\n</head>\n<body>\n<main class=\"wrap\">\n\n  <section id=\"login\" class=\"card\" style=\"max-width:380px;margin:12vh auto 0\">\n    <h2>출퇴근 관리</h2>\n    <p class=\"sub\" style=\"margin:0 0 14px\" id=\"loginHint\">사장님(관리자)은 [설정] 시트의 관리자PIN을 넣어주세요.</p>\n    <form id=\"loginForm\">\n      <div id=\"mgrRow\" hidden style=\"margin-bottom:8px\"><select class=\"field\" id=\"mgrName\" aria-label=\"점장 이름\"></select></div>\n      <input class=\"field\" id=\"apin\" type=\"password\" inputmode=\"numeric\" autocomplete=\"off\" placeholder=\"관리자 비밀번호\">\n      <label class=\"sub\" style=\"display:flex;gap:6px;align-items:center;margin-top:10px\"><input type=\"checkbox\" id=\"aremember\"> 이 폰에서 기억하기 (사장님 폰에서만. 폰 잠금을 꼭 걸어 두세요)</label>\n      <button class=\"btn wide\" style=\"margin-top:10px\">들어가기</button>\n    </form>\n    <p class=\"msg\" id=\"loginMsg\"></p>\n    <button class=\"linkbtn\" id=\"loginMode\" type=\"button\">점장이에요 (이름 + 내 비밀번호로 들어가기)</button>\n  </section>\n\n  <div id=\"app\" hidden>\n    <div class=\"row\" style=\"justify-content:space-between\">\n      <div><h1 id=\"store\">출퇴근 관리</h1><div class=\"sub\" id=\"now\"></div><div class=\"sub\" id=\"roleTag\" hidden></div></div>\n      <button class=\"btn ghost\" id=\"refresh\">새로고침</button>\n    </div>\n" +
    "    <div id=\"health\"></div><!-- 앱 상태 빨간 띠(관리자만): 자동 실행 멈춤 · 텔레그램 실패 · 웹 앱 예전 버전 -->\n    <div class=\"alert\" id=\"dupWarn\" hidden></div>\n    <div class=\"alert\" id=\"ghostWarn\" hidden></div>\n    <div class=\"alert\" id=\"weak\" hidden>관리자 비밀번호가 0000이거나 6자리보다 짧아요. 시트 [설정] 탭에서 6자리 이상으로 바꿔주세요.</div>\n    <div class=\"alert\" id=\"noPlace\" hidden></div>\n    <div class=\"alert\" id=\"placeHint\" hidden></div><!-- 같은 매장에서 비슷한 거리의 '매장 밖'이 여러 번: 매장 위치를 다시 등록하라고 -->\n    <div class=\"alert\" id=\"notStarted\" hidden></div>\n    <div class=\"alert\" id=\"noStaffCode\" hidden>직원 코드를 아직 안 정했어요. 직원 화면 링크가 새어 나가면 누구나 직원 이름 목록을 볼 수 있어요. <b>[설정] 탭 → 직원 코드</b>에서 정하고, 직원들에게 링크와 따로 알려 주세요.</div>\n    <div class=\"alert\" id=\"noOld\" hidden><b>예전 휴무표를 아직 안 가져왔어요.</b> 지금은 월차(이월·부여)가 0부터 시작해요. 올해 1월부터의 기록을 가져오면 월차가 이어서 계산돼요.\n      <button class=\"btn tiny\" id=\"noOldGo\" type=\"button\">가져오기로 가기</button></div>\n\n    <nav class=\"tabs\">\n      <button data-tab=\"today\" class=\"on\">오늘</button>\n      <button data-tab=\"grid\">근무표</button>\n      <button data-tab=\"month\">월별</button>\n      <button data-tab=\"off\">휴무</button>\n      <button data-tab=\"hr\">직원</button>\n      <button data-tab=\"set\">설정</button>\n    </nav>\n\n    <section id=\"tab-today\">\n      <p class=\"msg\" id=\"staleBar\" hidden>마지막으로 본 내용이에요. 최신 내용으로 바꾸는 중…</p>\n      <div class=\"card pending adminOnly\" id=\"joinCard\" hidden>\n        <h2>새 입사 등록 <span class=\"badge warn\" id=\"joinCount\"></span></h2>\n        <p class=\"sub\" style=\"margin:0 0 6px\">직원이 앱에서 입사 정보를 보냈어요. 승인하면 [직원]·휴무표에 들어가고, 그 폰과 직원이 정한 비밀번호로 바로 출근을 찍어요. <b>[자세히 보고 고치기]</b>에서 지점·입사일·쉬는 요일을 정할 수 있어요. 반려하면 보낸 정보(주민번호 등)는 지우고, 이유를 신입 폰에 보여줘요.</p>\n        <div id=\"joins\"></div>\n      </div>\n      <div class=\"alert\" id=\"waitingBar\" hidden></div>\n      <div class=\"card adminOnly\" id=\"dueCard\" hidden>\n        <h2>곧 끝나는 수습·계약·현금</h2>\n        <p class=\"sub\" style=\"margin:0 0 6px\">30일 안에 끝나요. 수습·계약은 이어서 쓰면 인사 카드에서 날짜를 고치고, 끝내면 퇴사 처리(계약 만료)를 해 주세요. 현금은 계좌를 받아 인사 카드에 넣어 주세요.</p>\n        <div id=\"dueList\"></div>\n      </div>\n      <p class=\"msg\" id=\"joinMsg\" style=\"margin:14px 4px 0\"></p>\n      <div class=\"card pending\" id=\"pendingCard\" hidden>\n        <h2>새 폰 승인 요청</h2>\n        <p class=\"sub\" style=\"margin:0 0 6px\">직원이 등록 안 된 폰으로 찍으려고 했어요. 폰을 바꾼 거면 <b>[바꾸기]</b>(예전 폰으로는 안 찍혀요), 개인폰·업무폰처럼 두 대를 쓰는 사람이면 <b>[추가]</b>를 누르세요(2대까지).</p>\n        <p class=\"sub\" id=\"pendingTry\" style=\"margin:0 0 6px\" hidden>매장 근처에서 출근을 누르다 막혔으면 그 시각이 보여요. <b>[이 시각으로 출근 적기]</b>를 누르면 그 시각으로 출근이 적혀요(폰 승인은 따로 해요).</p>\n        <div id=\"pending\"></div>\n      </div>\n" +
    "      <p class=\"msg\" id=\"pendingMsg\" style=\"margin:14px 4px 0\"></p>\n      <div class=\"card pending\" id=\"reqCard\" hidden>\n        <h2>직원 요청 <span class=\"badge warn\" id=\"reqCount\"></span></h2>\n        <div id=\"reqs\"></div>\n      </div>\n      <p class=\"msg\" id=\"reqMsg\" style=\"margin:14px 4px 0\"></p>\n      <div class=\"card\"><div class=\"stats\" id=\"stats\"></div></div>\n      <div class=\"chips\" id=\"storeChips\"></div>\n      <div class=\"card\" id=\"people\"></div>\n      <div class=\"card\" id=\"noticeCard\">\n        <h2>공지 <span class=\"badge warn\" id=\"noticeUnread\" hidden></span></h2>\n        <p class=\"sub\" style=\"margin:0 0 4px\">직원 화면 맨 위에 보여요. 직원이 [확인했어요]를 누르면 누가 언제 읽었는지 여기서 봐요(텔레그램을 켠 직원에게는 바로 알림이 가요).</p>\n        <div class=\"f\"><label for=\"nText\">내용</label><textarea id=\"nText\" rows=\"3\" maxlength=\"1000\" placeholder=\"예: 이번 주 토요일은 재고 조사라 30분 일찍 출근해 주세요.\"></textarea></div>\n        <div class=\"f\"><label>대상 <span class=\"small\">(안 고르면 전체)</span></label><div class=\"checks\" id=\"nTo\"></div></div>\n        <button class=\"btn wide\" id=\"nSend\" style=\"margin-top:8px\">공지 올리기</button>\n        <p class=\"msg\" id=\"nMsg\"></p>\n        <div id=\"nList\"></div>\n      </div>\n      <div class=\"card\" id=\"suspectCard\" hidden>\n        <h2>오늘 의심 기록 <span class=\"badge bad\" id=\"suspectCount\"></span></h2>\n        <div id=\"suspects\"></div>\n        <p class=\"sub\" style=\"margin:10px 0 0\">지난 기록은 시트의 [의심기록] 탭에 모두 남아 있어요.</p>\n      </div>\n      <p id=\"perfLine\"></p>\n    </section>\n\n    <section id=\"tab-grid\" hidden>\n      <div class=\"card\">\n        <div class=\"monthnav\">\n          <button id=\"gPrev\" aria-label=\"이전 달\">‹</button>\n          <b id=\"gYm\"></b>\n          <button id=\"gNext\" aria-label=\"다음 달\">›</button>\n        </div>\n        <div class=\"chips\" id=\"gStores\"></div>\n      </div>\n      <div class=\"card\" id=\"gCard\">\n        <h2><span id=\"gTitle\">근무표</span> <span class=\"badge ok\" id=\"gClosed\" hidden>마감함</span></h2>\n        <p class=\"sub\" id=\"gSub\" style=\"margin:0 0 10px\"></p>\n        <div class=\"gwrap\" id=\"gWrap\" hidden><table class=\"gtab\" id=\"gTable\"></table></div>\n        <div class=\"glegend\" id=\"gLegend\" hidden>\n" +
    "          <span><i style=\"background:var(--g-off)\"></i>휴무·휴직</span><span><i style=\"background:var(--g-mon)\"></i>월차</span>\n          <span><i style=\"background:var(--g-half)\"></i>반차</span><span><i style=\"background:var(--g-alt)\"></i>대체</span>\n          <span><i style=\"background:var(--g-abs)\"></i>결근</span><span><i style=\"background:var(--g-sub)\"></i>대타</span>\n          <span><i style=\"background:var(--g-etc)\"></i>병가·경조·예비군·무급·기타</span>\n          <span><i style=\"background:var(--g-wish)\"></i>휴무?·병가? 등(고른 날)</span><span>밑줄 = 사유 있음(누르면 보여요)</span><span><b style=\"color:var(--g-late)\">10:07</b> 지각</span>\n          <span><i style=\"background:var(--g-out)\"></i>입사 전·퇴사 뒤</span><span>쉼 = [직원] 탭 요일 휴무</span>\n        </div>\n        <p class=\"sub\" id=\"gHol\" hidden style=\"margin:8px 0 0\"></p>\n        <button class=\"btn ghost wide adminOnly\" id=\"gMake\" hidden style=\"margin-top:10px\"></button>\n        <p class=\"msg\" id=\"gMsg\"></p>\n      </div>\n      <div class=\"gpick\" id=\"gPick\" hidden>\n        <div class=\"gpick-box\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"gPickTitle\">\n          <h2 id=\"gPickTitle\" style=\"margin:0;font-size:17px\"></h2>\n          <p class=\"sub\" id=\"gPickNow\" style=\"margin:4px 0 0\"></p>\n          <input type=\"text\" id=\"gPickWhy\" maxlength=\"40\" placeholder=\"사유 (병가·기타 등을 고를 때, 안 적어도 돼요)\" aria-label=\"사유\" style=\"width:100%;height:40px;margin-top:10px;border-radius:10px;border:1px solid var(--line);padding:0 10px;font:inherit;font-size:15px;background:var(--bg);color:var(--text)\">\n          <div class=\"gpick-btns\" id=\"gPickBtns\"></div>\n          <p class=\"msg\" id=\"gPickMsg\"></p>\n          <button class=\"btn ghost wide\" id=\"gPickClose\" type=\"button\" style=\"margin-top:6px\">닫기</button>\n        </div>\n      </div>\n    </section>\n\n    <section id=\"tab-month\" hidden>\n      <div class=\"card\">\n        <div class=\"monthnav\">\n          <button id=\"prev\" aria-label=\"이전 달\">‹</button>\n          <b id=\"ymLabel\"></b>\n          <button id=\"next\" aria-label=\"다음 달\">›</button>\n        </div>\n      </div>\n      <div class=\"alert\" id=\"prevOpen\" hidden></div>\n      <div class=\"card\" id=\"issueCard\">\n        <h2>확인할 것 <span class=\"badge warn\" id=\"issueCount\" hidden></span></h2>\n        <p class=\"sub\" style=\"margin:0 0 8px\">이 달 휴무표에 <b>'결근?'</b>으로 적힌 날과 퇴근·출근을 안 찍은 날이에요. 결근?은 그대로 두면 그 달 만근이 깨져요.\n          <span class=\"adminOnly\">여러 날을 체크해서 한 번에 바꿀 수 있어요(바꾼 기록은 그 칸 메모에 남아요).</span></p>\n        <div id=\"issueList\"></div>\n        <div class=\"row btnrow adminOnly\" id=\"issueActs\" hidden style=\"margin-top:8px\">\n          <button class=\"btn\" data-fix=\"무급\">무급으로</button><button class=\"btn ghost\" data-fix=\"휴무\">휴무로</button><button class=\"btn ghost\" data-fix=\"월차\">월차로</button>\n          <button class=\"btn ghost\" data-fix=\"\">지우기(나온 날)</button><button class=\"btn ghost\" data-fix=\"결근\">결근 확정</button>\n" +
    "        </div>\n        <div class=\"adminOnly\" id=\"closeBox\" style=\"margin-top:12px;border-top:1px solid var(--line);padding-top:10px\">\n          <h3 class=\"mini\" style=\"margin-top:0\">월 마감 <span class=\"badge ok\" id=\"closeBadge\" hidden>마감함</span></h3>\n          <p class=\"sub\" id=\"closeState\" style=\"margin:0 0 8px\"></p>\n          <button class=\"btn wide\" id=\"closeBtn\" hidden></button>\n          <button class=\"btn ghost wide\" id=\"openBtn\" hidden>마감 취소 (다시 고칠 수 있게)</button>\n        </div>\n        <p class=\"msg\" id=\"issueMsg\"></p>\n      </div>\n      <div class=\"card\" id=\"leaveCard\">\n        <h2>월차 현황</h2>\n        <p class=\"sub\" style=\"margin:0 0 8px\">이 달 이월·받은 것·쓴 날·남은 것과 만근 여부예요(휴무표 탭에 계산된 값 그대로). <span class=\"adminOnly\"><b>받음</b>은 사장님이 정할 수 있어요(자동 = 전달이 만근이면 1개).</span></p>\n        <button class=\"btn ghost wide\" id=\"leaveShow\">이 달 월차 현황 보기</button>\n        <div class=\"scroll\" style=\"margin-top:10px\"><table id=\"leaveTable\"></table></div>\n        <button class=\"btn ghost wide adminOnly\" id=\"leaveExport\" style=\"margin-top:10px\">1년 월차 현황 탭 만들기</button>\n        <p class=\"msg\" id=\"leaveMsg\"></p>\n      </div>\n      <div class=\"card\" id=\"supCard\">\n        <h2>지원 근무 <span class=\"small\" id=\"supCount\"></span></h2>\n        <p class=\"sub\" style=\"margin:0 0 8px\">소속 매장이 아닌 <b>다른 매장에서 일한 날</b>이에요. 누가 어디로 몇 번 갔는지, 매장마다 지원을 몇 번 받았는지 봐요. 다른 매장에서 출근을 찍으면 휴무표 그날 칸에 그 매장 이름이 저절로 적혀요(직접 적어도 세요).</p>\n        <div class=\"row btnrow\"><button class=\"btn ghost\" id=\"supMonth\">이 달</button><button class=\"btn ghost\" id=\"supYear\">올해 전체</button><button class=\"btn ghost adminOnly\" id=\"supExport\">지원 탭 만들기</button></div>\n        <div id=\"supList\" style=\"margin-top:8px\"></div>\n        <p class=\"msg\" id=\"supMsg\"></p>\n      </div>\n      <div class=\"card\">\n        <h2>직원별 합계</h2>\n        <div class=\"scroll\"><table id=\"sumTable\"></table></div>\n        <button class=\"btn ghost wide adminOnly\" id=\"export\" style=\"margin-top:14px\">정산 시트로 만들기</button>\n        <p class=\"msg\" id=\"exportMsg\"></p>\n      </div>\n      <div class=\"card\">\n        <h2 id=\"detailTitle\">날짜별 기록</h2>\n        <div class=\"scroll\"><table id=\"detailTable\"></table></div>\n      </div>\n      <div class=\"card\" id=\"yearCard\">\n        <h2>직원 1년 보기</h2>\n        <p class=\"sub\" style=\"margin:0 0 10px\">한 사람의 1년을 달마다 한눈에 봐요(근무·지각·휴무·월차·결근?). 휴무표 탭을 하나씩 열어볼 필요 없어요.</p>\n        <div class=\"row\"><select class=\"field\" id=\"yrName\" aria-label=\"직원\"></select><select class=\"field\" id=\"yrYear\" aria-label=\"연도\" style=\"flex:0 0 100px\"></select><button class=\"btn\" id=\"yrGo\">보기</button></div>\n        <div class=\"scroll\" style=\"margin-top:10px\"><table id=\"yrTable\"></table></div>\n        <div class=\"small\" id=\"yrFull\" style=\"margin-top:8px;line-height:1.6\"></div>\n" +
    "        <button class=\"btn ghost wide adminOnly\" id=\"yrExport\" style=\"margin-top:14px\">1년 요약 시트 만들기 (전 직원)</button>\n        <p class=\"sub adminOnly\" style=\"margin:6px 0 0\">시트에 '연간 2026' 탭이 생겨요. 한 사람 한 달이 한 줄이라, 이름 칸 필터로 그 사람 1년만 볼 수 있어요.</p>\n        <p class=\"msg\" id=\"yrMsg\"></p>\n      </div>\n    </section>\n\n    <section id=\"tab-off\" hidden>\n      <div class=\"card\">\n        <h2 id=\"offTitle\">다음 달 휴무</h2>\n        <p class=\"sub\" id=\"offSub\" style=\"margin:0 0 6px\"></p>\n        <button class=\"btn ghost adminOnly\" id=\"wishToday\" style=\"margin:4px 0 6px\" hidden></button>\n        <div id=\"offStores\"><p class=\"sub\">불러오는 중…</p></div>\n        <p class=\"msg\" id=\"offMsg\"></p>\n      </div>\n      <div class=\"card adminOnly\">\n        <h2>휴무표 만들기</h2>\n        <p class=\"sub\" style=\"margin:0 0 10px\">원하는 달의 휴무표 탭을 바로 만들어요. 이미 있으면 빠진 직원만 넣고 공휴일 표시·색칠을 다시 맞춰요.\n          (보통은 매달 20일에 다음 달 것이 저절로 생겨요)</p>\n        <div class=\"row\"><input class=\"field\" type=\"month\" id=\"mkYm\" aria-label=\"만들 달\"><button class=\"btn\" id=\"mkMonth\">만들기</button></div>\n        <p class=\"msg\" id=\"mkMsg\"></p>\n      </div>\n    </section>\n\n    <section id=\"tab-hr\" hidden>\n      <div class=\"card\" id=\"hrListCard\">\n        <h2>직원 <span class=\"small\" id=\"hrCount\"></span></h2>\n        <p class=\"sub\" id=\"hrIntro\" style=\"margin:0 0 8px\">이름을 누르면 인사 카드(입사일·이동 기록·연락처·계좌·비고)를 봐요. 시트 [인사] 탭과 같은 내용이에요.\n          새 직원은 직원 화면 <b>[처음 오셨나요? 입사 등록]</b>으로 직접 넣고, 사장님은 [오늘] 탭에서 승인만 하면 돼요.</p>\n        <div class=\"row btnrow\">\n          <button class=\"btn ghost\" id=\"hrAllContact\">모두 연락처 저장</button>\n          <button class=\"btn ghost\" id=\"hrRoster\" hidden>근로자 명부 만들기</button>\n          <label class=\"sub\" style=\"display:flex;gap:6px;align-items:center\"><input type=\"checkbox\" id=\"hrShowOut\"> <span id=\"hrShowOutLabel\">지난 퇴사자도</span></label>\n        </div>\n        <div id=\"hrAllOut\"></div>\n        <p class=\"msg\" id=\"hrRosterMsg\" hidden></p>\n        <p class=\"msg bad\" id=\"hrKeep\" hidden></p>\n        <p class=\"msg\" id=\"hrNoEnd\" hidden></p>\n        <div id=\"hrList\" style=\"margin-top:8px\"></div>\n        <p class=\"msg\" id=\"hrMsg\"></p>\n      </div>\n" +
    "      <div class=\"card\" id=\"hrCard\" hidden>\n        <button class=\"btn ghost\" id=\"hrBack\" style=\"height:36px;font-size:14px\">← 직원 목록</button>\n        <h2 id=\"hrName\" style=\"margin-top:12px\"></h2>\n        <p class=\"hrmeta\" id=\"hrMeta\"></p>\n        <form id=\"hrForm\" autocomplete=\"off\">\n          <div class=\"f\"><label for=\"hStart\">입사일</label><input type=\"date\" id=\"hStart\"></div>\n          <div class=\"f\"><label for=\"hProb\">수습 끝 <span class=\"small\">(수습 마지막 날, 없으면 비워요)</span></label><input type=\"date\" id=\"hProb\"></div>\n          <div class=\"f\"><label for=\"hContract\">계약 끝 <span class=\"small\">(기간을 정한 계약만, 정규직이면 비워요)</span></label><input type=\"date\" id=\"hContract\"></div>\n          <div class=\"f\"><label for=\"hRrn\">주민등록번호 <span class=\"small\">(13자리를 넣으면 바뀌어요)</span></label>\n            <div class=\"row\"><input type=\"text\" id=\"hRrn\" inputmode=\"numeric\" maxlength=\"14\"><button class=\"btn ghost\" type=\"button\" id=\"hRrnShow\">전체 보기</button></div></div>\n          <div class=\"f\"><label for=\"hPhone\">휴대폰</label><input type=\"tel\" id=\"hPhone\" maxlength=\"16\"></div>\n          <div class=\"f\"><label for=\"hPhone2\">추가 휴대폰 <span class=\"small\">(2개까지, 쉼표로. 번호 뒤에 메모)</span></label><input type=\"text\" id=\"hPhone2\" maxlength=\"70\" placeholder=\"010-0000-0000 업무용\"></div>\n          <div class=\"f\"><label for=\"hAddr\">주소</label><input type=\"text\" id=\"hAddr\" maxlength=\"120\"></div>\n          <label class=\"sub\" style=\"display:flex;gap:6px;align-items:center;margin:6px 0\"><input type=\"checkbox\" id=\"hCash\"> 계좌가 없어요 — 현금으로 줘요</label>\n          <div class=\"f\" id=\"wCashUntil\" hidden><label for=\"hCashUntil\">언제까지 현금 <span class=\"small\">(계좌를 받기로 한 날)</span></label><input type=\"date\" id=\"hCashUntil\"></div>\n          <div class=\"f\"><label for=\"hBank\">은행</label><input type=\"text\" id=\"hBank\" maxlength=\"20\"></div>\n          <div class=\"f\"><label for=\"hAccount\">계좌번호</label><input type=\"text\" id=\"hAccount\" maxlength=\"30\"></div>\n          <div class=\"f\"><label for=\"hHolder\">예금주</label><input type=\"text\" id=\"hHolder\" maxlength=\"20\"></div>\n          <div class=\"f\"><label for=\"hEmergency\">비상연락처</label><input type=\"text\" id=\"hEmergency\" maxlength=\"60\"></div>\n          <div class=\"f\"><label for=\"hMemo\">비고</label><textarea id=\"hMemo\" rows=\"3\" maxlength=\"500\" placeholder=\"계약서, 보건증, 특이사항 등\"></textarea></div>\n          <div class=\"f\" id=\"hDocsBox\"><label>입사 서류 <span class=\"small\">(받은 것만 체크. 항목은 [설정] 탭 시트의 입사서류목록)</span></label><div class=\"checks\" id=\"hDocs\"></div></div>\n          <div class=\"f\" id=\"hOffbBox\" hidden><label>퇴사 정리 <span class=\"small\">(돌려받은 것·끝낸 것만 체크)</span></label><div class=\"checks\" id=\"hOffb\"></div></div>\n          <button class=\"btn wide\" type=\"submit\" id=\"hSave\" style=\"margin-top:12px\">저장</button>\n        </form>\n        <button class=\"btn ghost wide\" id=\"hContact\" style=\"margin-top:8px\">폰 연락처에 저장</button>\n        <div id=\"hContactOut\"></div>\n        <div id=\"hActs\">\n          <h3 class=\"mini\">지점 이동</h3>\n          <p class=\"sub\" id=\"hMoveDue\" hidden style=\"margin:0 0 6px\"></p>\n          <p class=\"sub\" style=\"margin:0 0 6px\">[직원] 매장이 바뀌고, 이번 달·다음 달 휴무표 줄이 기록째 새 지점으로 옮겨가요. 이동 기록에 날짜가 남아요.\n            <b>앞날을 고르면 예약</b>이 돼서 그날 새벽에 자동으로 옮기고, 본인에게도 알려요.</p>\n          <div class=\"row wrap2\"><select class=\"field\" id=\"hMoveStore\" aria-label=\"옮길 지점\"></select><input type=\"date\" class=\"field\" id=\"hMoveDate\" aria-label=\"이동하는 날\"><button class=\"btn\" id=\"hMove\">이동</button></div>\n          <button class=\"btn ghost wide\" id=\"hMoveCancel\" hidden style=\"margin-top:8px\">이동 예약 취소</button>\n          <button class=\"btn ghost wide\" id=\"hMoveUndo\" hidden style=\"margin-top:8px\"></button>\n          <h3 class=\"mini\">휴직</h3>\n          <p class=\"sub\" id=\"hAwayNow\" hidden style=\"margin:0 0 6px\"></p>\n          <p class=\"sub\" style=\"margin:0 0 6px\">오래 쉬는 기간(병가·개인 사정 등)을 넣어요. 그동안은 미출근 알림과 '결근?'이 없고, 휴무표 칸에 '휴직'이 적혀요. 휴직이 낀 달은 만근이 아니라서 다음 달 월차가 0개로 계산돼요(주려면 [월별] → 월차 현황에서 '받음'을 1개로). <b>출산휴가·육아휴직·산재(일하다 다치거나 병남)로 쉬는 거면 법에서 출근한 것으로 봐요.</b> 이때는 받음을 꼭 1개로 바꿔 주세요.</p>\n          <div class=\"row wrap2\"><input type=\"date\" class=\"field\" id=\"hAwayFrom\" aria-label=\"휴직 첫날\"><input type=\"date\" class=\"field\" id=\"hAwayTo\" aria-label=\"휴직 마지막 날\"></div>\n          <div class=\"row wrap2\" style=\"margin-top:6px\"><input type=\"text\" class=\"field\" id=\"hAwayWhy\" maxlength=\"40\" placeholder=\"사유 (예: 병가)\" aria-label=\"휴직 사유\"><button class=\"btn ghost\" id=\"hAway\">휴직 넣기</button></div>\n          <button class=\"btn ghost wide\" id=\"hAwayEnd\" hidden style=\"margin-top:8px\"></button>\n" +
    "          <h3 class=\"mini\">퇴사 처리</h3>\n          <p class=\"sub\" id=\"hLeaving\" hidden style=\"margin:0 0 6px\"></p>\n          <p class=\"sub\" style=\"margin:0 0 6px\"><b>마지막 근무일</b>을 골라주세요. 지난 날이면 바로 퇴사 처리되고, 오늘이나 앞날이면 그날까지 출퇴근을 찍을 수 있고 <b>다음 날 자동으로</b> 퇴사 처리돼요.\n            퇴사한 달 휴무표에는 그대로 남고 다음 달부터 빠져요. 기록과 인사 카드는 남아요.</p>\n          <div class=\"row wrap2\"><input type=\"date\" class=\"field\" id=\"hRetireDate\" aria-label=\"마지막 근무일\"><select class=\"field\" id=\"hRetireWhy\" aria-label=\"퇴사 사유\"></select></div>\n          <p class=\"sub red\" id=\"hRetireWarn\" hidden style=\"margin:6px 0 0\"></p>\n          <div class=\"row wrap2\" style=\"margin-top:6px\"><input type=\"text\" class=\"field\" id=\"hRetireText\" maxlength=\"40\" placeholder=\"기타 사유 (예: 가족 사정으로 이사)\" aria-label=\"기타 퇴사 사유\" hidden><button class=\"btn ghost\" id=\"hRetire\">퇴사 처리</button></div>\n          <button class=\"btn ghost wide\" id=\"hLeaveCancel\" hidden style=\"margin-top:8px\">퇴사 예정 취소</button>\n        </div>\n        <h3 class=\"mini\">이름 바꾸기</h3>\n        <p class=\"sub\" style=\"margin:0 0 6px\">이름이 틀렸거나 같은 이름이 있어서 구분을 붙일 때 써요. [직원]·[인사]·휴무표·출퇴근기록·요청까지 한꺼번에 바뀌어요.</p>\n        <button class=\"btn ghost wide\" id=\"hRename\">이름 바꾸기</button>\n        <div id=\"hGone\" hidden>\n          <h3 class=\"mini\">마지막 근무일·퇴사 사유 고치기</h3>\n          <p class=\"sub\" style=\"margin:0 0 6px\" id=\"hEndNote\">퇴사일이 비었거나 틀렸으면 실제 마지막 근무일을 넣어요. 그달 휴무표 명단에 들어가고(그달 중간에 퇴사했으면 그달에 나와요), 뒤 달에서는 빠져요.</p>\n          <div class=\"row wrap2\"><input type=\"date\" class=\"field\" id=\"hEndDate\" aria-label=\"마지막 근무일\"><select class=\"field\" id=\"hEndWhy\" aria-label=\"퇴사 사유\"></select></div>\n          <p class=\"sub red\" id=\"hEndWarn\" hidden style=\"margin:6px 0 0\"></p>\n          <div class=\"row wrap2\" style=\"margin-top:6px\"><input type=\"text\" class=\"field\" id=\"hEndText\" maxlength=\"40\" placeholder=\"기타 사유 (예: 가족 사정으로 이사)\" aria-label=\"기타 퇴사 사유\" hidden><button class=\"btn ghost\" type=\"button\" id=\"hEndFix\">고치기</button></div>\n          <h3 class=\"mini\">퇴사 취소</h3>\n          <p class=\"sub\" style=\"margin:0 0 6px\">잘못 퇴사 처리했거나 다시 다니게 됐을 때 눌러요. 앱 명단과 이번 달 휴무표에 다시 들어가요.</p>\n          <button class=\"btn ghost wide\" id=\"hUnretire\">퇴사 취소 (다시 근무)</button>\n        </div>\n        <p class=\"msg\" id=\"hMsg\"></p>\n      </div>\n    </section>\n\n    <section id=\"tab-set\" hidden>\n      <div class=\"card adminOnly\">\n        <h2>앱 시작일</h2>\n        <p class=\"sub\" id=\"startState\" style=\"margin:0 0 8px\"></p>\n        <p class=\"sub\" style=\"margin:0 0 8px\">직원들이 실제로 출퇴근을 찍기 시작하는 날이에요. <b>시작일 전에는 미출근 알림·'결근?' 표시·하루 마감 알림을 안 해요</b>(찍어 보는 건 돼요). 시작일을 정하면 그날부터 자동으로 켜져요.</p>\n        <div class=\"row btnrow\"><input type=\"date\" class=\"field\" id=\"startDate\" aria-label=\"앱 시작일\" style=\"max-width:180px\"><button class=\"btn\" id=\"startSave\">저장</button><button class=\"btn ghost\" id=\"startToday\">오늘부터</button><button class=\"btn ghost\" id=\"startClear\">시작 전으로</button></div>\n        <p class=\"msg\" id=\"startMsg\"></p>\n      </div>\n      <div class=\"card adminOnly\" id=\"importCard\">\n        <h2>예전 휴무표 가져오기</h2>\n        <p class=\"sub\" style=\"margin:0 0 8px\">예전에 쓰던 휴무표 구글 시트에서 <b>한 해 치를 통째로</b> 옮겨요. 달마다 그때 명단 그대로 휴무표 탭이 생기고(퇴사자는 다닌 달까지),\n          첫출근·퇴사·지점 이동은 [인사] 탭에, 월차 이월·잔여는 달마다 이어서 계산돼요. 예전 파일은 읽기만 하고 '휴무표' 탭만 봐요.</p>\n        <p class=\"sub\" id=\"impLast\" style=\"margin:0 0 8px\"></p>\n        <div class=\"row\"><input class=\"field\" id=\"impSrc\" placeholder=\"예전 휴무표 구글 시트 주소 (https://docs.google.com/spreadsheets/d/…)\" autocomplete=\"off\" spellcheck=\"false\" aria-label=\"예전 휴무표 주소\"><select class=\"field\" id=\"impYear\" aria-label=\"연도\" style=\"flex:0 0 100px\"></select></div>\n" +
    "        <button class=\"btn ghost wide\" id=\"impPreview\" style=\"margin-top:8px\">미리 보기 (시트는 안 바뀌어요)</button>\n        <div id=\"impView\" hidden style=\"margin-top:10px\"></div>\n        <button class=\"btn wide\" id=\"impRun\" hidden style=\"margin-top:10px\">가져오기</button>\n        <p class=\"msg\" id=\"impMsg\"></p>\n      </div>\n      <div class=\"card\">\n        <h2>매장 위치</h2>\n        <p class=\"sub\" style=\"margin:0 0 6px\">각 매장 <b>안에서</b> 그 매장의 [여기로 등록]을 눌러주세요. 직원은 등록된 매장 중 아무 곳 근처에서나 찍을 수 있어요(지원 근무 포함).\n          출근 시간·반경·점장·휴무 규칙은 시트 [매장] 탭에서 바꿔요.</p>\n        <p class=\"sub\" style=\"margin:0 0 6px\">좌표를 시트에 손으로 적으면 몇백 m씩 틀리기 쉬워요. 매장 안에서 [다시 등록]을 누르면 10초쯤 위치를 재서 가장 정확한 값으로 등록해요(오차 100m가 넘으면 안 받아요).</p>\n        <div id=\"stores\"></div>\n        <p class=\"msg\" id=\"placeMsg\"></p>\n      </div>\n      <div class=\"card\">\n        <h2>직원 화면 주소</h2>\n        <p class=\"sub\" style=\"margin:0 0 10px\">이 주소를 직원 단톡방에 올려주세요. 직원은 열어서 홈 화면에 추가하면 앱처럼 쓸 수 있어요.</p>\n        <div class=\"row\"><input class=\"field\" id=\"appUrl\" readonly><button class=\"btn ghost\" id=\"copy\">복사</button></div>\n      </div>\n      <div class=\"card adminOnly\" id=\"staffCodeCard\">\n        <h2>직원 코드 (직원 화면 입장)</h2>\n        <p class=\"sub\" style=\"margin:0 0 8px\">정해 두면 직원 화면 링크만 알아서는 <b>직원 이름 목록이 안 보여요</b>. 직원은 처음 한 번 이 코드를 넣고(그 폰은 기억해요), 이미 출근을 찍어 등록된 폰은 코드 없이 바로 열려요. 아직 비밀번호를 안 정한 직원 이름도 코드 없이는 남이 차지할 수 없어요. <b>링크와 따로 알려 주세요</b>(단톡방 공지에 링크, 코드는 말로 또는 개인 톡). 바꾸면 등록 안 된 폰은 새 코드를 다시 넣어야 해요. 비우면 안 써요.</p>\n        <div class=\"row btnrow\"><input class=\"field\" id=\"scCode\" inputmode=\"numeric\" maxlength=\"6\" placeholder=\"숫자 4자리\" aria-label=\"직원 코드\" style=\"max-width:140px\"><button class=\"btn\" id=\"scSave\">저장</button><button class=\"btn ghost\" id=\"scRandom\">새 코드 만들기</button></div>\n        <p class=\"msg\" id=\"scMsg\"></p>\n      </div>\n      <div class=\"card adminOnly\" id=\"invCard\">\n        <h2>재고 서버 연결</h2>\n        <p class=\"sub\" style=\"margin:0 0 8px\">재고 서버 PC를 설치할 때 한 번 써요. [키 만들기](키가 있으면 [연결 정보 보기])로 나온 한 줄을 복사해서 재고 서버 설치 화면에 붙여넣으세요. 이 한 줄은 비밀번호와 같으니 단톡방에 올리지 마세요.</p>\n        <p class=\"sub\" id=\"invState\" style=\"margin:0 0 8px\"></p>\n        <div class=\"row btnrow\"><button class=\"btn\" id=\"invMake\">키 만들기</button><button class=\"btn\" id=\"invShow\">연결 정보 보기</button><button class=\"btn ghost\" id=\"invFresh\">새 키 만들기</button><button class=\"btn ghost\" id=\"invTest\">확인</button></div>\n        <div class=\"row\" style=\"margin-top:8px\"><input class=\"field\" id=\"invLink\" hidden readonly aria-label=\"재고 서버 연결 정보\" autocomplete=\"off\"><button class=\"btn ghost\" id=\"invCopy\" hidden>복사</button></div>\n        <p class=\"msg\" id=\"invMsg\"></p>\n      </div>\n      <div class=\"card adminOnly\" id=\"joinLinkCard\">\n        <h2>신입 입사 등록 (안내 글·입사 코드)</h2>\n        <p class=\"sub\" style=\"margin:0 0 8px\">새 직원에게 아래 <b>안내 글</b>을 카톡으로 보내세요. 신입이 폰에서 직접 정보를 넣고, 사장님은 [오늘] 탭에서 승인만 하면 돼요. 지점을 고르면 그 지점이 미리 골라진 주소가 돼요.</p>\n        <div class=\"row\"><select class=\"field\" id=\"jlStore\" aria-label=\"지점\"></select><button class=\"btn\" id=\"jlCopy\">안내 글 복사</button></div>\n        <textarea class=\"field\" id=\"jlText\" readonly aria-label=\"신입에게 보낼 안내 글\" style=\"margin-top:8px\"></textarea>\n        <h3 class=\"mini\">입사 코드</h3>\n        <p class=\"sub\" style=\"margin:0 0 8px\">정해 두면 <b>코드를 아는 사람만</b> 입사 등록을 보낼 수 있어요(주소만 알고 장난으로 보내는 걸 막아요). 안내 글에 같이 들어가요. 비우면 코드 없이 받아요.</p>\n        <div class=\"row btnrow\"><input class=\"field\" id=\"jlCode\" inputmode=\"numeric\" maxlength=\"6\" placeholder=\"숫자 4자리\" aria-label=\"입사 코드\" style=\"max-width:140px\"><button class=\"btn\" id=\"jlSave\">저장</button><button class=\"btn ghost\" id=\"jlRandom\">새 코드 만들기</button></div>\n" +
    "        <p class=\"msg\" id=\"jlMsg\"></p>\n      </div>\n      <div class=\"card adminOnly\" id=\"tgCard\">\n        <h2>텔레그램 알림</h2>\n        <p class=\"sub\" id=\"tgStatus\" style=\"margin:0 0 10px\"></p>\n        <div id=\"tgSetup\">\n          <ol class=\"steps\">\n            <li>텔레그램에서 <b>@BotFather</b>를 찾아 <b>/newbot</b>을 보내세요. 봇 이름과 아이디를 정하면 <b>토큰</b>을 줘요.</li>\n            <li>그 토큰을 아래에 붙여넣고 <b>[저장]</b>을 누르세요.</li>\n            <li>저장하면 나오는 <b>[텔레그램 열기]</b>로 봇을 열어 <b>[시작]</b>을 누르세요. (또는 봇에게 연결 코드를 그대로 보내도 돼요)</li>\n            <li><b>[연결 확인]</b>을 누르면 시험 메시지가 와요.</li>\n          </ol>\n          <div class=\"row\"><input class=\"field\" id=\"tgToken\" placeholder=\"123456789:ABC…\" autocomplete=\"off\" spellcheck=\"false\"><button class=\"btn\" id=\"tgSave\">저장</button></div>\n          <div class=\"alert\" id=\"tgCodeBox\" hidden style=\"margin-top:10px\">연결 코드: <b id=\"tgCode\"></b>\n            <a class=\"btn ghost wide\" id=\"tgOwnerOpen\" href=\"#\" target=\"_blank\" rel=\"noopener\" style=\"display:flex;align-items:center;justify-content:center;margin-top:8px;text-decoration:none\">텔레그램 열기</a></div>\n          <button class=\"btn wide\" id=\"tgLink\" style=\"margin-top:10px\">연결 확인</button>\n          <p class=\"sub\" style=\"margin:10px 0 0\">관리자 여러 명이 같이 받으려면 텔레그램 <b>그룹</b>을 만들어 봇을 초대하고, 그 그룹에 위의 <b>연결 코드</b>(/start 숫자)를 보낸 뒤 [연결 확인]을 누르세요.</p>\n        </div>\n        <button class=\"btn wide\" id=\"tgCheck\" hidden style=\"margin-bottom:8px\">연결 확인</button>\n        <button class=\"btn ghost wide\" id=\"tgOff\" hidden>텔레그램 연결 끊기</button>\n        <p class=\"msg\" id=\"tgMsg\"></p>\n      </div>\n      <div class=\"card adminOnly\">\n        <h2>직원 관리 (비밀번호·폰)</h2>\n        <p class=\"sub\" style=\"margin:0 0 6px\"><b>[비번]</b>으로 직원 비밀번호를 미리 정하거나, 잊어버린 직원의 비밀번호를 다시 정해줘요(잠김도 풀려요).\n          비밀번호를 비워두면 직원이 직접 정해요(인사 정보가 비어 있으면 [시작하기]에서, 다 있으면 첫 출근 때). <b>[폰 초기화]</b>를 누르면 다음에 찍는 폰이 새로 등록돼요.</p>\n        <div id=\"devices\"></div>\n        <p class=\"msg\" id=\"memMsg\"></p>\n      </div>\n      <div class=\"card adminOnly\">\n        <h2>현재 설정</h2>\n        <dl class=\"kv\" id=\"kv\"></dl>\n        <p class=\"sub\" style=\"margin:14px 0 0\">바꾸려면 <a id=\"sheetLink\" href=\"#\" target=\"_blank\">구글 시트</a>의 [설정] 탭에서 값을 고치세요.</p>\n      </div>\n      <div class=\"card adminOnly\" id=\"testCard\">\n        <h2>테스트</h2>\n        <p class=\"sub\" style=\"margin:0\">실제 직원 기록을 건드리지 않고 앱을 시험해 봐요.</p>\n        <h3 class=\"mini\">테스트 직원</h3>\n        <p class=\"sub\" style=\"margin:0 0 8px\"><b>테스트</b>라는 직원을 만들어요. 직원 화면에서 <b>테스트</b>를 누르면 사장님 폰으로 어디서든 출근·퇴근·요청·근무표를 눌러볼 수 있어요.\n          폰 등록·위치 확인을 안 하고, 월별·정산에서 빠져요. 다 해봤으면 <b>[테스트 지우기]</b>로 기록까지 통째로 지워요.</p>\n" +
    "        <div class=\"row\"><select class=\"field\" id=\"testStore\" aria-label=\"테스트 직원 매장\"></select><button class=\"btn\" id=\"testMake\">만들기</button></div>\n        <button class=\"btn ghost wide\" id=\"testClear\" style=\"margin-top:8px\">테스트 지우기</button>\n        <h3 class=\"mini\">알림 시험</h3>\n        <button class=\"btn ghost wide\" id=\"notifyTest\">사장님께 시험 알림 보내기</button>\n        <h3 class=\"mini\">하루 마감 정리 미리 보기</h3>\n        <p class=\"sub\" style=\"margin:0 0 8px\">밤 11시 30분에 할 정리(결근?, 퇴근 안 찍음, 대체휴무)를 지금 미리 봐요. 휴무표·장부는 안 바뀌고 직원에게도 안 보내요.</p>\n        <div class=\"row btnrow\">\n          <button class=\"btn ghost\" data-close=\"today\">오늘</button>\n          <button class=\"btn ghost\" data-close=\"yesterday\">어제</button>\n          <label class=\"sub\" style=\"display:flex;gap:6px;align-items:center\"><input type=\"checkbox\" id=\"closeSend\"> 사장님 알림으로도 받기</label>\n        </div>\n        <pre class=\"preview\" id=\"closeOut\" hidden></pre>\n        <p class=\"msg\" id=\"testMsg\"></p>\n      </div>\n      <button class=\"btn ghost wide\" id=\"logout\" style=\"margin-top:14px\">이 폰에서 로그아웃</button>\n    </section>\n  </div>\n</main>\n\n<script>\n  var $ = function (id) { return document.getElementById(id); };\n  // cred: 관리자 비밀번호(글자) 또는 점장 {name, pin}. role: 'admin' | 'manager'\n  var A = { cred: null, role: 'admin', ym: '', month: null, info: null, who: '' };\n\n  function call(fn) {\n    var args = Array.prototype.slice.call(arguments, 1);\n    return new Promise(function (ok, no) {\n      var r = google.script.run.withSuccessHandler(ok).withFailureHandler(function (e) {\n        // 구글(V8)은 서버 오류 글 앞에 'Error: '·'Exception: '를 붙여서 보내요. 화면에는 우리 안내만 보이게 떼요\n        // (안 떼면 '인사 정보를 먼저…'처럼 글 첫머리로 알아보는 안내가 안 열려요)\n        no(new Error(String((e && e.message) || e || '').replace(/^(?:Error|Exception):\\s*/, '')));\n      });\n      r[fn].apply(r, args);\n    });\n  }\n  function esc(s) {\n    return String(s == null ? '' : s).replace(/[&<>\"']/g, function (c) {\n      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', \"'\": '&#39;' }[c];\n    });\n  }\n" +
    "  function hm(min) {\n    min = Math.round(min || 0);\n    var h = Math.floor(min / 60), m = min % 60;\n    return h ? h + '시간' + (m ? ' ' + m + '분' : '') : m + '분';\n  }\n  function won(n) { return Number(n || 0).toLocaleString('ko-KR') + '원'; }\n  function ymLabel(ym) { return ym.slice(0, 4) + '년 ' + Number(ym.slice(5)) + '월'; }\n  function shiftYm(ym, d) {\n    var y = +ym.slice(0, 4), m = +ym.slice(5) - 1 + d;\n    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;\n    return y + '-' + (m < 9 ? '0' : '') + (m + 1);\n  }\n  function ss(k, v) {\n    try { if (v === undefined) return sessionStorage.getItem(k); if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) { return null; }\n  }\n  function ls(k, v) {\n    try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; }\n  }\n\n  /* 로그인: 사장님(관리자 비밀번호) 또는 점장(이름 + 직원 비밀번호) */\n  var MODE = 'admin';\n  function setMode(m) {\n    MODE = m;\n    var mgr = m === 'mgr';\n    $('mgrRow').hidden = !mgr;\n    $('apin').placeholder = mgr ? '내 비밀번호 (출근 찍을 때 쓰는 번호)' : '관리자 비밀번호';\n    $('loginHint').textContent = mgr ? '점장은 이름을 고르고, 출근 찍을 때 쓰는 내 비밀번호를 넣어주세요.' : '사장님(관리자)은 [설정] 시트의 관리자PIN을 넣어주세요.';\n    $('loginMode').textContent = mgr ? '사장님(관리자)이에요' : '점장이에요 (이름 + 내 비밀번호로 들어가기)';\n    $('loginMsg').textContent = '';\n    if (mgr && !$('mgrName').options.length) {\n      call('getStaffList').then(function (info) {\n        $('mgrName').innerHTML = (info.managers || []).map(function (n) { return '<option>' + esc(n) + '</option>'; }).join('');\n        if (!(info.managers || []).length) {\n          $('loginMsg').className = 'msg bad';\n          $('loginMsg').textContent = '아직 점장이 없어요. 사장님이 시트 [매장] 탭 점장 칸에 이름을 적어야 해요.';\n        }\n      }).catch(function (e) { $('loginMsg').className = 'msg bad'; $('loginMsg').textContent = e.message; });\n    }\n  }\n  $('loginMode').addEventListener('click', function () { setMode(MODE === 'mgr' ? 'admin' : 'mgr'); });\n" +
    "  $('loginForm').addEventListener('submit', function (e) {\n    e.preventDefault();\n    var pin = $('apin').value.trim();\n    if (!pin) return;\n    login(MODE === 'mgr' ? { name: $('mgrName').value, pin: pin, dev: admDev() } : { pin: pin, dev: admDev() }, true);\n  });\n  /* 이 폰의 번호(비밀번호 잠금을 폰마다 걸어서, 남이 일부러 틀려도 사장님·점장 폰은 안 막혀요) */\n  function admDev() {\n    var id = ls('att:admdev');\n    if (!/^[a-f0-9]{16}$/.test(id || '')) {\n      id = '';\n      for (var i = 0; i < 16; i++) id += '0123456789abcdef'.charAt(Math.floor(Math.random() * 16));\n      ls('att:admdev', id);\n    }\n    return id;\n  }\n  function login(cred, typed) {\n    if (!cred) return;\n    if (typeof cred === 'string') cred = { pin: cred, dev: admDev() }; // 예전에 기억해 둔 관리자 비밀번호\n    $('loginMsg').className = 'msg';\n    $('loginMsg').textContent = '확인 중…';\n    var t0 = Date.now();\n    call('adminToday', cred).then(function (r) {\n      A.cred = cred;\n      r.clientMs = Date.now() - t0;\n      unstale();\n      if (typed) ss('att:typed', '1'); // 이 창에서 비밀번호를 직접 넣었어요(기억해 둔 걸로 들어온 게 아니에요)\n      var keep = typeof cred === 'string' ? cred : JSON.stringify(cred);\n      ss('att:admin', keep);\n      if ($('aremember').checked) ls('att:admin', keep);\n      $('login').hidden = true;\n      $('app').hidden = false;\n      A.ym = r.date.slice(0, 7);\n      renderToday(r);\n    }).catch(function (e) {\n      unstale();\n      $('app').hidden = true;\n      $('login').hidden = false;\n      ls('att:admToday', null);\n      ss('att:admin', null);\n" +
    "      ls('att:admin', null);\n      $('loginMsg').className = 'msg bad';\n      $('loginMsg').textContent = e.message;\n    });\n  }\n\n  /* 탭 */\n  $('noOldGo').addEventListener('click', function () {\n    var t = document.querySelector('[data-tab=set]');\n    if (t) t.click();\n    setTimeout(function () { $('importCard').scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 50);\n  });\n\n  /* 앱 상태 빨간 띠(관리자만): 자동 실행 멈춤 · 텔레그램 알림 실패 · 웹 앱 예전 버전. 서버가 1분마다 다시 봐요 */\n  function renderHealth(h, info) {\n    var list = (h && h.list) || [];\n    var sig = JSON.stringify(list) + '|' + (info && info.sheetUrl || '');\n    if (sig === A.healthSig) return; // 그대로면 다시 그리지 않아요(1분마다 화면 읽기 프로그램이 다시 읽지 않게)\n    A.healthSig = sig;\n    $('health').innerHTML = list.map(function (x) {\n      var go = x.key === 'tg' ? '<br><button class=\"btn tiny ghost\" type=\"button\" data-health=\"tg\">텔레그램 설정 열기</button>'\n        : x.key === 'beat' && info && info.sheetUrl ? '<br><a class=\"btn tiny ghost\" href=\"' + esc(info.sheetUrl) + '\" target=\"_blank\" rel=\"noopener\">시트 열기</a>' : '';\n      return '<div class=\"alert bad\" role=\"alert\" data-health-key=\"' + esc(x.key) + '\">' + esc(x.text) + go + '</div>';\n    }).join('');\n  }\n  $('health').addEventListener('click', function (e) {\n    if (!e.target.closest('[data-health=\"tg\"]')) return;\n    var st = document.querySelector('[data-tab=set]'); // 탭 단추를 눌러요([근무표]에 있었어도 근무표가 닫혀요)\n    if (st) st.click(); else openTab('set');\n    setTimeout(function () { $('tgCard').scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 50);\n  });\n  var current = 'today';\n  document.querySelector('.tabs').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-tab]');\n    if (b) openTab(b.getAttribute('data-tab'));\n  });\n  function openTab(t) {\n    current = t;\n    Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (b) {\n      b.classList.toggle('on', b.getAttribute('data-tab') === t);\n" +
    "    });\n    ['today', 'month', 'off', 'hr', 'set'].forEach(function (x) { $('tab-' + x).hidden = x !== t; });\n    if (t !== 'set') { $('invLink').value = ''; $('invLink').hidden = true; $('invCopy').hidden = true; } // 연결 정보는 화면에 남겨 두지 않아요\n    if (t === 'hr') loadHr();\n    if (t === 'month' && !A.month) loadMonth(A.ym);\n    if (t === 'month') fillYear();\n    if (t === 'off') loadWishes();\n  }\n  $('refresh').addEventListener('click', function () {\n    loadToday();\n    if (current === 'month') loadMonth(A.ym);\n    if (current === 'off') loadWishes();\n    if (current === 'hr') loadHr();\n  });\n\n  /* 오늘 */\n  function loadToday(quiet) {\n    var t0 = Date.now();\n    return call('adminToday', A.cred).then(function (r) { r.clientMs = Date.now() - t0; renderToday(r); })\n      .catch(function (e) { if (!quiet) alert(e.message); });\n  }\n  /* 마지막으로 본 [오늘](비밀번호 기억하기를 켠 폰에만, 같은 날 것만). 열자마자 먼저 보여 주고 최신 내용이 오면 바꿔요 */\n  function todayKey(cred) { return cred && typeof cred === 'object' && cred.name ? 'mgr:' + cred.name : 'admin'; }\n  function saveToday(r) {\n    if (!ls('att:admin') || !A.cred || r.cached) return;\n    try { ls('att:admToday', JSON.stringify({ who: todayKey(A.cred), at: Date.now(), r: r })); } catch (e) { /* 저장 공간이 모자라면 안 해요 */ }\n  }\n  function showSaved(cred) {\n    var o = null;\n    try { o = JSON.parse(ls('att:admToday') || 'null'); } catch (e) { o = null; }\n    if (!o || !o.r || o.who !== todayKey(cred) || Date.now() - o.at > 12 * 3600e3 || o.r.date !== kstToday()) return false;\n    o.r.cached = true;\n    A.cred = cred;\n    A.ym = o.r.date.slice(0, 7);\n    document.body.classList.add('stale');\n    $('staleBar').hidden = false;\n    $('login').hidden = true;\n    $('app').hidden = false;\n    renderToday(o.r);\n    return true;\n" +
    "  }\n  function unstale() { document.body.classList.remove('stale'); $('staleBar').hidden = true; }\n  function kstToday() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); }\n  var BADGE = { '근무중': 'ok', '퇴근': 'accent', '미출근': 'bad', '출근 전': '', '휴무': '' };\n  $('storeChips').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-store]');\n    if (!b || !A.today) return;\n    A.filter = b.getAttribute('data-store');\n    renderToday(A.today);\n  });\n  function renderToday(r) {\n    saveToday(r);\n    $('perfLine').textContent = r.cached ? '' : r.clientMs != null ? '불러오는 데 ' + (r.clientMs / 1000).toFixed(1) + '초' + (r.ms != null ? ' (서버 ' + (r.ms / 1000).toFixed(1) + '초)' : '') : '';\n    A.info = r.info;\n    A.role = r.role || 'admin';\n    A.me = r.me || '';\n    var mgr = A.role === 'manager';\n    document.body.classList.toggle('mgr', mgr);\n    $('roleTag').hidden = !mgr;\n    $('roleTag').textContent = mgr ? (r.myStores || []).join(', ') + ' 점장 · ' + r.me : '';\n    $('store').textContent = r.info.store + ' 출퇴근';\n    $('now').textContent = r.date.replace(/-/g, '.') + ' (' + r.dow + ') ' + r.time + ' 기준' + (r.holiday ? ' · ' + r.holiday : '');\n    $('weak').hidden = !r.info.weakPin;\n    renderHealth(mgr ? null : r.health, r.info);\n    var ghosts = r.ghosts || [];\n    $('ghostWarn').hidden = !ghosts.length;\n    $('ghostWarn').textContent = ghosts.length ? '근무 중인 직원과 같은 이름의 퇴사자 인사 기록이 있어요: ' + ghosts.join(', ') + '. 예전 사람의 인사 정보(주민번호·계좌)가 섞이지 않게 그대로 두고 있어요. 다시 온 같은 사람이면 [인사] 탭에서 그 사람 상태를 \\'근무\\'로 바꾸고, 이름만 같은 다른 사람이면 [직원] 탭 이름 뒤에 구분(예: ' + ghosts[0] + 'B)을 붙여 주세요.' : '';\n    var dups = r.dups || [];\n    $('dupWarn').hidden = !dups.length;\n    $('dupWarn').textContent = dups.length ? '[직원] 탭에 근무 중인 같은 이름이 두 줄이에요: ' + dups.join(', ') + '. 기록이 이름으로 묶여서 섞여요. 한 사람이면 한 줄을 지우고, 다른 사람이면 이름 뒤에 구분(예: ' + dups[0] + 'B)을 붙여 주세요.' : '';\n    // 앱 시작일: 시작 전이면 맨 위에 알려요(미출근 알림·결근? 표시가 꺼져 있어요)\n    var ns = $('notStarted');\n    ns.hidden = mgr || !!r.started;\n    ns.textContent = r.startDate ? '앱 시작일은 ' + r.startDate + '이에요. 그 전에는 미출근 알림과 \\'결근?\\' 표시를 안 해요(그동안은 모두 만근으로 쳐요).' : '아직 앱 시작 전이에요. 미출근 알림과 \\'결근?\\' 표시가 꺼져 있어서, 그동안은 결근이 안 적히고 모두 만근으로 쳐요(다음 달 월차가 모두에게 생겨요). 출근 전 알림은 텔레그램 알림을 켠 직원에게 지금도 가요. 직원들이 찍기 시작하는 날을 [설정] 탭 → 앱 시작일에서 정해주세요.';\n    $('noOld').hidden = mgr || !r.noOld;\n    var ph = r.placeHints || [];\n    $('placeHint').hidden = !ph.length;\n    $('placeHint').innerHTML = ph.map(function (h) { return '<div>' + esc(h.text) + '</div>'; }).join('') +\n      (ph.length ? '<div class=\"small\" style=\"margin-top:4px\">한 사람만 매장 밖에서 여러 번 누른 거면 괜찮아요. 매장 안에서 찍었는데 막힌 거면 위치를 다시 등록해 주세요.</div>' : '');\n    $('noStaffCode').hidden = mgr || !r.info || !!r.info.staffCode; // 직원 코드(직원 화면 입장 코드)를 안 정했으면\n" +
    "    $('startState').innerHTML = r.started ? '<b>' + esc(r.startDate) + '부터 시작했어요.</b>' : r.startDate ? '<b>' + esc(r.startDate) + '에 시작해요.</b> (아직 시작 전)' : '<b>아직 정하지 않았어요.</b> (시작 전)';\n    if (document.activeElement !== $('startDate')) $('startDate').value = r.startDate || '';\n    if (!mgr) {\n      if (document.activeElement !== $('impSrc') && !$('impSrc').value && r.oldSrc) $('impSrc').value = r.oldSrc;\n      if (!$('impYear').options.length) {\n        var iy = Number(r.date.slice(0, 4));\n        $('impYear').innerHTML = [iy, iy - 1].map(function (v) { return '<option value=\"' + v + '\">' + v + '년</option>'; }).join('');\n      }\n      $('impLast').textContent = r.oldImport ? '마지막으로 가져온 때: ' + r.oldImport.at + ' (' + r.oldImport.year + '년 ' + r.oldImport.months.join('·') + '월)' : '';\n    }\n    var count = { '근무중': 0, '미출근': 0, '퇴근': 0, '휴무': 0 };\n    r.list.forEach(function (p) { if (p.status in count) count[p.status]++; });\n    $('stats').innerHTML = Object.keys(count).map(function (k) {\n      return '<div class=\"stat\"><b class=\"' + (k === '미출근' && count[k] ? 'red' : '') + '\">' + count[k] + '</b><span>' + k + '</span></div>';\n    }).join('');\n    A.today = r;\n    var storesInList = [];\n    r.list.forEach(function (p) { if (storesInList.indexOf(p.store) < 0) storesInList.push(p.store); });\n    if (A.filter && storesInList.indexOf(A.filter) < 0) A.filter = '';\n    $('storeChips').innerHTML = storesInList.length > 1 ? ['<button data-store=\"\" class=\"' + (A.filter ? '' : 'on') + '\">전체</button>'].concat(storesInList.map(function (st) {\n      var bad = r.list.filter(function (p) { return p.store === st && p.status === '미출근'; }).length;\n      return '<button data-store=\"' + esc(st) + '\" class=\"' + (A.filter === st ? 'on' : '') + '\">' + esc(st || '매장 없음') + (bad ? ' <b class=\"red\">' + bad + '</b>' : '') + '</button>';\n    })).join('') : '';\n    var lastStore = null;\n    var shown = r.list.filter(function (p) { return !A.filter || p.store === A.filter; });\n    $('people').innerHTML = shown.length ? shown.map(function (p) {\n      var head = '';\n      if (p.store !== lastStore) { lastStore = p.store; head = '<div class=\"grp\">' + esc(p.store || '매장 없음') + '</div>'; }\n      var d = [];\n      if (p.sIn) d.push('예정 ' + esc(p.sIn) + (p.sOut ? '~' + esc(p.sOut) : ''));\n      if (p.tIn) d.push('출근 <b>' + esc(p.tIn) + '</b>' + (p.late ? ' <span class=\"red\">(' + p.late + '분 지각)</span>' : '') + (p.place ? ' <span class=\"red\">· ' + esc(p.place) + '에서</span>' : ''));\n      if (p.tOut) d.push('퇴근 <b>' + esc(p.tOut) + '</b>' + (p.early ? ' <span class=\"red\">(' + p.early + '분 조퇴)</span>' : ''));\n      var badge = p.status === '근무중' && p.late ? 'warn' : BADGE[p.status];\n      var label = p.status === '근무중' && p.late ? '지각' : p.status === '휴무' && p.mark ? p.mark : p.status;\n      // 대신 찍기: 폰이 고장·방전된 직원을 점장·사장님이 지금 시각으로 찍어 줘요\n      var proxy = p.status === '근무중' ? 'out' : (p.status === '미출근' || p.status === '출근 전' || p.status === '시간 미정' || p.status === '휴무') && !p.tIn ? 'in' : '';\n      return head + '<div class=\"person\"><div class=\"n\">' + esc(p.name) + '</div><div class=\"d\">' + (d.join(' · ') || '근무 없음') +\n        // 막힌 출근(새 폰 승인 대기·인사 정보 미입력)을 매장 근처에서 처음 누른 시각으로: [10:58로 대신 찍기]\n        (p.tried && proxy === 'in' && p.name !== A.me && !(mgr && p.hrOk === false) ? '<div>' + tryBtn(p, 'link small', esc(p.tried.time) + '로 대신 찍기') +\n          ' <span class=\"small\">(' + esc(p.tried.whyText || '출근') + '에 막힘' + (p.tried.dist !== '' ? ' · 약 ' + esc(p.tried.dist) + 'm' : '') + ')</span></div>' : '') +\n" +
    "        (proxy && p.name !== A.me ? (proxy === 'in' && mgr && p.hrOk === false ? '<div class=\"small red\">인사 정보 미입력(본인이 넣어야 출근이 찍혀요)</div>' :\n          '<div><button class=\"link small\" data-proxy=\"' + esc(p.name) + '\" data-ptype=\"' + proxy + '\"' + (p.hrOk === false ? ' data-nohr=\"1\"' : '') + '>대신 ' + (proxy === 'in' ? '출근' : '퇴근') + ' 찍기</button></div>') : '') +\n        // 일찍 보냄: 사장님이 한가해서 일찍 보낸 직원은 조퇴가 아니에요(예정 퇴근을 실제 퇴근·지금 시각으로 바꿔요)\n        (!mgr && p.tIn && (p.status === '근무중' || (p.tOut && p.early)) ? '<div><button class=\"link small\" data-early=\"' + esc(p.name) + '\">일찍 보냄(조퇴 아님)</button></div>' : '') +\n        '</div><span class=\"badge ' + (badge || '') + '\">' + esc(label) + '</span></div>';\n    }).join('') : '<p class=\"sub center\">[직원] 시트에 직원을 먼저 넣어주세요.</p>';\n\n    var waiting = r.waiting || [];\n    $('waitingBar').hidden = !waiting.length;\n    $('waitingBar').textContent = waiting.length ? '입사 등록을 보내고 사장님 승인을 기다리는 신입: ' + waiting.map(function (w) { return w.name + '(' + w.store + ', 입사 ' + w.start + ')'; }).join(', ') + '. 승인은 사장님이 해요.' : '';\n    var due = r.hrDue || [];\n    $('dueCard').hidden = !due.length;\n    $('dueList').innerHTML = due.map(function (x) {\n      return '<div class=\"small\"><button class=\"link\" type=\"button\" data-due=\"' + esc(x.name) + '\">' + esc(x.name) + '</button> ' + (x.store ? '<span class=\"small\">' + esc(x.store) + '</span> ' : '') +\n        esc(x.label || x.kind + ' 끝') + ' ' + esc(x.end.slice(5).replace('-', '/')) + ' · <b>' + (x.left === 0 ? '오늘' : x.left < 0 ? (-x.left) + '일 지남' : x.left + '일 남음') + '</b></div>';\n    }).join('');\n    var joins = r.joins || [];\n    $('joinCard').hidden = !joins.length;\n    $('joinCount').textContent = joins.length + '명';\n    // 같은 목록이면 다시 그리지 않아요(자동 새로고침 때 고치던 칸이 지워지지 않게)\n    var jsig = JSON.stringify(joins) + '|' + (r.info.stores || []).map(function (st) { return st.name; }).join(',');\n    if (jsig !== A.joinSig) {\n      A.joinSig = jsig;\n      var DAYS = ['월', '화', '수', '목', '금', '토', '일'];\n      $('joins').innerHTML = joins.map(function (j) {\n        var stores = (r.info.stores || []).map(function (st) { return st.name; });\n        if (stores.indexOf(j.store) < 0) stores.unshift(j.store);\n        return '<div class=\"req join\" data-jcard=\"' + esc(j.name) + '\"><div class=\"who\"><b>' + esc(j.name) + '</b> ' + esc(j.birth) +\n          (j.old ? ' <span class=\"badge\">기존 직원</span>' : ' <span class=\"badge ok\">신규 입사</span>') +\n          (j.cash ? ' <span class=\"badge warn\">현금 ' + esc(j.cash.slice(5).replace('-', '/')) + '까지</span>' : '') +\n          '<div class=\"small\">' + esc(j.store) + ' · 입사 ' + esc(j.start) + (j.phone ? ' · ' + esc(j.phone) : '') + (j.phone2 ? ' · ' + esc(j.phone2) : '') + '</div>' +\n          (j.prev ? '<div class=\"small red\">예전에 다닌 같은 이름이 있어요(' + [j.prev.birth, j.prev.store, j.prev.end ? '퇴사 ' + j.prev.end : ''].filter(String).map(esc).join(', ') + '). ' +\n            (j.prev.other ? '생년월일이 달라서 다른 사람이에요. [이름 바꿔 승인]을 눌러주세요.' : '같은 사람이면 [승인](기록이 이어져요), 다른 사람이면 [이름 바꿔 승인]을 눌러주세요.') + '</div>' : '') + '</div>' +\n          (j.prev && j.prev.other ? '' : '<button class=\"btn\" data-join-ok=\"' + esc(j.name) + '\">승인</button>') +\n          (j.prev ? '<button class=\"btn\" data-join-ok=\"' + esc(j.name) + '\" data-rename=\"1\">이름 바꿔 승인</button>' : '') +\n          '<button class=\"btn ghost\" data-join-no=\"' + esc(j.name) + '\">반려</button>' +\n          '<details class=\"jmore\"><summary>자세히 보고 고치기</summary>' +\n          '<div class=\"kvs\">주소: ' + esc(j.addr || '-') + '<br>계좌: ' + (j.cash ? '<span class=\"red\">없어요 — 현금으로 받아요(' + esc(j.cash) + '까지 계좌를 알려주기로)</span>' : j.noAccount ? '<span class=\"red\">나중에 넣기로 했어요(넣기 전에는 출근이 안 찍혀요)</span>' : esc(j.bank + ' ' + j.account)) +\n          '<br>비상연락처: ' + esc(j.emergency || '-') + '<br>등록: ' + esc(j.at || '') + (j.device ? ' · ' + esc(j.device) : '') + '</div>' +\n          '<div class=\"row\"><input class=\"field\" data-jname aria-label=\"이름\" value=\"' + esc(j.name) + '\" maxlength=\"20\"></div>' +\n" +
    "          '<div class=\"row\"><select class=\"field\" data-jstore aria-label=\"지점\">' + stores.map(function (st) { return '<option' + (st === j.store ? ' selected' : '') + '>' + esc(st) + '</option>'; }).join('') + '</select>' +\n          '<input type=\"date\" class=\"field\" data-jstart aria-label=\"입사일\" value=\"' + esc(j.start) + '\"></div>' +\n          '<div class=\"small\" style=\"margin-top:8px\">쉬는 요일(안 고르면 나중에 [직원] 탭에서 정해요)</div><div class=\"days\">' +\n          DAYS.map(function (d) { return '<label><input type=\"checkbox\" data-joff=\"' + d + '\"> ' + d + '</label>'; }).join('') + '</div>' +\n          '</details>' +\n          // 매장에 와서 등록한 신입: 승인이 늦어 첫날부터 지각이 되지 않게(집에서 미리 등록했으면 체크하지 마세요)\n          (j.firstIn ? '<label class=\"small jfirst\"><input type=\"checkbox\" data-jfirst> <span>매장에 와서 등록했어요 → 오늘 출근을 등록 보낸 시각(<b>' + esc(j.firstIn) + '</b>)으로 적기</span></label>' : '') +\n          '</div>';\n      }).join('');\n    }\n\n    var pend = r.pending || [];\n    $('pendingCard').hidden = !pend.length;\n    $('pendingTry').hidden = !pend.some(function (p) { return p.tried; });\n    $('pending').innerHTML = pend.map(function (p) {\n      var have = p.have || [];\n      return '<div class=\"req join\" data-tag=\"' + esc(p.tag || '') + '\"><div class=\"who\"><b>' + esc(p.name) + '</b><div class=\"small\">새 폰: ' + esc(p.label) + '</div>' +\n        '<div class=\"small\">지금 등록된 폰: ' + (have.length ? esc(have.join(', ')) : '없음') + '</div></div>' +\n        '<button class=\"btn\" data-approve=\"' + esc(p.name) + '\">바꾸기</button>' +\n        (have.length === 1 ? '<button class=\"btn\" data-approve=\"' + esc(p.name) + '\" data-add=\"1\">추가(2대째)</button>' : '') +\n        '<button class=\"btn ghost\" data-reject=\"' + esc(p.name) + '\">거절</button>' +\n        // 매장 근처에서 출근을 누르다 막힌 시각(오늘 처음 누른 것, 아직 출근 기록이 없을 때만). 버튼 아래 한 줄로\n        (p.tried ? '<div class=\"small jfirst\"><span><b>' + esc(p.tried.time) + ' 출근 시도</b>' + (p.tried.dist !== '' ? ' · 약 ' + esc(p.tried.dist) + 'm' : '') + '</span>' +\n          tryBtn(p, 'btn ghost', '이 시각으로 출근 적기') + '</div>' : '') + '</div>';\n    }).join('');\n\n    var sus = r.suspects || [];\n    $('suspectCard').hidden = !sus.length;\n    $('suspectCount').textContent = sus.length + '건';\n    $('suspects').innerHTML = sus.map(function (s) {\n      return '<div class=\"sus\"><span class=\"t\">' + esc(s.time) + '</span><span><span class=\"k\">' + esc(s.name) + ' · ' + esc(s.kind) +\n        '</span><div class=\"small\">' + esc(s.detail) + '</div></span></div>';\n    }).join('');\n\n    var PINB = { '미정': ['', '비번 미정'], '정함': ['ok', '비번 있음'], '쉬움': ['warn', '비번 쉬움'] };\n    $('devices').innerHTML = (r.devices || []).map(function (d) {\n      var pb = PINB[d.pin] || ['', d.pin];\n      return '<div class=\"mem\"><div class=\"w\"><b>' + esc(d.name) + '</b> <span class=\"small\">' + esc(d.store || '') + '</span>' +\n        '<div style=\"margin-top:3px\"><span class=\"badge ' + pb[0] + '\">' + pb[1] + '</span> ' +\n        (d.agreed ? '' : '<span class=\"badge\">동의 전</span> ') +\n" +
    "        (d.tg ? '<span class=\"badge accent\">알림 켬</span> ' : '') +\n        (d.sub ? '<span class=\"badge warn\">대체휴무 ' + d.sub + '일</span> ' : '') +\n        '<span class=\"small\">' + esc(d.label || '폰 등록 전') + '</span></div></div>' +\n        '<button class=\"btn ghost\" data-setpin=\"' + esc(d.name) + '\">비번</button>' +\n        (d.label ? '<button class=\"btn ghost\" data-resetdev=\"' + esc(d.name) + '\">폰 초기화</button>' : '') + '</div>';\n    }).join('') || '<p class=\"sub\">직원이 없어요.</p>';\n\n    var reqs = r.requests || [];\n    $('reqCard').hidden = !reqs.length;\n    $('reqCount').textContent = reqs.length + '건';\n    var KN = { '정정': '기록 정정', '휴무': '휴무', '월차': '월차', '반차': '반차', '대체': '대체휴무', '무급': '무급', '대타': '대타', '취소': '휴무 취소',\n      '휴가': '휴가', '병가': '병가', '경조': '경조 휴가', '예비군': '예비군', '기타': '기타', '외근': '외근·교육', '바꾸기': '휴무 바꾸기', '퇴사': '퇴사 신청', '조퇴': '조퇴', '외출': '외출' };\n    // 여러 날 묶음 요청(번호가 R….1, R….2 …)은 한 카드로 모아요\n    var batch = {};\n    reqs.forEach(function (q) {\n      var m = /^(.+)\\.\\d+$/.exec(q.id);\n      if (m) (batch[m[1]] = batch[m[1]] || []).push(q);\n    });\n    $('reqs').innerHTML = reqs.map(function (q) {\n      var bm = /^(.+)\\.\\d+$/.exec(q.id), grp = bm && batch[bm[1]].length > 1 ? batch[bm[1]] : null;\n      if (grp && grp[0] !== q) return ''; // 묶음의 둘째 날부터는 첫 카드에 같이 나와요\n      var ids = grp ? ' data-ids=\"' + esc(grp.map(function (x) { return x.id; }).join(',')) + '\"' : '';\n      var lastQ = grp ? grp[grp.length - 1] : null;\n      var when = q.date.slice(5).replace('-', '/').replace(/^0/, '') + '(' + esc(q.dow) + ')' +\n        (grp ? ' ~ ' + lastQ.date.slice(5).replace('-', '/').replace(/^0/, '') + '(' + esc(lastQ.dow) + ') <b>' + grp.length + '일</b>' : '');\n      var line;\n      if (q.kind === '정정') line = when + ' <b>' + esc(q.what) + '</b>로 고쳐주세요' + (q.before ? ' <span class=\"small\">(지금 기록 ' + esc(q.before) + ')</span>' : ' <span class=\"small\">(지금 기록 없음)</span>');\n      else if (q.kind === '대타') line = when + ' ' + esc(q.what) + ' → ' + (q.taker ? '<b>' + esc(q.taker) + '</b> 님이 대신 근무' : '<span class=\"small\">대타 구하는 중 (동료 수락 전)</span>');\n      else if (q.kind === '외근') line = when + ' <b>외근·교육</b> <span class=\"small\">(그날은 매장 밖에서 일해요. 승인하면 위치 확인 없이 찍혀요)</span>';\n      else if (q.kind === '바꾸기') line = when + ' ' + esc(String(q.what).replace(/^\\S+ 출근 /, '')) + ' 근무를 쉬고, 대신 <b>' + (q.from ? esc(q.from.slice(5).replace('-', '/').replace(/^0/, '')) : '') + ' 쉬는 날에 출근</b>하고 싶어요 <span class=\"small\">(휴무 바꾸기. 승인하면 두 날이 맞바뀌어요)</span>';\n      else if (q.kind === '취소') line = when + ' <b>' + esc(q.what) + '</b> <span class=\"small\">(승인된 휴무를 취소하고 그날 근무하겠대요. 승인하면 휴무표 칸이 비워져요)</span>';\n      else if (q.kind === '조퇴') line = when + ' <b>' + esc(q.what) + '</b> <span class=\"small\">(조퇴. 승인하면 그날 예정 퇴근이 이 시각으로 바뀌어 조퇴로 안 잡혀요)</span>';\n      else if (q.kind === '외출') line = when + ' <b>' + esc(q.what) + '</b> <span class=\"small\">(승인하면 그날 기록 메모에 남아요. 근무 시간은 그대로예요)</span>';\n      else if (q.kind === '퇴사') line = when + '<b>까지 일하고 퇴사</b>하고 싶대요 <span class=\"small\">(신청 ' + esc(q.at) + '. 승인하면 퇴사 예정이 되고 다음 날 자동으로 퇴사 처리돼요. 퇴사 사유는 자진 퇴사로 적혀요)</span>';\n      else line = when + ' ' + esc(q.what) + ' 근무 → <b>' + esc(KN[q.kind] || q.kind) + '</b>로 쉬고 싶어요';\n      if (grp && q.kind === '월차' && q.left != null && grp.length > q.left) {\n        line += '<div class=\"small red\">남은 월차 ' + esc(q.left) + '개인데 ' + grp.length + '일을 신청했어요. 모두 승인하면 잔여가 ' + esc(q.left - grp.length) + '이 돼요.</div>';\n      }\n      var waiting = q.kind === '대타' && !q.taker;\n      // 결재 단계: 점장 확인 전 / 점장이 올림 / 관리자에게 바로\n" +
    "      var parts = String(q.mgr || '').split(' · ');\n      var mgrWho = (parts[0].split(' ')[3] || '');\n      var step = q.route === '점장'\n        ? '<span class=\"badge\">점장 확인 전' + (q.managers && q.managers.length ? ' · ' + esc(q.managers.join(', ')) : '') + '</span>'\n        : /^올림/.test(q.mgr || '') ? '<span class=\"badge ok\">점장 ' + esc(mgrWho) + ' 확인</span>' + (parts[1] ? ' <span class=\"small\">' + esc(parts.slice(1).join(' · ')) + '</span>' : '')\n        : '<span class=\"badge\">관리자에게 바로</span>';\n      var acts;\n      if (!mgr) {\n        acts = (waiting ? '' : '<button class=\"btn\" data-rq-ok=\"' + esc(q.id) + '\"' + ids + '>' + (grp ? grp.length + '일 모두 승인' : '승인') + '</button>') +\n          '<button class=\"btn ghost\" data-rq-no=\"' + esc(q.id) + '\"' + ids + '>' + (waiting ? '대타 요청 닫기' : grp ? '모두 거절' : '거절') + '</button>';\n      } else if (q.route === '점장' && (q.name === A.me || q.taker === A.me)) {\n        acts = '<span class=\"small\">본인 ' + (q.name === A.me ? '요청' : '대타') + '이라 다른 점장이나 관리자가 처리해요.</span>';\n      } else if (q.route === '점장') {\n        acts = (waiting ? '' : '<button class=\"btn\" data-fwd=\"' + esc(q.id) + '\"' + ids + '>관리자에게 올리기</button>') +\n          '<button class=\"btn ghost\" data-ret=\"' + esc(q.id) + '\"' + ids + '>돌려보내기</button>';\n      } else {\n        acts = '<span class=\"small\">관리자 승인을 기다리는 중이에요.</span>';\n      }\n      return '<div class=\"rq\"><div class=\"top\"><span class=\"badge ' + (q.kind === '정정' ? 'accent' : 'warn') + '\">' + esc(KN[q.kind] || q.kind) + '</span><b>' + esc(q.name) + '</b>' +\n        (q.store ? ' <span class=\"small\">' + esc(q.store) + '</span>' : '') + '</div>' +\n        '<div style=\"margin-top:4px\">' + line + '</div>' +\n        (q.reason ? '<div class=\"small\">사유: ' + esc(q.reason) + '</div>' : '') +\n        (q.proof ? '<div class=\"small\">증빙 사진: ' + (/^https:\\/\\/drive\\.google\\.com\\//.test(q.proof)\n          ? '<a href=\"' + esc(q.proof) + '\" target=\"_blank\" rel=\"noopener\">증빙 보기</a> <span class=\"small\">(드라이브 [출퇴근 증빙] 폴더)</span>'\n          : '있음 <span class=\"small\">(사장님만 볼 수 있어요)</span>') + '</div>' : '') +\n        (q.note ? '<div class=\"small red\">※ ' + esc(q.note) + '</div>' : '') +\n        thinLine(q, grp) +\n        (q.mark ? '<div class=\"small red\">※ 그날 휴무표 칸: ' + esc(q.mark) + (q.kind === '정정'\n          ? (q.mark === '결근?' ? ' (승인하면 지워져요)' : ' (사장님이 적은 말이라 승인해도 그대로예요. 필요하면 휴무표에서 지워 주세요)')\n          : ' → 승인하면 ' + esc(KN[q.kind] || q.kind) + '(으)로 바뀌어요') + '</div>' : '') +\n        (q.past && !q.mark ? '<div class=\"small red\">※ 이미 지난 날짜예요</div>' : '') +\n        '<div class=\"route\">' + step + '</div>' +\n        '<div class=\"acts\">' + acts + '</div></div>';\n    }).join('');\n\n    renderNotices(r.notices || [], (r.info.stores || []).map(function (st) { return st.name; }));\n    renderSettings(r.info);\n  }\n\n  // 승인 카드: '승인하면 그날 왕십리 1명 근무(최소 2명)'. 최소인원보다 적으면 빨갛게.\n" +
    "  // 여러 날 묶음은 모자라는 날만 날짜와 함께 보여줘요\n  function thinLine(q, grp) {\n    var md = function (d) { return d.slice(5).replace('-', '/').replace(/^0/, ''); };\n    if (grp) {\n      var bad = grp.filter(function (x) { return x.thin && x.thin.below; });\n      return bad.length ? '<div class=\"small red\">※ 승인하면 ' + bad.map(function (x) { return esc(md(x.date) + ' ' + x.thin.line); }).join(', ') + '</div>' : '';\n    }\n    if (!q.thin) return '';\n    return '<div class=\"small' + (q.thin.below ? ' red' : '') + '\">' + (q.thin.below ? '※ ' : '') + esc(q.thin.text) + '</div>';\n  }\n\n  /* 공지: 올리기, 읽은 사람·안 읽은 사람, 다시 알림, 내리기 */\n  function nMsg(text, bad) { var m = $('nMsg'); m.className = 'msg' + (bad ? ' bad' : ''); m.textContent = text || ''; }\n  function renderNotices(list, stores) {\n    A.notices = list;\n    var sig = stores.join(',');\n    if (A.nToSig !== sig) { // 고르던 체크가 새로고침마다 풀리지 않게, 매장 목록이 바뀔 때만 다시 그려요\n      A.nToSig = sig;\n      $('nTo').innerHTML = stores.map(function (st) { return '<label class=\"chk\"><input type=\"checkbox\" value=\"' + esc(st) + '\"> ' + esc(st) + '</label>'; }).join('');\n    }\n    var unread = list.reduce(function (n, x) { return n + x.unread.length; }, 0);\n    $('noticeUnread').hidden = !unread;\n    $('noticeUnread').textContent = '안 읽음 ' + unread;\n    $('nList').innerHTML = list.map(function (x) {\n      return '<div class=\"rq\"><div class=\"top\"><span class=\"badge accent\">' + esc(x.to) + '</span><b>' + esc(x.by) + '</b> <span class=\"small\">' + esc(x.at) + '</span></div>' +\n        '<div class=\"preview\" style=\"margin-top:6px\">' + esc(x.text) + '</div>' +\n        '<div class=\"sub\" style=\"margin:6px 0 0\">읽음 <b>' + x.read.length + '/' + x.total + '</b>' +\n        (x.unread.length ? ' · <span class=\"red\">안 읽은 사람: ' + esc(x.unread.join(', ')) + '</span>' : ' · 모두 읽었어요') + '</div>' +\n        (x.read.length ? '<details class=\"small\" style=\"margin-top:4px\"><summary>읽은 사람 보기</summary>' + esc(x.read.join(', ')) + '</details>' : '') +\n        '<div class=\"acts\">' + (x.unread.length ? '<button class=\"btn ghost\" data-nremind=\"' + esc(x.id) + '\">다시 알림</button>' : '') +\n        (x.mine ? '<button class=\"btn ghost\" data-noff=\"' + esc(x.id) + '\">내리기</button>' : '') + '</div></div>';\n    }).join('') || '<p class=\"sub\">올린 공지가 없어요.</p>';\n  }\n  $('nSend').addEventListener('click', function () {\n    var text = $('nText').value.trim();\n    if (!text) return nMsg('공지 내용을 적어주세요.', true);\n    var to = [].map.call($('nTo').querySelectorAll('input:checked'), function (x) { return x.value; });\n    if (!confirm((to.length ? to.join(', ') : '전체') + ' 직원에게 공지를 올릴까요?\\n\\n' + text.slice(0, 200))) return;\n    $('nSend').disabled = true;\n    nMsg('올리는 중…');\n" +
    "    call('adminNotice', A.cred, text, to).then(function (r) {\n      $('nText').value = '';\n      [].forEach.call($('nTo').querySelectorAll('input:checked'), function (x) { x.checked = false; });\n      renderNotices(r.list, r.stores);\n      nMsg(r.done);\n    }).catch(function (e) { nMsg(e.message, true); })\n      .then(function () { $('nSend').disabled = false; });\n  });\n  $('nList').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-nremind],[data-noff]');\n    if (!b) return;\n    var off = b.hasAttribute('data-noff');\n    var id = b.getAttribute(off ? 'data-noff' : 'data-nremind');\n    if (off && !confirm('이 공지를 내릴까요? 직원 화면에서 사라져요(시트 [공지] 탭에는 남아요).')) return;\n    b.disabled = true;\n    call(off ? 'adminNoticeOff' : 'adminNoticeRemind', A.cred, id).then(function (r) {\n      renderNotices(r.list, r.stores);\n      nMsg(r.done);\n    }).catch(function (err) { b.disabled = false; nMsg(err.message, true); });\n  });\n  $('joins').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-join-ok],[data-join-no]');\n    if (!b) return;\n    var ok = b.hasAttribute('data-join-ok');\n    var name = b.getAttribute(ok ? 'data-join-ok' : 'data-join-no');\n    var card = b.closest('[data-jcard]');\n    var opts = {};\n    if (ok) {\n      // [자세히 보고 고치기]에서 정한 것(열어 보지 않았으면 보낸 그대로)\n      opts.store = card.querySelector('[data-jstore]').value;\n      var typedName = card.querySelector('[data-jname]').value.trim();\n      if (typedName && typedName !== name) opts.name = typedName; // 이름을 고쳐서 승인(오타, 구분 붙이기)\n      opts.start = card.querySelector('[data-jstart]').value;\n      opts.off = Array.prototype.map.call(card.querySelectorAll('[data-joff]:checked'), function (c) { return c.getAttribute('data-joff'); });\n      var first = card.querySelector('[data-jfirst]');\n      opts.firstIn = !!(first && first.checked);\n      if (b.hasAttribute('data-rename')) {\n        opts.name = (prompt('예전 직원과 기록이 섞이지 않게, 이름 뒤에 구분을 붙여 주세요.\\n(직원 화면·휴무표에 이 이름으로 나와요)', name + 'B') || '').trim();\n        if (!opts.name || opts.name === name) return;\n      } else if (!confirm((opts.name ? opts.name + '(등록한 이름: ' + name + ')' : name) + ' 님 입사를 승인할까요?\\n지점 ' + opts.store + ' · 입사일 ' + opts.start + (opts.off.length ? ' · 쉬는 요일 ' + opts.off.join('·') : '') +\n" +
    "        (opts.firstIn ? '\\n오늘 출근은 등록 보낸 시각으로 적어요.' : '') + '\\n[직원]·휴무표에 들어가고 바로 출근을 찍을 수 있어요.')) return;\n    } else {\n      var why = prompt(name + ' 님 입사 등록을 반려할까요?\\n보낸 정보(주민번호 등)는 지워져요.\\n\\n반려 이유를 적으면 신입 폰에 보여줘요(비워도 돼요).', '');\n      if (why === null) return;\n      opts.reason = why.trim();\n    }\n    b.disabled = true;\n    var msg = $('joinMsg');\n    call('adminJoin', A.cred, name, ok, opts).then(function (r) {\n      renderToday(r);\n      msg.className = 'msg';\n      msg.textContent = ok ? (opts.name || name) + ' 님을 승인했어요. [직원] 탭에서 인사 카드를 볼 수 있어요.' : name + ' 님 입사 등록을 반려했어요.';\n      HR.list = null;\n    }).catch(function (err) { b.disabled = false; msg.className = 'msg bad'; msg.textContent = err.message; });\n  });\n\n  /* 직원(인사) 탭: 목록 → 인사 카드(고치기, 주민번호 보기, 연락처 저장, 지점 이동, 퇴사) */\n  // list: 목록(바뀌면 null로 비워서 다음에 다시 불러요). stores·date는 인사 카드에서 계속 써요\n  var HR = { list: null, cur: null, stores: [], date: '' };\n  function hrMsg(id, text, bad) { $(id).className = 'msg' + (bad ? ' bad' : ''); $(id).textContent = text || ''; }\n  function loadHr() {\n    $('hrCard').hidden = true;\n    $('hrListCard').hidden = false;\n    hrMsg('hrMsg', HR.list ? '' : '불러오는 중…');\n    if (HR.list) renderHrList();\n    return call('adminHrList', A.cred).then(function (r) { HR.list = r; HR.stores = r.stores; HR.date = r.date; renderHrList(); hrMsg('hrMsg', ''); })\n      .catch(function (e) { hrMsg('hrMsg', e.message, true); });\n  }\n  function renderHrList() {\n    var all = HR.list.list, out = $('hrShowOut').checked, last = null;\n    $('hrRoster').hidden = !!HR.list.mgr; // 근로자 명부는 사장님만\n    if (HR.list.mgr) {\n      // 점장: 자기 매장 직원 이름·휴대폰만(인사 카드는 사장님만)\n      $('hrCount').textContent = '근무 ' + all.length + '명';\n      $('hrIntro').textContent = '우리 매장 직원 이름과 휴대폰이에요. 주민번호·계좌 같은 인사 정보와 입사 승인은 사장님만 볼 수 있어요.';\n      $('hrShowOut').parentNode.hidden = true;\n      $('hrList').innerHTML = all.map(function (p) {\n        var grp = p.store || '지점 없음', head = '';\n        if (grp !== last) { last = grp; head = '<div class=\"grp\">' + esc(grp) + '</div>'; }\n        return head + '<div class=\"person hrp\"><span class=\"n\">' + esc(p.name) + '</span><span class=\"d\">' +\n" +
    "          (p.phone || p.phone2 ? esc(p.phone || '') + (p.phone2 ? (p.phone ? ' · ' : '') + esc(p.phone2) : '') : '휴대폰 번호 없음') + '</span></div>';\n      }).join('') || '<p class=\"sub center\">직원이 없어요.</p>';\n      return;\n    }\n    $('hrCount').textContent = '근무 ' + all.filter(function (p) { return p.state === '근무'; }).length + '명' +\n      (all.some(function (p) { return !p.filled && p.state === '근무'; }) ? ' · 정보 입력 전(출근 막힘) ' + all.filter(function (p) { return !p.filled && p.state === '근무'; }).length + '명' : '');\n    // 이번 달에 퇴사한 사람은 그대로 보여요(달이 지나면 '퇴사한 사람도'를 켜야 보여요)\n    var ym = (HR.date || '').slice(0, 7);\n    var recent = function (p) { return p.state === '퇴사' && !!ym && String(p.end || '').slice(0, 7) === ym; };\n    var older = all.filter(function (p) { return p.state === '퇴사' && !recent(p); }).length;\n    // 보관 기간(퇴사 후 5년: 세금 자료 기준)이 지난 퇴사자: 개인정보를 지워야 해요\n    var cut = HR.date ? (Number(HR.date.slice(0, 4)) - 5) + HR.date.slice(4) : '';\n    var expired = all.filter(function (p) { return p.state === '퇴사' && cut && /^\\d{4}-\\d{2}-\\d{2}$/.test(p.end || '') && p.end <= cut; }).map(function (p) { return p.name; });\n    // 퇴사일이 빈 퇴사자: 그만둔 달 휴무표에 줄이 없을 수 있어요(그달 중간 퇴사면 그달 명단에 나와야 해요)\n    var noEnd = all.filter(function (p) { return p.state === '퇴사' && !/^\\d{4}-\\d{2}-\\d{2}$/.test(p.end || ''); }).map(function (p) { return p.name; });\n    $('hrNoEnd').hidden = !noEnd.length;\n    $('hrNoEnd').textContent = noEnd.length ? '퇴사일이 비어 있는 퇴사자 ' + noEnd.length + '명: ' + noEnd.slice(0, 5).join(', ') + (noEnd.length > 5 ? ' 외 ' + (noEnd.length - 5) + '명' : '') +\n      '. 그만둔 달 휴무표에 안 나올 수 있어요. 아래 \\'지난 퇴사자도\\'를 켜고 인사 카드 → [마지막 근무일·퇴사 사유 고치기]로 넣어 주세요(예전 휴무표에서 가져온 사람은 몰라도 괜찮아요).' : '';\n    $('hrKeep').hidden = !expired.length;\n    $('hrKeep').textContent = expired.length ? '보관 기간이 지난 퇴사자 ' + expired.length + '명(퇴사 후 5년): ' + expired.join(', ') +\n      '. 시트 [인사]·[직원] 줄(주민번호·계좌 포함)과 [요청]·[의심기록]의 그 이름 줄을 지워 주세요.' : '';\n    $('hrShowOutLabel').textContent = '지난 퇴사자도' + (older ? ' (' + older + '명)' : '');\n    var shown = all.filter(function (p) { return out || p.state !== '퇴사' || recent(p); });\n    var rank = function (p) { return p.state !== '퇴사' ? 0 : recent(p) ? 1 : 2; }; // 근무 → 이번 달 퇴사 → 지난 퇴사(묶음 제목이 한 번씩만 나오게)\n    shown = shown.map(function (p, i) { return { p: p, i: i }; }).sort(function (x, y) { return rank(x.p) - rank(y.p) || x.i - y.i; }).map(function (x) { return x.p; });\n    $('hrList').innerHTML = shown.map(function (p) {\n      var grp = p.state === '퇴사' ? (recent(p) ? '이번 달 퇴사' : '퇴사') : p.store || '지점 없음', head = '';\n      if (grp !== last) { last = grp; head = '<div class=\"grp\">' + esc(grp) + '</div>'; }\n      return head + '<button class=\"person hrp\" data-hr=\"' + esc(p.name) + '\"><span class=\"n\">' + esc(p.name) +\n        (p.birth ? ' <span class=\"small\">' + esc(p.birth) + '</span>' : '') + '</span><span class=\"d\">' +\n        (p.state === '퇴사' && p.store ? esc(p.store) + ' · ' : '') +\n        (p.start ? '입사 ' + esc(p.start) : '입사일 없음') + (p.end && !p.leaving ? ' · 퇴사 ' + esc(p.end) : '') +\n        (p.phone || p.phone2 ? '<br>' + esc(p.phone || '') + (p.phone2 ? (p.phone ? ' · ' : '') + esc(p.phone2) : '') : '') +\n        (p.docsLeft ? '<br><span class=\"small\">입사 서류 ' + p.docsLeft + '개 남음</span>' : '') +\n        (p.offLeft ? '<br><span class=\"small\">퇴사 정리 ' + p.offLeft + '개 남음</span>' : '') + '</span>' +\n        (p.leaving ? '<span class=\"badge warn\">퇴사 예정 ' + esc(p.end.slice(5).replace('-', '/')) + '</span>' : '') +\n        (p.moveDue ? '<span class=\"badge accent\">' + esc(p.moveDue.date.slice(5).replace('-', '/')) + ' ' + esc(p.moveDue.store) + ' 이동</span>' : '') +\n        (p.away ? '<span class=\"badge\">' + (p.away.on ? '휴직 중' : '휴직 예정') + ' ~' + esc(p.away.to.slice(5).replace('-', '/')) + '</span>' : '') +\n        (p.filled || p.state === '퇴사' ? '' : '<span class=\"badge warn\" title=\"' + esc((p.missing || []).join(', ')) + '\">정보 입력 전</span>') + '</button>';\n    }).join('') || '<p class=\"sub center\">직원이 없어요.</p>';\n" +
    "  }\n  $('hrShowOut').addEventListener('change', function () { if (HR.list) renderHrList(); });\n  $('hrList').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-hr]');\n    if (b) openHr(b.getAttribute('data-hr'));\n  });\n  $('hrBack').addEventListener('click', function () { loadHr(); });\n  // [오늘] 곧 끝나는 수습·계약 → 그 사람 인사 카드\n  $('dueList').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-due]');\n    if (!b) return;\n    openTab('hr');\n    openHr(b.getAttribute('data-due'));\n  });\n  // 계좌 없음(현금): 은행·계좌 칸을 잠그고 '언제까지'를 보여줘요\n  function setCash() {\n    var on = $('hCash').checked;\n    ['hBank', 'hAccount', 'hHolder'].forEach(function (id) { $(id).disabled = on; });\n    $('wCashUntil').hidden = !on;\n  }\n  $('hCash').addEventListener('change', setCash);\n  // ' (21일 남음)' · ' (오늘)' · ' (지남)'\n  function dLeft(d) {\n    var kst = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);\n    var n = Math.round((Date.parse(d) - Date.parse(kst)) / 864e5);\n    return isNaN(n) ? '' : n > 0 ? ' (' + n + '일 남음)' : n === 0 ? ' (오늘)' : ' (지남)';\n  }\n  function openHr(name) {\n    hrMsg('hrMsg', '불러오는 중…');\n    return call('adminHrGet', A.cred, name).then(function (c) { hrMsg('hrMsg', ''); renderHr(c); })\n      .catch(function (e) { hrMsg('hrMsg', e.message, true); });\n  }\n  function renderHr(c) {\n    HR.cur = c;\n    var kst = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);\n    var gap = HR.date ? (Date.parse(kst) - Date.parse(HR.date)) / 864e5 : 0;\n    if (gap > 0 && gap <= 3) HR.date = kst; // 화면을 밤새 켜 둬서 날짜가 지났어요(폰 시계가 크게 틀리면 서버가 준 날짜 그대로)\n    $('hrListCard').hidden = true;\n    $('hrCard').hidden = false;\n    $('hrName').textContent = c.name + (c.birth ? ' ' + c.birth : '');\n" +
    "    var meta = ['<b>' + esc(c.store || '지점 없음') + '</b> · ' + esc(c.state)];\n    if (c.first && c.first !== c.store) meta.push('첫 지점 ' + esc(c.first));\n    if (c.moves) meta.push('이동 기록: ' + esc(c.moves));\n    if (c.end) meta.push(c.leaving ? '<span class=\"red\">퇴사 예정: ' + esc(c.end) + '까지 근무</span>' : '퇴사일(마지막 근무일) ' + esc(c.end));\n    if (c.reason || c.state === '퇴사') meta.push(c.reason ? '퇴사 사유: ' + esc(c.reason) : '<span class=\"red\">퇴사 사유가 비어 있어요. 아래 [고치기]에서 골라 주세요(근로자 명부에 나와요)</span>');\n    if (c.moveDue) meta.push('<span class=\"red\">이동 예정: ' + esc(c.moveDue.date) + '부터 ' + esc(c.moveDue.store) + '</span>');\n    if (c.away) meta.push('<span class=\"red\">' + (c.away.on ? '휴직 중' : '휴직 예정') + ': ' + esc(c.away.from) + ' ~ ' + esc(c.away.to) + (c.away.why ? ' (' + esc(c.away.why) + ')' : '') + '</span>');\n    if (c.probEnd || c.contractEnd) meta.push([c.probEnd ? '수습 끝 ' + esc(c.probEnd) + dLeft(c.probEnd) : '', c.contractEnd ? '계약 끝 ' + esc(c.contractEnd) + dLeft(c.contractEnd) : ''].filter(String).join(' · '));\n    if (c.contractNote) meta.push('<span class=\"red\">' + esc(c.contractNote) + '</span>');\n    if (c.cash) meta.push('<span class=\"red\">계좌 없음 · 현금으로 줘요' + (c.cashUntil ? ' (' + esc(c.cashUntil) + '까지' + dLeft(c.cashUntil) + ')' : '') + '</span>');\n    if (c.missing && c.missing.length) meta.push('<span class=\"red\">빠진 인사 정보: ' + esc(c.missing.join('·')) + ' — 다 채워야 출근이 찍혀요(사장님이 아래에 넣어도 돼요)</span>');\n    if (c.reg) meta.push('<span class=\"small\">' + esc(c.reg) + '</span>');\n    $('hrMeta').innerHTML = meta.join('<br>');\n    $('hStart').value = c.start || '';\n    $('hProb').value = c.probEnd || '';\n    $('hContract').value = c.contractEnd || '';\n    $('hRrn').value = c.rrn || '';\n    $('hRrn').placeholder = '아직 없어요';\n    $('hRrnShow').hidden = !c.hasRrn;\n    $('hPhone').value = c.phone || '';\n    $('hPhone2').value = c.phone2 || '';\n    $('hAddr').value = c.addr || '';\n    $('hCash').checked = !!c.cash;\n    $('hCashUntil').value = c.cashUntil || '';\n    $('hBank').value = c.cash ? '' : c.bank || '';\n    setCash();\n    $('hAccount').value = c.account || '';\n    $('hHolder').value = c.holder || '';\n    $('hEmergency').value = c.emergency || '';\n    $('hMemo').value = c.memo || '';\n    var checks = function (box, k) {\n      var all = k.items.concat(k.done.filter(function (x) { return k.items.indexOf(x) < 0; })); // 목록에서 빠진 예전 항목도 체크돼 있으면 보여줘요\n      $(box).innerHTML = all.map(function (x) {\n        return '<label class=\"chk\"><input type=\"checkbox\" value=\"' + esc(x) + '\"' + (k.done.indexOf(x) >= 0 ? ' checked' : '') + '> ' + esc(x) + '</label>';\n      }).join('') || '<span class=\"small\">항목이 없어요. [설정] 탭 시트에 적어주세요.</span>';\n    };\n    checks('hDocs', c.docs);\n    checks('hOffb', c.offb);\n    $('hOffbBox').hidden = !(c.leaving || c.state === '퇴사' || c.offb.done.length);\n    $('hContactOut').innerHTML = '';\n" +
    "    $('hActs').hidden = c.state !== '근무';\n    $('hGone').hidden = c.state !== '퇴사';\n    if (c.state === '퇴사') {\n      $('hEndDate').value = c.end || '';\n      if (HR.date) $('hEndDate').max = new Date(Date.parse(HR.date) - 864e5).toISOString().slice(0, 10); // 어제까지\n      $('hEndNote').innerHTML = (c.end ? '지금 적힌 마지막 근무일: <b>' + esc(c.end) + '</b>. ' : '<b class=\"red\">퇴사일이 비어 있어요.</b> 그래서 그만둔 달 휴무표에 이 사람 줄이 없을 수 있어요. ') +\n        '실제 마지막 근무일을 넣으면 그달 휴무표 명단에 들어가고(그달 중간에 퇴사했으면 그달에 나와요), 뒤 달에서는 빠져요.';\n    }\n    $('hLeaving').hidden = !c.leaving;\n    $('hLeaving').innerHTML = c.leaving ? '<b class=\"red\">퇴사 예정이에요.</b> ' + esc(c.end) + '까지 근무하고 다음 날 자동으로 퇴사 처리돼요. 날짜를 바꾸려면 아래에서 다시 골라 [퇴사 처리]를 누르세요.' : '';\n    $('hLeaveCancel').hidden = !c.leaving;\n    $('hMoveDue').hidden = !c.moveDue;\n    $('hMoveDue').innerHTML = c.moveDue ? '<b class=\"red\">이동 예약이 있어요.</b> ' + esc(c.moveDue.date) + '에 ' + esc(c.moveDue.store) + '(으)로 자동으로 옮겨요. 바꾸려면 아래에서 다시 골라 [이동]을 누르세요.' : '';\n    $('hMoveCancel').hidden = !c.moveDue;\n    $('hAwayNow').hidden = !c.away;\n    $('hAwayNow').innerHTML = c.away ? '<b class=\"red\">' + (c.away.on ? '휴직 중이에요.' : '휴직 예정이에요.') + '</b> ' + esc(c.away.from) + ' ~ ' + esc(c.away.to) + (c.away.why ? ' (' + esc(c.away.why) + ')' : '') + '. 기간을 바꾸려면 아래에서 다시 넣으세요.' : '';\n    $('hAwayEnd').hidden = !c.away;\n    $('hAwayEnd').textContent = c.away ? (c.away.on ? '휴직 끝내기 (오늘부터 다시 근무)' : '휴직 취소') : '';\n    $('hAwayFrom').value = c.away ? c.away.from : HR.date;\n    $('hAwayTo').value = c.away ? c.away.to : '';\n    $('hAwayWhy').value = c.away ? c.away.why : '';\n    $('hMoveUndo').hidden = !c.lastMove;\n    $('hMoveUndo').textContent = c.lastMove ? '이동 취소 (' + c.lastMove + ')' : '';\n    $('hMoveStore').innerHTML = HR.stores.filter(function (st) { return st !== c.store; }).map(function (st) { return '<option>' + esc(st) + '</option>'; }).join('');\n    if (c.moveDue) $('hMoveStore').value = c.moveDue.store;\n    $('hMoveDate').value = c.moveDue ? c.moveDue.date : HR.date;\n    $('hRetireDate').value = c.leaving ? c.end : HR.date;\n    whySet('hRetire', c.leaving ? c.reason : '');\n    whySet('hEnd', c.state === '퇴사' ? c.reason : '');\n    hrMsg('hMsg', c.note || '');\n    window.scrollTo(0, 0);\n  }\n  $('hrForm').addEventListener('submit', function (e) {\n    e.preventDefault();\n    var f = {\n      start: $('hStart').value, probEnd: $('hProb').value, contractEnd: $('hContract').value, rrn: $('hRrn').value, phone: $('hPhone').value, phone2: $('hPhone2').value, addr: $('hAddr').value, bank: $('hBank').value, cash: $('hCash').checked, cashUntil: $('hCashUntil').value,\n      account: $('hAccount').value, holder: $('hHolder').value, emergency: $('hEmergency').value, memo: $('hMemo').value,\n      docs: [].map.call($('hDocs').querySelectorAll('input:checked'), function (x) { return x.value; }),\n      offb: [].map.call($('hOffb').querySelectorAll('input:checked'), function (x) { return x.value; }),\n    };\n" +
    "    $('hSave').disabled = true;\n    call('adminHrSave', A.cred, HR.cur.name, f).then(function (c) { renderHr(c); hrMsg('hMsg', '저장했어요.'); HR.list = null; })\n      .catch(function (err) { hrMsg('hMsg', err.message, true); })\n      .then(function () { $('hSave').disabled = false; });\n  });\n  $('hRrnShow').addEventListener('click', function () {\n    var cred = A.cred;\n    // '이 폰에서 기억하기'로 들어왔으면 주민번호 전체 보기 전에 비밀번호를 한 번 더 물어요(폰을 잠깐 빌린 사람이 못 보게)\n    if (!ss('att:typed')) {\n      var again = prompt('주민번호 전체 보기: 관리자 비밀번호를 한 번 더 넣어 주세요.');\n      if (again === null) return;\n      cred = { pin: again.trim(), dev: admDev() };\n    }\n    call('adminHrRrn', cred, HR.cur.name).then(function (r) {\n      if (cred !== A.cred) ss('att:typed', '1');\n      $('hRrn').value = r.rrn;\n      setTimeout(function () { if (HR.cur && $('hRrn').value === r.rrn) $('hRrn').value = HR.cur.rrn; }, 20000); // 20초 뒤 다시 가려요\n    }).catch(function (err) { hrMsg('hMsg', err.message, true); });\n  });\n  /* 연락처 저장: 아이폰은 연락처 화면이 바로 뜨고, 안드로이드는 받은 파일을 눌러 저장해요 */\n  var IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);\n  function contactLink(box, names, msgId) {\n    $(box).innerHTML = '<p class=\"sub\">준비 중…</p>';\n    call('adminContact', A.cred, names).then(function (r) {\n      var url = r.url + (IOS ? '' : '&dl=1');\n      $(box).innerHTML = '<a class=\"btn wide\" href=\"' + esc(url) + '\" target=\"_blank\" rel=\"noopener\">연락처 열기 (' + r.count + '명)</a>' +\n        '<p class=\"sub\" style=\"margin:6px 0 0\">' + esc(r.names.slice(0, 3).join(', ') + (r.count > 3 ? ' 외 ' + (r.count - 3) + '명' : '')) + ' · ' +\n        (IOS ? '열리면 [새로운 연락처 생성]을 누르세요.' : '받은 파일(contact.vcf)을 눌러 연락처에 저장하세요.') + ' 10분 동안 열 수 있어요.</p>';\n    }).catch(function (err) { $(box).innerHTML = ''; hrMsg(msgId, err.message, true); });\n  }\n  $('hContact').addEventListener('click', function () { contactLink('hContactOut', [HR.cur.name], 'hMsg'); });\n  $('hrAllContact').addEventListener('click', function () { contactLink('hrAllOut', [], 'hrMsg'); });\n  $('hMove').addEventListener('click', function () {\n    var st = $('hMoveStore').value, d = $('hMoveDate').value;\n    var later = d > HR.date;\n    if (!st || !confirm(HR.cur.name + ' 님을 ' + st + '(으)로 ' + (later ? d + '에 옮기도록 예약할까요?\\n그날 새벽에 자동으로 옮기고, 본인에게도 알려요.' : '옮길까요? (' + d + ')'))) return;\n    call('adminMove', A.cred, HR.cur.name, st, d).then(function (c) { renderHr(c); HR.list = null; })\n      .catch(function (err) { hrMsg('hMsg', err.message, true); });\n  });\n  $('hMoveCancel').addEventListener('click', function () {\n" +
    "    if (!confirm(HR.cur.name + ' 님의 지점 이동 예약을 취소할까요?')) return;\n    call('adminMoveCancel', A.cred, HR.cur.name).then(function (c) { renderHr(c); HR.list = null; })\n      .catch(function (err) { hrMsg('hMsg', err.message, true); });\n  });\n  $('hAway').addEventListener('click', function () {\n    var f = $('hAwayFrom').value, t = $('hAwayTo').value;\n    if (!f || !t) { hrMsg('hMsg', '휴직 첫날과 마지막 날을 골라주세요.', true); return; }\n    if (!confirm(HR.cur.name + ' 님을 ' + f + ' ~ ' + t + ' 휴직으로 넣을까요?\\n그동안은 미출근 알림과 \\'결근?\\'이 없어요.')) return;\n    call('adminAway', A.cred, HR.cur.name, f, t, $('hAwayWhy').value).then(function (c) { renderHr(c); HR.list = null; })\n      .catch(function (err) { hrMsg('hMsg', err.message, true); });\n  });\n  $('hAwayEnd').addEventListener('click', function () {\n    var on = HR.cur.away && HR.cur.away.on;\n    if (!confirm(HR.cur.name + ' 님 ' + (on ? '휴직을 어제까지로 끝내고 오늘부터 다시 근무로 돌릴까요?' : '휴직 예정을 취소할까요?'))) return;\n    call('adminAwayEnd', A.cred, HR.cur.name, '').then(function (c) { renderHr(c); HR.list = null; })\n      .catch(function (err) { hrMsg('hMsg', err.message, true); });\n  });\n  $('hRetire').addEventListener('click', function () {\n    var d = $('hRetireDate').value;\n    if (!d) { hrMsg('hMsg', '마지막 근무일을 골라주세요.', true); return; }\n    var why = whyValue('hRetire');\n    if (why === null) return;\n    if (!why) { hrMsg('hMsg', '퇴사 사유를 골라주세요.', true); $('hRetireWhy').focus(); return; }\n    var later = d >= HR.date;\n    if (!confirm(whyWarn('hRetire') + HR.cur.name + ' 님, 마지막 근무일 ' + d + ' · 퇴사 사유 ' + why + (later\n      ? '\\n그날까지는 출퇴근을 찍을 수 있고, 다음 날 자동으로 퇴사 처리돼요.'\n      : '\\n바로 퇴사 처리돼요. 앱 명단에서 빠지고, 다음 달부터 휴무표에서도 빠져요.\\n기록과 인사 카드는 남아요.'))) return;\n    call('adminRetire', A.cred, HR.cur.name, d, why).then(function (c) { renderHr(c); HR.list = null; })\n      .catch(function (err) { hrMsg('hMsg', err.message, true); });\n  });\n  /* 퇴사 사유: 자진 퇴사·계약 만료·권고사직·해고·기타(직접 적기). 시트에는 '자진 퇴사'나 '기타 (가족 사정)'처럼 적혀요.\n     같은 분류를 다시 고르면 적어 둔 자세한 내용(본인 신청 날짜 등)은 서버가 그대로 둬요 */\n  var WHY = ['자진 퇴사', '계약 만료', '권고사직', '해고', '기타'];\n  var WHY_WARN = '해고는 30일 전에 알려야 하고(근로기준법 제26조) 서면으로 알려야 해요(제27조). 노무사와 먼저 확인하세요.';\n  ['hRetire', 'hEnd'].forEach(function (k) {\n    $(k + 'Why').innerHTML = '<option value=\"\">퇴사 사유 고르기</option>' + WHY.map(function (w) { return '<option>' + esc(w) + '</option>'; }).join('');\n    $(k + 'Warn').textContent = WHY_WARN;\n    $(k + 'Why').addEventListener('change', function () { whyShow(k); });\n  });\n  function whyShow(k) {\n" +
    "    var w = $(k + 'Why').value;\n    $(k + 'Text').hidden = w !== '기타';\n    $(k + 'Warn').hidden = w !== '권고사직' && w !== '해고';\n  }\n  /* 적힌 사유('자진 퇴사 (본인 신청 11/21)', '기타 (이사)', 시트에 직접 적은 글)를 고르는 칸에 */\n  function whySet(k, t) {\n    t = String(t || '').trim();\n    var m = /^(자진 퇴사|계약 만료|권고사직|해고|기타)(?: \\((.*)\\))?$/.exec(t);\n    var kind = m ? m[1] : t ? '기타' : '', more = m ? m[2] || '' : t;\n    $(k + 'Why').value = kind;\n    $(k + 'Text').value = kind === '기타' ? more : '';\n    whyShow(k);\n  }\n  /* 보낼 사유. 안 골랐으면 '', 기타인데 글이 없으면 안내하고 null */\n  function whyValue(k) {\n    var w = $(k + 'Why').value, t = $(k + 'Text').value.trim();\n    if (w !== '기타') return w;\n    if (!t) { hrMsg('hMsg', '기타를 골랐으면 퇴사 사유를 짧게 적어주세요.', true); $(k + 'Text').focus(); return null; }\n    return '기타 (' + t + ')';\n  }\n  /* 권고사직·해고: 확인 창 맨 위에 법 안내 */\n  function whyWarn(k) {\n    var w = $(k + 'Why').value;\n    return w === '권고사직' || w === '해고' ? '[확인] ' + WHY_WARN + '\\n\\n' : '';\n  }\n  function unretire(ask) {\n    if (!confirm(HR.cur.name + ' 님 ' + ask)) return;\n    call('adminUnretire', A.cred, HR.cur.name).then(function (c) { renderHr(c); HR.list = null; })\n      .catch(function (err) { hrMsg('hMsg', err.message, true); });\n  }\n  $('hMoveUndo').addEventListener('click', function () {\n    if (!confirm(HR.cur.name + ' 님의 지점 이동(' + HR.cur.lastMove + ')을 취소할까요?\\n원래 지점으로 되돌리고 이동 기록에서 지워요.')) return;\n    call('adminMoveUndo', A.cred, HR.cur.name).then(function (c) { renderHr(c); HR.list = null; })\n      .catch(function (err) { hrMsg('hMsg', err.message, true); });\n  });\n  $('hRename').addEventListener('click', function () {\n    var cur = HR.cur.name;\n    var nu = (prompt(cur + ' 님의 새 이름을 적어주세요.\\n모든 탭의 이름이 바뀌어요. 그 직원 폰에서는 이름 목록에서 새 이름을 한 번 다시 골라야 해요.', cur) || '').trim();\n    if (!nu || nu === cur) return;\n    hrMsg('hMsg', '이름을 바꾸는 중… (기록이 많으면 조금 걸려요)');\n" +
    "    call('adminRename', A.cred, cur, nu).then(function (c) { renderHr(c); HR.list = null; })\n      .catch(function (err) { hrMsg('hMsg', err.message, true); });\n  });\n  $('hLeaveCancel').addEventListener('click', function () { unretire('퇴사 예정을 취소할까요?'); });\n  $('hUnretire').addEventListener('click', function () { unretire('퇴사를 취소하고 다시 근무로 돌릴까요?'); });\n  $('hEndFix').addEventListener('click', function () {\n    var d = $('hEndDate').value, why = whyValue('hEnd');\n    if (why === null) return;\n    var moveDay = !!d && d !== HR.cur.end;\n    if (!moveDay && !why) { hrMsg('hMsg', '고칠 마지막 근무일이나 퇴사 사유를 골라주세요.', true); return; }\n    if (!confirm(whyWarn('hEnd') + (moveDay\n      ? HR.cur.name + ' 님 마지막 근무일을 ' + d + '로 고칠까요?' + (why ? ' (퇴사 사유: ' + why + ')' : '') + '\\n그달 휴무표 명단에 들어가고, 다음 날 칸에 \\'퇴사\\'가 적혀요.'\n      : HR.cur.name + ' 님 퇴사 사유를 ' + why + '(으)로 적을까요?'))) return;\n    hrMsg('hMsg', '고치는 중…');\n    call('adminRetire', A.cred, HR.cur.name, d, why).then(function (c) { renderHr(c); HR.list = null; hrMsg('hMsg', c.note || '고쳤어요.'); })\n      .catch(function (err) { hrMsg('hMsg', err.message, true); });\n  });\n  /* 근로자 명부(사장님만): 시트에 '근로자 명부' 탭을 만들어요(있으면 다시 채워요) */\n  $('hrRoster').addEventListener('click', function () {\n    var b = $('hrRoster'), m = $('hrRosterMsg');\n    b.disabled = true;\n    m.hidden = false;\n    hrMsg('hrRosterMsg', '만드는 중…');\n    call('adminRoster', A.cred).then(function (r) {\n      m.innerHTML = \"'\" + esc(r.name) + \"' 탭을 만들었어요. 근무 \" + r.active + '명 · 퇴사 ' + r.gone + '명(퇴사일 3년 안) <a href=\"' + esc(r.url) + '\" target=\"_blank\" rel=\"noopener\">열기</a>' +\n        (r.warn || []).map(function (w) { return '<br><span class=\"red\">' + esc(w) + '</span>'; }).join('');\n    }).catch(function (e) { hrMsg('hrRosterMsg', e.message, true); })\n      .then(function () { b.disabled = false; });\n  });\n\n  /* 앱 시작일 */\n  function saveStart(date, ask) {\n    if (ask && !confirm(ask)) return;\n    var msg = $('startMsg');\n    msg.className = 'msg';\n    msg.textContent = '저장하는 중…';\n    call('adminSetStart', A.cred, date).then(function (r) {\n      renderToday(r);\n      msg.textContent = (date ? '시작일을 ' + r.startDate + '로 정했어요.' : '시작 전으로 되돌렸어요.') +\n        (r.cleared ? ' 시작 전 날짜에 적힌 \\'결근?\\'·시험 출근 시간 ' + r.cleared + '칸을 지웠어요.' : '');\n" +
    "    }).catch(function (e) { msg.className = 'msg bad'; msg.textContent = e.message; });\n  }\n  $('startSave').addEventListener('click', function () {\n    var d = $('startDate').value;\n    if (!d) { $('startMsg').className = 'msg bad'; $('startMsg').textContent = '날짜를 골라주세요.'; return; }\n    saveStart(d, d + '부터 시작할까요?\\n그날부터 미출근 알림과 \\'결근?\\' 표시가 켜져요.');\n  });\n  $('startToday').addEventListener('click', function () {\n    var d = A.today ? A.today.date : '';\n    saveStart(d, '오늘(' + d + ')부터 시작할까요?\\n오늘 밤부터 안 찍은 직원에게 \\'결근?\\'이 적혀요.');\n  });\n  $('startClear').addEventListener('click', function () { saveStart('', '시작 전으로 되돌릴까요?\\n미출근 알림과 \\'결근?\\' 표시가 꺼져요.'); });\n\n  /* 예전 휴무표 가져오기: 미리 보기 → 달마다 한 번씩 가져오기 → 마무리 */\n  var IMP = { view: null, busy: false };\n  function impMsg(text, bad) { var m = $('impMsg'); m.className = 'msg' + (bad ? ' bad' : ''); m.textContent = text; }\n  function impNames(list) { return list.map(function (x) { return esc(x.name) + ' ' + x.n; }).join(', '); }\n  function renderImport(v) {\n    IMP.view = v;\n    var todo = v.months.filter(function (m) { return !m.skip && (!m.exists || m.add || m.change || m.clear); });\n    var h = '<div class=\"small\" style=\"margin-bottom:6px\"><b>' + esc(v.title || '예전 휴무표') + '</b> · ' + esc(v.year) + '년 · ' +\n      (v.live ? '앱 시작일(' + esc(v.startDate) + ')부터의 칸은 건드리지 않아요' : '아직 앱 시작 전이라, 예전 파일에 적힌 건 앞으로의 휴무 계획까지 모두 옮겨요') + '</div>';\n    h += '<div class=\"scroll\"><table><thead><tr><th>달</th><th class=\"num\">사람</th><th class=\"num\">적힌 칸</th><th>어떻게</th></tr></thead><tbody>';\n    v.months.forEach(function (m) {\n      var how = m.skip ? esc(m.skip) : !m.exists ? '<b>새 탭</b>' + (m.own < m.days ? ' (' + m.own + '일까지)' : '') :\n        (m.add || m.change || m.clear) ? '있는 탭에 맞춤: ' + [m.change ? '바꿀 칸 ' + m.change : '', m.add ? '더할 줄 ' + m.add : '', m.clear ? '지울 칸 ' + m.clear : ''].filter(String).join(', ') :\n          '이미 같아요';\n      if (m.extra) how += ' <span class=\"small\">(예전 파일에는 없고 새 시트에만 있는 칸 ' + m.extra + '개는 그대로 둬요)</span>';\n      h += '<tr><td>' + m.m + '월' + (m.dowOk ? '' : ' <span class=\"red\">요일 다름</span>') + '</td><td class=\"num\">' + m.people + '</td><td class=\"num\">' + m.marks + '</td><td>' + how + '</td></tr>';\n    });\n    h += '</tbody></table></div><div class=\"small\" style=\"line-height:1.7;margin-top:8px\">';\n    var p = v.people;\n    h += '<div>올해 거쳐 간 사람 <b>' + p.total + '명</b> (지금 직원 ' + p.inStaff + ', 퇴사 ' + p.gone + ') · 첫출근 ' + p.joins + '건 · 퇴사 표시 ' + p.quits + '건 · 지점 이동 ' + p.moves + '건</div>';\n    h += '<div>[인사] 탭: 퇴사자 ' + v.hr.add + '명을 새로 적고, ' + v.hr.fill + '명의 입사일·이동 기록을 채워요</div>';\n    h += '<div>월차: 1월 부여 1개(작년 12월 만근분) ' + v.leave.janGrant + '명' + (v.leave.carry.length ? ' · 작년 월차를 올해 쓴 만큼 1월 이월로: ' + impNames(v.leave.carry) : '') + '</div>';\n    if (v.leave.minus.length) h += '<div class=\"red\">가져온 뒤 월차 잔여가 마이너스: ' + impNames(v.leave.minus) + ' (휴무표에서 이월·부여 칸에 숫자를 직접 적어 고칠 수 있어요)</div>';\n    if (v.leave.many.length) h += '<div>월차가 6개 넘게 남는 사람: ' + impNames(v.leave.many) + '</div>';\n    if (v.months.some(function (m) { return !m.dowOk; })) h += '<div class=\"red\">요일이 ' + esc(v.year) + '년 달력과 다른 달이 있어요. 연도를 맞게 골랐는지 확인해주세요.</div>';\n    if (p.notInStaff.length) h += '<div class=\"red\">예전 휴무표 마지막 달에는 있는데 [직원] 탭에 없는 사람: ' + esc(p.notInStaff.join(', ')) + ' (계속 다니면 [직원] 탭에 넣어주세요)</div>';\n    if (v.unknownStores.length) h += '<div class=\"red\">[매장] 탭에 없는 매장 이름: ' + esc(v.unknownStores.map(function (x) { return x.w + '(' + x.n + '줄)'; }).join(', ')) +\n" +
    "      \" — 시트 [설정] 탭 '예전매장이름'에 '옛이름=지금이름'을 적으면 맞춰져요</div>\";\n    if (v.mapped.length) h += '<div>매장 이름 맞춤: ' + esc(v.mapped.map(function (x) { return x.w + ' ' + x.n + '줄'; }).join(', ')) + '</div>';\n    var fix = [];\n    if (v.times) fix.push('시간 ' + v.times + '칸을 11:08 모양으로');\n    if (v.typos) fix.push(\"오타 '휴뮤' \" + v.typos + '칸을 휴무로');\n    if (v.overflow) fix.push('그 달에 없는 날짜에 적힌 ' + v.overflow + '칸은 뺌');\n    if (v.nameless) fix.push('이름 없는 줄 ' + v.nameless + '개는 뺌');\n    if (v.dups) fix.push('같은 달에 같은 이름이 두 번 나온 줄 ' + v.dups + '개는 한 줄로 합침(매장은 나중 줄)');\n    if (v.skipped.length) fix.push(v.skipped.join('·') + '월은 적힌 게 없어서 건너뜀');\n    if (fix.length) h += '<div>다듬는 것: ' + esc(fix.join(' · ')) + '</div>';\n    if (v.words.length) h += '<div>그대로 옮기지만 앱이 따로 세지 않는 말: ' + esc(v.words.map(function (x) { return x.w + '(' + x.n + ')'; }).join(', ')) + '</div>';\n    if (v.done) h += '<div><b>가져오기 끝!</b> 휴무표 탭 ' + v.done.tabs + '개의 월차 수식을 이었고, [인사] 탭에 ' + v.done.hrAdded + '명을 더하고 ' + v.done.hrFilled + '명을 채웠어요.' +\n      (v.done.kept ? ' (직접 적은 이월·부여 숫자 ' + v.done.kept + '칸은 그대로 뒀어요)' : '') + '</div>';\n    h += '</div>';\n    $('impView').innerHTML = h;\n    $('impView').hidden = false;\n    $('impRun').hidden = !!v.done;\n    $('impRun').textContent = todo.length ? '가져오기 (' + todo.length + '달)' : '다시 맞추기 (바뀔 건 없어요)';\n  }\n  function impArgs() { return [$('impSrc').value.trim(), $('impYear').value]; }\n  // 주소나 연도를 바꾸면 미리 보기부터 다시\n  ['impSrc', 'impYear'].forEach(function (id) {\n    $(id).addEventListener('change', function () { if (!IMP.busy) { $('impRun').hidden = true; $('impView').hidden = true; impMsg(''); } });\n  });\n  $('impPreview').addEventListener('click', function () {\n    if (IMP.busy) return;\n    var a = impArgs();\n    impMsg('예전 휴무표를 읽는 중…');\n    $('impRun').hidden = true;\n    IMP.busy = true;\n    call('adminImportPreview', A.cred, a[0], a[1]).then(function (v) { IMP.args = a; renderImport(v); impMsg('미리 보기예요. 아직 시트는 안 바뀌었어요.'); })\n      .catch(function (e) { impMsg(e.message, true); })\n      .then(function () { IMP.busy = false; });\n  });\n  $('impRun').addEventListener('click', function () {\n    if (IMP.busy || !IMP.view) return;\n    var a = IMP.args || impArgs(), i = 0; // 미리 보기 때 쓴 주소·연도 그대로(그 뒤에 칸을 바꿨어도)\n    var key = a[0] + '|' + a[1];\n    if (IMP.doneKey !== key) { IMP.doneKey = key; IMP.done = {}; } // 중간에 멈췄다 다시 누르면 끝난 달은 건너뛰어요(같은 주소·연도일 때만)\n    var all = IMP.view.months.filter(function (m) { return !m.skip; });\n" +
    "    var months = all.filter(function (m) { return !IMP.done[m.m]; });\n    var resume = months.length < all.length;\n    if (!confirm(IMP.view.year + '년 예전 휴무표를 ' + (resume ? '이어서(' + (all.length - months.length) + '개월은 이미 끝남) ' : '') + '가져올까요?\\n없는 달은 새 탭으로 만들고, 있는 탭은 예전 파일에 적힌 칸으로 맞춰요.\\n1~2분쯤 걸려요. 끝날 때까지 이 화면을 닫지 마세요.')) return;\n    IMP.busy = true;\n    $('impRun').disabled = true;\n    $('impPreview').disabled = true;\n    var next = function () {\n      if (i >= months.length) {\n        impMsg('마무리하는 중… (월차 수식 잇기, [인사] 탭 정리)');\n        return call('adminImportFinish', A.cred, a[0], a[1]).then(function (v) { IMP.done = {}; renderImport(v); impMsg('다 가져왔어요.'); HR.list = null; loadToday(); });\n      }\n      var m = months[i++];\n      impMsg(m.m + '월 가져오는 중… (' + i + '/' + months.length + ')');\n      return call('adminImportMonth', A.cred, a[0], a[1], m.m).then(function () { IMP.done[m.m] = true; return next(); });\n    };\n    next().catch(function (e) { impMsg(e.message + ' — 다시 [가져오기]를 누르면 이어서 해요.', true); })\n      .then(function () { IMP.busy = false; $('impRun').disabled = false; $('impPreview').disabled = false; });\n  });\n\n  $('devices').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-setpin],[data-resetdev]');\n    if (!b) return;\n    var msg = $('memMsg');\n    var name = b.getAttribute('data-setpin') || b.getAttribute('data-resetdev');\n    var job;\n    if (b.hasAttribute('data-setpin')) {\n      var np = prompt(name + ' 님 비밀번호를 정해주세요 (숫자 4~6자리).\\n비워두고 확인을 누르면 지워져서, 직원이 직접 다시 정해요([시작하기] 또는 첫 출근 때).', '');\n      if (np === null) return;\n      job = call('adminSetPin', A.cred, name, np.trim()).then(function (r) {\n        renderToday(r);\n        msg.className = 'msg';\n        msg.textContent = np.trim() ? name + ' 님 비밀번호를 정했어요. 직원에게 따로 알려주세요.' : name + ' 님 비밀번호를 지웠어요. 직원이 직접 다시 정해요.';\n      });\n    } else {\n      if (!confirm(name + ' 님 폰 등록을 지울까요?\\n다음에 출근을 찍는 폰이 새로 등록돼요.')) return;\n      job = call('adminResetDevice', A.cred, name).then(function (r) {\n        renderToday(r);\n        msg.className = 'msg';\n        msg.textContent = name + ' 님 폰 등록을 지웠어요.';\n      });\n" +
    "    }\n    b.disabled = true;\n    job.catch(function (err) { msg.className = 'msg bad'; msg.textContent = err.message; })\n      .then(function () { b.disabled = false; });\n  });\n  $('reqs').addEventListener('click', function (e) {\n    var f = e.target.closest('[data-fwd],[data-ret]');\n    if (f) return mgrAct(f);\n    var b = e.target.closest('[data-rq-ok],[data-rq-no]');\n    if (!b) return;\n    var ok = b.hasAttribute('data-rq-ok');\n    var id = b.getAttribute(ok ? 'data-rq-ok' : 'data-rq-no');\n    var many = (b.getAttribute('data-ids') || '').split(',').filter(String);\n    var quit = ok && ((A.today && A.today.requests) || []).filter(function (x) { return x.id === id && x.kind === '퇴사'; })[0]; // 퇴사 신청: 무엇이 바뀌는지 알려요\n    if (!confirm(quit ? quit.name + ' 님 퇴사 신청을 승인할까요?\\n마지막 근무일 ' + quit.date + (quit.date < A.today.date ? '이 지나서 바로 퇴사 처리돼요.' : '까지 일하고 다음 날 자동으로 퇴사 처리돼요.') + ' 퇴사 사유는 자진 퇴사로 적혀요.'\n      : ok ? (many.length ? many.length + '일을 모두 ' : '') + '승인할까요? 바로 기록·근무표에 반영돼요.' : (many.length ? many.length + '일을 모두 ' : '') + '거절할까요?')) return;\n    b.disabled = true;\n    $('reqMsg').className = 'msg';\n    $('reqMsg').textContent = '처리 중…';\n    (many.length ? call('adminRequestMany', A.cred, many, ok, true) : call('adminRequest', A.cred, id, ok, true)).then(function (r) {\n      // 처리한 카드는 바로 빼고, 나머지(인원·현황)는 뒤에서 새로 받아요\n      var gone = many.length ? many : [id];\n      if (A.today && A.today.requests) {\n        A.today.requests = A.today.requests.filter(function (q) { return gone.indexOf(q.id) < 0; });\n        renderToday(A.today);\n      }\n      $('reqMsg').textContent = r.many ? r.many.done + '건을 ' + (ok ? '승인' : '거절') + '했어요.' + (r.many.fail.length ? ' 안 된 것: ' + r.many.fail[0] : '')\n        : ok ? '승인했어요. ' + (r.doneNote || '기록과 근무표에 반영됐어요.') : '거절했어요.';\n      A.month = null;\n      loadToday(true);\n    }).catch(function (err) {\n      b.disabled = false;\n      $('reqMsg').className = 'msg bad';\n      $('reqMsg').textContent = err.message;\n    });\n  });\n  /* 점장: 관리자에게 올리기(한마디 선택) / 돌려보내기(이유 필수) */\n  function mgrAct(b) {\n    var fwd = b.hasAttribute('data-fwd');\n    var id = b.getAttribute(fwd ? 'data-fwd' : 'data-ret');\n" +
    "    var text = prompt(fwd ? '관리자에게 올릴게요. 한마디 남길 게 있으면 적어주세요 (안 적어도 돼요).' : '돌려보내는 이유를 적어주세요. 직원에게 그대로 보여요.', '');\n    if (text === null) return;\n    if (!fwd && !text.trim()) { $('reqMsg').className = 'msg bad'; $('reqMsg').textContent = '돌려보내는 이유를 적어주세요.'; return; }\n    b.disabled = true;\n    $('reqMsg').className = 'msg';\n    $('reqMsg').textContent = '처리 중…';\n    // 여러 날 묶음이면 한꺼번에 보내요(알림도 한 번)\n    var ids = (b.getAttribute('data-ids') || id).split(',').filter(String);\n    call(fwd ? 'mgrForward' : 'mgrReturn', A.cred, ids, text.trim()).then(function (r) {\n      renderToday(r);\n      $('reqMsg').textContent = fwd ? '관리자에게 올렸어요. 관리자가 승인하면 반영돼요.' : '직원에게 돌려보냈어요.';\n    }).catch(function (err) {\n      b.disabled = false;\n      $('reqMsg').className = 'msg bad';\n      $('reqMsg').textContent = err.message;\n    });\n  }\n\n  $('people').addEventListener('click', function (e) {\n    var eb = e.target.closest('[data-early]');\n    if (eb) {\n      var en = eb.getAttribute('data-early');\n      if (!confirm(en + ' 님을 사장님이 일찍 보냈나요?\\n오늘 예정 퇴근을 ' + (A.today && A.today.list.some(function (p) { return p.name === en && p.tOut; }) ? '실제 퇴근 시각' : '지금 시각') + '으로 바꿔서 조퇴·차감이 안 붙어요.')) return;\n      eb.disabled = true;\n      call('adminEarlyOk', A.cred, en).then(function (r) {\n        renderToday(r);\n        alert(en + ' 님 오늘 예정 퇴근을 ' + r.early.time + '로 바꿨어요. 조퇴가 아니에요.');\n      }).catch(function (err) { eb.disabled = false; alert(err.message); });\n      return;\n    }\n    var b = e.target.closest('[data-proxy]');\n    if (!b) return;\n    var name = b.getAttribute('data-proxy'), type = b.getAttribute('data-ptype');\n    if (type === 'in' && b.getAttribute('data-nohr') && !confirm(name + ' 님은 인사 정보를 아직 다 안 넣었어요(본인은 출근이 안 찍혀요).\\n그래도 사장님이 대신 출근을 찍을까요?')) return;\n    var why = prompt(name + ' 님 ' + (type === 'in' ? '출근' : '퇴근') + '을 지금 시각으로 대신 찍을까요?\\n이유를 적어주세요(기록에 남아요). 예: 폰 방전, 폰 고장', '');\n    if (why === null) return;\n    if (!why.trim()) return alert('이유를 적어주세요.');\n    b.disabled = true;\n    call('proxyPunch', A.cred, name, type, why.trim()).then(function (r) {\n      renderToday(r);\n" +
    "      alert(name + ' 님 ' + (type === 'in' ? '출근' : '퇴근') + '을 ' + r.proxy.time + '에 찍었어요.' + (r.proxy.late ? ' (' + r.proxy.late + '분 지각으로 기록)' : ''));\n    }).catch(function (err) { b.disabled = false; alert(err.message); });\n  });\n  $('pending').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-approve],[data-reject]');\n    if (!b) return;\n    var ok = b.hasAttribute('data-approve');\n    var name = b.getAttribute(ok ? 'data-approve' : 'data-reject');\n    var add = ok && b.hasAttribute('data-add');\n    if (!confirm(name + ' 님의 새 폰을 ' + (!ok ? '거절할까요?' : add ? '추가할까요?\\n예전 폰과 새 폰 둘 다 찍을 수 있어요(2대까지).' : '이 폰으로 바꿀까요?\\n예전 폰으로는 더 못 찍어요.'))) return;\n    b.disabled = true;\n    $('pendingMsg').className = 'msg';\n    $('pendingMsg').textContent = '처리 중…';\n    var card = b.closest('[data-tag]');\n    // tag: 보고 있던 요청의 표시. 그 사이 다른 폰으로 새 요청이 오면 서버가 막아요(엉뚱한 폰 승인 방지)\n    call('adminDevice', A.cred, name, ok, add ? 'add' : 'replace', card ? card.getAttribute('data-tag') : '').then(function (r) {\n      renderToday(r);\n      $('pendingMsg').textContent = name + ' 님 새 폰을 ' + (!ok ? '거절했어요.' : add ? '추가했어요. 두 폰 모두 찍을 수 있어요.' : '승인했어요. 이제 그 폰으로 찍을 수 있어요.');\n    }).catch(function (err) {\n      b.disabled = false;\n      $('pendingMsg').className = 'msg bad';\n      $('pendingMsg').textContent = err.message;\n    });\n  });\n\n  /* 막힌 출근(새 폰 승인 대기·인사 정보 미입력)을 처음 누른 시각으로 적기: [오늘] 새 폰 카드와 직원 줄. 사장님, 또는 그 매장 점장 */\n  function tryBtn(p, cls, label) {\n    var it = 'hrOk' in p ? p : ((A.today && A.today.list) || []).filter(function (x) { return x.name === p.name; })[0] || {};\n    return '<button class=\"' + cls + '\" data-try=\"' + esc(p.name) + '\" data-tat=\"' + esc(p.tried.time) + '\" data-twhy=\"' + esc(p.tried.whyText || '') + '\"' +\n      (it.hrOk === false ? ' data-nohr=\"1\"' : '') + '>' + label + '</button>';\n  }\n  function tryPunch(b, done) {\n    var name = b.getAttribute('data-try'), at = b.getAttribute('data-tat'), why = b.getAttribute('data-twhy');\n    if (!confirm(name + ' 님 오늘 출근을 처음 누른 시각(' + at + ')으로 적을까요?\\n' + (why ? why + '에 막혔던 출근이에요. ' : '') + '누가 적었는지 기록에 남아요.' +\n      (b.getAttribute('data-nohr') ? '\\n(인사 정보를 아직 다 안 넣은 직원이에요. 본인은 출근이 안 찍혀요)' : ''))) return;\n    b.disabled = true;\n    call('adminTryPunch', A.cred, name).then(function (r) {\n      renderToday(r);\n      done(name + ' 님 출근을 ' + r.tried.time + '로 적었어요.' + (r.tried.late ? ' (' + r.tried.late + '분 지각으로 기록)' : ''));\n    }).catch(function (err) { b.disabled = false; done(err.message, true); });\n" +
    "  }\n  $('pending').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-try]');\n    if (!b) return;\n    tryPunch(b, function (text, bad) { $('pendingMsg').className = 'msg' + (bad ? ' bad' : ''); $('pendingMsg').textContent = text; });\n  });\n  $('people').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-try]');\n    if (b) tryPunch(b, function (text) { alert(text); });\n  });\n\n  /* 월별 */\n  $('prev').addEventListener('click', function () { loadMonth(shiftYm(A.ym, -1)); });\n  $('prevOpen').addEventListener('click', function (e) {\n    if (e.target.id === 'prevOpenGo' && A.issues && A.issues.prevOpen) loadMonth(A.issues.prevOpen.ym);\n  });\n  $('next').addEventListener('click', function () { loadMonth(shiftYm(A.ym, 1)); });\n  function loadMonth(ym) {\n    A.ym = ym;\n    A.who = '';\n    $('ymLabel').textContent = ymLabel(ym);\n    $('exportMsg').textContent = '';\n    $('sumTable').innerHTML = '<tr><td class=\"sub\">불러오는 중…</td></tr>';\n    $('detailTable').innerHTML = '';\n    loadIssues();\n    $('supList').innerHTML = '';\n    $('supCount').textContent = '';\n    $('supMsg').textContent = '';\n    $('leaveTable').innerHTML = '';\n    $('leaveMsg').textContent = '';\n    return call('adminMonth', A.cred, ym).then(function (m) {\n      if (m.ym !== A.ym) return;\n      A.month = m;\n      renderMonth();\n    }).catch(function (e) { $('sumTable').innerHTML = '<tr><td class=\"red\">' + esc(e.message) + '</td></tr>'; });\n  }\n\n  /* 확인할 것: 결근?·퇴근 누락을 모아 보고 한 번에 처리 */\n  function issueMsg(text, bad) { var m = $('issueMsg'); m.className = 'msg' + (bad ? ' bad' : ''); m.textContent = text || ''; }\n  function loadIssues() {\n" +
    "    $('issueList').innerHTML = '<p class=\"sub\">불러오는 중…</p>';\n    $('issueActs').hidden = true;\n    issueMsg('');\n    return call('adminIssues', A.cred, A.ym).then(function (r) { if (r.ym === A.ym) renderIssues(r); })\n      .catch(function (e) { $('issueList').innerHTML = ''; issueMsg(e.message, true); });\n  }\n  function renderIssues(r) {\n    A.issues = r;\n    var po = r.prevOpen;\n    $('prevOpen').hidden = !po;\n    $('prevOpen').innerHTML = po ? '<b>' + Number(po.ym.slice(5)) + '월을 아직 마감하지 않았어요.</b> ' +\n      (po.absent || po.pending ? [po.absent ? '결근? ' + po.absent + '칸' : '', po.pending ? '기다리는 요청 ' + po.pending + '건' : ''].filter(String).join(', ') + '이 남아 있어요. ' : '') +\n      '지난달을 정리하고 마감한 뒤, 이번 달 월차 현황의 받음을 확인해 주세요. <button class=\"btn tiny\" id=\"prevOpenGo\">' + Number(po.ym.slice(5)) + '월 보기</button>' : '';\n    var n = r.absent.length + r.noOut.length + r.noIn.length;\n    $('issueCount').hidden = !n;\n    $('issueCount').textContent = n + '건';\n    var day = function (d, dow) { return d.slice(5).replace('-', '/').replace(/^0/, '') + '(' + esc(dow) + ')'; };\n    var h = '';\n    if (!n) h = '<p class=\"sub\">확인할 것이 없어요.</p>';\n    if (r.absent.length) {\n      h += '<h3 class=\"mini\">결근? ' + r.absent.length + '건</h3>' + r.absent.map(function (x, i) {\n        return '<label class=\"issue\">' + (r.admin ? '<input type=\"checkbox\" data-abs=\"' + i + '\"> ' : '') + '<b>' + esc(x.name) + '</b> <span class=\"small\">' + esc(x.store) + '</span> ' + day(x.date, x.dow) +\n          (x.asked ? ' <span class=\"badge warn\">' + esc(x.asked) + ' 요청 옴</span>' : '') +\n          (r.left[x.name] != null ? ' <span class=\"small\">남은 월차 ' + r.left[x.name] + '</span>' : '') + '</label>';\n      }).join('');\n    }\n    if (r.noOut.length) {\n      h += '<h3 class=\"mini\">퇴근 안 찍음 ' + r.noOut.length + '건</h3>' + r.noOut.map(function (x, i) {\n        return '<div class=\"issue\"><b>' + esc(x.name) + '</b> ' + day(x.date, x.dow) + ' <span class=\"small\">출근 ' + esc(x.tIn) + '</span>' +\n          (r.admin ? ' <input type=\"time\" class=\"field tiny\" data-out-time=\"' + i + '\" value=\"' + esc(x.sOut || '') + '\" aria-label=\"퇴근 시간\"><button class=\"btn ghost tiny\" data-out=\"' + i + '\">퇴근 시간 넣기</button>' : '') + '</div>';\n      }).join('');\n    }\n    if (r.noIn.length) {\n      h += '<h3 class=\"mini\">출근 없이 퇴근만 ' + r.noIn.length + '건</h3>' + r.noIn.map(function (x, i) {\n        return '<div class=\"issue\"><b>' + esc(x.name) + '</b> ' + day(x.date, x.dow) + ' <span class=\"small\">퇴근 ' + esc(x.tOut) + '</span>' +\n          (r.admin ? ' <input type=\"time\" class=\"field tiny\" data-in-time=\"' + i + '\" value=\"' + esc(x.sIn || '') + '\" aria-label=\"출근 시간\"><button class=\"btn ghost tiny\" data-in=\"' + i + '\">출근 시간 넣기</button>' : '') + '</div>';\n      }).join('');\n    }\n    $('issueList').innerHTML = h;\n    $('issueActs').hidden = !(r.admin && r.absent.length) || !!r.closed;\n" +
    "    // 월 마감\n    var mon = Number(r.ym.slice(5)) + '월';\n    $('closeBadge').hidden = !r.closed;\n    $('closeBtn').hidden = !r.canClose;\n    $('closeBtn').textContent = mon + ' 마감하기';\n    $('openBtn').hidden = !r.closed;\n    $('closeState').innerHTML = r.closed\n      ? '<b>' + mon + '은 마감한 달이에요</b> (' + esc(r.closed) + '). 이 달 날짜로는 요청·시간 고치기·결근? 정리를 할 수 없고, 휴무표 탭을 손으로 고치면 경고가 떠요. 그달 숫자는 <b>[' + esc(r.ledger) + ']</b> 탭에 적혀 있어요.'\n      : r.canClose\n        ? '달이 끝났으면 마감해 두세요. 그달 숫자(월차·지각·결근·만근·지원)를 <b>[' + esc(r.ledger) + ']</b> 탭에 적어 두고, 이 달 기록을 더 못 바꾸게 잠가요. 나중에 [마감 취소]로 다시 열 수 있어요.'\n        : esc(r.closeWhy || '이 달이 끝난 뒤에 마감할 수 있어요.');\n  }\n  function monthClose(ym, force) {\n    issueMsg('마감하는 중…');\n    call('adminMonthClose', A.cred, ym, !!force).then(function (r) {\n      if (r.need) {\n        issueMsg('');\n        if (confirm(Number(ym.slice(5)) + \"월에 '결근?'이 \" + r.absent + '칸 남아 있어요.\\n그대로 마감하면 그 사람들은 이 달 만근이 아니에요(다음 달 월차가 안 생겨요).\\n\\n그래도 마감할까요? (취소를 누르고 위에서 먼저 정리해도 돼요)')) monthClose(ym, true);\n        return;\n      }\n      if (r.ym === A.ym) renderIssues(r); // 그사이 다른 달로 넘겼으면 그리지 않아요\n      issueMsg(r.done);\n    }).catch(function (e) { issueMsg(e.message, true); });\n  }\n  $('closeBtn').addEventListener('click', function () {\n    var mon = Number(A.ym.slice(5)) + '월';\n    if (!confirm(mon + '을 마감할까요?\\n\\n· 그달 숫자를 장부 탭에 적어 둬요\\n· ' + mon + ' 날짜로는 요청·시간 고치기를 못 하게 잠가요\\n· 나중에 [마감 취소]로 다시 열 수 있어요')) return;\n    monthClose(A.ym, false);\n  });\n  $('openBtn').addEventListener('click', function () {\n    if (!confirm(Number(A.ym.slice(5)) + '월 마감을 취소할까요?\\n다시 고칠 수 있게 열려요. 고친 뒤에는 다시 마감해주세요.')) return;\n    issueMsg('여는 중…');\n    call('adminMonthOpen', A.cred, A.ym).then(function (r) { if (r.ym === A.ym) renderIssues(r); issueMsg(r.done); })\n      .catch(function (e) { issueMsg(e.message, true); });\n  });\n  $('issueActs').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-fix]');\n    if (!b || !A.issues) return;\n    var to = b.getAttribute('data-fix');\n    var picked = Array.prototype.map.call(document.querySelectorAll('#issueList [data-abs]:checked'), function (c) { return A.issues.absent[+c.getAttribute('data-abs')]; });\n" +
    "    if (!picked.length) return issueMsg('바꿀 날을 먼저 체크해주세요.', true);\n    var why = prompt(picked.length + '건을 ' + (to ? \"'\" + to + \"'\" : '빈칸(나온 날)') + '(으)로 바꿀까요?\\n\\n메모를 남기려면 적어주세요(비워도 돼요). 예: 병가, 연락 받음', '');\n    if (why === null) return;\n    issueMsg('바꾸는 중…');\n    call('adminFixAbsent', A.cred, picked.map(function (x) { return { name: x.name, date: x.date }; }), to, why).then(function (r) {\n      renderIssues(r);\n      issueMsg(r.done + '건을 바꿨어요.');\n    }).catch(function (err) { issueMsg(err.message, true); });\n  });\n  $('issueList').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-out],[data-in]');\n    if (!b || !A.issues) return;\n    var out = b.hasAttribute('data-out');\n    var i = +b.getAttribute(out ? 'data-out' : 'data-in');\n    var x = (out ? A.issues.noOut : A.issues.noIn)[i];\n    var t = document.querySelector('[data-' + (out ? 'out' : 'in') + '-time=\"' + i + '\"]').value;\n    if (!t) return issueMsg('시간을 넣어주세요.', true);\n    b.disabled = true;\n    call('adminSetTime', A.cred, x.name, x.date, out ? 'out' : 'in', t).then(function (r) {\n      renderIssues(r);\n      issueMsg(x.name + ' ' + x.date.slice(5).replace('-', '/') + ' ' + (out ? '퇴근' : '출근') + ' ' + t + '(으)로 넣었어요.');\n      A.month = null;\n      loadMonthQuiet();\n    }).catch(function (err) { b.disabled = false; issueMsg(err.message, true); });\n  });\n  function loadMonthQuiet() {\n    var ym = A.ym;\n    call('adminMonth', A.cred, ym).then(function (m) { if (m.ym === A.ym) { A.month = m; renderMonth(); } }).catch(function () {});\n  }\n\n  /* 지원 근무: 누가 어디로 몇 번 */\n  function loadSupport(scope) {\n    var m = $('supMsg');\n    m.className = 'msg';\n    m.textContent = '불러오는 중…';\n    A.supScope = scope;\n    call('adminSupport', A.cred, scope).then(function (r) {\n      if (A.supScope !== scope) return; // 그사이 다른 달·해를 눌렀어요\n      m.textContent = '';\n      $('supCount').textContent = (r.month ? r.month + '월' : r.year + '년') + ' · 모두 ' + r.total + '번';\n" +
    "      $('supList').innerHTML = !r.total ? '<p class=\"sub\">지원 근무가 없어요.</p>' :\n        r.people.map(function (p) {\n          return '<div class=\"issue\"><b>' + esc(p.name) + '</b> <span class=\"small\">' + esc(p.store) + (p.gone ? ' · 퇴사' : '') + '</span> <b>' + p.total + '번</b>' +\n            '<div class=\"small\" style=\"flex:0 0 100%\">' + p.by.map(function (b) { return '→ ' + esc(b.to) + ' ' + b.n + '번' + (r.month ? ' (' + esc(b.days.join(', ')) + ')' : ''); }).join(' · ') + '</div></div>';\n        }).join('') +\n        '<p class=\"sub\" style=\"margin:8px 0 0\">지원 받은 매장: ' + r.stores.map(function (x) { return esc(x.store) + ' ' + x.n + '번'; }).join(' · ') + '</p>';\n    }).catch(function (e) { m.className = 'msg bad'; m.textContent = e.message; });\n  }\n  $('supMonth').addEventListener('click', function () { loadSupport(A.ym); });\n  $('supYear').addEventListener('click', function () { loadSupport(A.ym.slice(0, 4)); });\n  $('supExport').addEventListener('click', function () {\n    var b = $('supExport'), m = $('supMsg');\n    b.disabled = true;\n    m.className = 'msg';\n    m.textContent = '만드는 중…';\n    call('adminExportSupport', A.cred, A.ym.slice(0, 4)).then(function (r) {\n      m.innerHTML = \"'\" + esc(r.name) + \"' 탭을 만들었어요. \" + r.people + '명 · ' + r.days + '번 <a href=\"' + esc(r.url) + '\" target=\"_blank\">열기</a>';\n    }).catch(function (e) { m.className = 'msg bad'; m.textContent = e.message; })\n      .then(function () { b.disabled = false; });\n  });\n\n  /* 월차 현황 */\n  /* 월차 현황: 받음(부여)은 사장님이 정할 수 있어요(자동 = 전달이 만근이면 1개) */\n  function renderLeave(L) {\n    var m = $('leaveMsg');\n    m.textContent = L.hasTab ? '' : '이 달 휴무표 탭이 아직 없어요.';\n    var v = function (x) { return x == null ? '-' : x; };\n    var mo = Number(L.ym.slice(5));\n    var can = L.admin && !L.closed;\n    $('leaveTable').innerHTML = !L.rows.length ? '' :\n      '<thead><tr><th>이름</th><th class=\"num\">이월</th><th class=\"num\">받음</th><th class=\"num\">씀</th><th class=\"num\">남음</th><th>만근</th></tr></thead><tbody>' +\n      L.rows.map(function (r) {\n        var got;\n        if (can) {\n          var opts = [['auto', '자동' + (r.grantAuto && r.grant != null ? ' (' + r.grant + ')' : '')], ['0', '0개'], ['0.5', '0.5개'], ['1', '1개'], ['2', '2개']];\n          var cur = r.grantAuto ? 'auto' : String(r.grant == null ? '' : r.grant);\n          if (!r.grantAuto && opts.every(function (o) { return o[0] !== cur; })) opts.push([cur, cur + '개']);\n          var pfull = r.prevFull && !/^아님/.test(r.prevFull) ? '1' : '';\n          got = '<select class=\"field tiny\" style=\"width:84px\" data-grant=\"' + esc(r.name) + '\" data-cur=\"' + esc(cur) + '\" data-pfull=\"' + pfull + '\" aria-label=\"' + esc(r.name) + ' 받은 월차\">' +\n            opts.map(function (o) { return '<option value=\"' + esc(o[0]) + '\"' + (o[0] === cur ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>';\n" +
    "        } else got = v(r.grant);\n        // 받음의 근거: 자동이면 전달 만근, 사장님이 정했으면 그렇다고\n        var why = r.grantAuto ? (r.prevFull ? '<div class=\"small' + (/^아님/.test(r.prevFull) ? ' red' : '') + '\">전달 ' + esc(r.prevFull) + '</div>' : '') : '<div class=\"small\">사장님이 정함</div>';\n        return '<tr><td>' + esc(r.name) + '<div class=\"small\">' + esc(r.store) + '</div></td><td class=\"num\">' + v(r.carry) + '</td><td class=\"num\">' + got + why + '</td>' +\n          '<td class=\"num\">' + (r.used ? r.used + '<div class=\"small\">' + r.dates.map(function (d) { return mo + '/' + d; }).join(', ') + '</div>' : '-') + '</td>' +\n          '<td class=\"num' + (r.left < 0 ? ' red' : '') + '\"><b>' + v(r.left) + '</b></td>' +\n          '<td class=\"' + (/^아님/.test(r.full) ? 'red' : '') + '\">' + esc(r.full || '') + '</td></tr>';\n      }).join('') + '</tbody>';\n    if (can && L.rows.length) m.textContent = \"받음은 바꿀 수 있어요. '자동'은 전달이 만근이면 1개예요(휴직 등으로 만근이 아니어도 주려면 1개로). 출산휴가·육아휴직·산재로 쉰 달은 법에서 출근으로 봐서 1개로 바꿔 주세요.\";\n  }\n  $('leaveShow').addEventListener('click', function () {\n    var m = $('leaveMsg');\n    m.className = 'msg';\n    m.textContent = '불러오는 중…';\n    call('adminLeave', A.cred, A.ym).then(function (L) {\n      if (L.ym !== A.ym) return; // 그사이 다른 달로 넘겼어요\n      renderLeave(L);\n    }).catch(function (e) { m.className = 'msg bad'; m.textContent = e.message; });\n  });\n  $('leaveTable').addEventListener('change', function (e) {\n    var sel = e.target.closest('[data-grant]');\n    if (!sel) return;\n    var name = sel.getAttribute('data-grant'), val = sel.value, ym = A.ym;\n    // 전달 만근한 사람에게 1개보다 적게 주면 한 번 더 물어요(1년 안 된 직원의 만근 월차는 법으로 정해진 휴가예요)\n    if (val !== 'auto' && Number(val) < 1 && sel.getAttribute('data-pfull') === '1' &&\n      !confirm(name + ' 님은 전달 만근이에요. 1년 안 된 직원이 만근하면 생기는 월차는 법(근로기준법 제60조)으로 정해진 휴가예요.\\n정말 ' + val + '개로 할까요?')) {\n      sel.value = sel.getAttribute('data-cur') || 'auto';\n      return;\n    }\n    var m = $('leaveMsg');\n    m.className = 'msg';\n    m.textContent = '저장하는 중…';\n    sel.disabled = true;\n    call('adminSetGrant', A.cred, ym, name, val === 'auto' ? 'auto' : Number(val)).then(function (L) {\n      if (L.ym !== A.ym) return;\n      renderLeave(L);\n      m.textContent = name + ' 님 ' + Number(ym.slice(5)) + '월 받은 월차를 ' + (val === 'auto' ? '자동으로' : val + '개로') + ' 정했어요. 남은 월차가 다시 계산돼요.';\n      A.month = null;\n    }).catch(function (err) { sel.disabled = false; m.className = 'msg bad'; m.textContent = err.message; });\n  });\n" +
    "  $('leaveExport').addEventListener('click', function () {\n    var b = $('leaveExport'), m = $('leaveMsg');\n    b.disabled = true;\n    m.className = 'msg';\n    m.textContent = '만드는 중…';\n    call('adminExportLeave', A.cred, A.ym.slice(0, 4)).then(function (r) {\n      m.innerHTML = \"'\" + esc(r.name) + \"' 탭을 만들었어요. \" + r.people + '명 <a href=\"' + esc(r.url) + '\" target=\"_blank\">열기</a>';\n    }).catch(function (e) { m.className = 'msg bad'; m.textContent = e.message; })\n      .then(function () { b.disabled = false; });\n  });\n  function renderMonth() {\n    var m = A.month;\n    var money = !m.noMoney;\n    var html = '<thead><tr><th>이름</th><th class=\"num\">근무</th><th class=\"num\">지각</th>' + (money ? '<th class=\"num\">차감(참고)</th>' : '') + '</tr></thead><tbody>';\n    if (!m.staff.length) html += '<tr><td colspan=\"4\" class=\"sub\">기록이 없어요.</td></tr>';\n    m.staff.forEach(function (s) {\n      var extra = [];\n      if (s.earlyMin) extra.push('조퇴 ' + s.earlyMin + '분');\n      if (s.noOut) extra.push('퇴근 누락 ' + s.noOut + '건');\n      if (s.noIn) extra.push('출근 누락 ' + s.noIn + '건');\n      html += '<tr class=\"pick' + (A.who === s.name ? ' on' : '') + '\" data-who=\"' + esc(s.name) + '\">' +\n        '<td><b>' + esc(s.name) + '</b>' + (s.store ? '<div class=\"small\">' + esc(s.store) + '</div>' : '') + (extra.length ? '<div class=\"small red\">' + extra.join(' · ') + '</div>' : '') + '</td>' +\n        '<td class=\"num\">' + hm(s.work) + '<div class=\"small\">' + s.days + '일</div></td>' +\n        '<td class=\"num' + (s.lateCount ? ' red' : '') + '\">' + (s.lateCount ? s.lateCount + '회<div class=\"small\">' + s.lateMin + '분</div>' : '-') + '</td>' +\n        (money ? '<td class=\"num' + (s.deduct ? ' red' : '') + '\">' + (s.deduct ? won(s.deduct) : '-') + '</td>' : '') + '</tr>';\n    });\n    $('sumTable').innerHTML = html + '</tbody>';\n\n    var rows = m.rows.filter(function (r) { return !A.who || r.name === A.who; });\n    $('detailTitle').textContent = A.who ? A.who + ' 날짜별 기록' : '날짜별 기록 (위에서 이름을 누르면 그 사람만 보여요)';\n    var cols = A.who ? 4 : 5;\n    var d = '<thead><tr><th>날짜</th>' + (A.who ? '' : '<th>이름</th>') + '<th>출근</th><th>퇴근</th><th class=\"num\">지각</th></tr></thead><tbody>';\n    if (!rows.length) d += '<tr><td colspan=\"' + cols + '\" class=\"sub\">기록이 없어요.</td></tr>';\n    rows.forEach(function (r) {\n      d += '<tr><td>' + esc(r.date.slice(5).replace('-', '/')) + ' ' + esc(r.dow) +\n        '<div class=\"small\">' + (r.sIn ? '예정 ' + esc(r.sIn) + '~' + esc(r.sOut) : '근무표 없음') + '</div></td>' +\n        (A.who ? '' : '<td>' + esc(r.name) + '</td>') +\n        '<td>' + esc(r.tIn || '-') + '</td><td>' + esc(r.tOut || '-') + '</td>' +\n        '<td class=\"num' + (r.late ? ' red' : '') + '\">' + (r.late ? r.late + '분' : '') +\n        (r.deduct ? '<div class=\"small\">' + won(r.deduct) + '</div>' : '') + '</td></tr>' +\n" +
    "        (r.memo ? '<tr><td colspan=\"' + cols + '\" class=\"memo\" style=\"padding-top:0\">' + esc(r.memo) + '</td></tr>' : '');\n    });\n    $('detailTable').innerHTML = d + '</tbody>';\n  }\n  $('sumTable').addEventListener('click', function (e) {\n    var tr = e.target.closest('[data-who]');\n    if (!tr) return;\n    var w = tr.getAttribute('data-who');\n    A.who = A.who === w ? '' : w;\n    renderMonth();\n    if (A.who && Array.prototype.some.call($('yrName').options, function (o) { return o.value === A.who; })) $('yrName').value = A.who;\n  });\n\n  /* 직원 1년 보기 */\n  function fillYear() {\n    var names = (A.today && A.today.list || []).map(function (p) { return p.name; });\n    var keep = $('yrName').value;\n    var gone = (A.today && A.today.gone || []).filter(function (n) { return names.indexOf(n) < 0; });\n    $('yrName').innerHTML = names.map(function (n) { return '<option>' + esc(n) + '</option>'; }).join('') +\n      (gone.length ? '<optgroup label=\"퇴사\">' + gone.map(function (n) { return '<option>' + esc(n) + '</option>'; }).join('') + '</optgroup>' : '');\n    if (keep && (names.indexOf(keep) >= 0 || gone.indexOf(keep) >= 0)) $('yrName').value = keep;\n    if (!$('yrYear').options.length) {\n      var y = Number((A.today ? A.today.date : '').slice(0, 4)) || new Date().getFullYear();\n      $('yrYear').innerHTML = [y, y - 1].map(function (v) { return '<option value=\"' + v + '\">' + v + '년</option>'; }).join('');\n    }\n  }\n  function cellOf(main, sub, red) {\n    return '<td class=\"num' + (red ? ' red' : '') + '\">' + main + (sub ? '<div class=\"small\">' + sub + '</div>' : '') + '</td>';\n  }\n  function renderYear(y) {\n    var now = A.today ? A.today.date : '';\n    var upto = y.year === now.slice(0, 4) ? Number(now.slice(5, 7)) : 12;\n    var html = '<thead><tr><th>월</th><th class=\"num\">근무</th><th class=\"num\">지각</th><th class=\"num\">휴무</th><th class=\"num\">월차</th><th class=\"num\">결근?</th></tr></thead><tbody>';\n    var row = function (label, m, bold) {\n      var sub = [];\n      if (m.subGot) sub.push('대체 +' + m.subGot);\n      if (m.subUsed) sub.push('대체 -' + m.subUsed);\n      var empty = !bold && !m.any;\n      return '<tr' + (bold ? ' style=\"font-weight:700\"' : '') + '><td>' + label + '</td>' +\n        (empty ? '<td colspan=\"5\" class=\"small\">기록 없음</td>' :\n" +
    "          cellOf(m.days + '일', hm(m.work) + (m.noOut ? ' · 퇴근 누락 ' + m.noOut : ''), false) +\n          cellOf(m.lateCount ? m.lateCount + '회' : '-', m.lateCount ? m.lateMin + '분' : '', !!m.lateCount) +\n          cellOf(m.off ? m.off + '일' : '-', sub.join(' '), false) +\n          cellOf(m.monthly ? m.monthly + '일' : '-', (m.monthlyLeft != null ? '잔여 ' + m.monthlyLeft : '') + (m.grant ? ' · +' + m.grant : ''), false) +\n          cellOf(m.absent ? m.absent : '-', '', !!m.absent)) + '</tr>';\n    };\n    y.months.forEach(function (m) { if (m.m <= upto) html += row(m.m + '월', m, false); });\n    html += row('합계', y.total, true);\n    $('yrTable').innerHTML = html + '</tbody>';\n    // 월차: 만근한 달(다음 달에 1개)과 못 한 달의 이유\n    var ok = [], no = [];\n    y.months.forEach(function (m) {\n      if (m.m > upto || !m.full) return;\n      if (/^만근/.test(m.full)) ok.push(m.m + '월' + (/예정/.test(m.full) ? '(예정)' : ''));\n      else no.push(m.m + '월 ' + m.full.replace(/^아님:\\s*/, ''));\n    });\n    $('yrFull').innerHTML = ok.length || no.length\n      ? (ok.length ? '<div>만근: ' + esc(ok.join(', ')) + ' → 다음 달마다 월차 1개</div>' : '') +\n        (no.length ? '<div class=\"red\">만근 아님: ' + esc(no.join(' / ')) + '</div>' : '')\n      : '';\n  }\n  $('yrGo').addEventListener('click', function () {\n    var name = $('yrName').value, year = $('yrYear').value;\n    if (!name) return;\n    $('yrMsg').className = 'msg';\n    $('yrMsg').textContent = '불러오는 중…';\n    call('adminYear', A.cred, name, year).then(function (y) {\n      renderYear(y);\n      $('yrMsg').textContent = y.name + (y.store ? ' (' + y.store + (y.gone ? ', 퇴사' : '') + ')' : y.gone ? ' (퇴사)' : '') + ' ' + y.year + '년' +\n        (y.total && y.total.sup ? ' · 지원 ' + y.total.sup + '번(' + Object.keys(y.total.supBy).map(function (k) { return k + ' ' + y.total.supBy[k]; }).join(', ') + ')' : '');\n    }).catch(function (e) { $('yrMsg').className = 'msg bad'; $('yrMsg').textContent = e.message; });\n  });\n  $('yrExport').addEventListener('click', function () {\n    var b = $('yrExport');\n    b.disabled = true;\n    $('yrMsg').className = 'msg';\n    $('yrMsg').textContent = '만드는 중… (직원이 많으면 20초쯤 걸려요)';\n    call('adminExportYear', A.cred, $('yrYear').value).then(function (r) {\n      $('yrMsg').innerHTML = \"'\" + esc(r.name) + \"' 시트를 만들었어요. 직원 \" + r.people + '명 · ' + r.rows + '줄 <a href=\"' + esc(r.url) + '\" target=\"_blank\">열기</a>';\n    }).catch(function (e) { $('yrMsg').className = 'msg bad'; $('yrMsg').textContent = e.message; })\n" +
    "      .then(function () { b.disabled = false; });\n  });\n  $('export').addEventListener('click', function () {\n    var b = $('export');\n    b.disabled = true;\n    $('exportMsg').className = 'msg';\n    $('exportMsg').textContent = '만드는 중…';\n    call('adminExport', A.cred, A.ym).then(function (r) {\n      $('exportMsg').innerHTML = \"'\" + esc(r.name) + \"' 시트를 만들었어요. <a href=\\\"\" + esc(r.url) + '\" target=\"_blank\">열기</a>';\n    }).catch(function (e) {\n      $('exportMsg').className = 'msg bad';\n      $('exportMsg').textContent = e.message;\n    }).then(function () { b.disabled = false; });\n  });\n\n  /* 근무표: 그 달 휴무표를 매장별로 사람 × 날짜로 봐요. 사장님은 칸을 눌러 바로 고쳐요(점장은 보기만) */\n  var G = { ym: '', store: '', data: null, pick: null, seen: '' };\n  var G_DOW = ['일', '월', '화', '수', '목', '금', '토'];\n  // 휴무표 탭 색칠 규칙과 같은 순서예요. 먼저 맞는 규칙 하나만 칠해요\n  var G_KIND = [[/:/, 'k-late'], [/결근/, 'k-abs'], [/대타/, 'k-sub'], [/반차/, 'k-half'], [/월차/, 'k-mon'], [/대체/, 'k-alt'], [/휴무\\?/, 'k-wish'], [/병가|경조|예비군|무급|기타/, 'k-etc'], [/휴/, 'k-off']];\n  function gKind(t) {\n    var q = /\\?$/.test(t) && !/결근/.test(t) ? ' k-q' : ''; // 직원이 고른 것(사장님 확정 전)은 기울여요\n    for (var i = 0; i < G_KIND.length; i++) if (G_KIND[i][0].test(t)) return G_KIND[i][1] + q;\n    return q.trim();\n  }\n  function gPad(n) { return (n < 10 ? '0' : '') + n; }\n  function gMsg(text, bad) { var m = $('gMsg'); m.className = 'msg' + (bad ? ' bad' : ''); m.textContent = text || ''; }\n  function gPickMsg(text, bad) { var m = $('gPickMsg'); m.className = 'msg' + (bad ? ' bad' : ''); m.textContent = text || ''; }\n  function gCur() {\n    var c = null;\n    ((G.data && G.data.stores) || []).forEach(function (s) { if (s.name === G.store) c = s; });\n    return c;\n  }\n  // 탭 바꾸기(openTab)는 그대로 두고, 근무표 칸만 여기서 보이고 숨겨요\n  document.querySelector('.tabs').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-tab]');\n    if (!b) return;\n    var on = b.getAttribute('data-tab') === 'grid';\n    $('tab-grid').hidden = !on;\n    if (!on) { gClose(); return; }\n" +
    "    if (!G.ym) G.ym = A.today ? A.today.date.slice(0, 7) : A.ym;\n    loadGrid();\n  });\n  $('refresh').addEventListener('click', function () { if (current === 'grid') loadGrid(); });\n  $('gPrev').addEventListener('click', function () { G.ym = shiftYm(G.ym, -1); loadGrid(); });\n  $('gNext').addEventListener('click', function () { G.ym = shiftYm(G.ym, 1); loadGrid(); });\n  $('gStores').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-gstore]');\n    if (!b || !G.data) return;\n    G.store = b.getAttribute('data-gstore');\n    gMsg('');\n    renderGrid(G.data); // 볼 수 있는 매장은 한 번에 받아 와서 다시 부르지 않아요\n  });\n  function loadGrid() {\n    var ym = G.ym;\n    $('gYm').textContent = ymLabel(ym);\n    if (!G.data || G.data.ym !== ym) { $('gWrap').hidden = true; $('gLegend').hidden = true; $('gHol').hidden = true; $('gMake').hidden = true; $('gSub').textContent = ''; }\n    gMsg('불러오는 중…');\n    return call('adminGrid', A.cred, ym, G.store).then(function (d) {\n      if (d.ym !== G.ym) return; // 그사이 다른 달로 넘겼어요\n      gMsg('');\n      renderGrid(d);\n    }).catch(function (e) { if (ym === G.ym) gMsg(e.message, true); });\n  }\n  function renderGrid(d) {\n    G.data = d;\n    var list = d.stores || [];\n    if (!list.some(function (s) { return s.name === G.store; })) G.store = d.store;\n    var cur = gCur(), rows = cur ? cur.rows : [], m = Number(d.ym.slice(5));\n    $('gStores').hidden = list.length < 2; // 점장처럼 매장이 하나면 고를 것이 없어요\n    $('gStores').innerHTML = list.length > 1 ? list.map(function (s) {\n      return '<button data-gstore=\"' + esc(s.name) + '\" class=\"' + (s === cur ? 'on' : '') + '\">' + esc(s.name) + '</button>';\n    }).join('') : '';\n    $('gTitle').textContent = (cur ? cur.name + ' ' : '') + m + '월 근무표';\n    $('gClosed').hidden = !d.closed;\n    var edit = d.admin && !d.closed && d.hasTab;\n    $('gSub').innerHTML = !d.hasTab ? (d.bad ? '이 달 휴무표 탭의 1행 머리글(이름·날짜)을 못 읽었어요. 시트에서 그 탭 1행을 확인해 주세요.'\n      : m + '월 휴무표 탭이 아직 없어요.' + (d.admin ? ' 아래 단추로 바로 만들 수 있어요.' : ''))\n      : !d.admin ? '점장은 볼 수만 있어요. 고칠 게 있으면 사장님께 말씀해 주세요.'\n      : d.closed ? '마감한 달이라 볼 수만 있어요. 고치려면 [월별]에서 마감을 취소해 주세요.'\n" +
    "      : '칸을 누르면 <b>휴무·월차·반차·무급·대체·결근</b>으로 바꾸거나 지워요. 바꾼 기록은 시트 그 칸 메모에 남고, 오늘이나 앞날이면 본인에게 텔레그램으로 알려요(소리 없이).' +\n        (d.url ? ' <a href=\"' + esc(d.url) + '\" target=\"_blank\" rel=\"noopener\">시트에서 보기</a>' : '');\n    $('gMake').hidden = d.hasTab || d.bad || !d.admin;\n    $('gMake').textContent = m + '월 휴무표 만들기';\n    var show = d.hasTab && rows.length > 0;\n    $('gWrap').hidden = !show;\n    $('gLegend').hidden = !show;\n    if (d.hasTab && !rows.length) gMsg(cur ? m + '월 휴무표에 ' + cur.name + ' 직원 줄이 없어요.' : '볼 수 있는 매장이 없어요.');\n    var hol = d.holidays || {}, n = d.days;\n    var dd = function (i) { return d.ym + '-' + gPad(i); };\n    var wd = function (i) { return (d.firstDow + i - 1) % 7; };\n    var col = function (i) { return hol[dd(i)] || wd(i) === 0 ? 'sun' : wd(i) === 6 ? 'sat' : ''; };\n    var h = '<thead><tr><th class=\"nm\">이름</th>';\n    for (var i = 1; i <= n; i++) {\n      h += '<th class=\"' + col(i) + (dd(i) === d.today ? ' today' : '') + '\"' + (hol[dd(i)] ? ' title=\"' + esc(hol[dd(i)]) + '\"' : '') + '>' + i + '<span class=\"dw\">' + G_DOW[wd(i)] + '</span></th>';\n    }\n    h += '</tr></thead><tbody>';\n    rows.forEach(function (r, ri) {\n      h += '<tr><th class=\"nm\">' + esc(r.name) + '<div class=\"small\">휴무 ' + r.off + '</div></th>';\n      for (var i = 1; i <= n; i++) {\n        var t = r.cells[i - 1] || '', out = i < r.from || i > r.to, reg = !t && r.reg.indexOf(i) >= 0;\n        var wy = r.why && r.why[i];\n        var cls = 'c ' + col(i) + (out ? ' out' : t ? ' ' + gKind(t) : reg ? ' reg' : '') + (dd(i) === d.today ? ' today' : '') + (edit && !out ? ' edit' : '') + (wy ? ' why' : '');\n        h += '<td class=\"' + cls + '\" data-r=\"' + ri + '\" data-d=\"' + i + '\"' + (wy ? ' title=\"사유: ' + esc(wy) + '\"' : '') + '>' + esc(t || (reg && !out ? '쉼' : '')) + '</td>';\n      }\n      h += '</tr>';\n    });\n    h += '</tbody><tfoot><tr><th class=\"nm\">쉬는 사람</th>';\n    (cur ? cur.offCount : []).forEach(function (c, i) {\n      var over = cur.maxOff > 0 && c > cur.maxOff;\n      h += '<td class=\"c ' + col(i + 1) + (dd(i + 1) === d.today ? ' today' : '') + (over ? ' over' : '') + '\"' + (over ? ' title=\"하루 최대 ' + cur.maxOff + '명\"' : '') + '>' + (c || '') + '</td>';\n    });\n    $('gTable').innerHTML = h + '</tr></tfoot>';\n    var notes = [], hl = Object.keys(hol).sort().map(function (k) { return Number(k.slice(8)) + '일 ' + hol[k]; });\n    if (hl.length) notes.push('공휴일: ' + hl.join(', ') + '.');\n    if (cur && cur.maxOff) notes.push('맨 아래 쉬는 사람 수가 하루 ' + cur.maxOff + '명을 넘으면 빨간 숫자예요.');\n    $('gHol').hidden = !show || !notes.length;\n    $('gHol').textContent = notes.join(' ');\n    // 달이나 매장을 바꿨을 때만 오늘 칸이 보이게 옆으로 밀어요(칸을 고친 뒤에는 보던 자리 그대로)\n    var key = d.ym + '|' + G.store;\n" +
    "    if (show && G.seen !== key && !$('tab-grid').hidden) {\n      G.seen = key;\n      var th = $('gTable').querySelector('thead th.today'), nm = $('gTable').querySelector('thead th.nm');\n      $('gWrap').scrollLeft = th ? Math.max(0, th.offsetLeft - nm.offsetWidth - 2 * th.offsetWidth) : 0;\n    }\n  }\n  $('gTable').addEventListener('click', function (e) {\n    var td = e.target.closest('td.edit');\n    var cur = gCur();\n    if (!td || !cur || !G.data) return;\n    var r = cur.rows[+td.getAttribute('data-r')], day = +td.getAttribute('data-d');\n    if (!r) return;\n    var t = r.cells[day - 1] || '';\n    G.pick = { name: r.name, day: day, ym: G.data.ym, seen: t };\n    Array.prototype.forEach.call($('gTable').querySelectorAll('td.picked'), function (x) { x.classList.remove('picked'); });\n    td.classList.add('picked');\n    $('gPickTitle').textContent = r.name + ' · ' + Number(G.data.ym.slice(5)) + '/' + day + '(' + G_DOW[(G.data.firstDow + day - 1) % 7] + ')';\n    var wy = (r.why && r.why[day]) || '';\n    $('gPickWhy').value = wy;\n    $('gPickNow').textContent = '지금: ' + (t ? \"'\" + t + \"'\" : r.reg.indexOf(day) >= 0 ? '빈칸 (요일 휴무)' : '빈칸') + (wy ? ' · 사유: ' + wy : '') +\n      (r.left != null ? ' · 남은 월차 ' + r.left : '') + (r.sub ? ' · 남은 대체휴무 ' + r.sub + '일' : '');\n    // 지금 적힌 말은 테두리로 보여 주고 눌리지 않아요(빈칸이면 지우기가 안 눌려요)\n    $('gPickBtns').innerHTML = G.data.marks.concat(['']).map(function (k) {\n      return '<button type=\"button\" class=\"btn ghost' + (k && k === t ? ' now' : '') + '\" data-mark=\"' + esc(k) + '\"' + (k === t ? ' disabled aria-pressed=\"true\"' : '') + '>' +\n        (k === '결근' ? '결근(확정)' : k || '지우기') + '</button>';\n    }).join('');\n    gPickMsg('');\n    $('gPick').hidden = false;\n  });\n  $('gPickBtns').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-mark]');\n    if (!b || !G.pick) return;\n    var pk = G.pick, v = b.getAttribute('data-mark');\n    var btns = $('gPickBtns').querySelectorAll('button');\n    Array.prototype.forEach.call(btns, function (x) { x.disabled = true; });\n    gPickMsg('바꾸는 중…');\n    call('adminSetMark', A.cred, pk.ym, pk.name, pk.day, v, pk.seen, $('gPickWhy').value.trim()).then(function (d) {\n      A.month = null; // [월별](확인할 것·합계)은 다음에 열 때 새로 불러와요\n      if (G.pick === pk) gClose(); // 그사이 다른 칸 창을 열었으면 그 창은 그대로\n      if (d.ym === G.ym) renderGrid(d);\n" +
    "      gMsg(d.done);\n    }).catch(function (err) {\n      if (G.pick !== pk) return gMsg(err.message, true);\n      Array.prototype.forEach.call(btns, function (x) { x.disabled = x.getAttribute('aria-pressed') === 'true'; });\n      gPickMsg(err.message, true);\n    });\n  });\n  function gClose() {\n    $('gPick').hidden = true;\n    G.pick = null;\n    Array.prototype.forEach.call($('gTable').querySelectorAll('td.picked'), function (x) { x.classList.remove('picked'); });\n  }\n  $('gPickClose').addEventListener('click', gClose);\n  $('gPick').addEventListener('click', function (e) { if (e.target === $('gPick')) gClose(); });\n  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('gPick').hidden) gClose(); });\n  $('gMake').addEventListener('click', function () {\n    var b = $('gMake'), ym = G.ym;\n    b.disabled = true;\n    gMsg('만드는 중… (처음 만들 때는 10초쯤 걸려요)');\n    call('adminMakeMonth', A.cred, ym).then(function () {\n      return loadGrid().then(function () { if (ym === G.ym) gMsg(Number(ym.slice(5)) + '월 휴무표를 만들었어요.'); });\n    }).catch(function (e) { gMsg(e.message, true); }).then(function () { b.disabled = false; });\n  });\n\n  /* 다음 달 휴무 */\n  function loadWishes() {\n    $('offMsg').textContent = '';\n    return call('adminWishes', A.cred).then(renderWishes).catch(function (e) {\n      $('offStores').innerHTML = '<p class=\"sub red\">' + esc(e.message) + '</p>';\n    });\n  }\n  function renderWishes(w) {\n    var m = Number(w.ym.slice(5));\n    var admin = w.role === 'admin';\n    A.wish = w;\n    $('wishToday').hidden = !admin || (w.open && !w.forced);\n    $('wishToday').textContent = w.forced ? '오늘만 연 것 닫기' : '휴무 고르기 오늘만 열기 (테스트)';\n    if (!$('mkYm').value) $('mkYm').value = w.ym;\n    $('offTitle').textContent = m + '월 휴무 (다음 달)';\n    $('offSub').innerHTML = '직원이 앱에서 고른 날은 <b>휴무?</b>·<b>월차?</b>·<b>병가?</b>처럼 적혀 있어요(병가·경조 등은 이유도 보여요). ' +\n" +
    "      (admin ? '확인하고 <b>[확정]</b>을 누르면 휴무표에 <b>?</b>가 빠진 채로 적혀요. ' : '확정은 관리자가 해요. ') +\n      '고르는 기간: ' + esc(w.window) + (w.open ? ' (지금 고르는 중)' : '') +\n      (w.blocked.length ? ' · 못 고르는 날: ' + w.blocked.map(function (d) { return m + '/' + d; }).join(', ') : '') +\n      (w.hasTab ? '' : '<br><span class=\"red\">' + m + '월 휴무표 탭이 아직 없어요. 20일이 되면 자동으로 생겨요.</span>');\n    var holi = Object.keys(w.holidays || {}).map(function (d) { return Number(d.slice(8)) + '일 ' + w.holidays[d]; });\n    if (holi.length) $('offSub').innerHTML += '<br>공휴일: ' + esc(holi.join(', '));\n    $('offStores').innerHTML = w.stores.map(function (st) {\n      var rules = [st.maxOff ? '하루 최대 ' + st.maxOff + '명' : '하루 제한 없음', st.monthOff ? '한 달 ' + st.monthOff + '일' : ''].filter(String).join(' · ');\n      return '<div class=\"grp\">' + esc(st.name) + ' <span class=\"small\">' + rules + '</span>' +\n        (admin && st.wishes ? '<button class=\"btn\" data-confirm=\"' + esc(st.name) + '\">' + st.wishes + '건 확정</button>' : '') + '</div>' +\n        st.over.map(function (o) {\n          return '<div class=\"small red\">※ ' + m + '/' + o.day + '(' + esc(o.dow) + ') ' + o.names.length + '명이 쉬어요: ' + esc(o.names.join(', ')) + '</div>';\n        }).join('') +\n        st.rows.map(function (r) {\n          var d = [];\n          if (r.wish.length) d.push('고름 <b>' + r.wish.join(', ') + '</b>');\n          if (r.mwish && r.mwish.length) d.push('월차 고름 <b>' + r.mwish.join(', ') + '</b>');\n          if (r.ewish && r.ewish.length) d.push('기타 고름 <b>' + r.ewish.map(function (x) { return x.d + '(' + esc(x.kind) + (x.why ? ': ' + esc(x.why) : '') + ')'; }).join(', ') + '</b>');\n          if (r.fixed.length) d.push('확정 ' + r.fixed.join(', '));\n          if (r.other.length) d.push(esc(r.other.join(', ')));\n          return '<div class=\"offrow\"><b>' + esc(r.name) + '</b> <span class=\"small\">휴무 ' + r.count + '일' +\n            (st.monthOff && r.count > st.monthOff ? ' <span class=\"red\">(한 달 ' + st.monthOff + '일 넘음)</span>' : '') + '</span>' +\n            '<div class=\"days\">' + (d.join(' · ') || '아직 안 골랐어요') + '</div></div>';\n        }).join('');\n    }).join('') || '<p class=\"sub\">직원이 없어요.</p>';\n  }\n  $('offStores').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-confirm]');\n    if (!b) return;\n    var st = b.getAttribute('data-confirm');\n    if (!confirm(st + '에서 고른 날(휴무?·월차?·병가? 등)을 모두 확정할까요?\\n휴무표에 \\'?\\'가 빠진 채로 바로 적혀요. 안 되는 날은 [근무표]에서 먼저 바꿔 주세요.')) return;\n    b.disabled = true;\n    call('adminConfirmWishes', A.cred, st).then(function (w) {\n      renderWishes(w);\n      $('offMsg').className = 'msg';\n      $('offMsg').textContent = st + ' 고른 날 ' + w.confirmed + '건을 확정했어요.';\n    }).catch(function (err) {\n      b.disabled = false;\n      $('offMsg').className = 'msg bad';\n      $('offMsg').textContent = err.message;\n" +
    "    });\n  });\n\n  $('wishToday').addEventListener('click', function () {\n    var on = !(A.wish && A.wish.forced);\n    if (on && !confirm('오늘 하루만 직원들이 다음 달 휴무를 고를 수 있게 열까요?\\n직원 화면에도 \"휴무 고르는 기간\"이 떠요. 내일이면 저절로 닫혀요.')) return;\n    $('wishToday').disabled = true;\n    call('adminWishOpen', A.cred, on).then(function (w) {\n      renderWishes(w);\n      $('offMsg').className = 'msg';\n      $('offMsg').textContent = on ? '오늘만 열었어요. 직원 화면 근무표 → 다음 달에서 날짜를 눌러 고를 수 있어요.' : '닫았어요.';\n    }).catch(function (e) { $('offMsg').className = 'msg bad'; $('offMsg').textContent = e.message; })\n      .then(function () { $('wishToday').disabled = false; });\n  });\n  $('mkMonth').addEventListener('click', function () {\n    var ym = $('mkYm').value;\n    var msg = $('mkMsg');\n    if (!ym) { msg.className = 'msg bad'; msg.textContent = '만들 달을 골라주세요.'; return; }\n    $('mkMonth').disabled = true;\n    msg.className = 'msg';\n    msg.textContent = '만드는 중… (처음 만들 때는 10초쯤 걸려요)';\n    call('adminMakeMonth', A.cred, ym).then(function (r) {\n      var made = r.made && r.made.length > 1 ? ' (사이 달 ' + r.made.slice(0, -1).join(', ') + '도 같이 만들었어요)' : '';\n      msg.innerHTML = \"'\" + esc(r.name) + \"' \" + (r.created ? '탭을 만들었어요' + esc(made) : '탭이 이미 있어서 빠진 직원 ' + r.added + '명을 넣었어요') +\n        '. 직원 ' + r.staff + '명' + (r.holidays ? ' · 공휴일 ' + r.holidays + '일' : '') + ' <a href=\"' + esc(r.url) + '\" target=\"_blank\">열기</a>';\n      if (current === 'off') loadWishes();\n    }).catch(function (e) { msg.className = 'msg bad'; msg.textContent = e.message; })\n      .then(function () { $('mkMonth').disabled = false; });\n  });\n\n  /* 테스트 도구 (관리자) */\n  function testMsg(text, bad) { $('testMsg').className = 'msg' + (bad ? ' bad' : ''); $('testMsg').textContent = text; }\n  $('testMake').addEventListener('click', function () {\n    var st = $('testStore').value;\n    $('testMake').disabled = true;\n    call('adminTestStaff', A.cred, st).then(function (r) {\n      renderToday(r);\n      testMsg('테스트 직원을 ' + st + '에 만들었어요. 직원 화면에서 [테스트]를 누르고, 처음 찍을 때 비밀번호를 정하세요.');\n    }).catch(function (e) { testMsg(e.message, true); }).then(function () { $('testMake').disabled = false; });\n  });\n" +
    "  $('testClear').addEventListener('click', function () {\n    if (!confirm('테스트 직원과 그 기록(출퇴근·요청·휴무표 줄·대체휴무 등)을 모두 지울까요?\\n다른 직원 기록은 그대로예요.')) return;\n    $('testClear').disabled = true;\n    call('adminTestClear', A.cred).then(function (r) {\n      renderToday(r);\n      A.month = null;\n      testMsg(r.removed ? '테스트 기록 ' + r.removed + '줄을 지웠어요.' : '지울 테스트 기록이 없어요.');\n    }).catch(function (e) { testMsg(e.message, true); }).then(function () { $('testClear').disabled = false; });\n  });\n  $('notifyTest').addEventListener('click', function () {\n    $('notifyTest').disabled = true;\n    call('adminNotifyTest', A.cred).then(function (r) {\n      testMsg(r.via + '(으)로 시험 알림을 보냈어요. 왔는지 확인해보세요.');\n    }).catch(function (e) { testMsg(e.message, true); }).then(function () { $('notifyTest').disabled = false; });\n  });\n  $('testCard').addEventListener('click', function (e) {\n    var b = e.target.closest('[data-close]');\n    if (!b) return;\n    var day = b.getAttribute('data-close');\n    b.disabled = true;\n    testMsg('정리해보는 중…');\n    call('adminClosePreview', A.cred, day, $('closeSend').checked).then(function (r) {\n      $('closeOut').hidden = false;\n      $('closeOut').textContent = r.text;\n      testMsg((r.done ? '이날은 진짜 마감 정리가 이미 돌았어요. ' : '') + '미리 보기라 휴무표·장부는 그대로예요.' +\n        (r.via ? ' ' + r.via + '(으)로도 보냈어요.' : ''));\n    }).catch(function (err) { testMsg(err.message, true); }).then(function () { b.disabled = false; });\n  });\n\n  /* 설정 */\n  function renderSettings(i) {\n    renderTg(i);\n    var miss = (i.stores || []).filter(function (st) { return st.staff && !st.hasPlace; }).map(function (st) { return st.name; });\n    $('noPlace').hidden = !miss.length || i.mode !== '필수';\n    $('noPlace').textContent = '위치를 아직 등록하지 않은 매장: ' + miss.join(', ') + '. 등록 전에는 그 매장 직원이 어디서든 출근이 찍혀요(위치 확인이 꺼져 있어요). 그 매장 안에서 [설정] 탭 → [여기로 등록]을 눌러주세요.';\n    $('stores').innerHTML = (i.stores || []).map(function (st) {\n      var hours = st.open ? st.open + (st.close ? '~' + st.close : ' 출근') : '직원별 시간';\n      var mg = (st.managers || []).length ? '점장 ' + st.managers.join(', ') : '점장 없음(요청은 관리자에게 바로)';\n      var bad = (st.badManagers || []).length ? '<div class=\"small red\">[매장] 점장 칸의 ' + esc(st.badManagers.join(', ')) + ' 님이 [직원] 명단에 없어요(이름 확인)</div>' : '';\n      return '<div class=\"st\"><div class=\"w\"><b>' + esc(st.name) + '</b> <span class=\"small\">직원 ' + st.staff + '명 · ' + esc(hours) + '</span>' +\n" +
    "        '<div class=\"small' + (st.hasPlace ? '' : ' red') + '\">' + (st.hasPlace ? '위치 등록됨 · 반경 ' + st.radius + 'm' + (st.placeBy ? ' · ' + esc(st.placeBy) : '') : '위치 미등록') + '</div>' +\n        (st.typed ? '<div class=\"small red\">앱으로 등록한 기록이 없는 좌표예요(시트에 손으로 적었거나 예전에 등록). 매장 안에서 [다시 등록]을 눌러주세요.</div>' : '') +\n        '<div class=\"small\">' + esc(mg) + ' · 하루 최대 휴무 ' + (st.maxOff ? st.maxOff + '명' : '제한 없음') + (st.monthOff ? ' · 한 달 ' + st.monthOff + '일' : '') +\n        ' · <span style=\"white-space:nowrap\">' + (st.minStaff == null ? '최소 인원 안 정함' : st.minStaff ? '최소 ' + st.minStaff + '명' : '최소 인원 알림 끔') + '</span></div>' + bad + '</div>' +\n        '<button class=\"btn' + (st.hasPlace ? ' ghost' : '') + '\" data-place=\"' + esc(st.name) + '\">' + (st.hasPlace ? '다시 등록' : '여기로 등록') + '</button></div>';\n    }).join('') || '<p class=\"sub\">시트 [매장] 탭에 매장을 먼저 넣어주세요.</p>';\n    var keep = $('testStore').value;\n    $('testStore').innerHTML = (i.stores || []).map(function (st) { return '<option>' + esc(st.name) + '</option>'; }).join('');\n    if (keep) $('testStore').value = keep;\n    $('appUrl').value = i.appUrl || '(웹 앱으로 배포한 뒤에 보여요)';\n    // 신입 안내 글\n    if (!$('jlStore').options.length || $('jlStore').options.length !== (i.stores || []).length + 1) {\n      var keepSt = $('jlStore').value;\n      $('jlStore').innerHTML = '<option value=\"\">지점은 신입이 고르기</option>' + (i.stores || []).map(function (st) { return '<option>' + esc(st.name) + '</option>'; }).join('');\n      $('jlStore').value = keepSt;\n    }\n    if (document.activeElement !== $('jlCode')) $('jlCode').value = i.joinCode || '';\n    if (document.activeElement !== $('scCode')) $('scCode').value = i.staffCode || '';\n    renderInv(i);\n    A.join = { url: i.appUrl || '', code: i.joinCode || '', shop: i.store || '' };\n    renderJoinText();\n    $('sheetLink').href = i.sheetUrl;\n    var kv = [\n      ['위치 확인', i.mode + (i.mode === '필수' ? ' (등록된 매장 근처에서만, 기본 ' + i.radius + 'm)' : '')],\n      ['폰 확인', i.device === '필수' ? '필수 (직원마다 등록된 폰 1대에서만)' : '안함'],\n      ['지각 기준', i.grace ? '예정 시간 + ' + i.grace + '분 넘으면 지각' : '예정 시간을 1분이라도 넘으면 지각'],\n      ['지각·조퇴 차감', '시급 × 일 안 한 시간만큼 (분 단위). 참고 숫자라 급여에 반영하기 전에 확인하세요'],\n      ['알림 받는 곳', i.tg === '연결됨' ? '텔레그램' + (i.email ? ' (안 되면 ' + esc(i.email) + ')' : '') : i.email ? esc(i.email) + ' (메일)' : '꺼짐 (텔레그램·메일 모두 없음)'],\n      ['미출근 알림', '출근 예정 ' + i.alertMin + '분 뒤에도 안 찍으면'],\n      ['직원 알림', '텔레그램을 켠 직원에게 출근 ' + (i.remind ? i.remind + '분 전, ' : '') + '요청 결과, 대타 구함, 퇴근 안 찍음'],\n      ['점장 알림', mgrAlertText(i.mgrAlert)],\n      ['휴무 고르기', i.wishWin ? '매달 ' + esc(i.wishWin) + '일에 다음 달 휴무' : '언제든 다음 달 휴무'],\n      ['대체휴무', i.subMode === '안함' ? '안 쌓음' : i.subMode === '휴무날·공휴일' ? '쉬는 날·공휴일에 출근하면 쌓임' : '쉬는 날 출근하면 쌓임'],\n      ['하루 마감', '밤 11시 30분에 결근?·퇴근 안 찍음 정리, 요약 알림 (앱 시작일부터)'],\n    ];\n    $('kv').innerHTML = kv.map(function (x) { return '<dt>' + x[0] + '</dt><dd>' + x[1] + '</dd>'; }).join('');\n  }\n  // '현재 설정'의 점장 알림 줄: 무엇을 보내는지, 못 받는 점장(텔레그램 알림을 안 켬)\n  function mgrAlertText(m) {\n    if (!m) return '';\n" +
    "    if (!m.on) return '끔 (점장에게 안 보내요)';\n    var t = '켬 · 출근 안 찍은 직원, 새 직원 입사, 지점 이동, 퇴사를 그 매장 점장 텔레그램으로 보내요(다른 매장 소식은 안 가요)';\n    if (!m.tg) return t + '<div class=\"small red\">사장님 텔레그램을 먼저 연결해야 보내져요.</div>';\n    if (!m.managers) return t + '<div class=\"small\">점장이 정해진 매장이 아직 없어요([매장] 탭 점장 칸).</div>';\n    if (m.noTg.length) t += '<div class=\"small red\">텔레그램 알림을 안 켠 점장: ' + esc(m.noTg.join(', ')) + ' → 직원 화면 맨 아래 [텔레그램 알림 켜기]를 눌러 달라고 해주세요.</div>';\n    return t;\n  }\n  /*\n   * 매장 위치 재기: 새로 잡은 위치만 받아서(예전에 잡아 둔 위치는 버려요) 여러 번 재고, 서로 가까운 값이 많은 쪽에서\n   * 가장 정확한 것을 골라요(혼자 튄 값은 빼요). 오차 15m 안이 두 번 비슷하게 잡히면 바로, 6초 지나서 30m 안이면 그때,\n   * 아니면 12초까지 기다려요. onFix(고른 값, 받은 횟수)로 진행을 보여줘요. n: 받은 횟수.\n   */\n  function gapM(a, b) {\n    var dy = (a.lat - b.lat) * 111320, dx = (a.lng - b.lng) * 111320 * Math.cos(a.lat * Math.PI / 180);\n    return Math.sqrt(dx * dx + dy * dy);\n  }\n  function pickFix(list, good) {\n    var pool = list.filter(function (f) { return f.acc <= good; });\n    if (!pool.length) pool = list;\n    var best = null, top = -1;\n    pool.forEach(function (f) {\n      var votes = pool.filter(function (g) { return gapM(f, g) <= Math.min(50, f.acc + g.acc); }).length;\n      if (votes > top || (votes === top && (f.acc < best.acc || (f.acc === best.acc && f.at > best.at)))) { best = f; top = votes; }\n    });\n    return best ? { fix: best, votes: top } : null;\n  }\n  function bestFix(onFix) {\n    return new Promise(function (ok, no) {\n      var geo = navigator.geolocation;\n      if (!geo) return no({ code: 0 });\n      var list = [], done = false, waited = false, timers = [];\n      function give(f) { ok({ lat: f.lat, lng: f.lng, acc: f.acc, n: list.length }); }\n      var id = geo.watchPosition(function (p) {\n        if (done) return;\n        var age = (Date.now() - p.timestamp) / 1000;\n        if (isFinite(age) && age > 15 && age < 86400) return; // 예전에 잡아 둔 위치\n        var f = { lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy), at: p.timestamp };\n        if (list.some(function (g) { return g.at === f.at && g.lat === f.lat && g.lng === f.lng; })) return; // 같은 값이 또 왔어요\n        list.push(f);\n        if (list.length > 12) list.shift();\n" +
    "        var b = pickFix(list, 15);\n        if (onFix && b) onFix(b.fix, list.length);\n        check();\n      }, function (e) {\n        if (done) return;\n        if (e && e.code === 1) { end(); return no(e); }\n        var b = pickFix(list, 15);\n        if (b) { end(); give(b.fix); } else if (e && e.code !== 3) { end(); no(e); }\n      }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });\n      function end() { done = true; geo.clearWatch(id); timers.forEach(clearTimeout); }\n      function check() {\n        if (done) return;\n        var b = pickFix(list, 15);\n        if (b && ((b.votes >= 2 && b.fix.acc <= 15) || (waited && b.fix.acc <= 30))) { end(); give(b.fix); }\n      }\n      timers.push(setTimeout(function () { waited = true; check(); }, 6000), setTimeout(function () {\n        if (done) return;\n        end();\n        var b = pickFix(list, 15);\n        if (b) give(b.fix); else no({ code: 3 });\n      }, 12000));\n    });\n  }\n  var PRECISE_HOW = '휴대폰의 \\'정확한 위치\\'를 켜 주세요(아이폰: 설정 → 개인정보 보호 및 보안 → 위치 서비스 → 카카오톡·사파리 → 정확한 위치, ' +\n    '갤럭시: 설정 → 애플리케이션 → 카카오톡·크롬 → 권한 → 위치 → 정확한 위치 사용).';\n  $('stores').addEventListener('click', function (ev) {\n    var b = ev.target.closest('[data-place]');\n    if (!b) return;\n    var storeName = b.getAttribute('data-place');\n    var msg = $('placeMsg');\n    msg.className = 'msg';\n    msg.textContent = '위치 재는 중… (10초쯤 걸려요. 매장 안 창가 쪽이면 더 정확해요)';\n    if (!navigator.geolocation) { msg.className = 'msg bad'; msg.textContent = '이 브라우저는 위치를 지원하지 않아요.'; return; }\n    b.disabled = true;\n    bestFix(function (f, n) { msg.textContent = '위치 재는 중… 측정 ' + n + '회 · 지금 오차 ±' + f.acc + 'm'; }).then(function (f) {\n      if (f.acc > 100) {\n        msg.className = 'msg bad';\n        msg.textContent = '오차가 ' + f.acc + 'm나 돼서 매장 위치로 쓸 수 없어요. ' + PRECISE_HOW + ' 켠 다음 매장 안에서 다시 눌러주세요.';\n        return;\n      }\n" +
    "      if (!confirm('지금 위치(오차 약 ' + f.acc + 'm, ' + f.n + '번 재서 고름)를 [' + storeName + '] 위치로 등록할까요?\\n그 매장 안에 있을 때만 눌러주세요.')) { msg.textContent = ''; return; }\n      return call('adminSetPlace', A.cred, storeName, f.lat, f.lng, f.acc).then(function (info) {\n        renderSettings(info);\n        A.info = info;\n        msg.textContent = storeName + ' 위치를 등록했어요. 오차 ' + f.acc + 'm' + (f.acc > 50 ? ' — 오차가 커요. 창가에서 한 번 더 등록하면 더 정확해요.' : '');\n      });\n    }).catch(function (e) {\n      msg.className = 'msg bad';\n      msg.textContent = e && e.message ? e.message : e && e.code === 1 ? '위치 권한이 꺼져 있어요. 브라우저(카카오톡) 위치 권한을 허용해주세요.' : '위치를 확인하지 못했어요. 창가 쪽에서 다시 눌러주세요.';\n    }).then(function () { b.disabled = false; });\n  });\n  $('copy').addEventListener('click', function () {\n    var el = $('appUrl');\n    el.select();\n    var done = function () { $('copy').textContent = '복사됨'; setTimeout(function () { $('copy').textContent = '복사'; }, 1500); };\n    if (navigator.clipboard) navigator.clipboard.writeText(el.value).then(done, function () { document.execCommand('copy'); done(); });\n    else { document.execCommand('copy'); done(); }\n  });\n\n  /* 신입에게 보낼 안내 글(주소에 지점·입사 코드를 붙여요) */\n  function renderJoinText() {\n    var j = A.join || { url: '', code: '', shop: '' };\n    var st = $('jlStore').value;\n    var url = j.url ? j.url + (j.url.indexOf('?') >= 0 ? '&' : '?') + 'join=' + encodeURIComponent(st) + (j.code ? '&code=' + j.code : '') : '(웹 앱으로 배포한 뒤에 주소가 나와요)';\n    $('jlText').value = '[' + j.shop + '] 입사 등록 안내\\n\\n' +\n      '아래 주소를 눌러서 정보를 넣어주세요. (3분쯤 걸려요)\\n' + url + '\\n\\n' +\n      '· 준비물: 주민등록번호, 급여 받을 통장(계좌번호)\\n' +\n      (j.code ? '· 입사 코드: ' + j.code + '\\n' : '') +\n      '· 카카오톡 안에서 열리면 ⋯ → \"다른 브라우저로 열기\"(사파리·크롬)로 열어주세요. 앞으로 그 브라우저로 출퇴근을 찍어요.\\n' +\n      '· 보내면 사장님이 확인하고 승인해요. 승인되면 같은 화면에서 바로 출근을 찍을 수 있어요.\\n' +\n      '· 그 화면을 \"홈 화면에 추가\"해 두면 앱처럼 쓸 수 있어요.';\n  }\n  $('jlStore').addEventListener('change', renderJoinText);\n  $('jlCopy').addEventListener('click', function () {\n    var el = $('jlText');\n    el.select();\n    var done = function () { $('jlCopy').textContent = '복사됨'; setTimeout(function () { $('jlCopy').textContent = '안내 글 복사'; }, 1500); };\n    if (navigator.clipboard) navigator.clipboard.writeText(el.value).then(done, function () { document.execCommand('copy'); done(); });\n    else { document.execCommand('copy'); done(); }\n  });\n" +
    "  function saveJoinCode(code) {\n    var m = $('jlMsg');\n    m.className = 'msg';\n    m.textContent = '저장하는 중…';\n    call('adminSetJoinCode', A.cred, code).then(function (r) {\n      renderToday(r);\n      m.textContent = code ? '입사 코드를 ' + code + '(으)로 정했어요. 안내 글에도 들어갔어요.' : '입사 코드를 없앴어요. 코드 없이 등록을 받아요.';\n    }).catch(function (e) { m.className = 'msg bad'; m.textContent = e.message; });\n  }\n  $('jlSave').addEventListener('click', function () { saveJoinCode($('jlCode').value.trim()); });\n  /* 직원 코드(직원 화면 입장) */\n  function saveStaffCode(code) {\n    var m = $('scMsg');\n    m.className = 'msg';\n    m.textContent = '저장하는 중…';\n    call('adminSetStaffCode', A.cred, code).then(function (r) {\n      renderToday(r);\n      m.textContent = code ? '직원 코드를 ' + code + '(으)로 정했어요. 직원들에게 링크와 따로 알려 주세요.' : '직원 코드를 없앴어요. 링크만 알면 이름 목록이 보여요.';\n    }).catch(function (e) { m.className = 'msg bad'; m.textContent = e.message; });\n  }\n  $('scSave').addEventListener('click', function () { saveStaffCode($('scCode').value.trim()); });\n  $('scRandom').addEventListener('click', function () {\n    var easy = ['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321', '0123', '1212', '1004', '2580'];\n    var c;\n    do { c = String(Math.floor(1000 + Math.random() * 9000)); } while (easy.indexOf(c) >= 0 || c === $('jlCode').value.trim());\n    if (!confirm('직원 코드를 ' + c + '(으)로 바꿀까요?\\n등록 안 된 폰은 새 코드를 다시 넣어야 해요.')) return;\n    $('scCode').value = c;\n    saveStaffCode(c);\n  });\n  $('jlRandom').addEventListener('click', function () {\n    var easy = ['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321', '0123', '1212', '1004', '2580'];\n    var c;\n    do { c = String(Math.floor(1000 + Math.random() * 9000)); } while (easy.indexOf(c) >= 0);\n    $('jlCode').value = c;\n    saveJoinCode(c);\n  });\n\n  /* 재고 서버 연결 */\n  function renderInv(i) {\n    var v = (i && i.inv) || { has: false, claimed: false, seen: 0 };\n" +
    "    $('invMake').hidden = v.has;\n    $('invShow').hidden = !v.has;\n    $('invFresh').hidden = !v.has;\n    $('invTest').hidden = !v.has;\n    $('invCopy').hidden = !$('invLink').value;\n    $('invLink').hidden = !$('invLink').value;\n    var d = v.seen ? new Date(v.seen) : null;\n    $('invState').textContent = !v.has ? '아직 키를 만들지 않았어요.' : !v.claimed ? '아직 연결한 재고 서버가 없어요.'\n      : '재고 서버가 마지막으로 다녀간 때: ' + (d ? (d.getMonth() + 1) + '/' + d.getDate() + ' ' + d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2) : '아직 없어요');\n  }\n  function invKey(fresh) {\n    var m = $('invMsg');\n    m.className = 'msg';\n    m.textContent = '만드는 중…';\n    call('adminInvKey', A.cred, fresh).then(function (r) {\n      $('invLink').value = r.link;\n      if (A.info) { A.info.inv = A.info.inv || { claimed: false, seen: 0 }; A.info.inv.has = true; renderInv(A.info); }\n      m.textContent = r.made ? '새 키를 만들었어요. 아래 한 줄을 복사해서 재고 서버에 붙여넣으세요.' : '연결 정보예요. 아래 한 줄을 복사해서 재고 서버에 붙여넣으세요.';\n    }).catch(function (e) { m.className = 'msg bad'; m.textContent = e.message; });\n  }\n  $('invMake').addEventListener('click', function () { invKey(false); });\n  $('invShow').addEventListener('click', function () { invKey(false); });\n  $('invFresh').addEventListener('click', function () {\n    if (!confirm('새 키를 만들면 지금 재고 서버의 연결이 끊겨요. 새 한 줄을 재고 서버에 다시 넣어야 해요. 만들까요?')) return;\n    invKey(true);\n  });\n  $('invCopy').addEventListener('click', function () {\n    var el = $('invLink');\n    el.select();\n    var done = function () { $('invCopy').textContent = '복사됨'; setTimeout(function () { $('invCopy').textContent = '복사'; }, 1500); };\n    if (navigator.clipboard) navigator.clipboard.writeText(el.value).then(done, function () { document.execCommand('copy'); done(); });\n    else { document.execCommand('copy'); done(); }\n  });\n  $('invTest').addEventListener('click', function () {\n    var m = $('invMsg'), b = $('invTest');\n    b.disabled = true;\n    m.className = 'msg';\n    m.textContent = '확인하는 중… (30초쯤 걸려요)';\n    call('adminInvTest', A.cred).then(function (r) {\n      m.className = r.ok ? 'msg' : 'msg bad';\n" +
    "      m.textContent = (r.ok ? '모두 잘 돼요.\\n' : '막힌 곳이 있어요.\\n') + r.lines.map(function (l) { return (l.ok ? '✓ ' : '✗ ') + l.text; }).join('\\n');\n    }).catch(function (e) { m.className = 'msg bad'; m.textContent = e.message; }).then(function () { b.disabled = false; });\n  });\n  $('invMsg').style.whiteSpace = 'pre-line';\n\n  /* 텔레그램 */\n  function renderTg(i) {\n    var on = i.tg === '연결됨';\n    $('tgStatus').innerHTML = on ? '<b style=\"color:var(--ok)\">연결됨</b> · 직원 요청, 미출근, 의심 기록 알림이 텔레그램으로 바로 와요.'\n      : i.tg === '토큰만' ? '봇 토큰은 저장됐어요. 텔레그램에서 봇에게 아무 말이나 보낸 뒤 <b>[연결 확인]</b>을 누르세요.'\n      : '연결 안 됨. 연결하면 알림이 메일 대신 텔레그램으로 바로 와요. (무료)';\n    $('tgSetup').hidden = on;\n    $('tgCheck').hidden = !on; // 연결된 뒤 [연결 확인]: 사장님 채팅방에 시험 메시지(빨간 띠가 떴을 때 눌러요)\n    $('tgOff').hidden = !i.tg;\n    // 토큰만 저장된 상태면 연결 코드를 보여줘요(한 번만 불러와요)\n    if (i.tg === '토큰만' && !A.tgCode && !A.tgCodeBusy) {\n      A.tgCodeBusy = true;\n      call('adminTelegramCode', A.cred).then(showTgCode).catch(function () {}).then(function () { A.tgCodeBusy = false; });\n    }\n    if (i.tg !== '토큰만') { A.tgCode = null; $('tgCodeBox').hidden = true; }\n  }\n  function showTgCode(r) {\n    if (!r || !r.code) return;\n    A.tgCode = r;\n    $('tgCode').textContent = '/start ' + r.code;\n    $('tgOwnerOpen').href = r.bot ? 'https://t.me/' + r.bot + '?start=own' + r.code : '#';\n    $('tgOwnerOpen').hidden = !r.bot;\n    $('tgCodeBox').hidden = false;\n  }\n  function tgRun(fn, args, okText) {\n    $('tgMsg').className = 'msg';\n    $('tgMsg').textContent = '확인 중…';\n    return call.apply(null, [fn, A.cred].concat(args)).then(function (r) {\n      var info = r.info || r;\n      A.info = info;\n      renderSettings(info);\n      $('tgMsg').textContent = typeof okText === 'function' ? okText(r) : okText;\n    }).catch(function (e) {\n      $('tgMsg').className = 'msg bad';\n      $('tgMsg').textContent = e.message;\n" +
    "    }).then(function () {\n      // '텔레그램 알림이 안 가요' 빨간 띠도 바로 다시 봐요(고쳤으면 사라지고, 안 되면 새 이유가 보여요)\n      if (fn === 'adminTelegramCheck' || $('health').querySelector('[data-health-key=\"tg\"]')) return loadToday();\n    });\n  }\n  $('tgCheck').addEventListener('click', function () {\n    tgRun('adminTelegramCheck', [], '연결돼 있어요! 텔레그램에 시험 메시지를 보냈어요.');\n  });\n  $('tgSave').addEventListener('click', function () {\n    var t = $('tgToken').value.trim();\n    if (!t) { $('tgMsg').className = 'msg bad'; $('tgMsg').textContent = '토큰을 붙여넣어 주세요.'; return; }\n    tgRun('adminTelegram', [t], function (r) {\n      $('tgToken').value = '';\n      showTgCode(r);\n      return '저장했어요' + (r.bot ? ' (@' + r.bot + ')' : '') + '. [텔레그램 열기]로 봇을 열어 [시작]을 누른 뒤 [연결 확인]을 누르세요.';\n    });\n  });\n  $('tgLink').addEventListener('click', function () {\n    tgRun('adminTelegramLink', [], function () {\n      A.tgCode = null;\n      $('tgCodeBox').hidden = true;\n      return '연결됐어요! 텔레그램에 시험 메시지를 보냈어요.';\n    });\n  });\n  $('tgOff').addEventListener('click', function () {\n    if (!confirm('텔레그램 알림을 끌까요? 메일 주소가 있으면 메일로 알림이 가요.')) return;\n    tgRun('adminTelegramOff', [], '텔레그램 연결을 끊었어요.');\n  });\n\n  $('logout').addEventListener('click', function () {\n    if (!confirm('이 폰에서 로그아웃할까요? 다음에 들어올 때 비밀번호를 다시 넣어야 해요.')) return;\n    ss('att:admin', null);\n    ls('att:admin', null);\n    ls('att:admToday', null);\n    ss('att:typed', null);\n    location.reload();\n  });\n\n  var saved = ss('att:admin') || ls('att:admin');\n  if (saved) {\n" +
    "    var cred = saved;\n    if (saved.charAt(0) === '{') { try { cred = JSON.parse(saved); } catch (e) { cred = null; } }\n    if (cred && typeof cred === 'object' && cred.name) setMode('mgr');\n    if (cred) showSaved(cred); // 마지막으로 본 [오늘]을 먼저(최신 내용이 오면 바꿔요)\n    login(cred);\n  }\n\n  /* 오늘 탭을 보고 있으면 1분마다 저절로 새로고침 */\n  setInterval(function () {\n    if (A.cred && current === 'today' && document.visibilityState === 'visible') loadToday(true);\n  }, 60000);\n</script>\n</body>\n</html>\n",
};
// ───── 여기가 끝이에요 (코드 버전 c53eaaf1) ─────
