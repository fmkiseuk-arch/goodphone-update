// 접수의 손님 글 나눠 넣기(설계 2026-12-23 4-4): 어느 칸에 무엇을 넣을지, [되돌리기], 구분을 바꾸고 넣는 단추. PC와 앱의 접수가 같이 써요.
// PC 정본(inventory/server/pc/)이고, 앱은 같은 바이트를 복사해 써요(inventory/scripts/sync-sales-calc.sh). 화면 · 저장소 · 시계를 쓰지 않아요.
// 손님 글은 부른 화면의 변수에만 있어요: 여기서도 화면에서도 기록 · 저장소 · 오류 글에 남기지 않아요.
import { splitCustomer, tidy } from './paste-read.js';
import { SLIP_FIELDS, cleanField, minorAsAdult, phoneShape, rrnOk } from './slip-fields.js';

/** 붙인 글을 나눠 넣는 칸들. 특이사항 · 판매 메모 · 돈 칸에 붙인 글은 나누지 않아요. */
export const CUST_BOXES = ['name', 'phone', 'rrn', 'addr', 'agent', 'agent_rel', 'agent_phone', 'agent_rrn', 'bank', 'account', 'holder'];

/** 낱말에 맞는 조사(받침이 있으면 앞 것). 한글로 안 끝나면 '을(를)'처럼 둘 다 써요. */
export function josa(word, closed, open) {
  const c = word.charCodeAt(word.length - 1) - 0xac00;
  const ro = closed === '으로';
  if (c < 0 || c >= 11172) return ro ? '(으)로' : `${closed}(${open})`;
  return c % 28 === 0 || (ro && c % 28 === 8) ? open : closed;
}

/** 나눠 넣는 칸(splitCustomer의 열쇠)과 알림에 쓰는 이름. 법인이면 주민번호 칸에 법인번호를 적어요. */
const custNames = kind => ({
  name: '이름', phone: '전화', rrn: kind === '법인' ? '법인번호' : '주민번호', addr: '주소', agent: '대리인', agent_rel: '관계',
  agent_phone: '대리인 연락처', agent_rrn: '대리인 주민번호', bank: '은행', account: '계좌', holder: '예금주', serial: '일련번호', usim: '유심',
});
/** 손님 → 대리인의 같은 칸. */
const TO_AGENT = { name: 'agent', rrn: 'agent_rrn', phone: 'agent_phone' };
/** 손님이 누구인지 보는 칸들. */
const WHO = ['name', 'phone', 'rrn'];
/** 한 사람(한 계좌)의 칸들: 섞이면 안 돼요. */
const AGENT_KEYS = ['agent', 'agent_rel', 'agent_phone', 'agent_rrn'];
const BANK_KEYS = ['bank', 'account', 'holder'];
/** 못 넣은 글은 이만큼 보여요. */
const LOST_LONG = 300;
const clip = left => (left.length > LOST_LONG ? `${left.slice(0, LOST_LONG)}…` : left);

/** 폰의 번호라고 적은 말. */
export const SERIAL_WORD = /(?:일련|제조|제품|단말기?|기기|고유)\s?(?:번호|넘버|NO)|일련|시리얼|SERIAL|(?<![A-Za-z0-9])S[./]?N(?![A-Za-z])|갤럭시|GALAXY/i;
/** 시트에서 머리글이 일련번호인 칸들(맨 왼쪽이 0이에요). 모델 이름이나 숫자가 적힌 칸은 머리글이 아니에요. */
export const serialCols = plain => new Set(plain.split('\n').filter(line => line.includes('\t')).flatMap(line => line.split('\t').map((cell, at) => (SERIAL_WORD.test(cell) && !/\d|갤럭시|GALAXY/i.test(cell) ? at : -1)).filter(at => at >= 0)));
/** gap으로 앞자리와 떨어진 일곱 자리(end는 그 끝)가 시트의 일련번호 칸(cols)에 있는지. 생일 칸과 나란하면 주민번호의 뒷자리처럼 보여요. */
export const inSerial = (plain, gap, end, cols) => cols.size > 0 && gap.includes('\t') && cols.has(plain.slice(plain.lastIndexOf('\n', end - 1) + 1, end).split('\t').length - 1);

const SP = '[^\\S\\n]?';
/** 떼어 적은 주민번호: 앞자리(900101 · 19900101 · 90.1.1 · 90년 1월 1일), 사이의 부호 · 빈칸 · 말(뒤 · 뒷번호는 · 생 · 주민번호 · 7자리), 뒷자리. */
const SPLIT_ID = new RegExp(`(앞${SP}(?:[6여]${SP}섯?${SP})?(?:번호|자리)?${SP}[에은는]?${SP}[:=]?${SP})?(?<![\\d-])(19|20)?(\\d\\d)`
  + `(?:${SP}(0[1-9]|1[0-2])${SP}(0[1-9]|[12]\\d|3[01])|${SP}[.\\-/년]${SP}(0?[1-9]|1[0-2])${SP}[.\\-/월]${SP}(0?[1-9]|[12]\\d|3[01])(?:${SP}[일.])?)(?!\\d)`
  + `((?:[\\s.,:;=/|_~·()ㅡ-]|[앞뒤뒷끝년월일생주민등록번호자리여남곱에은는이가의고하그다시구요쪽거꺼것나머지]|[67]${SP}자리){0,30}?)([1-8]\\d{6}(?!\\d)|[1-8]?[*xX●○•]{5,7})`, 'g');

/** 사람을 부르는 직함(김실장). 손님의 이름이 아니에요. */
const TITLE = /(?:[실사부차과팀점소]장|대리|주임|매니저)$/;
/** 모델 · 용량 바로 뒤(S26 256 하늘): 여기 적은 말은 이름을 닮아도 색이에요. */
const COLOR_AT = /(?<![\d-])\d{1,4}(?:[^\S\n]?[GT]B?)?[^\S\n]*$/i;
/** 괄호에 적은 들어온 날과, 주민번호의 뒷자리일 수 없는 일련번호((25.12.01) 7654321). */
const CAME_ON = /\(2\d[.-]?\d{1,2}[.-]?\d{1,2}\)[^\S\n]{0,3}[05-9]\d{6}(?!\d)/;
/**
 * 생일을 적은 괄호(글의 at) 바로 앞이 사람의 이름인지(김새봄(250315)). 폰이 들어온 날 앞에는 모델이나 색이 와요. 들어온 날을 괄호에 적은 줄이 또
 * 있으면 두 글자 말(홍대 · 천안)은 매장이에요.
 */
