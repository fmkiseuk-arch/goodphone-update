// 판매 접수 칸(판매 ② 약속 6-1): 칸 표, 서버와 같은 검사·다듬기·가리기, 상담 견적 → 접수 몸의 sale, 확인 한 장의 줄.
// 순수 파일이라 앱이 같은 바이트로 써요: PC 쪽(inventory/server/pc)에서만 고치고 inventory/scripts/sync-sales-calc.sh로 옮겨요.
// 화면·저장소·지금 시각을 쓰지 않아요. 받은 값은 고치지 않아요. 검사 정답은 서버와 같이 읽는 pc/test/slip-check.json이에요.
import { won } from './sales-calc.js';

/** 손님 구분 · 전 통신사(이동) · 유심 고르기(유심 번호 글 대신). */
export const CUST_KINDS = ['개인', '미성년자', '법인'];
export const PREV_CARS = ['SK', 'KT', 'LG', '알뜰'];
export const USIM_KINDS = ['eSIM', '기존'];

/**
 * 접수 칸 표(설계 5-2의 차례). id는 접수 몸(약속 1-1)의 cust.*·deal.* 이름, group은 그 앞 이름이에요.
 * kind: text(한 줄) · phone · rrn · pick(opts 가운데 하나) · area(여러 줄) · money(원) · flag(켜기·끄기). max는 서버 상한(약속 0-2).
 * 어느 칸을 보일지(대리인 칸은 미성년자·법인, 전 통신사는 이동, 일련번호·유심은 모바일·세컨)는 화면이 정해요.
 */
export const SLIP_FIELDS = [
  { id: 'cust.kind', label: '구분', kind: 'pick', group: 'cust', req: true, opts: CUST_KINDS },
  { id: 'cust.name', label: '고객명', kind: 'text', group: 'cust', req: true, max: 40 },
  { id: 'cust.phone', label: '전화번호', kind: 'phone', group: 'cust', req: true, max: 20, ph: '010-0000-0000' },
  { id: 'cust.rrn', label: '주민번호', kind: 'rrn', group: 'cust', req: true, max: 20, ph: '앞 6자리-뒤 7자리' },
  { id: 'cust.agent', label: '법정대리인(대표)', kind: 'text', group: 'cust', max: 40 },
  { id: 'cust.agent_rel', label: '관계', kind: 'text', group: 'cust', max: 40, ph: '부·모·대표' },
  { id: 'cust.agent_phone', label: '대리인 연락처', kind: 'phone', group: 'cust', max: 20 },
  { id: 'cust.agent_rrn', label: '대리인 주민번호', kind: 'rrn', group: 'cust', max: 20 },
  { id: 'cust.addr', label: '택배주소', kind: 'text', group: 'cust', max: 200 },
  { id: 'deal.agency', label: '대리점', kind: 'pick', group: 'deal', req: true, max: 40 },
  { id: 'deal.prev_car', label: '전 통신사', kind: 'pick', group: 'deal', opts: PREV_CARS },
  { id: 'deal.serial', label: '일련번호', kind: 'text', group: 'deal', max: 40 },
  { id: 'deal.serial_later', label: '일련번호는 개통실이 채워요', kind: 'flag', group: 'deal' },
  { id: 'deal.usim_only', label: '유심만', kind: 'flag', group: 'deal' },
  { id: 'deal.usim', label: '유심', kind: 'text', group: 'deal', max: 40, opts: USIM_KINDS, ph: '유심 번호 또는 eSIM·기존' },
  { id: 'deal.route', label: '판매루트', kind: 'pick', group: 'deal', max: 40 },
  { id: 'deal.note', label: '특이사항', kind: 'area', group: 'deal', max: 500 },
  { id: 'deal.memo', label: '판매 메모', kind: 'area', group: 'deal', max: 500 },
  { id: 'deal.cash_in', label: '현금', kind: 'money', group: 'deal' },
  { id: 'deal.transfer', label: '이체', kind: 'money', group: 'deal' },
  { id: 'deal.extra_in', label: '추입', kind: 'money', group: 'deal' },
  { id: 'deal.bank', label: '은행', kind: 'text', group: 'deal', max: 40 },
  { id: 'deal.account', label: '계좌', kind: 'text', group: 'deal', max: 30 },
  { id: 'deal.holder', label: '예금주', kind: 'text', group: 'deal', max: 40 },
];

const str = (x) => (typeof x === 'string' ? x : '');
const SKS = ['모바일', '세컨', '유선'];
const SALE_TEXT = ['sk', 'car', 'wcar', 'typ', 'dev', 'code', 'color', 'plan', 'planFull', 'benefit', 'chg', 'ins', 'a1', 'a2', 'a3', 'pay', 'dc'];
const SALE_MONEY = ['price', 'sup', 'ext', 'cardAmt', 'cash', 'P'];

/**
 * 이름 칸(고객명·대리인·관계·은행·예금주) 규칙: 한글(완성된 글자)·영문·띄어쓰기와 법인 이름에 쓰는 ( ) . , & · - ' 만,
 * 글자가 하나는 있어야 해요. 숫자·자음만·다른 기호는 오타로 봐요(서버 name_ok와 같아요).
 * digitsOk(법인의 고객명·예금주)면 숫자도 받아요: 등록된 법인 이름에는 숫자가 들어갈 수 있어요(전체 점검 SLIP-10).
 */
export function nameOk(s, digitsOk) {
  const t = String(s == null ? '' : s).trim();
  return (digitsOk ? /^[가-힣A-Za-z0-9\s.,&·()'-]+$/ : /^[가-힣A-Za-z\s.,&·()'-]+$/).test(t) && /[가-힣A-Za-z]/.test(t);
}

/** 법인이면 숫자를 받는 이름 칸(등록된 법인 이름이 들어가는 칸). 대표 이름·관계·은행은 그대로 막아요. */
const CORP_DIGIT_NAMES = ['cust.name', 'deal.holder'];

/** 계좌: 숫자·하이픈·빈칸만, 숫자가 하나는 있어야 해요(서버 account_ok와 같아요). */
export function accountOk(s) {
  const t = String(s == null ? '' : s).trim();
  return /^[0-9\s-]+$/.test(t) && /[0-9]/.test(t);
}

