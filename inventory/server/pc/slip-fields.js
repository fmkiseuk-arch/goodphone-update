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
 */
export function nameOk(s) {
  const t = String(s == null ? '' : s).trim();
  return /^[가-힣A-Za-z\s.,&·()'-]+$/.test(t) && /[가-힣A-Za-z]/.test(t);
}

/** 계좌: 숫자·하이픈·빈칸만, 숫자가 하나는 있어야 해요(서버 account_ok와 같아요). */
export function accountOk(s) {
  const t = String(s == null ? '' : s).trim();
  return /^[0-9\s-]+$/.test(t) && /[0-9]/.test(t);
}

/** 칠 때 바로 거르는 칸의 갈래: 이름 규칙 칸 'name', 계좌 'account', 아니면 ''. */
export function typeKind(fid) {
  return NAME_RULE[fid] ? 'name' : fid === 'deal.account' ? 'account' : '';
}

/** 칠 때 바로 빼는 글자(화면이 써요, 한글을 조합하는 중에는 부르지 않아요): 이름 칸은 숫자, 계좌는 숫자·하이픈·빈칸 말고 전부. */
export function typeFilter(fid, s) {
  const t = String(s == null ? '' : s);
  const k = typeKind(fid);
  if (k === 'name') return t.replace(/[0-9０-９]/g, '');
  if (k === 'account') return t.replace(/[^0-9\s-]/g, '');
  return t;
}

/** 글자를 뺐을 때 칸 아래에 잠깐 보이는 글. */
export const TYPE_NOTE = { name: '숫자는 쓸 수 없어요(한글·영문만)', account: '계좌는 숫자와 -만 써요' };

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
  if (!nameOk(c.name)) return fail('cust.name', NAME_RULE['cust.name']);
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
  if (str(d.holder).trim() && !nameOk(d.holder)) return fail('deal.holder', NAME_RULE['deal.holder']);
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
  for (const k of SALE_TEXT) sale[k] = cur[k] == null ? '' : String(cur[k]);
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
  add('상품', [`${str(s.car)} ${str(s.typ)}`.trim(), str(s.dev), str(s.color)].filter(Boolean).join(' · '));
  add('요금제', str(s.planFull) || str(s.plan));
  if (!wired) {
    add('결제', [str(s.pay), str(s.dc)].filter(Boolean).join(' · '));
    if (s.pay === '현금') add('현금가', won(s.cash) + '원');
    else add('할부원금', won(s.P) + '원');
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

/**
 * 공시지원금을 손으로 고친 접수의 특이사항(전체 점검 CONSULT-15 · CALC-5): `edit`가 `{ auto, now }`(자료 값 · 고친 값)이면
 * 맨 앞에 '[공시 고침: 자료 ○원 → ○원]'을 붙여요. 접수 몸은 그대로라 개통실이 확인 한 장 · 접수 상세 · 장부 특이사항에서 봐요.
 * 서버 상한(500자)에 맞춰 뒤를 잘라요. 이미 붙어 있으면 다시 붙이지 않고, 고치지 않았으면(`edit` 없음) 받은 글 그대로예요.
 */
export function supMark(note, edit) {
  if (!edit) return note;
  return supFull(note, edit).slice(0, 500).join('');
}

/** 표시를 맨 앞에 붙인 글의 글자들(자르기 전). */
function supFull(note, edit) {
  const mark = `[공시 고침: ${supAmt(edit)}]`;
  const t = str(note);
  return Array.from(t.startsWith(mark) ? t : (t ? `${mark} ${t}` : mark));
}

/**
 * 확인 한 장의 알림 줄: 공시지원금을 손으로 고쳤을 때만 글, 아니면 빈 글(알리기만 해요, 접수는 막지 않아요).
 * `note`(판매사가 적은 특이사항)를 주면, 표시를 붙이느라 500자를 넘어 끝이 잘릴 때 몇 자가 잘렸는지도 알려요
 * (접수하면 고칠 수 없으니 보내기 전에 줄일 수 있게요).
 */
export function supWarn(edit, note) {
  if (!edit) return '';
  const cut = supFull(note, edit).length - 500;
  return `공시지원금을 직접 고쳤어요: ${supAmt(edit)}`
    + (cut > 0 ? ` · 이 표시를 붙이느라 특이사항 끝 ${cut}자가 잘렸어요. 특이사항을 줄여 주세요.` : '');
}

const WCAR_SHORT = { SKB: 'SK', KT: 'KT', LGUPLUS: 'LG' };

/** 대리점 목록 열쇠(약속 2-5, 1-3의 '통신사'): 모바일·세컨은 sale.car, 유선은 wcar를 짧은 글로(기타 유선은 sale.car). 서버 car_short와 같아요. */
export function carShort(sale) {
  const s = sale || {};
  const car = str(s.car).trim();
  if (s.sk !== '유선') return car;
  return WCAR_SHORT[str(s.wcar).trim()] || car;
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

/** 일련번호 칸 아래 한 줄(약속 2-4의 답): 재고 자리(없으면 나간 폰) · 30일 안 겹침. 막지 않아요(설계 5-3). 답이 없으면 ''. */
export function serialText(ans, placeName) {
  if (!ans) return '';
  const st = ans.stock;
  const out = ans.out;
  const parts = st
    ? [stockText(st, str(placeName))]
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