function nameBefore(plain, at) {
  const line = plain.slice(Math.max(plain.lastIndexOf('\n', at - 1) + 1, at - 60), at);
  const m = line.match(/(?<![가-힣])([가-힣]{2,4}?)(?:님|씨)?[^\S\n]{0,3}[([]?[^\S\n]?$/);
  return Boolean(m) && !COLOR_AT.test(line.slice(0, m.index)) && !TITLE.test(m[1]) && !(m[1].length < 3 && CAME_ON.test(plain)) && readsName(m[1]);
}

/**
 * 앞자리와 뒷자리를 떼어 적은 주민번호(앞 900101 뒤 1234567 · 90년 1월 1일생 1234567)를 900101-1234567 꼴로 붙여요. 줄과 칸의 수는 그대로예요.
 * 뒷자리라는 말이 없으면 '21.01.05 1234567' 같은 입고일과 번호일 수 있어서, 한 줄에 있거나 줄표 바로 뒤에서 줄이 바뀌었고 여섯 살은 넘은
 * 사람일 때만이에요. guest면 이미 손님 글이라 생일 바로 뒤의 일곱 자리는 다 뒷자리로 봐요. year는 올해예요.
 */
export function joinIds(plain, year, guest = false) {
  const cols = serialCols(plain);
  return plain.replace(SPLIT_ID, (all, ahead = '', century, yy, m1, d1, m2, d2, gap, tail, at) => {
    // '(25.12.01) 3234567' · '25.12.01(월) 3234567'의 괄호는 생일이라는 말이 아니에요. 24 ~ 29년이고 앞이 사람의 이름이 아니면 폰이 들어온 날이에요
    const said = guest || ahead || /[앞뒤뒷끝생여남]|다시|나머지|주민|자리/.test(gap) || (/[자주)]/.test(gap) && (!/^2[4-9]/.test(yy) || nameBefore(plain, at))) || /(?:주민|생년월일|생일)[^\d\n]{0,10}$/.test(plain.slice(Math.max(0, at - 16), at));
    const age = year - yy - (century ? century * 100 : '1256'.includes(tail[0]) ? 1900 : 2000);
    const alive = said ? age >= 0 && age < 100 : age > 6 && age < 100 && /^(?:[^\S\n]*[-._/~·ㅡ,|]?[^\S\n]*| *[-ㅡ] *\n *)$/.test(gap) && (!century || (century === '19') === '1256'.includes(tail[0]));
    if (/\d$/.test(tail) && (!alive || inSerial(plain, gap, at + all.length, cols))) return all;
    return `${yy}${(m1 || m2).padStart(2, '0')}${(d1 || d2).padStart(2, '0')}-${tail}${(ahead + gap).replace(/[^\t\n]/g, '')}`;
  });
}

const bare = value => String(value || '').replace(/[\s-]/g, '');
/** 칸 이름을 keys대로 바꿔요. 바꿀 칸에 값이 이미 있으면 그대로 둬요. */
const rename = (values, keys) => Object.fromEntries(Object.entries(values).map(([key, value]) => [keys[key] && values[keys[key]] === undefined ? keys[key] : key, value]));
/** 만 19세가 안 된 사람의 주민번호인지(없거나 못 읽는 번호면 아니에요). */
const young = (rrn, today) => minorAsAdult({ kind: '개인', rrn }, today);
/** 어른의 주민번호인지. 법인번호는 11 ~ 22로 시작해서, 사람으로 읽으면 어린이거나 백 살이 넘어요. */
const grown = (rrn, today) => rrnOk(rrn) && !young(rrn, today) && !(/^\d{6}[1256]/.test(bare(rrn)) && bare(rrn).slice(0, 2) < today.slice(2, 4));

// ── 적힌 것과 견주기: 같은 사람 · 은행 · 사이를 다르게 적은 것은 같은 것이에요 ──

/** 글의 낱말이 은행 이름이면 그 은행의 이름(국민 → 국민은행), 아니면 ''. */
const bankOf = word => splitCustomer(`은행 ${word}`).values.bank || '';
const who = name => name.replace(/\(주\)|주식회사|\(유\)|유한회사/g, '').replace(/([가-힣]{2})(?:고객님?|손님|님|씨)$/, '$1').toLowerCase();
const SAME = {
  name: who, agent: who, holder: who, bank: v => bankOf(v) || v,
  agent_rel: v => (/^(?:모친?|엄마|어머[니님])$/.test(v) ? '모' : /^(?:부친?|아빠|아버[지님])$/.test(v) ? '부' : v),
};
const flat = (key, value) => {
  const v = bare(cleanField(key, value));
  return SAME[key] ? SAME[key](v) : (/phone|rrn|account/.test(key) && v.replace(/\D/g, '')) || v;
};
const both = (key, values, now) => values[key] !== undefined && bare(now[key]) !== '';
const agrees = (key, values, now) => both(key, values, now) && flat(key, values[key]) === flat(key, now[key]);
const differs = (key, values, now) => both(key, values, now) && !agrees(key, values, now);

/** 적힌 손님과 다른 사람의 글이면 그렇게 보는 칸, 아니면 ''. 전화는 한 사람이 둘일 수 있어서, 견줄 이름도 주민번호도 없을 때만 봐요. */
function stranger(values, now) {
  if (differs('name', values, now)) return 'name';
  if (rrnOk(now.rrn, now.kind === '법인') && differs('rrn', values, now)) return 'rrn';
  return !agrees('name', values, now) && !agrees('rrn', values, now) && differs('phone', values, now) ? 'phone' : '';
}

/** 손으로 고친 값(b)이 딴것인지. 틀린 글자를 고쳤거나(이름 한 글자, 번호 두 자리) 말을 덧붙인 것은 아니에요. */
function far(key, a, b) {
  const [x, y] = [flat(key, a), flat(key, b)];
  if (x.includes(y) || y.includes(x)) return false;
  return Math.abs(x.length - y.length) + [...x].filter((c, i) => i < y.length && c !== y[i]).length > (key === 'name' ? 1 : 2);
}

/** 글을 붙일 때의 손님(guest)을 그 뒤에 다른 손님으로 고쳤으면 그렇게 보는 칸, 아니면 ''. 태어난 날이 다르거나, 남은 칸이 다 딴것일 때예요. */
function swapped(guest, now) {
  const keys = WHO.filter(key => bare(guest[key]) && bare(now[key]));
  if (keys.includes('rrn') && bare(guest.rrn).slice(0, 7) !== bare(now.rrn).slice(0, 7)) return 'rrn';
  return keys.length && keys.every(key => far(key, guest[key], now[key])) ? keys[0] : '';
}

/** 글을 붙일 때의 손님(guest)이 하나도 안 적혀 있는지: 칸을 비우고 다음 손님을 받는 중이에요. 손님을 모르던 글이면 아니에요. */
function gone(guest, now) {
  const known = WHO.filter(key => bare(guest[key]));
  return known.length > 0 && !known.some(key => bare(now[key]));
}

// ── 누구의 글인지 ──
// 빈칸과 기호는 몇 개까지만 봐요({0,9} · {0,20}): 시트의 빈 칸 수천 개가 이어진 글에서 화면이 멈추지 않게요.
// 이름표의 낱말은 글자 사이를 띄어 적기도 해요(법 인 등 록 번 호).
// 시트의 두 칸을 한 칸으로 합치면 그 줄의 값이 다 옆 머리글로 밀려요: 탭을 넘어 합치는 것은 칸이 둘뿐인 줄(이름표 ⇥ 값)에서만이에요.

const ID13 = '\\d{6}\\s?-?\\s?\\d{7}(?!\\d)';
/** 생년월일 자리(이나 주민번호)에 적은 열세 자리. 여섯 자리 · 여덟 자리 생일은 아니에요. 앞의 낱말은 누구의 것인지 적은 말일 수 있어요. */
const BIRTH_ID = new RegExp(`((?:(?!생년월일)[^\\s:]){0,12}[^\\S\\n]{0,9})(생년월일(?: ?[/(][^\\d\\n\\t:]{1,12}?)?\\]?[은는]?|주 ?민 ?(?:등 ?록 ?)?번 ?호|주민|주번)([^\\S\\n]{0,9}[:=-]?[^\\S\\n]{0,9})(${ID13})`, 'g');
/**
 * 손님도 대리인도 아닌 사람(예금주 · 납부자 · 보증인)을 적은 뒤인지: 그 줄이거나 바로 아랫줄이에요(은행 · 계좌 줄은 건너뛰어요). [1]은 그 말, [2]는
 * 그 이름이에요. 뒤에 다시 손님 · 대리인을 적었으면 아니에요.
 */
const PAYER = new RegExp('^[^]*((?:예금주|예금자|명의인|추천인|소개인|보증인|수임인|세대주|(?:계좌|통장|카드) ?(?:명의자?|주)|(?:납부|결제) ?고객|(?:입금|송금|납부|납입|대납|결제|지불|보험|방문|위임)[자인])(?:의|는|은|님|분|명| ?(?:성명|성함|이름))?)(?![가-힣])[^가-힣\\n]{0,9}([가-힣]{2,4})?'
  + '(?:(?!이름|성[함명]|고객|손님|가입자|명의자|개통자|대리인|보호자)[^\\n])*(?:\\n[^\\n]*(?:은행|뱅크|금고|계좌)[^\\n]*)?\\n?[^가-힣\\n]*(?:[가나다라마바사아자차카타파하][.)][^가-힣\\n]*)?$');
/** 손님 본인이라는 말(예금주: 동일 · 위와 같음). */
const SELF = /^(?:본인|동일|상동|위와|손님|고객|가입자|명의자)/;
/** 이름일 수 있는 말. 뒤의 '님 · 고객님 · 씨'는 빼요. */
const MAN = /(?<![가-힣])([가-힣]{2,4}?)(?:[^\S\n]?(?:고객님?|손님|님|씨))?(?![가-힣])/g;
/** 사람을 적는 자리가 아닌 이름표: 그 값(하늘 · 홍대 · 유심)은 이름을 닮아도 사람이 아니에요. */
const NOT_MAN = /^(?:색상?|색깔|컬러|칼라|비고|메모|특이사항|참고(?:사항)?|내용|모델명?|기종명?|단말기?|기기명?|통신사?|요금제?|매장명?|지점명?|대리점명?|거래처명?|담당자?|(?:판매|상담|접수|작성|개통)[자사원]|(?:판매|상담|담당|매장)? ?직원|지역|거주지|(?:상담|접수|예약|방문|개통)일시?|배송지?|택배|개통|약정|할부|성별|국적|직업|용량|유심|부가서비스|이메일|구분|유형|종류|방법|상품명?|제품명?|사은품|직장명?|회사명?|학교명?)명?$|주소지?$|소재지$/;
const NO = '(?:등 ?[록기] ?)?번 ?호';
/** '법인(등록)번호'라고 적은 이름표. */
const CORP = `법 ?인 ?${NO}`;
/** 법인번호의 앞자리(등기소의 번호예요). */
const CORP_HEAD = /^(?:1[1-9]|2[0-2])/;
const CORP_ID = `(?=1[1-9]|2[0-2])${ID13}`;
/** 이름표 뒤에 더 붙는 말((필수) · (13자리) · 13자리). */
const MORE = '(?: ?(?:\\([^)\\n]{0,12}\\)|13 ?자리))?';
/** 번호 앞에 적은 법인번호 이름표: '등록번호(법인)'도요. */
const CORP_LABEL = `(?:${CORP}|${NO} ?[([] ?법 ?인 ?[)\\]])${MORE}`;
/** '법인'이라고만 적은 말. 고객 유형일 수 있어서, 번호가 법인번호의 앞자리일 때만 이름표예요. */
const CORP_WORD = `(?<![가-힣]|개인[/·,|])법 ?인${MORE}`;
/** 그 이름표부터 번호 바로 앞까지. gap은 그 사이, end는 번호 뒤에 오는 것이에요. */
const corpTo = (gap, end = '') => `(?:${CORP_LABEL}${gap}(?=${ID13}${end})|${CORP_WORD}${gap}(?=${CORP_ID}${end}))`;
/** 이름표만 적은 줄 아래(빈 줄이 있어도), 두 열로 내려오는 시트의 옆 칸, 같은 칸의 뒤: 사이에 줄표 · 화살표 · 괄호 · '는'이 끼어도 법인번호예요. */
const CORP_AHEAD = new RegExp([
  `^[^\\d가-힣A-Za-z\\n\\t]{0,9}(?:\\d{1,2}[.)] ?)?${corpTo('[^\\d가-힣A-Za-z\\n]{0,20}\\n[^\\d가-힣A-Za-z]{0,20}')}`,
  `^[^\\d가-힣A-Za-z\\n]{0,9}(?:\\d{1,2}[.)] ?)?${corpTo('[^\\d가-힣A-Za-z\\n]{0,20}', '[^\\t\\n]{0,99}[^\\S\\n]{0,20}$')}`,
  corpTo('[은는]?(?: ?no\\.?)?[^\\d가-힣A-Za-z\\n\\t]{0,20}'),
].join('|'), 'gim');
/** 번호를 먼저 적은 것(110111-… (법인번호)). 뒤에 번호가 또 오면 그 번호의 이름표예요. */
const CORP_BEHIND = new RegExp(`(?:(${ID13})[^\\S\\n\\t]{0,3}\\(? ?${CORP}|(${CORP_ID})[^\\S\\n\\t]{0,3}\\(? ?법 ?인) ?\\)?(?=[^\\S\\n]{0,9}(?:[\\n\\t,/|]|$))(?![^\\d가-힣A-Za-z]{0,20}${ID13})`, 'g');
/** 시트의 이름표 칸: 말이 더 붙어 있으면(등록번호(법인) · 법인번호(13자리)) splitCustomer가 몰라요. */
const CORP_CELL = new RegExp(`((?:^|\\t)[^\\d가-힣A-Za-z\\n\\t]{0,9}(?:\\d{1,2}[.)] ?)?)${CORP_LABEL}(?=[^\\d가-힣A-Za-z\\n\\t]{0,9}(?:\\t|$))`, 'gm');
/** 사람일 수 없는 법인번호: 뒷자리가 0 · 9로 시작하면 1800년대에 태어난 사람이에요. */
const CORP_SURE = /(?<![\d-])(?:1[1-9]|2[0-2])\d{4} ?-? ?[09]\d{6}(?![\d-])/g;
/** 주민번호와 법인번호를 같이 적은 이름표(주민번호(법인번호) · 주민번호 또는 법인번호 · 법인/주민번호 · 주민번호(개인/법인)): 어느 쪽인지는 번호를 봐요. */
const orElse = other => `(?: ?[([][^)\\]\\n\\d]{0,12}${other} ?${NO}[^)\\]\\n\\d]{0,9}[)\\]]| ?(?:[/·,|&-]|또는|혹은|이나|or|및) ?${other} ?${NO}| ?\\( ?${other} ?(?:등 ?록 ?)?\\)(?: ?${NO})?)`;
const OR = ' ?(?:[/·,.|&+-]|또는|혹은|이나|or|및) ?';
const DUO = `(?:개 ?인용?${OR}법 ?인용?|법 ?인용?${OR}개 ?인용?)`;
const EITHER = new RegExp([
  `(?:주 ?민|생 ?년 ?월 ?일) ?(?:등 ?록 ?)?(?:번 ?호)?${orElse('법 ?인')}`, `(?<![가-힣])(?:${CORP}|법 ?인(?:등 ?록)?(?=[(/·|]| 또는| 혹은| or))${orElse('주 ?민')}`,
  `(?:(?:주 ?민|생 ?년 ?월 ?일) ?(?:${NO})?|${NO}) ?[([] ?${DUO} ?[)\\]]`, `(?<![가-힣])(?:${DUO}|개 ?인 ?\\( ?법 ?인 ?\\)|법 ?인 ?\\( ?개 ?인 ?\\)) ?(?:주 ?민 ?)?${NO}`,
].join('|'), 'gi');
/** 회사 이름의 이름표인데 splitCustomer가 모르거나 사람 이름으로 읽는 것들. */
const FIRM_NAMES = '단 ?체 ?명|상 ?호 ?명|회 ?사 ?명|기 ?업 ?명';
const FIRM = new RegExp(`(?<![가-힣])(?:${FIRM_NAMES}|(?:법 ?인 ?명|업 ?체 ?명|상 ?호)(?= ?\\( ?(?:${FIRM_NAMES}|명 ?칭|법 ?인 ?명|업 ?체 ?명|상 ?호)))(?: ?\\([가-힣 ]{2,8}\\))?(?![가-힣])`, 'g');
/** 회사의 주소. 대리점 · 매장의 것은 우리 매장일 수 있어서 여기 없어요. */
const FIRM_ADDR = /(?<![가-힣])(?:(?:사 ?업 ?장|본 ?점|본 ?사|직장|회사|가게|점포|공장|사무실) ?(?:소 ?재 ?지|주 ?소 ?지?)|소 ?재 ?지)(?![가-힣])/g;
/** 손님의 것이 아닌 주소: splitCustomer가 매장 주소처럼 그 값까지 못 넣은 글로 남겨요. 사람은 이렇게 안 적어요. */
const NOT_HOME = '지점 주소지';
const OFF_ADDR = new RegExp(`(?:(?<![가-힣])매장 ?)?${FIRM_ADDR.source}`, 'g');
const BLANK_ADDR = new RegExp(`^${OFF_ADDR.source}[\\s:=]*$`);
/** 회사 이름만 적은 줄((주)가상상사 · 가상상사 주식회사). */
const FIRM_LINE = /(?:^|\n)[^\S\n]{0,9}(?:(?:\((?:주|유)\)|주식회사|유한회사)[^\n]{1,30}|[^\n]{1,30}(?:\((?:주|유)\)|주식회사|유한회사))[^\S\n]{0,9}(?=\n|$)/;
/** 회사의 대표번호(대표번호: 02-…). 앞에 다른 말이 있으면(가상대리점 대표번호) 손님 회사의 것인지 몰라요. */
const MAIN_LINE = /([가-힣][^\S\n]{0,3})?(대표 ?(?:전화 ?번호|전화|번호))[^\d가-힣\n]{0,9}(0\d{1,2}\)?[ .-]{0,3}\d{3,4}[ .-]{0,3}\d{4})(?!\d)/g;
/** 대표라는 사람의 전화라고 적은 이름표. 이것이 없으면 '대표번호: 010-…'은 대표의 휴대폰일 수 있어요. */
const BOSS_LINE = /대표(?:(?:자|이사|님)(?:님|의)?[^\S\n]{0,9}(?:전화|번호|연락|휴대|핸드|폰)|[^\S\n]{0,9}(?:연락|휴대|핸드|폰))/;
/** 시트에서 옆 칸이 값인 이름표(관계 ⇥ 모 · 신청인 ⇥ 본인)와 그 값, 머리글 아래에 오는 관계. */
const TIE_LABEL = /^\s{0,9}(?:[가-힣]{1,9} ?)?(?:관계|신청[자인]|명의자|가입자|개통자|예금주|보호자|대리인)\s{0,9}$/;
const TIE_VALUE = /^\s{0,9}(?:모친?|부친?|부모|엄마|아빠|어머[니님]|아버[지님]|친권자|(?:법정 ?)?대리인|보호자|대표(?:자|이사)?|본인)\s{0,9}$/;
const TIE_UNDER = /^\s{0,9}(?:모친?|부친?|부모|엄마|아빠|어머[니님]|아버[지님]|본인)\s{0,9}$/;
/** 학부모는 보호자예요(학부모회는 아니에요). */
const CARER = /(?<![가-힣])학부[모형]님?(?!회|모임|\s?(?:할인|요금|상담|총회))/g;
/** 미성년자나 부모도 적힌 글에서: 학생 · 아이는 손님이에요. 미성년자면 부모 대신 온 할머니 · 할아버지도 보호자예요('학생 할인' · '할머니 댁으로' · '할머니 명의로'는 아니에요). */
const LABELED = '(?=\\s?(?:이름|성함|성명|연락처|전화|휴대폰|핸드폰|번호|주민|생년월일)|\\s{0,9}[:=]|\\s(?!요금|할인|댁|집|(?:명의|전용)의?(?![가-힣])|[가-힣]{1,3}로(?![가-힣])|엄마|아빠|어머|아버|부모|모친|부친|보호자)[가-힣]{2,4}[\\s,/|·-]{0,9}(?:\\d{6}|01\\d|주민|생년월일|연락처|전화|휴대폰|핸드폰))';
const PUPIL = new RegExp(`(?<![가-힣])(?:학생|아이)${LABELED}`, 'g');
const GRAND = new RegExp(`(?<![가-힣])((?:외|친)?할(?:머니|머님|아버지|아버님))${LABELED}`, 'g');
const PARENT = /대리인|보호자|부모|친권|모친|부친|엄마|아빠|어머[니님]|(?<!할)아버[지님]/;
/** 이름 뒤에 적은 관계(이시험 모 010-…). 시트에서는 옆 칸이에요. */
const TIE = /(?<![가-힣])(?!관계|보호자|대리인|친권자)([가-힣]{2,4})([^\S\n]{1,9})(모친?|부친?|엄마|아빠|어머[니님]|아버[지님])(?=[^\S\n]{0,9}(?:[\n,/|:(\d+]|$|연락처|전화|번호|휴대폰|핸드폰|주민))/g;
const REL = '(?:모친?|부친?|엄마|아빠|어머니|아버지)';
/** 칸 앞의 글머리(- · 1. · [1] · o · 가.). */
const BULLET = '[^가-힣A-Za-z\\d\\n]{0,4}(?:(?:\\d{1,2}[.)\\]]|[oO](?=\\s)|[가나다라마바사아자차카타파하][.)])[^\\S\\n]?)?';
const WHOSE = '(?:(?:법정[^\\S\\n]?)?대리인|법대|보호자|친권자|학?부모님?|엄마|아빠|어머[니님]|아버[지님]|할머니|할아버지|모친|부친|대표(?:이사|자|님)?)';
/** 이름표와 두 글자 말(법정대리인 이준 · 보호자 성함 이준(모)). */
const SHORT = `(?:(${WHOSE}(?:명|[^\\S\\n\\t]?(?:성함|성명|이름))?|[모부](?=[^\\S\\n]))(\\(${REL}\\))?|(이름|성함|성명|고객명))`
  + `[^\\S\\n\\t]{1,9}([가-힣]{2})(?:님?[^\\S\\n]?(?:\\([^\\S\\n]?(${REL}|대표)[^\\S\\n]?\\)|(?<![가-힣])(${REL}))|님)?`;
/** 그 사람의 번호 · 관계 · 주소가 이어지는 칸의 맨 앞. */
const NEXT_WORD = '(?:주\\s?민|(?:(?:택배|배송지?|집|자택|현)\\s?)?주소|생년월일|생일|연락처|(?:휴대)?전화|휴대폰|핸드폰|모바일|폰|번호|전번|관계|직책|예금주|계좌|은행|환불|H\\.?P|TEL|[모부](?=[\\s:(])|' + WHOSE + ')';
const NEXT = `(?:${NEXT_WORD}|82[- ]|\\d{6}|\\d{2,4}\\s?[년.]|01\\d[-. ]?\\d{3})`;
/** SHORT만 적은 줄인데 다음 줄(빈 줄 하나 뒤도)이 NEXT인 것. */
const SHORT_NAME = new RegExp(`(?<=^|\\n)(${BULLET})${SHORT}(?=[^\\S\\n]{0,9}\\n(?:[^\\S\\n]{0,9}\\n)?${BULLET}${NEXT})`, 'gi');
/** 그것을 한 줄에 이어 적은 꼴(…, 엄마 이준, 연락처 …). [1]은 앞의 이음, [2]는 글머리예요. */
const INLINE = new RegExp(`(^|[^\\S\\n]{0,3}[,/|·;][^\\S\\n]{0,3}|[^\\S\\n]{1,9})(${BULLET})${SHORT}(?![가-힣])`, 'gi');
const NEXT_AT = new RegExp(`^[^\\S\\n]{0,3}[,/|·;]?[^\\S\\n]{0,3}${BULLET}${NEXT}`, 'i');
/** 한 줄에서 다음 칸이 시작하는 자리. 이름표는 말이 끝나야 해요: 주소 속의 은행동 · 폰마트 · 엄마손빌라를 자르면 안 돼요. */
const NUMBER_WORD = '(?:주\\s?민(?:\\s?등록)?(?:\\s?번호)?|생년월일|생일|연락처|(?:휴대)?전화|휴대폰|핸드폰|모바일|폰|전번|H\\.?P|TEL)(?:\\s?번호)?[은는]?(?![가-힣A-Za-z])';
const NUMBER_LABEL = new RegExp(`${NUMBER_WORD}|번호`, 'gi');
const FIELD_WORD = `(?:${NUMBER_WORD}|(?:(?:(?:택배|배송지?|집|자택|현)\\s?)?주소지?|번호|관계|직책|예금주|(?:환불\\s?)?(?:계좌|통장)\\s?(?:번호|명의자?|주)?|은행|환불|${WHOSE}(?:명|\\s?(?:성함|성명|이름))?)[은는]?(?![가-힣A-Za-z]))`;
const FIELD = new RegExp(`(?:[^\\S\\n]{0,3}[,/|·;][^\\S\\n]{0,3}|\\t[^\\S\\n]{0,3}|[^\\S\\n]{2,9})(?=${BULLET}(?:${FIELD_WORD}|(?:82[- ])?0?1\\d[-. ]?\\d{3}|\\d{6}|\\d{2,4}\\s?[년.]\\s?\\d))|(?<=\\d)[^\\S\\n](?=${BULLET}${NUMBER_WORD})`, 'gi');
/** 휴대폰 번호나 주민번호 바로 뒤의 말: 다음 사람의 이름이나 이름표가 시작하는 자리예요(엄마 이준 010-… 김새봄 …). */
const NEXT_MAN = new RegExp(`(?<=(?<!\\d)(?:01\\d[-. ]?\\d{3,4}[-. ]?\\d{4}|\\d{6}[- ]?[1-8]\\d{6}))(?:[^\\S\\n]{0,3}[,/|·;][^\\S\\n]{0,3}|[^\\S\\n]{1,9})(?=${BULLET}[가-힣A-Za-z])`, 'g');
/** 두 글자 이름의 흔한 성. 나머지 글자로 시작하는 말(상기 · 인솔 · 동거)은 이름이라고 못 믿어요. */
const SURNAME = /^[김이박최정강조윤장임한오서신권황안송전홍유고문양손배백허남심노하곽성차주우구나민진지엄채원천방공현함변염여추도소석설마길연류라]/;
/** 흔한 성으로 시작하지만 이름보다 다른 말일 때가 많은 것(보호자 하단 · 대표 원장). */
const NOT_NAME = new Set('하단 백부 백모 임석 도보 공단 공사 공장 공방 이별 한부 한모 양육 성년 소년 소녀 유아 신생 고등 유치 강사 원장 원감 전무 고문 전임 현임 신임 함자 연세 연령 하숙 전입 전출 전근 전학 유학 이민 이주 이직 노환 노약 고위 성남 안양 안산 고양 하남 구리 남양 오산 안성 이천 여주 양평 연천 김포 마포 성동 성북 노원 도봉 양천 정품 정각 심부 심사 신상 신뢰 신차 신원 우체 주유 주방 주기 주택 주식 조정 조치 조심 조기 조립 조퇴 최선 강조 강력 임대 임차 임신 임산 임원 임금 임직 한문 한자 한주 한집 오피 오더 서식 서약 권리 권장 권고 황급 안건 안부 송달 전세 홍보 고마 문답 양수 양측 손실 배달 백신 허용 허위 유사 유통 유예 남김 심플 노후 노력 하자 하드 하차 성격 성사 차비 주재 구청 우측 민감 지불 지하 지갑 진열 최상 채권 채무 원하 원룸 원격 천천 방학 공무 변호 변심 염려 여동 여분 추첨 도움 도서 소장 석방 설날 연장 연체 연초 연중 연대'.split(' '));
/** 그 자리에 흔히 적는 말 가운데 splitCustomer가 이름으로 보는 것(보호자 동반 · 대리인 상동). */
const NOT_SHORT = new Set('동반 동석 상동 위탁 지참 부재 허락 오심 오실 오기 가실 하실 하심 계심 안됨 안옴 안함 나중 신분 사원 한명 한분 두분 여럿 어른 이혼 양해 부부 양친 양부 양모 편부 편모 계부 계모 조부 조모 조손 형제 남매 장남 장녀 유족 노인 노령 고령 장애 배우 주부 차량 우편 구두 구비 송부 사인 지장 명함 전담 조율 신속 민원 고지 공란 공석 공통 빈칸 표기 노출 소지 유고 고인 공인 신용 임박 이중 이외 유효 고민 나이 원함 소통 반차 금일 인지 국적 용건 하기 엄수 권유 소득 배부 변경 추가 문의 신청 이체 방문 추천 소개 유지 문자 안내 오늘 주문 진행 지원 전용 공동 신한 우리 하나 서류 조회 정보 추후'.split(' '));
/** 손님 것이라고 적은 이름표(고객명: · [가입자] · 명의자 김가상). 대화방에서 붙인 글의 '[시험 손님]'처럼 앞에 다른 말이 있으면 아니에요. */
const OWN = '(?:^|\\n|[^가-힣\\w\\s])\\s{0,9}(?:고객|손님|가입자|명의자|개통자|신청[자인]|계약자|구매자|회원|본인|자녀|미성년자?|상호|법인명|업체명)(?:님|분)?의?\\s?(?:명|성함|성명|이름|정보|인적사항|연락처|전화번호|전화|휴대폰|핸드폰|번호)?\\s{0,9}';
const quote = name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 임시 · 안심번호와 그 이름표. 손님의 전화가 아니에요. */
const SAFE_NO = /[([]?(임시|안심)\s?(?:전화\s?)?번호[^\S\n]{0,9}[:=(]?[^\S\n]{0,9}(0\d{2,3}[-. ]?\d{3,4}[-. ]?\d{4}(?!\d)|\d[\d-]*)[)\]]?/g;

/**
 * 이름표 없이 적은 틀림없는 법인번호(CORP_SURE)에 이름표를 달아요: splitCustomer는 그런 번호를 이름표가 있어야 읽어요. 계좌이거나 다른 이름표가
 * 있으면 그대로 두고, 줄표 없이 붙여 적은 것은 다른 번호일 수 있어서 회사의 글일 때만이에요.
 */
function sureCorp(plain) {
  if (plain.search(CORP_SURE) < 0) return plain;
  const firm = /대표|\((?:주|유)\)|주식회사|유한회사|법인|상호/.test(plain);
  const account = bare(splitCustomer(plain).values.account);
  const NAMED = /(?:주 ?민|등 ?[록기]|법 ?인 ?번|생 ?년 ?월 ?일)[^\d\n]{0,12}(?:13 ?자리[^\d\n]{0,9})?$/;
  const rows = plain.split('\n').map(line => line.split('\t'));
  const named = (i, j) => NAMED.test(rows[i][j - 1] || '') || (rows[i].length > 1 ? rows.slice(0, i).some(row => row.length > 1 && NAMED.test(row[j] || '')) : i > 0 && NAMED.test(rows[i - 1][0]));
  return rows.map((row, i) => row.map((cell, j) => cell.replace(CORP_SURE, (number, at) => {
    const before = cell.slice(0, at);
    return (!firm && !number.includes('-')) || bare(number) === account || NAMED.test(before) || (!/[가-힣A-Za-z\d]/.test(before) && named(i, j)) ? number : `법인번호: ${number}`;
  })).join('\t')).join('\n');
}

/** 그 줄에서 j 뒤의 첫 빈칸이 아닌 칸(없으면 줄의 끝). */
function nextCell(row, j) {
  let k = j + 1;
  while (k < row.length && !row[k].trim()) k += 1;
  return k;
}

/**
 * 시트의 '관계 ⇥ 보호자'가 이름표와 값이면 한 칸으로 합쳐요. 머리글 둘이 나란한 것이면 그대로 둬요(합치면 칸이 밀려요): 아래 칸이 '모'이거나, 칸이
 * 셋이 넘는 줄인데 그 줄까지 번호를 적은 칸이 없을 때예요.
 */
function tieCells(plain) {
  const rows = plain.split('\n').map(line => line.split('\t'));
  let filled = false;
  return rows.map((row, i) => {
    filled = filled || (row.length > 1 && row.some(cell => /\d{4}/.test(cell)));
    if (!filled && row.filter(cell => cell.trim()).length > 2) return row.join('\t');
    const under = rows[i + 1] || [];
    const cells = [];
    for (let j = 0; j < row.length; j += 1) {
      const to = TIE_LABEL.test(row[j]) && !TIE_UNDER.test(under[j] || '') ? nextCell(row, j) : j;
      const tie = to > j && TIE_VALUE.test(row[to] || '');
      cells.push(tie ? `${row[j].trim()}: ${row[to].trim()}` : row[j]);
      if (tie) j = to;
    }
    return cells.join('\t');
  }).join('\n');
}

/**
 * 법인번호가 없는 글에 적은 회사 이름이 손님이 아닌지. job은 그것을 모르는 이름표로, guest는 손님의 상호로 둔 글이에요. 이름이 따로 있으면 다니는
 * 회사고, 어른의 주민번호를 같이 적었으면 개인사업자라 대표가 손님이고, 미성년자의 글이면 부모의 회사예요. 그 회사가 손님으로 적혀 있으면 손님이에요.
 */
function isJob(job, guest, now) {
  const own = splitCustomer(job).values;
  const ids = [own.rrn, own.agent_rrn].filter(Boolean);
  const solo = ids.some(id => grown(id, now.today)) && !ids.some(id => CORP_HEAD.test(id));
  return (own.name !== undefined || solo || now.kind === '미성년자') && !(bare(now.name) && agrees('name', splitCustomer(guest).values, now));
}

/** 손님의 이름을 적는 자리(칸의 맨 앞 · 이름표 뒤)와, 돈을 내는 사람의 이름표 뒤. */
const OWN_AT = /(?:[\n\t,/|]|[^\S\n]{2})[^가-힣A-Za-z\d]{0,4}(?:(?:이름|성함|성명|고객|손님|가입자|명의자|개통자)명?[^가-힣A-Za-z\d\n]{0,4})?$/;
const PAYER_AT = /(?:예금주|예금자|계좌주|통장주|납부자|납입자|입금자|카드주|명의인|양도인|가족)명?[^가-힣A-Za-z\d]{0,6}$/;
/** 손님이 아닌 사람이라는 말과 이름(예금주: 박나무 · 남편 박나무)이거나, 계좌번호 뒤에 적은 이름. [1] · [2]가 그 이름이에요. */
const OTHER = '(?<![가-힣])(?:예금주|예금자|명의인|추천인|소개인|보증인|양도인|세대주|(?:계좌|통장|카드) ?(?:명의자?|주)|(?:입금|송금|납부|납입|대납|결제|지불)[자인]|결합 ?(?:가족|대상)|가족 ?결합|결합자|비상 ?연락처?|실사용자|배우자|와이프|남편|아내)';
const OTHER_MAN = new RegExp(`${OTHER}(?:의|는|은|님|분|명| ?(?:성명|성함|이름))?(?![가-힣])[^가-힣A-Za-z\\d\\n]{0,9}(?!본인|동일|상동|위와|없음|손님|고객|미정|추후|연락|전화|휴대|핸드|번호|주민|생년|생일|성명|성함|이름|계좌|은행|주소|관계|대표|할인|결합)([가-힣]{2,4})(?![가-힣])|\\d{2,6}-\\d{2,6}-\\d{4,8}[^\\S\\n]{1,3}\\(?(?!연락|전화|휴대|핸드|번호|주민|주번|생년|생일|성명|성함|이름|손님|고객|주소)([가-힣]{2,4})(?![가-힣])`, 'g');
/** 손님이라고 적은 말(가입자: · 학생 · 미성년자 이름:). 그 뒤의 이름은 손님이에요. */
const GUEST_AT = /(?:(?<![가-힣]|전 )(?:고객|손님|가입자|명의자|개통자|본인|미성년자?|학생|아이|자녀?|아들|딸)(?:의|는|은|님|분|명| ?(?:성명|성함|이름))?|(?:^|[\n\t,/|]|[^\S\n]{2})[^가-힣A-Za-z\d\n]{0,4}(?:\d{1,2}[.)] ?)?(?:이름|성함|성명)[은는]?)[^가-힣A-Za-z\d\n]{0,9}$/;
/** 주민번호[1] · 휴대폰[2]과, 그 바로 앞의 이름표. */
const MAN_NO = /(?<![\d-])(?:(\d{6}\s?-?\s?\d{7})(?!\d)|(0?1\d[-. ]?\d{3,4}[-. ]?\d{4})(?![\d-]))/g;
const NO_LABEL = /(?:번 ?호|전화|연락처|폰|생년월일|주민|주번|생일|H\.?P|TEL)[은는]?[)\]]?[^\S\n]?[:=]?[^\S\n]{0,3}$/i;
/** 예금주 · 식구와 이름[1], 또는 직원과 이름[2](담당자 박나무). */
const OTHER_ROW = new RegExp(`${OTHER_MAN.source.split('|\\d{2,6}-')[0]}|(?<![가-힣])(?:(?:판매|상담|담당|접수)(?:자|사|원|직원)|직원|매니저)(?![가-힣])[^가-힣A-Za-z\\d\\n]{0,9}(?!연락|전화|휴대|핸드|번호|이름|성함|성명|확인|메모|요청)([가-힣]{2,4})(?![가-힣])`, 'g');
/** 예금주 이름: 박나무. 이름표 '이름'이 손님의 것으로 읽히지 않게 앞의 말만 남겨요. */
const OTHER_NAME = new RegExp(`(${OTHER.replace('양도인|', '')})(?:의|님)?[^\\S\\n]?(?:이름|성함|성명)(?=[은는]?[^가-힣A-Za-z\\d\\n]{0,5}[가-힣])`, 'g');
/** 한 줄에서 다른 사람 뒤에 이어 적은 손님(카드주 박나무 850505-… / 가입자 김가상). [1]이 그 이름이에요. */
const GUEST_NEXT = /(?<![가-힣])(?:고객|손님|가입자|명의자|개통자|본인|신청[자인])(?:의|는|은|님|명| ?(?:성명|성함|이름))?[^가-힣A-Za-z\d\n]{0,6}([가-힣]{2,4})(?![가-힣])/;
/** 이름 자리에 적은 식구라는 말(예금주 남편 010-…): 번호는 그 사람의 것이지만 이름은 아니에요. */
const KIN = /^(?:남편|아내|엄마|아빠|부모|모친|부친|아들|자녀|형제|언니|누나|오빠|동생|장모|장인|지인)$/;
/** 사람을 적은 말인지: '남편 카드 · 가족결합 예정 · 예금주 변경 · 직원 가족'의 뒷말은 사람이 아니에요. */
const manLike = word => KIN.test(word) || (word.length === 2 ? shortName(word) : splitCustomer(`${word}\n010-1234-5678`).values.name === word);
/**
 * 예금주 · 카드주 · 식구를 이름표 없는 번호와 같이 적은 줄(카드주 박나무 850505-… 010-…)과 그 아래에 번호만 적은 줄의 번호를, 다른 사람의 것이라고 아랫줄에 옮겨 적어요.
 * 그것을 빼고도 손님의 이름과 번호가 있을 때만이에요(그 사람이 손님일 수도 있어요).
 */