/** 칠 때 바로 거르는 칸의 갈래: 이름 규칙 칸 'name', 계좌 'account', 아니면 ''. */
export function typeKind(fid) {
  return NAME_RULE[fid] ? 'name' : fid === 'deal.account' ? 'account' : '';
}

/**
 * 칠 때 바로 빼는 글자(화면이 써요, 한글을 조합하는 중에는 부르지 않아요): 이름 칸은 숫자, 계좌는 숫자·하이픈·빈칸 말고 전부.
 * corp(구분이 법인)면 고객명·예금주의 숫자는 빼지 않아요.
 */
export function typeFilter(fid, s, corp) {
  const t = String(s == null ? '' : s);
  const k = typeKind(fid);
  if (k === 'name' && corp && CORP_DIGIT_NAMES.includes(fid)) return t;
  if (k === 'name') return t.replace(/[0-9０-９]/g, '');
  if (k === 'account') return t.replace(/[^0-9\s-]/g, '');
  return t;
}

/** 글자를 뺐을 때 칸 아래에 잠깐 보이는 글. */
export const TYPE_NOTE = { name: '숫자는 쓸 수 없어요(한글·영문만)', account: '계좌는 숫자와 -만 써요' };

/**
 * 보내기 전에 글 칸을 다듬어요(전체 점검 SLIP-9): 붙여 넣은 TAB은 빈칸 하나로, 다른 조절 글자(0x20 아래 · 0x7f)는 빼요.
 * 줄바꿈은 여러 줄 칸(multiline: 특이사항 · 판매 메모)에서만 남겨요. 서버는 이런 글자를 '보낸 내용이 맞지 않아요'로만
 * 거절해서, 보이지 않는 글자 때문에 칸을 다시 적는 일이 없게 해요. 앞뒤 빈칸·길이는 건드리지 않아요. 글이 아니면 빈 글.
 */
export function cleanText(s, multiline) {
  const t = typeof s === 'string' ? s.replace(/\t/g, ' ') : '';
  return multiline ? t.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '') : t.replace(/[\u0000-\u001f\u007f]/g, '');
}

/** cleanField가 다듬는 칸(접수 몸의 이름): 번호 칸 · 이름 규칙 칸. */
const NUMBER_KEYS = ['phone', 'agent_phone', 'rrn', 'agent_rrn', 'serial', 'account'];
const NAME_KEYS = ['name', 'agent', 'agent_rel', 'bank', 'holder'];

/**
 * 번호 칸 · 이름 칸에 붙여 넣은 글을 서버가 받는 꼴로 다듬어요(설치 전 점검 TEXT-1 · TEXT-2 · TEXT-X): 카톡 · 명함 · 사업자등록증에서
 * 온 글은 눈에는 맞는데 거절됐어요. 화면이 칸을 떠날 때와 보내기 전에 같이 써요.
 * - 둘 다: 보이지 않는 글자(너비 없는 빈칸 · 방향 표시 · BOM)는 빼고, 전각은 반각으로, 여러 줄표는 '-'로.
 * - 전화번호: 점은 '-'로, 맨 앞의 +82는 0으로. 이름: ㈜ · ㈱ · ㈔는 (주) · (사)로, 가운뎃점 여럿은 '·'로, 풀어 쓴 한글은 모아 써요.
 * 메모 · 주소 같은 다른 칸은 그대로예요(그림 글자는 보이지 않는 글자로 이어져 있어요). 두 번 다듬어도 같아요.
 */
export function cleanField(key, value) {
  const num = NUMBER_KEYS.includes(key);
  if (typeof value !== 'string' || !(num || NAME_KEYS.includes(key))) return value;
  const t = value.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/[\uff01-\uff5e]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\u2010-\u2015\u2212]/g, '-');
  if (key.endsWith('phone')) return t.replace(/\./g, '-').replace(/^\s*\+82[\s-]*(?:\(0\)|0)?[\s-]*/, '0');
  if (num) return t;
  const n = t.replace(/[㈜㈱]/g, '(주)').replace(/㈔/g, '(사)').replace(/[\u318d\u30fb\u2027\u2022]/g, '·').normalize('NFC');
  // 늘어난 글이 칸 상한(40)을 넘으면 그대로 둬요: 화면이 바로 막는 편이 [접수 확정] 뒤에 서버가 거절하는 것보다 나아요.
  return n.length > 40 ? value : n;
}

/**
 * 보낼 묶음(손님 · 접수 정보)의 글 칸을 모두 cleanText · cleanField로 다듬은 새 묶음. multiline은 줄바꿈을 남길 칸 이름들이에요.
 * 글이 아닌 값(켜기 · 숫자)은 그대로 두고, 받은 묶음은 고치지 않아요.
 */
export function cleanGroup(obj, multiline) {
  const multi = Array.isArray(multiline) ? multiline : [];
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) out[k] = typeof v === 'string' ? cleanField(k, cleanText(v, multi.includes(k))) : v;
  return out;
}

/**
 * 다음 주소 검색 창(/pc/addr.html)이 돌려준 값으로 택배주소 한 줄을 만들어요(사장님 기본 검사 ⑥).
 * 도로명을 고르면 다음 예시처럼 동(…동·로·가)과 아파트 이름을 괄호에 덧붙이고, 지번을 고르면 지번만 써요.
 * 줄바꿈·조절 글자는 빈칸 하나로 바꾸고, 칸 상한(200) 안에 상세주소 자리를 남겨요. 주소가 없으면 빈 글.
 */
export function addrText(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return '';
  const s = (v, max) => [...String(typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()]
    .slice(0, max).join('').trim();
  const jibun = d.type === 'J';
  const base = jibun ? s(d.jibun, 120) || s(d.road, 120) : s(d.road, 120) || s(d.jibun, 120);
  if (!base) return '';
  const ex = [];
  if (!jibun && s(d.road, 120)) {
    const b = s(d.bname, 20);
    if (b && /[동로가]$/.test(b)) ex.push(b);
    const bd = s(d.building, 30);
    if (bd && d.apt === 'Y') ex.push(bd);
  }
  const zone = typeof d.zone === 'string' && /^\d{5}$/.test(d.zone) ? `[${d.zone}] ` : '';
  return `${zone}${base}${ex.length ? ` (${ex.join(', ')})` : ''}`;
}

/** 내가 연 주소 창의 표(addrNonce)가 맞을 때만 주소 한 줄, 아니면 빈 글(다른 탭·다른 창 값은 무시). */
export function addrPick(d, nonce) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return '';
  if (typeof nonce !== 'string' || !/^[0-9a-f]{16,64}$/.test(nonce) || d.n !== nonce) return '';
  return addrText(d);
}

/** 주소 창 하나에 붙이는 새 표(32자 16진수). */
export function addrNonce() {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}

/** 이름 규칙을 쓰는 칸 → 틀렸을 때 글. */
export const NAME_RULE = {
  'cust.name': '고객명은 한글·영문으로만 적어 주세요',
  'cust.agent': '법정대리인(대표) 이름은 한글·영문으로만 적어 주세요',
  'cust.agent_rel': '관계는 한글·영문으로만 적어 주세요',
  'deal.bank': '은행은 한글·영문으로만 적어 주세요',
  'deal.holder': '예금주는 한글·영문으로만 적어 주세요',
};

/** 하이픈·빈칸을 뺀 숫자들. 숫자 말고 다른 글자가 있으면 null. */
function digits(s) {
  const d = String(s == null ? '' : s).replace(/[-\s]/g, '');
  return /^[0-9]*$/.test(d) ? d : null;
}

/** 일련번호 다듬기: 빈칸·하이픈을 빼고 영문 대문자로. 영문·숫자 4~20자가 아니면 ''. */
export function normSerial(s) {
  const n = String(s == null ? '' : s).replace(/[-\s]/g, '').replace(/[a-z]/g, (c) => c.toUpperCase());
  return /^[A-Z0-9]{4,20}$/.test(n) ? n : '';
}

/** 전화번호를 장부 꼴로(약속 1-3): 11자리 3-4-4, 10자리 3-3-4(02는 2-4-4), 9자리 02만 2-3-4. 아니면 null. */
export function phoneShape(s) {
  const d = digits(s);
  if (!d || d[0] !== '0') return null;
  const seoul = d.startsWith('02');
  const cut = (a, b) => `${d.slice(0, a)}-${d.slice(a, a + b)}-${d.slice(a + b)}`;
  if (d.length === 11 && !seoul) return cut(3, 4);
  if (d.length === 10) return seoul ? cut(2, 4) : cut(3, 3);
  if (d.length === 9 && seoul) return cut(2, 3);
  return null;
}

/** 손님 전화번호로 받는지: 숫자 10~11자리이고 0으로 시작. */
function phoneOk(s) {
  const d = digits(s);
  return !!d && d.length >= 10 && d.length <= 11 && d[0] === '0';
}

/** 주민번호(외국인 등록번호 포함)·법인번호 확인. 법인은 숫자 13자리만 봐요. */
export function rrnOk(s, corp) {
  const d = digits(s);
  if (!d || d.length !== 13) return false;
  if (corp) return true;
  const c = d[6];
  const century = '1256'.includes(c) ? 1900 : '3478'.includes(c) ? 2000 : 0;
  if (!century) return false;
  const y = century + Number(d.slice(0, 2)), m = Number(d.slice(2, 4)), day = Number(d.slice(4, 6));
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  return !!days && day >= 1 && day <= days;
}

/**
 * 구분은 '개인'인데 주민번호로 보면 만 19세가 안 된 손님인지(화면이 [접수] 때 한 번 물어요. 막지는 않아요).
 * today는 한국 날짜 'YYYY-MM-DD'(화면이 줘요). 세기는 rrnOk와 같아요. 주민번호나 날짜를 못 읽으면 false.
 */
export function minorAsAdult(cust, today) {
  const c = cust || {};
  const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(today == null ? '' : today));
  if (c.kind !== '개인' || !t || !rrnOk(c.rrn, false)) return false;
  const d = digits(c.rrn);
  const y = ('1256'.includes(d[6]) ? 1900 : 2000) + Number(d.slice(0, 2)), m = Number(d.slice(2, 4)), day = Number(d.slice(4, 6));
  const tm = Number(t[2]), td = Number(t[3]);
  // 만 나이: 올해 생일이 아직이면 한 살 빼요.
  const age = Number(t[1]) - y - (tm < m || (tm === m && td < day) ? 1 : 0);
  return age < 19;
}

/**
 * 접수에 단가표 값을 붙일 견적인지: 모바일 견적만이고, 유심만 접수는 아니에요(상담에서 자리만 채운 단말의 값이라
 * 남기지 않아요, 전체 점검 SLIP-1).
 */
export function priceWanted(sale, deal) {
  return !!sale && sale.sk === '모바일' && !(deal && deal.usim_only);
}

/**
 * 유심만 접수를 인쇄하기 전에 묻는 글(전체 점검 SLIP-1): 종이에는 상담에서 자리만 채운 단말과 그 할부 금액이 찍혀요.
 * doc = 인쇄할 것의 이름('서식지' · '견적서·안내장'). 접수 칸의 인쇄와 접수 상세의 다시 인쇄가 같은 글로 물어요.
 */
export function usimPrintAsk(doc) {
  return `유심만 접수예요. ${doc}에 상담에서 고른 단말·할부 금액이 찍혀요. 그래도 인쇄할까요?`;
}

/**
 * 접수 칸에 적어 둔 것이 있는지(전체 점검 UX-1 · APPSALES-3): [새 상담]·[이어서 …]가 말없이 지우지 않게 물을지 봐요.
 * sl = 접수 칸 상태({stage, unsure, cust, deal}). what 'all'은 손님까지, 'deal'은 접수 정보만 봐요([이어서 …]는 손님을 남겨요).
 * 접수가 끝났으면(done) 없음. 확인 한 장·답을 못 받음·앞 접수가 들어갔을 수 있음이면 있음. 손님의 구분 고르기는 세지 않아요.
 */