function otherRows(text, today) {
  const plain = text.replace(OTHER_NAME, '$1'), lines = plain.split('\n'), men = [];
  const numbersIn = part => [...part.matchAll(MAN_NO)].filter(m => !NO_LABEL.test(part.slice(0, m.index))).map(m => ({ id: Boolean(m[1]), no: m[0] }));
  let man = null, guest;
  lines.forEach((line, i) => {
    const found = [...line.matchAll(OTHER_ROW)].find(m => manLike(m[1] || m[2]));
    if (found) {
      const end = found.index + found[0].length, next = line.slice(end).match(GUEST_NEXT);
      // 뒤에 손님을 이어 적었으면 그 앞까지예요. 빗금(두 칸) 뒤에 손님의 번호를 먼저 적었으면(… / 010-… 가입자 김가상 900101-…) 그 빗금까지예요
      const mine = next ? line.slice(end, end + next.index) : line.slice(end), cut = next ? (mine.match(/^(.*)(?:\/|\s{2})/) || ['', ''])[1].length : 0;
      const theirs = next ? numbersIn(line.slice(end + next.index)) : [], own = cut > 0 && theirs.length > 0 && !numbersIn(mine.slice(cut)).some(x => theirs.some(y => y.id === x.id));
      const to = end + (own ? cut : mine.length), after = numbersIn(line.slice(found.index, to)), head = line.slice(0, found.index);
      // 번호를 먼저 적은 줄(850505-… 카드주 박나무 010-…)이면 앞의 번호도 이 사람의 것이에요. 같은 번호가 뒤에 또 있거나 띄어 놓았으면 손님의 것이에요
      const from = /[^\d\s.()-]|\s{2}/.test(head) || numbersIn(head).some(x => after.some(y => y.id === x.id)) ? found.index : 0;
      men.push(man = { name: found[1] || found[2], said: found[0], first: i, kinds: new Set(after.map(x => x.id)), rows: new Map([[i, [from, to]]]) });
      if (next) guest = next[1];
      if (next || found[2]) man = null;
    } else if (man && line.trim()) {
      const cut = line.search(/[^\S\n]*(?:\/|[^\S\n]{2})[^\S\n]*[^\d\s/]/), part = cut < 0 ? line : line.slice(0, cut);
      // 이 사람의 전화(주민번호)를 벌써 적었으면 그 아래의 전화(주민번호)는 손님의 것이에요
      const mine = !/[가-힣A-Za-z]/.test(part) && !numbersIn(part).some(x => man.kinds.has(x.id));
      if (mine) { man.rows.set(i, [0, part.length]); numbersIn(part).forEach(x => man.kinds.add(x.id)); }
      if (part !== line || !mine) man = null;
    }
  });
  const numbers = ({ rows }, i) => numbersIn(lines[i].slice(...rows.get(i)));
  const theirs = new Set(men.flatMap(m => [...m.rows.keys()].flatMap(i => numbers(m, i).map(x => bare(x.no)))));
  if (!theirs.size) return plain;
  // 그대로 읽어도 그 사람의 이름과 번호가 손님 · 대리인의 칸에 안 들어가면 옮겨 적지 않아요: 옮기면 그 아래의 손님 번호가 그 사람의 것으로 읽혀요
  const asIs = splitCustomer(birthIds(plain, today)).values;
  const safe = !men.some(m => (m.name.length === 2 && !KIN.test(m.name)) || [asIs.name, asIs.agent].map(bare).includes(bare(m.name))) && !['rrn', 'phone', 'agent_rrn', 'agent_phone'].some(key => theirs.has(bare(asIs[key])));
  const all = new Map(men.flatMap(m => [...m.rows]));
  const { name = guest, rrn, phone } = splitCustomer(lines.map((line, i) => (all.has(i) ? line.slice(0, all.get(i)[0]) + line.slice(all.get(i)[1]) : line)).join('\n')).values;
  if (name === undefined || (rrn === undefined && phone === undefined)) return plain;
  /** 두 글자 이름은 쌍점이 있어야 알아요(예금주: 박솔). */
  const colon = (was, who) => (who.length === 2 && !KIN.test(who) ? `${was.slice(0, -2).replace(/[^가-힣]+$/, '')}: ${who}` : was);
  const out = lines.map(line => [line]);
  for (const m of men) {
    // 이름만 적은 줄 아래의 번호는, 손님의 같은 번호가 따로 있을 때만 그 사람의 것인 줄 알아요
    if (bare(m.name) === bare(name) || !(numbers(m, m.first).length || [...m.rows.keys()].some(i => numbers(m, i).some(x => (x.id ? rrn : phone) !== undefined)))) continue;
    for (const [i, [from, to]] of m.rows) {
      const his = numbers(m, i);
      if (!his.length && i !== m.first) continue;
      const row = his.reduce((t, x) => t.replace(x.no, ''), lines[i].slice(from, to)).replace(/\([^\S\n]*\)/g, '').replace(/[\s,/|·]+$/, '').replace(m.said, was => (i === m.first ? colon(was, m.name) : was));
      out[i] = [lines[i].slice(0, from).replace(/[\s,/|·]+$/, ''), row, ...his.map(x => `다른사람${x.id ? '주민번호' : '연락처'}: ${x.no}`), lines[i].slice(to).replace(/^[\s,/|·]+/, '').replace(GUEST_NEXT, colon)].filter(t => t.trim());
    }
  }
  const moved = out.flat().join('\n');
  // 그대로 읽어도 되는 글은, 옮겨 적으면 손님의 칸이 더 차고 나머지가 그대로일 때만 옮겨요(카드주 박나무 010-… ⏎ 국민 123456-…)
  if (safe) {
    const is = splitCustomer(birthIds(moved, today)).values, more = Object.keys(is).filter(key => is[key] !== undefined && asIs[key] === undefined);
    if (!more.length || Object.keys(asIs).some(key => asIs[key] !== undefined && is[key] !== asIs[key]) || more.some(key => theirs.has(bare(is[key])) || men.some(m => bare(m.name) === bare(is[key])))) return plain;
  }
  return moved;
}