export function dirty(sl, what) {
  if (!sl || sl.stage === 'done') return false;
  if (sl.stage === 'sum' || sl.stage === 'fail' || sl.unsure) return true;
  const has = (o, skip) => Object.keys(o || {}).some((k) => k !== skip && o[k] !== '' && o[k] !== false && o[k] != null);
  // 하나뿐이라 화면이 저절로 고른 대리점(sl.agencyAuto)은 사람이 적은 것이 아니라서 세지 않아요(전체 점검 UX-8).
  const auto = !!sl.agencyAuto && !!sl.deal && sl.deal.agency === sl.agencyAuto;
  return has(sl.deal, auto ? 'agency' : '') || (what !== 'deal' && has(sl.cust, 'kind'));
}

/**
 * 대리점 칸을 저절로 고를 값(전체 점검 UX-8): 이 통신사의 대리점이 하나뿐이고 아직 고르지 않았으면 그 대리점, 아니면 ''.
 * 둘 이상이면 사람이 골라요. 사람이 일부러 [고르기]로 되돌린 대리점(off)은 다시 고르지 않아요. 고른 값이 켜진 목록에
 * 있는지는 서버가 그대로 봐요.
 */
export function autoAgency(choices, cur, off) {
  const list = Array.isArray(choices) ? choices : [];
  const one = list.length === 1 && !cur && typeof list[0] === 'string' ? list[0] : '';
  return one && one === off ? '' : one;
}

/** 대리인 칸 넷(미성년자 · 법인일 때만 보이고, 그때는 모두 채워야 해요). */
const AGENT_FIELDS = ['cust.agent', 'cust.agent_rel', 'cust.agent_phone', 'cust.agent_rrn'];

/**
 * 꼭 채워야 하는 칸인지(전체 점검 SLIP-12: 화면이 칸 이름 옆에 '필수'를 붙여요). 화면에 보이는 칸에만 물어요:
 * 고객명 · 전화번호 · 주민번호 · 대리점, 보일 때의 대리인 칸 넷과 전 통신사, 일련번호([일련번호는 개통실이 채워요] · 유심만이
 * 아닐 때). 구분은 늘 골라져 있어서 표시하지 않아요. check가 비었다고 거절하는 칸과 같아요.
 */
export function mustFill(fid, deal) {
  if (fid === 'cust.kind') return false;
  if (fid === 'deal.serial') return !(deal && (deal.serial_later || deal.usim_only));
  if (fid === 'deal.prev_car' || AGENT_FIELDS.includes(fid)) return true;
  const f = SLIP_FIELDS.find((x) => x.id === fid);
  return !!(f && f.req);
}

/**
 * 대리점 고르기 목록이 비었을 때 칸 아래 글(PC, 전체 점검 SLIP-12): 목록을 못 받았으면 관리자가 아니라 연결을 말하고,
 * 받았는데 이 통신사에 켜진 대리점이 없으면 관리자에게, 아직 견적이 없으면 통신사를 고르라고 해요.
 */
export function agencyEmptyNote(hasLists, hasSale) {
  if (!hasLists) return '목록을 받지 못했어요. 연결을 확인하고 [접수]를 다시 눌러 주세요';
  return hasSale ? '이 통신사의 대리점 목록이 없어요. 관리자에게 알려 주세요' : '상담에서 통신사를 고르면 나와요';
}

/** 접수가 끝난 칸의 [같은 손님으로 …] 단추 이름: 상담의 [이어서 세컨 상담] → '같은 손님으로 세컨 상담'(PC · 앱이 같아요, 전체 점검 UX-11). */
export function nextSameLabel(label) {
  return `같은 손님으로 ${String(label == null ? '' : label).replace(/^이어서 /, '')}`.trim();
}

/**
 * p의 답을 ms 밀리초만 기다려요(전체 점검 UX-9): 그 안에 오면 그 답(실패도 그대로 던져요), 아니면 late. 늦게 온 답 · 실패는 버려요.
 * 꼭 필요하지 않은 일(접수에 붙일 인쇄 값 만들기)이 멈춘 연결에서 [접수]를 끝없이 붙잡지 않게 해요.
 */
export function waitOr(p, ms, late) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve(late), ms);
    Promise.resolve(p).then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });
}

/**
 * 지우기 전에 묻는 글. 답을 못 받은 접수가 있으면 [내 접수]부터 보라고 해요. what 'logout'은 PC [로그아웃]이에요(2차 점검
 * MSEAMPC-1 · MSEAMPC-2): price(저장하지 않은 단가표 설정이 있음)도 지워진다고 말하고, sl이 null이면 접수 칸은 비어 있어요.
 */
export function leaveAsk(sl, what, price = false) {
  const next = what === 'deal';
  const out = what === 'logout';
  if (sl && (sl.stage === 'fail' || sl.unsure)) {
    const also = out && price ? '저장하지 않은 단가표 설정도 지워져요. ' : '';
    return `${also}보낸 접수가 들어갔을 수 있어요. [내 접수]에서 확인한 뒤 ${out ? '로그아웃할까요?' : next ? '이어서 상담할까요?' : '새 상담을 할까요?'}`;
  }
  if (out) {
    const lost = !sl ? '저장하지 않은 단가표 설정이' : price ? '적던 접수와 저장하지 않은 단가표 설정이' : '적던 접수가';
    return `${lost} 지워져요. 로그아웃할까요?`;
  }
  return next ? '적어 둔 접수 정보를 지우고 이어서 상담할까요? 손님 정보는 그대로 둬요.'
    : '적어 둔 손님·접수 정보를 모두 지우고 새 상담을 할까요?';
}

/** 30분 동안 손대지 않아 지운 뒤 접수 칸에 남기는 한 줄(전체 점검 UX-3 · SLIP-7). 손님 값은 넣지 않아요. */
export const IDLE_NOTE = '30분 동안 입력이 없어서 적어 둔 손님·접수 정보를 지웠어요. 다시 적어 주세요.';
/**
 * 답을 못 받은 접수(서버에 들어갔을 수 있음)를 30분 지우기가 지웠을 때의 한 줄(전체 점검 2차 MFLOWSALE-1): 다시 적어 보내면 새
 * 접수라, 유심만 · 개통실이 채워요 · 유선 접수는 겹침을 못 봐서 두 번 들어가요. 그래서 [내 접수]부터 보라고 해요.
 */
export const IDLE_UNSURE = '30분 동안 입력이 없어서 적어 둔 손님·접수 정보를 지웠어요. 보낸 접수가 들어갔을 수 있으니 다시 적기 전에 [내 접수]에서 먼저 확인해 주세요.';

/** 숫자를 끝 keep자리만 두고 *로(숫자 아닌 글자는 그대로). */
function starsDigits(s, keep) {
  const total = (s.match(/[0-9]/g) || []).length;
  let seen = 0;
  return s.replace(/[0-9]/g, (c) => (++seen > total - keep ? c : '*'));
}

/** 가리기(약속 1-5, 서버 mask와 같은 값). kind: name · phone · rrn · corp · account · addr. */
export function mask(kind, s) {
  const t = String(s == null ? '' : s).trim();
  const ch = Array.from(t);
  if (kind === 'name') {
    if (ch.length <= 1) return t;
    if (ch.length === 2) return ch[0] + '*';
    return ch[0] + '*'.repeat(ch.length - 2) + ch[ch.length - 1];
  }
  if (kind === 'phone') {
    const p = phoneShape(t);
    if (!p) return starsDigits(t, 4);
    const [a, b, c] = p.split('-');
    return `${a}-${'*'.repeat(b.length)}-${c}`;
  }
  if (kind === 'rrn' || kind === 'corp') {
    const d = t.replace(/[^0-9]/g, '');
    if (d.length !== 13 || d.length !== ch.filter((c) => c !== '-').length) return '*'.repeat(ch.length);
    return kind === 'rrn' ? `${d.slice(0, 6)}-${d[6]}******` : `${d.slice(0, 6)}-*******`;
  }
  if (kind === 'account') {
    const total = (t.match(/[0-9]/g) || []).length;
    let i = 0;
    return t.replace(/[0-9]/g, (c) => (++i <= 3 || i > total - 2 ? c : '*'));
  }
  if (kind === 'addr') return ch.length <= 12 ? t : ch.slice(0, 12).join('').trimEnd() + '…';
  return '*'.repeat(ch.length);
}

/**
 * 검사(약속 1-1의 3·4번)에서 처음 걸린 것 → {field, msg} | null. 서버 check와 같은 차례·같은 글이에요:
 * 손님 → 결제 → 상품 → 대리점 → 전 통신사 → 일련번호 → 금액. 대리점이 켜진 목록에 있는지·같은 일련번호는 서버가 봐요.
 */
export function check(body) {
  const b = body || {}, c = b.cust || {}, s = b.sale || {}, d = b.deal || {};
  const fail = (field, msg) => ({ field, msg });
  const corp = c.kind === '법인';
  if (!str(c.name).trim()) return fail('cust.name', '고객명을 적어 주세요');
  if (!nameOk(c.name, corp)) return fail('cust.name', NAME_RULE['cust.name']);
  if (!str(c.phone).trim()) return fail('cust.phone', '전화번호를 적어 주세요');
  if (!phoneOk(c.phone)) return fail('cust.phone', '전화번호는 0으로 시작하는 10~11자리예요');
  if (!str(c.rrn).trim()) return fail('cust.rrn', corp ? '법인번호를 적어 주세요' : '주민번호를 적어 주세요');
  if (!rrnOk(c.rrn, corp)) return fail('cust.rrn', corp ? '법인번호를 확인해 주세요' : '주민번호를 확인해 주세요');
  if (c.kind === '미성년자' || corp) {
    const empty = ['agent', 'agent_rel', 'agent_phone', 'agent_rrn'].find((k) => !str(c[k]).trim());
    if (empty) return fail('cust.' + empty, '법정대리인(대표) 정보를 모두 적어 주세요');
    if (!nameOk(c.agent)) return fail('cust.agent', NAME_RULE['cust.agent']);
    if (!nameOk(c.agent_rel)) return fail('cust.agent_rel', NAME_RULE['cust.agent_rel']);
    if (!phoneOk(c.agent_phone)) return fail('cust.agent_phone', '대리인 연락처를 확인해 주세요');
    // 미성년자의 부모도 법인의 대표도 사람이라 주민번호 규칙으로 봐요.
    if (!rrnOk(c.agent_rrn, false)) return fail('cust.agent_rrn', '대리인 주민번호를 확인해 주세요');
  }
  if (!str(s.pay)) return fail('sale.pay', '현금/할부를 골라 주세요');
  if (!str(s.dc)) return fail('sale.dc', '공시/선약을 골라 주세요');
  const wired = s.sk === '유선';
  if (wired) {
    if (!str(s.plan).trim() && !str(s.dev).includes('기타')) return fail('sale.plan', '인터넷 상품을 골라 주세요');
  } else {
    if (!str(s.plan).trim()) return fail('sale.plan', '요금제를 골라 주세요');
    if (!d.usim_only && !str(s.dev).trim()) return fail('sale.dev', '단말을 골라 주세요');
  }
  if (!str(d.agency).trim()) return fail('deal.agency', '대리점을 골라 주세요');
  if (!wired) {
    if (s.typ === '이동' && !PREV_CARS.includes(d.prev_car)) return fail('deal.prev_car', '전 통신사를 골라 주세요');
    if (!d.usim_only && !d.serial_later) {
      if (!str(d.serial).trim()) return fail('deal.serial', '일련번호를 적거나 [일련번호는 개통실이 채워요]를 눌러 주세요');
      if (!normSerial(d.serial)) return fail('deal.serial', '일련번호를 확인해 주세요');
    }
    if (!d.usim_only) {
      const n = (k) => Number(s[k]) || 0;
      // 추가지원금은 출고가 − 공시지원금까지예요(계산 파일의 한도, 서버와 같아요, 전체 점검 2차 MFLOWSALE-2).
      if (n('ext') > Math.max(0, n('price') - n('sup'))) return fail('sale.ext', '추가지원금이 출고가 − 공시지원금보다 커요. 상담을 다시 계산해 주세요');
      // 계산 파일처럼 출고가 − 공시 − 추가가 0 아래면 0이에요(지원금이 출고가보다 큰 단말).
      const left = Math.max(0, n('price') - n('sup') - n('ext')) - n('cardAmt') - n('cash');
      // 현금 결제는 계산 파일이 10원 아래를 버려서(사장님 기본 검사) 0~9원 남을 수 있어요. 할부는 꼭 맞아요.
      const ok = s.pay === '현금' ? left >= 0 && left <= 9 : left === n('P');
      if (!ok) return fail('sale', '금액이 계산과 달라요. 상담을 다시 계산해 주세요');
    }
  }
  // 은행·계좌·예금주는 비워도 되고, 적었으면 오타를 봐요(유선도).
  if (str(d.bank).trim() && !nameOk(d.bank)) return fail('deal.bank', NAME_RULE['deal.bank']);
  if (str(d.account).trim() && !accountOk(d.account)) return fail('deal.account', '계좌는 숫자와 -만 적어 주세요');
  if (str(d.holder).trim() && !nameOk(d.holder, corp)) return fail('deal.holder', NAME_RULE['deal.holder']);
  return null;
}