/** 아랫줄로 떼어 적은 다른 사람의 번호를, 못 넣은 글로 말할 때는 적은 그대로 다시 붙여요(배우자 박나무 010-…). */
function asWritten(rest, plain) {
  const out = [];
  let last = '';
  for (const line of rest) {
    const [, no] = line.match(/^다른사람(?:주민번호|연락처): (.+)$/) || [];
    if (no && last && plain.includes(`${last}\n${line}`)) out[out.length - 1] += ` ${no}`;
    else out.push(line.replace(/^다른사람(?=주민번호|연락처)/, '다른 사람 ').replace(/다른사람(?=주민번호|연락처)/g, ''));
    last = line;
  }
  return out;
}

/** 손님 · 대리인이 아닌 사람의 주민번호 뒤에 다는 표시와, 그 바로 뒤에 이름표로 적은 그 사람의 휴대폰(카드주 박나무 주민번호 … 연락처 010-…). */
const HIS = '\uE0FE';
const TEL_LABEL = '(?:연락처|(?:휴대)?전화(?: ?번호)?|(?:휴대|핸드)?폰(?: ?번호)?|모바일|(?:연락 ?)?번호|H\\.?P|TEL)[은는]?[^\\S\\n]{0,3}[:=-]?[^\\S\\n]{0,3}(?=(?:82[- ]?)?0?1\\d)';
const HIS_TEL = new RegExp(`${HIS}([\\s,/|·-]{0,9}${BULLET})${TEL_LABEL}`, 'gi');
/** 손님이 아닌 사람의 것이라고 적은 휴대폰(예금주 연락처: 010-…). */
const OTHER_TEL = new RegExp(`(${OTHER}(?:의|님|분)?[^\\S\\n]?)(?:(?<!가족 ?결합[^\\S\\n]?)(?:개통|이동|회선) ?(?=번호))?${TEL_LABEL}`, 'gi');
/** 손님이 아닌 사람의 것이라고 적은 주민번호(카드주 주민번호: 850505-…). */
const OTHER_ID = new RegExp(`(${OTHER}(?:의|님|분)?[^\\S\\n]?)(?:주민(?:등록)? ?(?:번호)?|주번)[은는]?[^\\S\\n]{0,3}[:=-]?[^\\S\\n]{0,3}(?=\\d{6}[\\s-]{0,3}\\d{7})`, 'g');
/** 이름표 바로 앞에 부모라고 적은 주민번호(엄마 주민번호 · 보호자의 주민번호). '박나무(엄마) 주민번호'나 예금주 · 카드주와 같은 줄에 적은 것은 아니에요. */
const KIN_ID = new RegExp(`(?:${PARENT.source})(?:의|님)?[^\\S\\n]*$`);
/** 이름 바로 앞이나 뒤에 적은 부모라는 말(엄마 박나무 · 엄마 성함: 박나무 · 엄마 방문 / 박나무 · 박나무(모) 연락처 …). '엄마 통장 박나무'의 엄마는 그 통장의 주인이라 아니에요. */
const KIN_AHEAD = new RegExp(`(?:${PARENT.source}|(?<![가-힣])[모부])(?:님?[^\\S\\n]?(?:이름|성함|성명|정보|(?:동의|방문)[^\\S\\n]*[/,]))?[^가-힣]*$`);
const KIN_AFTER = new RegExp(`^님?[^가-힣]*(?:${PARENT.source}|[모부](?![가-힣]))님?(?:[^가-힣]|연락처|전화|휴대폰|핸드폰|번호)*$`);
/** 손님의 것이라고 적은 이름표(고객 · 본인 주민번호). '기존 가입자 · 양도 명의자'처럼 꾸미는 말이 붙은 것은 다른 사람이에요. */
const OURS = /(?<![가-힣]|(?:결합|기존|양도|이전|전|인터넷|대표|납부|사용자) )(?:고객|손님|가입자|명의자|개통자|본인)(?:의|님)?[^\S\n]*$/;
/** 줄 맨 앞의 손님 이름표(이름: · 고객명 · 가입자). */
const NAMED = /\n[^가-힣A-Za-z\d\n]{0,4}(?:\d{1,2}[.)] ?)?(?:이름|성함|성명|고객|손님|가입자|명의자|개통자)/;
/** 손님이 아닌 사람의 이름 바로 아랫줄에 적은 휴대폰(예금주 박나무 ⏎ 연락처 010-…. 그 줄에 휴대폰이 이미 있으면 아니에요)과, 남의 것이라고 안 적은 휴대폰. */
const UNDER_TEL = new RegExp(`((?:${OTHER_MAN.source})(?![^\\n]*01\\d[-. ]?\\d{3,4}[-. ]?\\d{4})[^가-힣\\n]{0,20}\\n${BULLET})${TEL_LABEL}`, 'g');
const FREE_TEL = /(?<!\d|다른사람연락처: )01\d[-. ]?\d{3,4}[-. ]?\d{4}(?!\d)/g;
/**
 * 생년월일 자리에 적은 주민번호에 누구의 것인지 알게 이름표를 바로 달아요. 사람의 번호일 수 없는 것(법인번호)은 그대로예요. 식구 · 직원 · 예금주의 것은
 * splitCustomer가 손님의 것으로 읽지 않게 쌍점을 붙여 둬요(못 넣은 글로 말해요).
 */