/**
 * 상담 견적 → 접수 몸의 sale(약속 1-1): 모바일·세컨은 Q.cur, 유선(S.mode 'w')은 QW.cur의 약속 칸만 + wcar(유선만 S.wcar) + color(S.color).
 * 견적이 없거나 통신사가 없거나 모바일·세컨·유선이 아니면 null. 없는 칸은 글 ''·금액 0이에요(D는 쓰지 않아요, 부르는 꼴을 맞춰 둬요).
 */
export function saleOf(D, S, Q, QW) {
  const wired = !!S && S.mode === 'w';
  const cur = wired ? QW && QW.cur : Q && Q.cur;
  if (!cur || !cur.car || !SKS.includes(cur.sk)) return null;
  const sale = {};
  // 상담 글 칸([변경판매] 등)에 붙여 넣은 TAB도 다듬어요: 서버가 '보낸 내용이 맞지 않아요'로만 거절해요(SLIP-9와 같아요).
  for (const k of SALE_TEXT) sale[k] = cleanText(cur[k] == null ? '' : String(cur[k]));
  for (const k of SALE_MONEY) sale[k] = Math.round(Number(cur[k]) || 0);
  sale.wcar = wired ? String(S.wcar || '') : '';
  sale.color = String((S && S.color) || '');
  return sale;
}

/** [접수 확정] 전 마지막 확인 한 장의 줄 → [[칸 이름, 보이는 값]…]. 가리지 않은 값이라 화면에만 보여요(설계 5-2). */
export function summary(body) {
  const b = body || {}, c = b.cust || {}, s = b.sale || {}, d = b.deal || {};
  const rows = [];
  const add = (k, v) => { if (v) rows.push([k, v]); };
  const wired = s.sk === '유선';
  add('구분', str(c.kind));
  add('고객명', str(c.name).trim());
  add('전화번호', phoneShape(c.phone) || str(c.phone));
  add(c.kind === '법인' ? '법인번호' : '주민번호', str(c.rrn));
  if (c.kind === '미성년자' || c.kind === '법인') {
    add('대리인', str(c.agent) + (str(c.agent_rel) ? `(${c.agent_rel})` : ''));
    add('대리인 연락처', phoneShape(c.agent_phone) || str(c.agent_phone));
    add('대리인 주민번호', str(c.agent_rrn));
  }
  add('택배주소', str(c.addr));
  // 유심만 접수는 상담에서 고른 단말이 자리만 채운 것이라(견적은 단말이 있어야 나와요), 단말·색상·결제 금액을 보이지 않아요.
  const usim = !wired && !!d.usim_only;
  add('상품', [`${str(s.car)} ${str(s.typ)}`.trim(), ...(usim ? ['유심만'] : [str(s.dev), str(s.color)])].filter(Boolean).join(' · '));
  add('요금제', str(s.planFull) || str(s.plan));
  // 접수하면 고칠 수 없으니 고른 상품을 다 보여요(설치 전 점검): 유선은 TV · 셋톱 · 결합 · 원스톱까지(PCSLIP-2), 모바일·세컨은
  // 보험(없으면 '없음')과 고른 부가까지(PCSLIP-4). 보험은 단말에 맞춰 저절로 골라지고 유심만이어도 장부에 들어가요.
  if (wired) {
    add('TV', str(s.ins));
    add('셋톱', str(s.a1));
    add('TV2', str(s.a2));
    add('TV2 셋톱', str(s.a3));
    add('결합', str(s.benefit));
    add('원스톱', str(s.chg) ? '적용' : '');
  } else {
    add('보험', str(s.ins) || '없음');
    add('부가', [str(s.a1), str(s.a2), str(s.a3)].filter(Boolean).join(' · '));
  }
  if (!wired && !usim) {
    add('결제', [str(s.pay), str(s.dc)].filter(Boolean).join(' · '));
    if (s.pay === '현금') add('현금가', won(s.cash) + '원');
    else add('할부원금', won(s.P) + '원');
    // 선납 · 카드사 할부로 빠진 금액이 보여야 할부원금 · 현금가가 왜 그만큼인지 알아요(MONEY-1 · PCSLIP-8).
    if (s.pay !== '현금' && Number(s.cash) > 0) add('선납 현금', won(s.cash) + '원');
    if (Number(s.cardAmt) > 0) add('제휴카드', won(s.cardAmt) + '원(카드사 할부)');
  }
  add('대리점', str(d.agency));
  if (!wired) {
    if (s.typ === '이동') add('전 통신사', str(d.prev_car));
    if (d.usim_only) add('일련번호', '유심만' + (str(d.usim) ? `(${d.usim})` : ''));
    else {
      add('일련번호', d.serial_later ? '개통실이 채워요' : normSerial(d.serial) || str(d.serial));
      add('유심', str(d.usim));
    }
  }
  add('판매루트', str(d.route));
  add('특이사항', str(d.note));
  add('판매 메모', str(d.memo));
  const paid = [['현금', d.cash_in], ['이체', d.transfer], ['추입', d.extra_in]].filter(([, v]) => Number(v) > 0);
  add('받은 돈', paid.map(([k, v]) => `${k} ${won(v)}원`).join(' · '));
  add('계좌', [str(d.bank), str(d.account), str(d.holder)].filter(Boolean).join(' '));
  return rows;
}

const supAmt = (edit) => `자료 ${won(Math.round(Number(edit.auto) || 0))}원 → ${won(Math.round(Number(edit.now) || 0))}원`;
const supTag = (edit) => `[공시 고침: ${supAmt(edit)}]`;