function birthIds(plain, today) {
  let all;
  /** 글에 적힌 사람들(띄어 적은 이름은 붙여요)과, splitCustomer가 제자리에 못 넣은 말들. */
  const known = () => {
    if (!all) {
      const { values, rest } = splitCustomer(plain);
      all = { name: bare(values.name), agent: bare(values.agent), holder: bare(values.holder), ids: [values.rrn, values.agent_rrn].map(bare), lost: new Set([...rest.join('\n').matchAll(MAN)].map(m => m[1])) };
    }
    return all;
  };
  const names = new Map();
  /** 사람의 이름으로 읽는 말인지. 은행 이름 · 직함(김실장) · 유무선은 아니에요. */
  const named = word => {
    if (!names.has(word)) names.set(word, !SELF.test(word) && !TITLE.test(word) && word !== '유무선' && !bankOf(word) && splitCustomer(`${word} 010-0000-0000`).values.name === word);
    return names.get(word);
  };
  /** 글(near)의 맨 뒤에 적은 사람, 없으면 ''. splitCustomer가 제자리에 넣은 말(주소의 읍 · 리)은 사람이 아니에요. */
  const person = near => {
    const { name, agent, holder, lost } = known();
    for (const { 0: whole, 1: word, index } of [...near.matchAll(MAN)].reverse()) {
      if (word === name || word === agent) return word;
      if ((word !== holder && !lost.has(word)) || NOT_MAN.test(word) || /^[^\S\n]{0,3}[:=]/.test(near.slice(index + whole.length))) continue;
      const before = near.slice(near.lastIndexOf('\n', index - 1) + 1, index);
      const heads = (before.match(/[가-힣]+(?=[^\S\n]?[:=])/g) || []).slice(-1).concat(/[:=]/.test(before) ? [] : before.match(/[가-힣]+/g) || []);
      if (/^신청[자인]/.test(heads[0] || '')) return ''; // 신청인은 손님일 때도 부모일 때도 있어요
      // 'S26 256 하늘'은 색이에요
      if (heads.some((head, i) => NOT_MAN.test(head) && (i === 0 || i === heads.length - 1 || /주소|소재/.test(head))) || COLOR_AT.test(before)) continue;
      if (named(word)) return word;
    }
    return '';
  };
  /** 손님의 이름으로도 적은 사람인지(이름 최윤 … 예금주 최윤). 긴 줄의 두 글자 이름은 splitCustomer가 몰라요. */
  const guest = name => !known().name && [...plain.matchAll(new RegExp(`(?<![가-힣])${name}님?(?![가-힣])`, 'g'))].some(m => {
    const before = `\n${plain.slice(0, m.index)}`.slice(-16);
    return OWN_AT.test(before) && !PAYER_AT.test(before);
  });
  /** 글에 휴대폰이 둘 넘게 있는지. 하나뿐이면 이름 없는 '예금주 생년월일'의 아랫줄에 적은 연락처는 손님의 것이에요. */
  const tels = new Set([...plain.matchAll(/(?<!\d)01\d[-. ]?\d{3,4}[-. ]?\d{4}(?!\d)/g)].map(m => bare(m[0]))).size;
  const first = new Map();
  for (const m of plain.matchAll(/\d{6}[\s-]{0,3}\d{7}/g)) if (!first.has(bare(m[0]))) first.set(bare(m[0]), m.index);
  const turn = agents => plain.replace(BIRTH_ID, (was, who, label, gap, id, at) => {
    if ((!young(id, today) && !grown(id, today)) || /다른사람$/.test(who)) return was;
    const ahead = plain.slice(Math.max(0, at - 200), at), near = `${ahead}${who}`;
    // 그 사람의 주민번호를 벌써 적었으면 이 번호는 그 사람의 것이 아니에요(보증인: 박나무 ⏎ 주민번호: … ⏎ 주민번호: … ⏎ 고객명: 김가상)
    const had = word => /\d{6}[\s-]{0,3}\d{7}/.test(near.slice(near.lastIndexOf(word))), kin = KIN_ID.test(who) && !new RegExp(OTHER).test(plain.slice(plain.lastIndexOf('\n', at) + 1, at) + who), found = (!kin && near.match(PAYER)) || [], [, payer, said] = found[1] && had(found[1]) ? [] : found;
    const birth = label[0] === '생', his = Boolean(payer) && who.includes(payer);
    const to = `주민번호${gap.replace(/[=-]/, ':')}${id}`;
    // splitCustomer는 'ㅇ생년월일 · 생년월일(성별)'을 이름표로 몰라서 번호만 손님의 칸에 넣어요
    const left = gap.includes(':') && label === '생년월일' && !/[^\s가-힣]$/.test(who) ? was : `${birth ? `${who.replace(/(?<=[^\s가-힣])$/, ' ')}생년월일` : his ? who.trimEnd() + label : `${who}다른사람주민번호`}: ${id}${gap.replace(/[^\t]/g, '')}`;
    // 그 뒤의 휴대폰도 그 사람의 것이에요. 줄을 바꿔 적었는데 글에 번호가 한 벌뿐이면(이름 ⏎ 추천인 ⏎ 생년월일 ⏎ 연락처) 손님의 것이에요
    // 한 줄에 칸마다 나눠 적은 글(가입자: 김가상 / 추천인: 박나무 / 주민번호: … / 전화: …)도 같아요
    const cells = Boolean(payer && known().name) && /[,/|\t]|\s{2}/.test(near.slice(near.lastIndexOf(payer) + payer.length)) && plain.slice(plain.lastIndexOf('\n', at) + 1, at).includes(known().name);
    const line = !cells && !/^[^\S\n]*\n/.test(plain.slice(at + was.length)), his_ = line || tels > 1 || first.size > 1 ? left + HIS : left;
    if (payer && /^방문/.test(payer) && !known().name) return was; // 다른 이름이 없으면 손님이에요
    if (payer) {
      // 적힌 이름이 없으면: 본인이라는 말이거나, 위에 적은 예금주예요. 부모도 적힌 글의 '동일'은 누구인지 몰라요
      const name = person(near.slice(near.lastIndexOf(payer) + payer.length)) || (SELF.test(said) ? (known().agent && !said.startsWith('본인') ? '?' : '본인') : '') || (/예금|계좌|통장|입금/.test(payer) && known().holder) || '';
      // 이름 없는 이름표를 달면 splitCustomer가 앞에 적은 사람(부모면 부모)의 것으로 읽어요. '대리인'을 달면 위에 적은 부모의 전화가 빠져요
      const agent = name && name === known().agent, own = who.replace(payer, ''), mine = name === '본인' || (name && (name === known().name || guest(name)));
      // 주민번호라고 적은 것은 '예금주 주민번호'처럼 바로 붙여 적었거나 그 이름을 알 때만 봐요
      if (!birth && !his) return agent || mine || !name || name === '?' ? was : his_;
      if (first.get(bare(id)) < at) return (/[가-힣]/.test(own) ? own : '') + gap.replace(/[^\t]/g, ''); // 위에 이미 적은 번호예요
      if (!agent && !mine) return !birth && !name ? was : name || tels > 1 || line ? his_ : left;
      return agent && !agents ? left : own + to;
    }
    // 바로 앞에 적은 사람이 손님도 대리인도 아니면(양도인 · 결합가족 · 계좌 줄의 예금주) 그 사람의 것이에요
    const last = known().name ? person(near) : '', other = last && !kin && last !== known().name && last !== known().agent && !had(last);
    // 손님이 아닌 사람이라고 적은 이름(결합가족: 박나무)이면 그 뒤의 전화도 그 사람의 것이에요. 모르는 말 뒤의 이름이면 번호만 안 넣어요
    // 그 뒤에 손님의 이름표(이름: NGUYEN VAN …)나 그 사람의 주민번호가 이미 있으면 이 번호는 그 사람의 것이 아니에요
    const since = near.slice(near.lastIndexOf(last)), his2 = other && !NAMED.test(since) && [...near.matchAll(OTHER_MAN)].some(m => (m[1] || m[2]) === last);
    // 같은 줄에 다른 사람의 이름을 적었으면(결합가족: 박나무 주민 …, 김새봄 주민 … · 계좌 뒤의 박나무 주민번호 …) 글에 번호가 하나뿐이어도 그 사람의 것이에요
    // '고객 주민번호 · 본인 주민번호'라고 적었거나 손님의 이름(띄어 적은 LI WEI도)이 같은 줄에 있으면 손님의 것이고, 미성년자가 있는 글에서 부모라고 적은 이름은 그 부모가 예금주여도 대리인이에요
    const row = `${plain.slice(plain.lastIndexOf('\n', at) + 1, at)}${who}`, ours = OURS.test(row) || bare(row).includes(known().name), cut = row.lastIndexOf(last);
    const parents = [...first.keys()].some(one => young(one, today)) && (KIN_AHEAD.test(row.slice(0, cut)) || KIN_AFTER.test(row.slice(cut + last.length)));
    if (!birth) return (his2 && first.size > 1) || (other && !ours && row.includes(last) && ((last === known().holder && !parents) || new RegExp(OTHER).test(row))) ? his_ : was;
    // 신청자 · 부모를 먼저 적은 글의 가입자 · 학생은 손님이에요(이름: 박나무 … 학생: 김새봄 / 생년월일: …)
    if (his2 || (other && !GUEST_AT.test(near.slice(0, near.lastIndexOf(last))))) return his2 ? his_ : left;
    const { values, rest } = splitCustomer(`${who}주민번호: ${id}`);
    // '피보험자 생년월일'처럼 모르는 말이 붙은 것은 누구의 것인지 몰라요
    const word = who.trim().replace(/의$/, '');
    if (rest.length > 0 && /[가-힣]$/.test(word) && !/필수|선택|정보|학생|아이|(?:완납|결제|개통|이동|구매|지원|완료|개월)$/.test(word) && !PARENT.test(word) && word !== known().name
      && (/[자인주]$/.test(word) || /(?:^|[\n\t,/|])[^가-힣A-Za-z\d]{0,9}(?:\d{1,2}[.)] ?)?$/.test(ahead))) return left;
    if (values.rrn || values.agent) return who + to; // '이가온(모) 생년월일'은 이름 뒤에 적은 그 사람의 것이에요
    if (values.agent_rrn) return agents ? who + to : was;
    return left;
  });
  // 부모의 것에 이름표를 달면 그 아래에 적은 부모의 전화나 두 번 적은 부모의 번호가 손님의 칸에 들어가기도 해요. 그런 글은 그대로 둬요
  const self = new RegExp(`${OTHER}[^가-힣\\n]{0,9}(?:본인|동일|상동|위와|손님|고객)`).test(plain) || [...plain.matchAll(OTHER_MAN)].some(m => (m[1] || m[2]) === known().name);
  // 예금주가 손님 본인이면 '예금주 연락처'는 손님의 것이에요. 예금주 아랫줄의 연락처는 손님의 것일 수 있는 휴대폰이 따로 있을 때만 예금주의 것으로 봐요
  const mark = t => {
    // 손님이 예금주 본인이어도 비상연락처 · 결합가족의 번호는 손님의 전화가 아니에요. 휴대폰이 하나뿐이면 손님의 것이에요(가족결합 연락처 010-… 김가상 주민번호 …)
    const out = (self ? t.replace(OTHER_TEL, (was, who) => (tels > 1 && /^(?:비상|결합|가족|추천|소개|배우자|와이프|남편|아내)/.test(who) ? `${who}다른사람연락처: ` : was)) : t.replace(OTHER_TEL, '$1다른사람연락처: ').replace(OTHER_ID, '$1다른사람주민번호: ')).replace(HIS_TEL, '$1다른사람연락처: ').split(HIS).join('');
    return self || new Set((out.match(FREE_TEL) || []).map(bare)).size < 2 ? out : out.replace(UNDER_TEL, (was, head, one, two) => (manLike(one || two) ? `${head}다른사람연락처: ` : was));
  };
  const [mine, both] = [mark(turn(false)), mark(turn(true))];
  const [was, is] = [mine, both].map(t => (mine === both ? {} : splitCustomer(t).values));
  return ['phone', 'agent_phone', 'rrn'].every(key => was[key] === is[key]) ? both : mine;
}

const SIDE_AGENT = '(?:법정 ?)?대리인|보호자|학부모|친권자|부모님?|엄마|아빠|모친|부친|어머[니님]|아버[지님]|대표(?:이사|자|님)?';
const SIDE_KID = '고객|손님|가입자|명의자|개통자|신청[자인]|본인|미성년자|자녀|아이|학생';
const SIDE_WORD = '이름|성함|성명|고객명?|상호명?|(?:법인|업체|회사)명?(?=[\\s:])|(?:법인|사업자) ?(?:등록)? ?번호|주 ?민 ?(?:등 ?록 ?)?번 ?호|생년월일|생일|연락처|(?:휴대)?전화(?: ?번호)?|(?:휴대|핸드)?폰(?: ?번호)?|HP|주소|관계|직책|이메일';
/** 나란한 양식의 이름표: [1] 대리인이라는 말, [2] 무엇인지(없으면 이름이에요). 줄의 맨 앞이거나 탭 · 빈칸 둘 · 빗금 뒤이고, 쌍점이 있으면 빈칸 하나 뒤도 돼요. */
const SIDE_LABEL = new RegExp(`(?<=^|\\t[^\\S\\n]{0,3}|[^\\S\\n]{2}|[/|][^\\S\\n]{0,3}|[^\\S\\n](?=[가-힣A-Za-z ]{2,14}:))[^가-힣A-Za-z\\d\\s]{0,3}(?=[가-힣H])(?:(${SIDE_AGENT}|[모부](?=[\\s:(명]))|(?:${SIDE_KID}))?(?:님|명)?(?:[^\\S\\n]?\\([가-힣 ]{1,6}\\))?의?[^\\S\\n]?(${SIDE_WORD})?(?: ?정보)?(?=[\\s:]|$)`, 'gi');
const SIDE_HEAD = new RegExp(`(${SIDE_KID}|법인|회사)|${SIDE_AGENT}`, 'g');

/** 한 줄에 이름표와 값이 두 벌이면 그 둘({agent: 대리인이라고 적혔는지, field: 무엇인지, firm: 회사 이름인지, value: 값, label: 이름표, rest: 그 뒤}), 아니면 null이에요. */
function sides(line) {
  const end = m => m.index + m[0].length;
  const found = [...line.matchAll(SIDE_LABEL)].filter((m, i, all) => /[가-힣H]/i.test(m[0])
    && !(i && !m[2] && /관계|직책/.test(all[i - 1][2] || '') && !line.slice(end(all[i - 1]), m.index).trim())); // '관계 ⇥ 엄마'의 엄마는 값이에요
  if (found.length !== 2 || line.slice(0, found[0].index).trim()) return null;
  return found.map((m, i) => {
    const text = line.slice(m.index, i ? line.length : found[1].index).replace(/[/|]?\s{0,9}$/, '').trim();
    const value = text.slice(m[0].length).replace(/^[\s:]{1,9}/, '');
    const firm = /^(?:상호|법인|업체|회사)명?$/.test(m[2] || '');
    const field = !m[2] || firm || /이름|성[함명]|고객/.test(m[2]) ? 'name' : /연락처|전화|폰|HP/i.test(m[2]) ? 'phone' : /주 ?민|생년|생일/.test(m[2]) ? 'rrn' : '';
    // 이름표가 '아이 · 학생 · 회사'뿐이면 splitCustomer가 이름인 줄 몰라요
    const label = m[1] || (m[2] && !/^(?:법인|업체|회사)$/.test(m[2])) ? m[0] : firm ? '상호' : '이름';
    return { agent: Boolean(m[1]), field, firm, value, label, rest: text.slice(m[0].length) };
  });
}

/** 한 줄의 두 값이 두 사람의 것인지: 이름이 다르거나, 태어난 날이 다르거나, 휴대폰이 둘일 때예요. 집 전화 · 생년월일 · 상호는 한 사람의 것을 더 적은 것이에요. */
function twoMen([a, b]) {
  if (!a.value || !b.value) return false;
  if (a.field === 'name') return !a.firm && !b.firm && bare(a.value) !== bare(b.value);
  if (a.field === 'phone') return [a, b].every(({ value }) => /^\D*(?:82\D?)?0?1\d/.test(value)) && bare(a.value) !== bare(b.value);
  const [x, y] = [a, b].map(({ value }) => value.replace(/(?<!\d)\d(?!\d)/g, '0$&').replace(/\D/g, '').replace(/^(?:19|20)(?=\d{6}$)/, '').slice(0, 6));
  return x !== y;
}

/**
 * 왼쪽은 손님, 오른쪽은 대리인인 양식(이름 ⇥ 김새봄 ⇥ 법정대리인 ⇥ 이가온)을 한 사람씩 차례로 적은 글로 바꿔요. 그대로 읽으면 두 사람의 전화와
 * 주민번호가 바뀌어 들어가요. 두 사람의 번호가 나란한데 어느 쪽이 대리인인지 모르면 null이에요(넣지 않고 말해요).
 */
function sideBySide(plain, today) {
  const lines = plain.split('\n'), rows = lines.map(sides), hit = rows.filter(Boolean);
  // 두 쪽에 같은 것이 적힌 줄(이름 ⇥ 법정대리인 · 연락처 ⇥ 연락처)이 둘은 있어야 나란한 양식이에요. '이름 / 연락처'처럼 한 사람의 것을 이어 적은 줄은 달라요
  const same = hit.filter(([a, b]) => a.field && a.field === b.field);
  if (same.length < 2 || same.every(([a]) => a.field === 'name') || [0, 1].every(i => hit.some(row => row[i].agent))) return plain;
  const [first, last] = [rows.findIndex(Boolean), rows.length - 1 - [...rows].reverse().findIndex(Boolean)];
  // 바로 윗줄의 머리글(가입자 정보 ⇥ 법정대리인 정보). 다른 말이 남으면 머리글이 아니라 두 사람의 이름이에요
  let up = first - 1;
  while (up >= 0 && !lines[up].trim()) up -= 1;
  const above = lines[up] || '', heads = [...above.matchAll(SIDE_HEAD)].map(m => !m[1]);
  const headed = heads.length === 2 && heads[0] !== heads[1] && !/[가-힣A-Za-z\d]/.test(above.replace(SIDE_HEAD, ' ').replace(/정보|인적 ?사항|사항|구분|님|\d[.)]/g, ' '));
  const old = same.filter(([a]) => a.field === 'rrn').map(row => row.map(({ value }) => (young(value, today) ? 'kid' : grown(value, today) ? 'big' : '')).join(' '));
  const agent = [0, 1].find(i => hit.some(row => row[i].agent) || (headed && heads[i]) || old.includes(i ? 'kid big' : 'big kid'));
  if (agent === undefined && (!same.some(twoMen) || same.some(([a, b]) => a.field === 'name' && a.value && a.value === b.value))) return plain;
  // 이름 줄을 못 알아봤으면(가입하실분 ⇥ 김새봄 ⇥ …) 누가 누구인지 몰라요
  const lost = !headed && above.split(/\t|\s{2,}|[/|]/).filter(cell => cell.trim()).length > 1 && !same.some(([a]) => a.field === 'name');
  if (agent === undefined || lost) return null;
  const put = ({ value, label, rest }) => value && label + rest;
  const mine = lines.slice(first, last + 1).map((line, i) => (rows[first + i] ? put(rows[first + i][1 - agent]) : line));
  // 대리인의 이름을 '이름'이라고만 적었으면 손님의 이름으로 읽혀요
  const role = headed ? above.match(SIDE_HEAD)[agent] : '법정대리인';
  const his = hit.map(row => row[agent]).sort((a, b) => (b.field === 'name') - (a.field === 'name') || b.agent - a.agent).map(cell => put(cell.field === 'name' && !cell.agent ? { ...cell, label: role } : cell)).filter(Boolean);
  return [...lines.slice(0, headed ? up : first), ...mine.filter(Boolean), ...his, ...lines.slice(last + 1)].join('\n');
}

/** 믿을 만한 두 글자 이름인지(이준). 상기 · 하단 · 동반처럼 다른 말일 때가 많으면 아니에요. */
export const shortName = name => SURNAME.test(name) && !NOT_NAME.has(name) && !NOT_SHORT.has(name);
/** 이름표나 숫자로 시작하는, 바로 윗줄 사람의 전화 · 주민번호 줄. [1]은 글머리예요. */
const HIS_LINE = /^([^가-힣A-Za-z\d]{0,4}(?:(?:\d{1,2}[.)\]](?!\d)|o(?=\s)|[가나다라마바사아자차카타파하][.)])[^\S\n]?)?)(?=연락처|(?:휴대)?전화|휴대폰|핸드폰|모바일|폰|번호|H\.?P|TEL|(01\d)|주\s?민|생년월일|(\d{6}))/i;

/** splitCustomer가 이름으로 읽는 두 글자 말인지. */
const readsName = name => !NOT_SHORT.has(name) && splitCustomer(`${name} 010-0000-0000`).values.name === name;

/** 두 글자 이름에 쌍점을 달아요. said는 이름표에 붙은 관계(보호자(모)), tie는 이름 뒤의 관계예요. */
const colon = (head, label, name, said, tie) => {
  const rel = (said || '').slice(1, -1) || tie;
  return `${head}${label}: ${name}${rel ? `(${rel})` : ''}`;
};

/**
 * 두 글자 이름이 든 줄을 칸마다 나눠요(엄마 이준, 연락처 010-…). splitCustomer도 shortNames도 줄마다 적은 이름만 알아봐요. 머리줄 아래의 시트 줄은
 * 나누면 칸이 밀려서, 그 칸에 쌍점만 달아요.
 */
function inLines(plain) {
  const lines = plain.split('\n');
  let sheet = false;
  return lines.map((line, i) => {
    const under = lines[i + 1] && !lines[i + 1].trim() ? lines[i + 2] : lines[i + 1];
    const cells = line.split('\t').filter(cell => cell.trim());
    if (line.trim()) sheet = cells.length > 1 && (sheet || (cells.length > 2 && !/\d{4}/.test(line)));
    const cut = line.replace(INLINE, (all, sep, head, who, said, mine, name, tie, tie2, at) => {
      const [left, rest] = [line.slice(0, at).trimEnd(), line.slice(at + all.length)];
      if (!(left || rest) || !NEXT_AT.test(rest || under || '') || !readsName(name)) return all;
      // 빈칸만 두고 이었으면 앞이 값일 때만이에요: '예금주 이름 이준'은 손님의 이름이 아니에요
      if (left && !/[,/|·;\t]|\s\s/.test(sep) && !/[\d)]$/.test(left) && !(who && /[가-힣]$/.test(left) && !/[주자인의분님명함]$/.test(left))) return all;
      // 번호를 먼저 적고 이름으로 끝난 줄(010-… 엄마 이준)은 나누면 그 번호가 손님의 것이 돼요
      const last = (!rest || /^[모부]$/.test(who || '')) && /\d/.test(left) && !/[가-힣]/.test(left.replace(NUMBER_LABEL, ''));
      if (sheet || last) return mine || shortName(name) ? sep + colon(head, who || mine, name, said, tie || tie2) : all;
      return `${left ? '\n' : sep}${all.slice(sep.length)}\n`;
    });
    // 이름표 없는 두 글자 이름(정온, 200101-…)은 번호와 한 줄에 있어야 읽어요
    const next = (gap, at, all) => (/\d/.test(all[at + gap.length]) && /(?:^|[\n\t,/|·;]|\s\s)[^가-힣A-Za-z\d\n]{0,4}(?:[가-힣]{2,4}[^\S\n])?[가-힣]{2}$/.test(all.slice(Math.max(0, at - 20), at)) ? ' ' : '\n');
    return !cut.includes('\n') ? cut : cut.replace(NEXT_MAN, '\n').replace(FIELD, next).replace(/\n[\s,/|·;]{1,9}/g, '\n');
  }).join('\n');
}

/**
 * 쌍점 없이 적은 두 글자 이름(법정대리인 이준)에 쌍점을 달아요: splitCustomer는 그런 이름을 못 읽어서, 부모 · 대표의 전화가 손님의 전화가 돼요. 이름이라고
 * 못 믿는 말(보호자 하단)이면 이름은 그대로 두고, 바로 아랫줄들의 번호만 대리인의 것이라고 적어요.
 */
function shortNames(plain) {
  const doubt = '\uE000';
  const lines = plain.replace(/(?<![가-힣])전번(?=[^가-힣\d\n]{0,5}\d)/g, '전화').replace(SHORT_NAME, (all, head, who, said, mine, name, tie, tie2) => {
    if (!readsName(name)) return all;
    if (!mine && !shortName(name)) return all + doubt;
    return colon(head, who || mine, name, said, tie || tie2);
  }).split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].endsWith(doubt)) continue;
    lines[i] = lines[i].slice(0, -1);
    for (let k = i + 1; k < lines.length && (!lines[k].trim() || HIS_LINE.test(lines[k])); k += 1) lines[k] = lines[k].replace(HIS_LINE, (head, _, tel, id) => `${head}대리인 ${tel ? '연락처: ' : id ? '주민번호: ' : ''}`);
  }
  return lines.join('\n');
}

/** 자동이체 명의자 · 카드 명의자. splitCustomer는 '명의자'만 보고 손님인 줄 알아요. */
const PAY_OWNER = /(?<![가-힣])(?:자동이체|계좌|통장)[^\S\n]?명의자?(?![가-힣])/g, CARD_OWNER = /(?<![가-힣])카드(?:납부)?[^\S\n]?명의자?(?![가-힣])/g;
/** splitCustomer가 헷갈리는 글을 뜻이 같은 뚜렷한 꼴로 바꿔요. */
function ready(text, at, now) {
  let plain = birthIds(otherRows(shortNames(inLines(joinIds(text.replace(CARER, '보호자').replace(PAY_OWNER, '예금주').replace(CARD_OWNER, '카드주'), Number(now.today.slice(0, 4))))), now.today), now.today).replace(EITHER, '등록번호').replace(CORP_AHEAD, '법인번호: ').replace(CORP_BEHIND, '법인번호: $1$2').replace(CORP_CELL, '$1법인번호');
  plain = tieCells(plain).replace(/[^\S\n]{0,9},?[^\S\n]{0,9}(?=010\s?끝\s?(?:번호|자리))/g, '\n')
    .replace(/((?:법정\s?)?대리인|보호자|친권자)[^\S\n]{0,9}\(?(모친?|부친?|엄마|아빠|어머[니님]|아버[지님])\)?(?=[^\S\n]{0,9}:?[^\S\n]{0,9}\d)/g, '관계: $2\n$1');
  plain = sureCorp(plain);
  const firm = now.kind === '법인' || corpNumbers(plain).length > 0;
  // 집 주소가 따로 있으면 회사의 주소는 손님의 주소가 아니에요
  if (plain.search(FIRM_ADDR) >= 0) {
    const off = plain.replace(OFF_ADDR, NOT_HOME);
    plain = !firm && splitCustomer(off).values.addr !== undefined ? off : plain.replace(FIRM_ADDR, '주소');
  }
  if (plain.search(FIRM) >= 0) {
    const [guest, job] = [plain.replace(FIRM, '상호'), plain.replace(FIRM, word => (/^회 ?사 ?명$/.test(word) ? word : '회사 이름'))];
    plain = !firm && isJob(job, guest, now) ? job : guest;
  }
  // 부모와 같이 적은 아이 · 학생은 구분을 바꾸기 전에도 손님이에요. 어른 손님이 따로 적혀 있으면 그 사람의 식구예요
  const pupil = plain.replace(PUPIL, '자녀');
  if (now.kind === '미성년자') plain = pupil;
  else if (now.kind === '개인' && pupil !== plain && (PARENT.test(plain) || /(?:^|[\n\t,/|]|\s{2})\s?[모부]\s?[:\s]\s?[가-힣]{2,4}(?![가-힣])/.test(plain))) {
    const { name, rrn = '' } = splitCustomer(plain).values;
    if (name === undefined && !grown(rrn, now.today)) plain = pupil;
  }
  if (now.kind === '미성년자') {
    const grand = !PARENT.test(plain) && plain.match(GRAND);
    if (grand) plain = `${plain.replace(GRAND, '보호자')}\n관계: ${grand[0]}`;
  }
  // 신청한 사람을 먼저 적었어도 개통할 사람이 손님이에요
  const asker = plain.search(/신청[자인]/);
  const opener = plain.search(/(?:개통자|명의자|가입자)(?:님|\s?(?:성함|성명|이름|명))?\s{0,9}[:=]?\s{0,9}(?!본인|동일|상동)[가-힣]{2,4}(?![가-힣])/);
  if (asker >= 0 && /[가-힣]{2}|\d{3}/.test(plain.slice(asker + 3, Math.max(opener, 0)))) plain = `${plain.slice(opener)}\n${plain.slice(0, opener)}`;
  // 대리인 칸에 붙인 '이시험 모'는 어머니 이시험이에요. 적힌 손님의 이름이면 그 손님의 어머니고요. 두 칸을 합쳐도 사이의 탭은 남겨요: 칸이 줄면 뒤의 전화가 옆 머리글로 밀려요
  return at.startsWith('agent') ? plain.replace(TIE, (all, name, gap, rel) => (flat('name', name) === flat('name', now.name) ? all : `${name}(${rel})${gap.replace(/[^\t]/g, '')}`)) : plain;
}

const cellOf = label => new RegExp(`^[^\\d가-힣A-Za-z]{0,9}(?:\\d{1,2}[.)] ?)?${label}[^\\d가-힣A-Za-z]{0,9}$`);
const [LABEL_CELL, WORD_CELL, ID_CELL] = [cellOf(CORP_LABEL), cellOf(CORP_WORD), new RegExp(`^\\s{0,9}(${ID13})`)];

/** 글에서 법인번호라고 적은 번호들(적힌 그대로): ready가 고친 꼴이거나, 시트에서 이름표가 위나 왼쪽 칸에 있어요. 구분 칸이 '법인'인 줄의 번호도요. */
function corpNumbers(plain) {
  const rows = plain.split('\n').map(line => line.split('\t'));
  const cells = rows.flatMap((row, i) => row.map((cell, j) => {
    const [, number] = cell.match(ID_CELL) || [];
    const near = number ? [(i && rows[i - 1][j]) || '', row.slice(0, j).filter(v => v.trim()).pop() || ''] : [];
    return near.some(v => LABEL_CELL.test(v)) || (number && CORP_HEAD.test(number) && [near[0], ...row].some(v => WORD_CELL.test(v))) ? number : '';
  }));
  return [...new Set([...[...plain.matchAll(new RegExp(`법인번호: (${ID13})`, 'g'))].map(m => m[1]), ...cells.filter(Boolean)])];
}

/**
 * 회사의 글에 이름표가 없으면 달아요: 법인번호(11 ~ 22로 시작해요) 하나와 사람의 주민번호 하나가 같이 있으면 그 사람이 대표예요. 누구의 것인지 적혀
 * 있거나 그 사람의 이름을 모르면 그대로 둬요.
 */
function bossTold(plain) {
  const named = corpNumbers(plain).map(bare);
  const ids = [...plain.matchAll(new RegExp(`(?<!\\d)${ID13}`, 'g'))];
  const corp = ids.filter(m => named.includes(bare(m[0])) || (CORP_HEAD.test(m[0]) && !/주민[^\d\n]{0,10}$/.test(plain.slice(0, m.index))));
  const [man] = ids.filter(m => !corp.includes(m));
  if (ids.length !== 2 || corp.length !== 1 || !rrnOk(man[0]) || /대표(?!\s?(?:번호|전화))|대리인|보호자/.test(plain)) return plain;
  const at = corp[0].index;
  const end = at + corp[0][0].length;
  const part = man.index > at ? plain.slice(end) : plain.slice(0, at);
  const { name } = splitCustomer(part).values;
  const label = name && !new RegExp(`${OWN}[:=\\])】>\\t]?\\s{0,9}${quote(name)}`).test(part);
  const told = label ? part.replace(new RegExp(`(?:(?:이름|성함|성명)[^\\S\\n]{0,9}[:=]?[^\\S\\n]{0,9})?${quote(name)}`), '대표 $&') : part;
  if (told === part) return plain;
  const number = `${named.length ? '' : '법인번호 '}${corp[0][0]}`;
  return man.index > at ? plain.slice(0, at) + number + told : told + number + plain.slice(end);
}

/**
 * 손님 글을 읽고 구분과 붙인 칸(at)을 보고 누구의 것인지 정해요 → {values: 칸마다의 값, lost: 못 넣는 글들, missing: 지금 구분에 없는 칸들,
 * note: 왜 그 칸인지, boss: 회사의 대표를 적은 글인지, rel: 글에 없어도 아는 관계, sign: 글로 보면 맞는 구분(뚜렷할 때만), twin: 두 사람의 번호가
 * 나란한데 누가 손님인지 모르는 글인지}. 잘못 넣으면 남의 번호로 개통하게 돼서, 모르는 것은 lost로 가요.
 */