/**
 * 특이사항 맨 앞에 붙일 표시들(붙일 차례대로, 없으면 빈 목록). 장부에 자리가 없어 말없이 빠지던 것을 판매사가 적은 글 앞에 붙여 보내요.
 * 접수 몸의 다른 칸은 그대로라 개통실이 확인 한 장 · 접수 상세 · 장부 특이사항에서 봐요:
 * - 공시 고침: 공시지원금을 손으로 고쳐 `opt.sup`가 `{ auto, now }`(자료 값 · 고친 값)일 때(전체 점검 CONSULT-15 · CALC-5)
 * - 변경판매 글: 모바일·세컨에서 상담 [변경판매]에 적은 약속(요금제 바꾸기 등). 유선의 `chg`는 원스톱이라 빼요(설치 전 점검 HANDSELL-2)
 * - 제휴카드 카드가: 모바일·세컨에서 카드사 할부로 빠진 금액이 있을 때. 유심만은 단말 돈을 보내지 않아 빼요(설치 전 점검 PCSLIP-8)
 * - 추가판매 글(`opt.wextra`) · TV2 셋톱: 유선만(PCSLIP-2)
 * 모두 '['로 시작해서 '='로 시작하는 글을 적어도 장부가 셈으로 읽지 않아요.
 */
export function noteMarks(sale, deal, opt) {
  const s = sale || {}, o = opt || {};
  const marks = o.sup ? [supTag(o.sup)] : [];
  if (s.sk === '유선') {
    const more = cleanText(o.wextra).trim();
    if (more) marks.push(`[추가판매: ${more}]`);
    if (str(s.a3)) marks.push(`[TV2 셋톱: ${s.a3}]`);
  } else {
    const chg = cleanText(s.chg).trim();
    if (chg) marks.push(`[변경판매: ${chg}]`);
    if (Number(s.cardAmt) > 0 && !(deal && deal.usim_only)) marks.push(`[제휴카드 카드가 ${won(s.cardAmt)}원]`);
  }
  return marks;
}

/** 상담의 약속 글 칸(noteMarks가 붙이는 둘): 화면 이름과 비운 값. 추가판매의 월 요금 · 해지 · 해지일은 그 글에 딸려서 같이 비워요. */
const WORDS = {
  chg: { name: '변경판매', blank: { chg: '' } },
  wx: { name: '추가판매', blank: { wx: '', chWxFee: 0, chWx: false, chWdX: '' } },
};
const wordsText = (v) => cleanText(v).trim();

/**
 * 상담 S에 지금 적힌 약속 글 {상담 칸: 글}(빈 칸은 빼요). 지금 판매구분에서 안 보이는 칸도 봐요: 판매구분을 바꿔 접수하면 그 글은 특이사항에
 * 가지 않은 채 칸에 남아요. 접수할 때 담아 두고 다음 손님으로 넘어갈 때 wordsLeft로 봐요(설치 전 점검 HANDSELL-2 다시 검토).
 */
export function wordsOf(S) {
  const out = {};
  for (const id of Object.keys(WORDS)) {
    const text = wordsText(S && S[id]);
    if (text) out[id] = text;
  }
  return out;
}

/**
 * 앞 손님 접수 때의 약속 글(words = wordsOf 값)이 상담 S의 칸에 그대로 남았으면 {ids: 그 칸들, blank: S에 덮어쓸 빈 값, note: 접수 칸에 보일
 * 한 줄}, 아니면 null. 다음 손님 상담을 먼저 만들며 글을 고친 칸은 그 손님 글이라 남겨요. 받은 상담은 고치지 않아요.
 */
export function wordsLeft(S, words) {
  const ids = Object.keys(WORDS).filter((id) => words && words[id] && wordsText(S && S[id]) === words[id]);
  if (!ids.length) return null;
  return {
    ids,
    blank: Object.assign({}, ...ids.map((id) => WORDS[id].blank)),
    note: `앞 손님 때 적은 ${ids.map((id) => `[${WORDS[id].name}]`).join(' · ')} 글은 상담에서 지웠어요. 이 손님과도 약속했으면 다시 적어 주세요.`,
  };
}

/** 표시들을 맨 앞에 붙인 글의 글자들(자르기 전). 이미 맨 앞에 있는 표시는 떼고 붙여서 두 번 붙지 않아요. */
function markFull(note, marks) {
  let t = str(note);
  for (;;) {
    const m = marks.find((x) => t.startsWith(x));
    if (!m) break;
    t = t.slice(m.length).replace(/^ /, '');
  }
  return Array.from([...marks, t].filter(Boolean).join(' '));
}

/** 표시들(noteMarks)을 맨 앞에 붙인 특이사항. 서버 상한(500자)에 맞춰 뒤를 잘라요. 표시가 없으면 받은 글 그대로예요. */
export function markNote(note, marks) {
  const list = (marks || []).filter(Boolean);
  return list.length ? markFull(note, list).slice(0, 500).join('') : note;
}

/**
 * 표시를 붙이느라 500자를 넘어 끝이 잘릴 때의 알림 줄, 아니면 빈 글(접수하면 고칠 수 없으니 보내기 전에 줄일 수 있게요).
 * 공시 고침 줄(supWarn)이 있으면 화면은 그 줄에 같이 알려서 이 줄은 쓰지 않아요.
 */
export function markWarn(note, marks) {
  const list = (marks || []).filter(Boolean);
  const cut = list.length ? markFull(note, list).length - 500 : 0;
  return cut > 0 ? `특이사항 맨 앞에 표시를 붙이느라 끝 ${cut}자가 잘렸어요. 특이사항을 줄여 주세요.` : '';
}

/**
 * 확인 한 장의 알림 줄: 공시지원금을 손으로 고쳤을 때만 글, 아니면 빈 글(알리기만 해요, 접수는 막지 않아요).
 * `note`(판매사가 적은 특이사항)를 주면, 표시를 붙이느라 500자를 넘어 끝이 잘릴 때 몇 자가 잘렸는지도 알려요
 * (접수하면 고칠 수 없으니 보내기 전에 줄일 수 있게요). `marks`는 같이 붙는 표시 전부(없으면 공시 고침 하나)예요.
 */
export function supWarn(edit, note, marks) {
  if (!edit) return '';
  const cut = markFull(note, marks || [supTag(edit)]).length - 500;
  return `공시지원금을 직접 고쳤어요: ${supAmt(edit)}`
    + (cut > 0 ? ` · 이 표시를 붙이느라 특이사항 끝 ${cut}자가 잘렸어요. 특이사항을 줄여 주세요.` : '');
}

/**
 * 유심만 접수에 보험이 들어갈 때 확인 한 장의 알림 줄, 아니면 빈 글(설치 전 점검 PCSLIP-4). 보험은 상담에서 고른 단말에 맞춰 저절로
 * 골라져요. 자급제 단말이면 유심만 개통에도 들 수 있어서 저절로 빼지 않고 알리기만 해요. 유선의 ins 칸은 TV라 보지 않아요.
 */
export function usimInsWarn(sale, deal) {
  const s = sale || {};
  if (s.sk === '유선' || !str(s.ins) || !(deal && deal.usim_only)) return '';
  return `유심만 접수인데 보험(${s.ins})이 들어가요. 아니면 상담에서 보험을 빼 주세요`;
}

const WCAR_SHORT = { SKB: 'SK', KT: 'KT', LGUPLUS: 'LG' };

/** 대리점 목록 열쇠(약속 2-5, 1-3의 '통신사'): 모바일·세컨은 sale.car, 유선은 wcar를 짧은 글로(기타 유선은 sale.car). 서버 car_short와 같아요. */
export function carShort(sale) {
  const s = sale || {};
  const car = str(s.car).trim();
  if (s.sk !== '유선') return car;
  return WCAR_SHORT[str(s.wcar).trim()] || car;
}

/**
 * 번호이동인데 전 통신사가 새 통신사와 같을 때 확인 한 장의 알림 줄, 아니면 빈 글(설치 전 점검 HANDSELL-7). 3사 비교로 통신사를 바꿔도
 * 전 통신사 칸은 그대로라, 같은 통신사 손님(기변)이 번호이동 지원금으로 접수될 수 있어요. 알리기만 해요: 검사(check)는 서버와 같아야 해요.
 */
export function sameCarWarn(body) {
  const s = (body && body.sale) || {}, d = (body && body.deal) || {};
  if (s.sk === '유선' || s.typ !== '이동' || !str(d.prev_car) || d.prev_car !== carShort(s)) return '';
  return '전 통신사가 새 통신사와 같아요. 기변이 아닌지 봐 주세요';
}

/** 나감 종류의 화면 글(서버 `out_kind_text`와 같아요). */
const OUT_KIND_TEXT = { sale: '판매', return: '반품', lost: '분실' };

/** 재고 자리 글: 이동 중·고객분출은 그 상태를, 아니면 내 매장(직원은 `here`, 개통실은 고른 매장 이름 `placeName`)인지. */
function stockText(st, placeName) {
  const place = str(st.place_name);
  if (st.state === 'transit') return `이동 중인 폰이에요(${place}에서)`;
  if (st.state === 'customer_out') return `${place} 고객분출 폰이에요`;
  if (st.here || (placeName && place === placeName)) return '이 매장 재고예요';
  return `다른 매장(${place}) 재고예요`;
}

/** 그 번호가 어느 폰인지: 부르는 이름(없으면 모델명)과 색. 이름을 모르는 폰이면 ''. 옆 상자의 번호를 넣은 것을 바로 알게요(FLOWALL-4). */
function stockModel(st) {
  const m = st.model || {};
  return [str(m.pet_name) || str(m.model_name), str(m.colour)].filter(Boolean).join(' ');
}

/**
 * 일련번호 칸 아래 한 줄(약속 2-4의 답): 재고 자리와 어느 폰인지(없으면 나간 폰) · 30일 안 겹침. 막지 않아요(설계 5-3). 답이 없으면 ''.
 * 번호 꼴로 브랜드를 모르면(shape: 'unknown') 서버가 재고에서 찾지 않았으니 '재고에 없는 번호예요'(오타 · 입고부터)라고 하지
 * 않고 꼴이 달라 맞춰 보지 못했다고 해요(전체 점검 2차 FLOWS-4).
 */
export function serialText(ans, placeName) {
  if (!ans) return '';
  const st = ans.stock;
  const out = ans.out;
  const parts = st
    ? [stockText(st, str(placeName)), stockModel(st)].filter(Boolean)
    : ans.shape === 'unknown'
      ? ['갤럭시 7자리 · 아이폰 10자리가 아니라 재고와 맞춰 보지 못했어요(워치·태블릿이면 그대로 접수해요)']
      : [out ? `이미 나간 번호예요(${OUT_KIND_TEXT[out.kind] || str(out.kind)})` : '재고에 없는 번호예요', '그대로 접수할 수 있어요'];
  if (ans.dup) parts.push(`이미 접수된 번호예요(${str(ans.dup.no)})`);
  return parts.join(' · ');
}

/** 접수 결과의 장부 상태 글(SlipView.ledger, 약속 1-2). */
export function ledgerText(ledger) {
  const l = ledger || {};
  if (l.state === 'sent') return Number.isInteger(l.row) ? `장부에 들어갔어요(${l.row}줄)` : '장부에 들어갔어요';
  if (l.state === 'wait') return '장부에 넣는 중이에요';
  if (l.state === 'stuck') return '장부에 못 넣었어요. 개통실에 알려 주세요';
  return '';
}

/**
 * 접수가 끝난 칸에 보일 '어느 매장 · 누구 이름으로 들어갔는지' 한 줄(서버 답의 store · seller 그대로, 전체 점검 CRITIC-2).
 * 판매사는 매장을 고르지 않아서(서버가 오늘 출근한 매장으로 정해요) 보낸 바로 뒤에 확인할 수 있게 해요. 둘 다 없으면 ''.
 */
export function filedText(v) {
  const s = v || {};
  const parts = [];
  if (str(s.store).trim()) parts.push(`매장 ${str(s.store).trim()}`);
  if (str(s.seller).trim()) parts.push(`판매자 ${str(s.seller).trim()}`);
  return parts.join(' · ');
}