function readCustomer(text, at, now) {
  const { kind, today } = now;
  const lost = [];
  const missing = new Set();
  let note = '';
  const laid = sideBySide(tidy(text), today);
  if (laid === null) return { values: {}, lost, rest: [], missing, note, boss: false, rel: '', sign: '', twin: true };
  // 한 줄 가운데 있으면 뒤의 글까지 그 이름표의 값으로 읽혀요. 시트의 칸 수는 그대로 둬요
  let plain = ready(laid, at, now).replace(SAFE_NO, (all, word, number) => {
    lost.push(`${word}번호: ${number}`);
    return all.replace(/[^\t]/g, '') || ' ';
  });
  const mains = [];
  const direct = BOSS_LINE.test(plain);
  plain = plain.replace(MAIN_LINE, (all, before, label, tel) => {
    if (/^01/.test(tel) && !direct) return all;
    mains.push({ label, tel, ours: !before });
    return before || '';
  });
  if (kind === '법인') plain = bossTold(plain);
  const corp = corpNumbers(plain);
  const ofCorp = rrn => corp.some(number => bare(number) === bare(rrn));
  // 회사(손님) 것이라고 적어 두면 대표의 이름 뒤에 있어도 대표의 것이 안 돼요
  if (kind === '법인') plain = plain.replace(new RegExp(CORP, 'g'), '고객 $&');
  let read = splitCustomer(plain);
  // 이름표 없이 적은 법인번호: 사람이면 백 살이 넘거나, 회사의 글에 있어요. 아이의 주민번호와 모양이 같아서 부모 · 대리인이라는 말이 있으면 아니에요
  const kin = read.values.agent_rel !== undefined || /대리인|보호자|부모|친권|법대/.test(plain);
  const boss = !kin && /대표/.test(plain);
  if (kind === '개인' && !corp.length) {
    const firm = !kin && ((boss && read.values.agent !== undefined) || (FIRM_LINE.test(plain) && (boss || read.values.name === undefined)));
    const used = key => bare(read.values[key]);
    for (const [, person, number] of plain.matchAll(new RegExp(`(주민[^\\d\\n]{0,10}\\n?\\s{0,9})?(?<!\\d)(${ID13})`, 'g'))) {
      if (person || !CORP_HEAD.test(number) || bare(number) === used('account')) continue;
      if ((firm && !grown(number, today)) || (bare(number) === used('rrn') && /^\d{6}[125690]/.test(bare(number)))) corp.push(number);
    }
  }
  if (kind !== '법인' && corp.length) {
    // 넣을 칸이 없는 번호예요. 빼고 읽어서 주민번호가 따로 있으면 그것을 써요. 줄의 첫 칸이 비면 뒤의 칸이 밀려 읽혀서, 거기에는 '-'를 남겨요
    const first = number => new RegExp(`^([^\\S\\n\\t]{0,9})${quote(number)}(?=[^\\S\\n\\t]{0,9}\\t)`, 'gm');
    const cut = splitCustomer(corp.reduce((left, number) => left.replace(first(number), '$1-').split(number).join(''), plain));
    if (cut.values.rrn !== undefined || cut.values.agent_rrn !== undefined) read = cut;
    for (const key of ['rrn', 'agent_rrn']) if (ofCorp(read.values[key])) delete read.values[key];
    lost.push(...corp.map(number => `법인번호 ${number}`));
    missing.add('법인번호');
  }
  let { values, rest } = read;
  const labels = (plain.includes(NOT_HOME) && tidy(text).match(OFF_ADDR)) || [];
  rest = rest.map(line => line.replace(/고객 (?=법인)/g, '').replace(new RegExp(NOT_HOME, 'g'), () => labels.shift() || '주소'))
    .filter(line => !BLANK_ADDR.test(line) && !/^(?:법인(?:번호)?|등록번호): -$/.test(line));
  const told = () => ['agent', 'agent_phone', 'agent_rrn'].some(key => values[key] !== undefined);
  const drop = key => {
    const value = values[key];
    delete values[key];
    return value;
  };

  // 대리인 이름 아래에 적힌 번호여도 어린 사람의 것이면 손님 것이고, 법인이면 사람의 것이 아닌 번호가 법인번호예요(11 ~ 22로 시작해요)
  const human = rrn => !CORP_HEAD.test(rrn) || (rrnOk(rrn) && new RegExp(`주민[^\\d\\n]{0,10}\\n?\\s{0,9}${bare(rrn).slice(0, 6)}[\\s-]{0,9}${bare(rrn).slice(6)}`).test(plain));
  if (values.rrn === undefined && values.agent_rrn !== undefined && (kind === '법인' ? !human(values.agent_rrn) : young(values.agent_rrn, today))) values.rrn = drop('agent_rrn');

  // 부모와 아이를 같이 적은 글: 어른의 주민번호 곁은 대리인, 어린 주민번호 곁은 손님이에요
  if (kind === '미성년자') {
    const more = splitCustomer(rest.map(line => line.replace(/^(?:자녀?|아이|학생|아들|딸|미성년자?)\s{0,9}[:=]\s{0,9}/, '')).join('\n'));
    const kid = young(more.values.rrn, today);
    const old = grown(values.rrn, today);
    let add = null;
    if (!told() && kid && (old || (values.agent_rel !== undefined && values.rrn === undefined))) {
      values = rename(values, TO_AGENT);
      add = more.values;
    } else if (values.agent === undefined && values.agent_rrn === undefined && !old && grown(more.values.rrn, today)) add = rename(more.values, TO_AGENT);
    else if (kid && values.rrn === undefined && (!told() || values.name === undefined)) {
      const whose = told() ? [] : [drop('name'), drop('phone')].filter(Boolean);
      if (whose.length) lost.push(whose.map(v => phoneShape(v) || v).join(' '));
      add = more.values;
    }
    if (add) {
      rest = more.rest;
      for (const [key, value] of Object.entries(add)) {
        if (values[key] === undefined) values[key] = value;
        else if (flat(key, values[key]) !== flat(key, value)) lost.push(`${custNames(kind)[key]} ${value}`);
      }
    }
  }

  // 대리인 칸에 붙인 글은 손님 것이라는 근거가 없으면 대리인 것이에요. 미성년자의 부모는 어느 칸에 붙여도요
  const same = agrees('name', values, now) || (values.name === undefined && ['rrn', 'phone'].some(key => agrees(key, values, now)));
  const box = at.startsWith('agent');
  // 대리인의 전화 · 주민번호만 알아본 글: 어른의 주민번호 바로 앞의 이름과, 대리인 칸에 붙인 이름 하나는 대리인의 이름이에요
  const nameless = kind === '미성년자' && values.name !== undefined && values.agent === undefined && ((box && values.rrn === undefined && values.phone === undefined && values.agent_rrn === undefined)
    || [values.rrn, values.agent_rrn].some(rrn => grown(rrn, today) && new RegExp(`${quote(values.name)}[^가-힣\\d]{0,9}${bare(rrn).slice(0, 6)}`).test(plain)));
  const old = grown(values.rrn, today);
  // 회사의 대리인 칸에 붙인 사람의 주민번호는 대표의 것이에요. 앞서 상호 칸에 붙여서 이름이 같게 적혀 있어도요
  if (kind !== '개인' && (!told() || nameless) && (!same || (kind === '법인' && box && old))) {
    const own = corp.length || ['serial', 'usim'].some(key => values[key] !== undefined) || new RegExp(`${OWN}(?:[:=\\])】>\\t]${values.name ? `|${quote(values.name)}` : ''})`).test(plain);
    if ((box && old) || (!own && (nameless || (box && values.rrn === undefined) || (kind === '미성년자' && old) || agrees('agent', rename(values, TO_AGENT), now)))) {
      values = rename(values, TO_AGENT);
      if (!box && old) note = '어른의 주민번호라 대리인 칸에 넣었어요';
    }
  }
  // 개인이면 '가상상사 대표 김가상'도 본인이에요
  if (kind === '개인' && told() && !corp.length && boss && ['name', 'rrn', 'phone'].every(key => values[key] === undefined)) {
    values = rename(values, { agent: 'name', agent_rrn: 'rrn', agent_phone: 'phone' });
  }
  // 법인번호 칸에 사람의 주민번호가 들어가면 안 돼요
  if (kind === '법인' && values.rrn !== undefined && !ofCorp(values.rrn) && human(values.rrn)) {
    lost.push(`주민번호 ${drop('rrn')}`);
    missing.add('주민번호');
  }
  // 전화번호를 계좌로 쓰는 은행이 있어요(기업은행 010-…)
  if (BANK_KEYS.includes(at) && values.phone !== undefined && ['account', 'rrn', 'addr'].every(key => values[key] === undefined) && !/연락처|전화|휴대폰|핸드폰/.test(plain)) {
    const bank = values.bank || rest.map(bankOf).find(Boolean);
    if (bank) {
      Object.assign(values, { bank, account: phoneShape(drop('phone')) });
      rest = rest.filter(line => bankOf(line) !== bank);
      if (values.name !== undefined && values.holder === undefined) values.holder = drop('name');
    }
  }
  // 택배를 받는 사람은 손님이 아닐 수 있어요
  const taker = values.name !== undefined && new RegExp(`(?:받는\\s?(?:분|사람)|수령[인자])(?:\\s?(?:성함|성명|이름))?\\s{0,9}[:=]?\\s{0,9}${quote(values.name)}`).test(plain);
  if (taker && !agrees('name', values, now) && (at === 'addr' || bare(now.name))) {
    lost.push(`받는 사람 ${drop('name')}`);
    if (values.phone !== undefined) lost.push(`전화 ${phoneShape(drop('phone'))}`);
  }
  for (const { label, tel, ours } of mains) {
    if (ours && values.phone === undefined && (kind === '법인' || corp.length)) values.phone = tel;
    else lost.push(`${label} ${tel}`);
  }
  for (const key of Object.keys(values)) values[key] = (key.endsWith('phone') && phoneShape(values[key])) || cleanField(key, values[key]);
  // 손님의 이름과 이어 이름표 없이 적은 번호(김가상 ⏎ 900101-… ⏎ 010-…)가 있는데 뒤에 적은 예금주 · 카드주 · 식구의 번호를 이름표만 보고 읽었으면, 앞의 것이 손님의 것이에요
  const from = kind === '개인' && values.name !== undefined ? plain.indexOf(values.name) : -1, said = plain.slice(Math.max(0, from));
  if (from >= 0) for (const key of ['phone', 'rrn']) {
    const all = [...said.matchAll(MAN_NO)].filter(m => Boolean(m[1]) === (key === 'rrn')), [own] = all;
    const got = all.find(m => bare(phoneShape(m[0]) || m[0]) === bare(values[key]));
    if (!got || got === own || /[가-힣A-Za-z]/.test(said.slice(said.lastIndexOf('\n', own.index) + 1, own.index).replace(values.name, '').replace(/^\s?(?:고객님?|손님|님|씨)/, ''))) continue;
    const man = [...said.slice(0, got.index).matchAll(OTHER_MAN)].find(m => m.index > own.index && manLike(m[1] || m[2]) && bare(m[1] || m[2]) !== bare(values.name));
    if (!man || said.slice(man.index + man[0].length, got.index).match(new RegExp(`고객|손님|가입|개통|신청|본인|명의|이동|희망|신규|사용|${quote(values.name)}`))) continue;
    lost.push(`${custNames(kind)[key]} ${values[key]}`);
    values[key] = (key === 'phone' && phoneShape(own[0])) || cleanField(key, own[0]);
    rest = rest.filter(line => bare(phoneShape(line) || line) !== bare(values[key]));
  }
  // 대표라고 적은 사람이 법인의 대리인이면 관계는 대표예요('대리인: 이시험 / 대표자: 김가상'의 이시험은 아니에요)
  const chief = new RegExp(`대표(?:자|이사)?님?(?:\\s?(?:성함|성명|이름|명))?[^가-힣\\d]{0,9}${quote(values.agent || '-')}|${quote(values.agent || '-')}[^\\S\\n]{0,3}\\(\\s?대표`).test(plain);
  const rel = kind === '법인' && values.agent !== undefined && values.agent_rel === undefined && (boss || chief) ? '대표' : '';
  if (rel) rest = rest.filter(line => !/^\(?대표(?:자|이사)?님?\)?$/.test(bare(line)));
  // 대리인의 주민번호가 아이의 것이면, 번호를 이름보다 먼저 적은 글이라 두 사람의 것이 바뀌어 읽혔어요. 손님의 이름보다 먼저 적은 부모의 번호도요
  if (kind !== '법인' && !corp.length && grown(values.rrn, today)) {
    const ids = [...plain.matchAll(new RegExp(ID13, 'g'))], from = (ids.find(m => bare(m[0]) === bare(values.rrn)) || { index: plain.length }).index;
    const early = values.name !== undefined && PARENT.test(plain.slice(from, Math.max(from, plain.indexOf(values.name)))) && ids.some(m => young(m[0], today));
    if (early || young(values.agent_rrn, today)) return { values: {}, lost: [], rest: [], missing: new Set(), note, boss: false, rel: '', sign: '', twin: true };
  }
  // 구분이 '개인'은 아닌 뚜렷한 증거: 법인번호가 있고 손님의 주민번호는 없거나, 어린 손님에게 대리인이 있어요
  let sign = '';
  if (kind === '개인' && corp.length) sign = values.rrn === undefined && corp.some(number => CORP_HEAD.test(number)) ? '법인' : '';
  else if (kind === '개인' && !boss && AGENT_KEYS.some(key => values[key] !== undefined) && young(values.rrn || now.rrn, today)) sign = '미성년자';
  return { values, lost, rest: asWritten(rest, plain), missing, note, boss, rel, sign };
}

/**
 * customerPlan의 셈(read는 readCustomer가 읽은 글이에요). none은 '…칸이 없어요' 줄, no는 못 넣은 글, other는 다른 손님의 글로 보게 한 칸이에요.
 * keep은 값이 now에 없어도 적혀 있는 칸들이에요(견주지 않고 그대로 둬요).
 */
function plan(read, at, now, room, over = false, keep = []) {
  const { values, rest, note } = read;
  const [lost, missing] = [[...read.lost], new Set(read.missing)];
  if (read.twin) return { puts: [], lines: ['두 사람의 번호가 나란히 있어요. 한 사람씩 붙여 주세요'], none: '', no: '', other: 'twin' };
  if (Object.keys(values).length + lost.length < 2) return null;
  const names = custNames(now.kind);
  const list = keys => keys.map(key => names[key]).join(' · ');
  // 덮어 붙인 칸은 빈 칸이에요. 남은 칸에 다른 사람의 것이 있으면 섞이니까 그대로 견줘요
  const left = keys => keys.some(key => key !== at && room(key) && bare(now[key]) && !agrees(key, values, now));
  const seen = over && values[at] !== undefined ? { ...now, [at]: '' } : now;
  const other = stranger(values, seen) || (seen !== now && at === 'name' && differs('name', values, now) && left(['phone', 'rrn', 'addr', ...AGENT_KEYS, ...BANK_KEYS]) ? 'name' : '');
  if (other) {
    const lines = [`적힌 손님과 ${names[other]}${josa(names[other], '이', '가')} 달라요. 새 손님이면 칸을 비우고 다시 붙여 주세요`];
    if (room('agent') && !AGENT_KEYS.some(key => values[key] !== undefined)) lines.push('대리인의 글이면 대리인 칸에 붙여 주세요');
    if (now.kind === '개인' && young(now.rrn, now.today) && grown(values.rrn, now.today)) lines.push('부모님 글이면 구분을 미성년자로 바꾸고 대리인 칸에 붙여 주세요');
    return { puts: [], lines, none: '', other };
  }

  const shut = [];
  const why = [];
  for (const [keys, all] of [[AGENT_KEYS, '대리인을'], [BANK_KEYS, '계좌를']]) {
    const off = keys.filter(key => room(key) && differs(key, values, left(keys) ? now : seen));
    if (!off.length) continue;
    shut.push(...keys);
    why.push(`${list(off)}${josa(list(off), '이', '가')} 적힌 것과 달라서 ${all} 넣지 않았어요. ${list(off)} 칸을 비우고 다시 붙여 주세요`);
  }
  const [puts, kept] = [[], []];
  for (const key of Object.keys(names).filter(k => values[k] !== undefined)) {
    if (!room(key) && AGENT_KEYS.includes(key)) missing.add('대리인');
    if (shut.includes(key) && agrees(key, values, now)) continue;
    if (!shut.includes(key) && room(key) && (bare(seen[key]) || keep.includes(key))) kept.push(key);
    else if (shut.includes(key) || values[key].length > room(key)) lost.push(`${names[key]} ${values[key]}`);
    else puts.push([key, values[key]]);
  }
  const put = list(puts.map(([key]) => key));
  const no = clip([...lost, ...rest].join(', '));
  const none = [...missing].join(' · ');
  return {
    puts,
    other,
    no,
    none: none && `구분이 ${now.kind}${josa(now.kind, '이라', '라')} ${none} 칸이 없어요. ${now.kind === '법인' && !at.startsWith('agent') ? '대표의 글이면 대리인 칸에 붙이고, 아니면 ' : ''}구분을 바꾸고 다시 붙여 주세요`,
    lines: [
      put && `${put}${josa(put, '을', '를')} ${puts.length > 1 ? '나눠 ' : ''}넣었어요`,
      puts.length && note,
      now.kind === '미성년자' && puts.some(([key, value]) => key === 'rrn' && grown(value, now.today)) && '주민번호로 보면 어른이에요. 구분을 확인해 주세요',
      ...why,
      kept.length && `${list(kept)}${josa(list(kept), '은', '는')} 이미 적혀 있어서 그대로 뒀어요`,
      no && `이 글은 못 넣었어요: ${no}`,
    ].filter(Boolean),
  };
}

/**
 * 접수의 at 칸에 붙인 손님 글 → {puts: [[칸, 값]…], lines: 알림 줄들}. 두 가지 넘는 정보가 아니면 null이에요(그 칸에 그대로 붙어요).
 * now는 지금 적힌 값들(구분 kind까지)과 오늘(today), room(칸)은 그 칸에 들어가는 글자 수(지금 없거나 잠긴 칸이면 0), over는 at 칸의 글을
 * 통째로 골라 덮어 붙였는지예요. 적힌 손님과 다른 사람의 글이면 하나도 안 넣어요.
 */
export function customerPlan(text, at, now, room, over = false) {
  const got = plan(readCustomer(text, at, now), at, now, room, over);
  return got && { puts: got.puts, lines: [...got.lines, got.none].filter(Boolean) };
}

/** [되돌리기]: puts(넣은 [칸, 값]들) 가운데 그 뒤에 고치지 않은 칸만 비워요 → {keys: 비울 칸, line: 알림}. old는 덮어 붙인 칸의 앞 글이에요(비우지 않고 돌려놔요). */
export function customerUndo(puts, now, old = {}) {
  const keys = puts.filter(([key, value]) => now[key] === value).map(([key]) => key);
  const fixed = puts.filter(([key]) => !keys.includes(key)).map(([key]) => custNames(now.kind)[key]).join(' · ');
  return {
    keys,
    line: [keys.length ? (keys.some(key => old[key]) ? '넣기 전으로 되돌렸어요' : '넣은 칸을 비웠어요') : '', fixed && `${fixed}${josa(fixed, '은', '는')} 그 뒤에 고쳐서 그대로 뒀어요`].filter(Boolean).join('. '),
  };
}

// ── 화면이 부르는 셋: 붙였을 때 · 구분을 바꾸고 넣는 단추 · [되돌리기] ──
// 셋 다 {kind: 바꿀 구분(그대로면 ''), cells: 쓸 [칸, 값]들, split: 화면이 들고 있을 알림}을 줘요. 화면은 구분부터 바꾸고 칸을 써요(구분마다
// 칸이 달라요). split은 {at: 붙인 칸, lines, none, from: none을 말한 구분, offer, undo}예요. 붙인 글은 단추(offer)가 있을 때만 거기 있고, 알림과
// 같이 없어져요. offer.before는 같은 손님의 앞에 붙인 글이고, 누르면 같이 넣어요. 구분을 손으로 골랐는데 customerPicked면, 화면은 단추를 누른
// 것처럼 customerSwitch를 불러요.

/** 구분을 바꾸고 넣는 단추. need: 이 칸에 넣을 것이 있을 때만 보여요. */
const SWITCH = {
  미성년자: { need: AGENT_KEYS, line: '손님이 미성년자예요', button: '미성년자로 바꾸고 넣기', done: '구분을 미성년자로 바꿨어요' },
  법인: { need: ['rrn'], line: '법인번호가 있어요', button: '법인으로 바꾸고 넣기', done: '구분을 법인으로 바꿨어요' },
};
const AGENT_MAX = Object.fromEntries(SLIP_FIELDS.filter(f => f.id.startsWith('cust.agent')).map(f => [f.id.slice(5), f.max]));
/** 구분을 바꾼 뒤의 칸 크기: 지금은 없는 대리인 칸이 생겨요. */
const roomIn = room => key => AGENT_MAX[key] || room(key);
/** 넣은 칸(puts) 가운데 그대로인 칸을 넣기 전으로 돌리는 [칸, 값]들. */
const backTo = (puts, now, old) => customerUndo(puts, now, old).keys.map(key => [key, old[key] || '']);

/** 화면에 쓸 셈: plan과 같고, 빈 관계 칸은 아는 관계로 채워요. 법인의 대리인인데 관계를 모르면 적으라고 해요(비어 있으면 [접수]가 안 돼요). */
function planFor(read, at, now, room, over, keep) {
  const blank = !bare(now.agent_rel);
  const got = plan(read.rel && blank ? { ...read, values: { ...read.values, agent_rel: read.rel } } : read, at, now, room, over, keep);
  const put = key => got.puts.some(([k]) => k === key);
  if (got && now.kind === '법인' && blank && put('agent') && !put('agent_rel')) got.lines.push('관계를 적어 주세요');
  return got;
}

/** 개인으로 읽은 글(mine)을 미성년자로도 읽어 봐요: 부모라는 말이 없으면 그래야 어른이 대리인으로 보여요. 아이와 어른의 글이 아니면 null이에요. */
function asKid(text, at, now, mine) {
  const { today } = now;
  // 긴 글을 두 번 읽지 않게, 아이의 번호가 하나도 없으면 여기서 끝나요
  const kids = [now.rrn, ...(joinIds(tidy(text), Number(today.slice(0, 4))).match(new RegExp(ID13, 'g')) || [])].some(rrn => young(rrn, today));
  if (!kids || now.kind !== '개인' || mine.missing.has('법인번호') || grown(mine.values.rrn || now.rrn, today)) return null;
  const kid = readCustomer(text, at, { ...now, kind: '미성년자' });
  return !kid.boss && AGENT_KEYS.some(key => kid.values[key] !== undefined) && young(kid.values.rrn || now.rrn, today) ? { ...kid, note: '' } : null;
}

/** 앞에 붙인 글의 단추(offer)를 새 글을 붙인 뒤(now)에도 둘지: 그 글의 손님이 아직 적혀 있을 때만이에요. 새 글보다 앞의 것이라고 표시해요. */
function keepOffer(last, now) {
  const { offer } = last || {};
  if (!offer || now.kind !== '개인' || swapped(offer.guest, now) || gone(offer.guest, now)) return null;
  return { ...offer, line: SWITCH[offer.kind].line, earlier: true };
}

/** 단추가 들고 있는 글들, 먼저 붙인 것부터. */
const heldTexts = offer => (offer ? [...heldTexts(offer.before), offer] : []);

/**
 * 같은 손님의 두 글을 읽은 것을 하나로 이어요. 같은 칸은 앞의 글 것이고, 뒤의 글이 다르게 적은 것은 못 넣은 글로 가요(다른 사람의 대리인 · 계좌면
 * 통째로요. 섞이면 안 돼요).
 */
function joinReads(first, more, kind) {
  const [values, lost] = [{ ...first.values }, [...first.lost, ...more.lost]];
  const off = [AGENT_KEYS, BANK_KEYS].filter(keys => keys.some(key => differs(key, more.values, first.values))).flat();
  for (const [key, value] of Object.entries(more.values)) {
    if (first.values[key] === undefined && !off.includes(key)) values[key] = value;
    else if (!agrees(key, more.values, first.values)) lost.push(`${custNames(kind)[key]} ${value}`);
  }
  const once = list => [...new Set(list)];
  return {
    ...first, values, lost: once(lost), rest: once([...first.rest, ...more.rest]), missing: new Set([...first.missing, ...more.missing]),
    note: first.note || more.note, rel: first.rel || (off.includes('agent') ? '' : more.rel),
  };
}

/** at 칸에 글을 붙였어요. 앞의 넷은 customerPlan과 같고, last는 지금 보이는 알림(split)이에요: 앞에 넣은 것을 되돌리거나 단추를 마저 누를 수 있어요. */
export function customerPaste(text, at, now, room, over, last) {
  const mine = readCustomer(text, at, now);
  const kid = mine.sign ? null : asKid(text, at, now, mine);
  const got = planFor(kid || mine, at, now, room, over);
  if (!got) return null;
  const { puts, lines, none, no, other } = got;
  const old = over ? { [at]: now[at] } : {};
  const after = { ...now, ...Object.fromEntries(puts) };
  const held = keepOffer(last, after);
  // 앞의 단추가 바꿀 구분으로도 읽어 봐요: 대표만 적은 글에는 법인번호가 없고, 개인이면 대표가 손님으로 읽혀요
  const sign = kid ? '미성년자' : mine.sign || (held ? held.kind : '');
  const before = held && held.kind === sign ? held : null;
  const next = { ...now, kind: sign };
  const then = sign && !other && planFor(kid || readCustomer(text, at, next), at, next, roomIn(room), over);
  const guest = Object.fromEntries(WHO.map(key => [key, after[key]]));
  const offer = then && then.puts.some(([key]) => SWITCH[sign].need.includes(key) || (before && AGENT_KEYS.includes(key))) ? { at, kind: sign, line: SWITCH[sign].line, text, puts, old, no, guest, before } : null;
  const kept = offer ? null : held;
  return {
    kind: '', cells: puts,
    split: {
      at, from: now.kind, offer: offer || kept, undo: puts.length ? { puts, old } : last ? last.undo : null,
      ...(kept ? { lines: [...lines, none].filter(Boolean), none: last.none } : { lines, none: none || (offer && before ? last.none : '') }),
    },
  };
}

/** 구분을 손으로 kind로 골랐을 때, 단추가 바꾸려던 구분인지. */
export const customerPicked = (split, kind) => Boolean(split && split.offer) && split.offer.kind === kind;

/**
 * 구분을 바꾸고 넣는 단추를 눌렀거나, 손으로 그 구분을 골랐어요(now.kind): 들고 있는 글들이 넣은 것을 거두고 처음부터 다시 나눠요. 구분부터 고르고
 * 차례로 붙인 것과 같아요. 그 뒤에 손으로 고친 칸은 그대로 두고, 다른 손님의 것으로 고쳤으면 하나도 안 바꿔요.
 */
export function customerSwitch(split, now, room) {
  const { offer } = split;
  const { at, kind, guest } = offer;
  const picked = now.kind === kind;
  // 칸을 비우고 구분을 고른 것은 다음 손님을 받는 거예요. 앞 손님을 되살리지 않고 그 글을 버려요
  if (picked && gone(guest, now)) return { kind: '', cells: [], split: { ...split, offer: null } };
  const texts = heldTexts(offer);
  let before = now;
  const keep = [];
  for (const { puts, old } of [...texts].reverse()) {
    const back = backTo(puts, before, old);
    for (const [key] of puts) if (!back.some(([k]) => k === key) && bare(before[key])) keep.push(key);
    before = { ...before, ...Object.fromEntries(back) };
  }
  const blank = keys => Object.fromEntries(keys.map(key => [key, '']));
  const next = { ...before, ...blank(keep), kind };
  const read = texts.reduce((all, one) => {
    const filled = all ? Object.fromEntries(Object.entries(all.values).filter(([key]) => !bare(next[key]))) : {};
    const more = readCustomer(one.text, one.at, { ...next, ...filled });
    return all ? joinReads(all, more, kind) : more;
  }, null);
  // 덮어 붙인 칸은 이번에도 덮어써요
  const over = texts.filter(one => one.at in one.old && before[one.at] === one.old[one.at] && read.values[one.at] !== undefined).map(one => one.at);
  const got = planFor(read, at, { ...next, ...blank(over.filter(key => key !== at)) }, roomIn(room), over.includes(at), keep);
  const other = swapped(guest, now) || got.other;
  if (other) {
    const name = custNames(now.kind)[other];
    const why = `적힌 손님과 ${name}${josa(name, '이', '가')} 달라요.`;
    return { kind: '', cells: [], split: picked ? { ...split, none: `${why} 새 손님이면 칸을 비우고 다시 붙여 주세요`, from: kind }
      : { ...split, offer: { ...offer, line: `${why} 같은 손님이면 ${name} 칸을 비우고 [${SWITCH[kind].button}]를 다시 눌러 주세요` } } };
  }
  const cells = Object.entries({ ...before, ...Object.fromEntries(got.puts) }).filter(([key, value]) => now[key] !== value);
  const was = picked ? null : { kind, cells: Object.fromEntries([...AGENT_KEYS, ...SWITCH[kind].need].map(key => [key, before[key]])) };
  return {
    kind: picked ? '' : kind, cells,
    split: { at, lines: [picked ? '' : SWITCH[kind].done, ...got.lines].filter(Boolean), none: got.none, from: kind, offer: null, undo: { puts: got.puts, old: Object.fromEntries(over.map(key => [key, before[key]])), was } },
  };
}

/**
 * [되돌리기]를 눌렀어요. 단추로 바꾼 구분도 돌려요. 그 뒤에 그 구분의 칸(대리인 · 법인번호)을 적었으면 안 보이게 되니까 그대로 둬요. all은
 * 그대로 둔 것 없이 다 되돌렸는지예요.
 */
export function customerBack({ at, none, from, offer, undo: { puts, old, was } }, now) {
  const cells = backTo(puts, now, old);
  const left = { ...now, ...Object.fromEntries(cells) };
  const switched = Boolean(was) && now.kind === was.kind;
  const wrote = switched && Object.entries(was.cells).some(([key, value]) => bare(left[key]) && left[key] !== value);
  const kindLine = wrote ? '구분은 그 뒤에 적은 칸이 있어서 그대로 뒀어요' : '구분을 개인으로 되돌렸어요';
  const lines = [customerUndo(puts, now, old).line, ...(switched ? [kindLine] : [])];
  // 뒤에 붙인 글만 되돌렸으면 앞에 붙인 글의 단추는 남아요. 되돌린 글보다 뒤의 것은 그 글을 보고 읽은 것이라 같이 버려요
  const undone = heldTexts(offer).find(one => one.puts === puts);
  const rest = undone ? undone.before : offer;
  const kept = rest ? { none, offer: { ...rest, earlier: true } } : { none: '', offer: null };
  return { kind: switched && !wrote ? '개인' : '', cells, all: cells.length === puts.length && !wrote, split: { at, lines, from, ...kept, undo: null } };
}

/** 알림에 보일 것: {at: 둘 칸, lines, button: 구분을 바꾸고 넣는 단추 글(없으면 '')}. 구분을 손으로 바꿨으면 단추는 없어요. */
export function customerNotice({ at, lines, none, from, offer }, kind) {
  const on = Boolean(offer) && kind === '개인';
  const miss = none && from !== kind ? '구분을 바꿨어요. 같은 글을 다시 붙여 주세요' : none;
  const said = offer && !offer.earlier ? offer.no : ''; // 방금 붙인 글의 것은 lines에 있어요
  const left = clip([...new Set(heldTexts(offer).map(one => one.no))].filter(no => no && no !== said).join(', '));
  return {
    at: at.startsWith('agent') && kind === '개인' ? 'name' : at, // 개인이면 대리인 칸이 없어요
    lines: [...lines, left && `앞에 붙인 글은 못 넣었어요: ${left}`, on ? offer.line : miss].filter(Boolean),
    button: on ? SWITCH[offer.kind].button : '',
  };
}

/** [접수]를 눌렀을 때: 구분은 미성년자인데 손님의 주민번호가 어른의 것인지(부모의 번호를 손님 칸에 적기 쉬워요). */
export const grownAsMinor = (cust, today) => cust.kind === '미성년자' && !young(cust.rrn, today);
export const GROWN_ASK = '주민번호로 보면 어른이에요. 부모님 번호면 대리인 칸에 적고, 손님이 어른이면 구분을 바꿔 주세요';
