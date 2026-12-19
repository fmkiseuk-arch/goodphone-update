// 판매 ④ 관리자 [자료] ⑯ 단가표의 순수 도우미(화면을 읽지 않아요): 설정 ↔ 입력 글, 올린 결과 글.
// 추가금은 화면에서 만원으로 적고 원으로 저장해요(설계 5-4). 검사는 서버 `price::store::conf_put`과 같은 field를 줘요.
import { manText } from './price-calc.js';

const MONEY_MAX = 100_000_000;
const NAME_MAX = 80;
const AGENCY_MAX = 60;
const MEMO_MAX = 200;
export const CARS = ['SK', 'KT', 'LG'];
export const TYPS = [['all', '모두'], ['mnp', '이동'], ['chg', '기변']];
const TYP_KEYS = TYPS.map(t => t[0]);

/** 만원 글 → 원(소수 넷째 자리까지, ±1억 원 안). `15만`·`+2`도 받아요. 틀리면 null. */
export function manToWon(text) {
  const t = String(text ?? '').replace(/[,\s]/g, '').replace(/만$/, '');
  const m = t.match(/^([+-]?)(\d+)(?:\.(\d{1,4}))?$/);
  if (!m) return null;
  const won = Number(m[2]) * 10000 + Number((m[3] || '').padEnd(4, '0') || 0);
  if (won > MONEY_MAX) return null;
  return m[1] === '-' ? -won : won;
}

/** 원 글(`77,000`·`77000원`) → 원. 틀리면 null. */
export function wonOf(text) {
  const t = String(text ?? '').replace(/[,\s원]/g, '');
  return /^\d{1,9}$/.test(t) ? Number(t) : null;
}

/** 원 → 만원 입력 글(`30000` → `3`, `-5000` → `-0.5`). */
function manInput(won) {
  const t = manText(won);
  return t === '0원' ? '0' : t.replace(/만$/, '');
}

const comma = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** 설정 → 화면 입력 글. */
export function confForm(conf) {
  const c = conf || {};
  return {
    v: c.v || 0,
    store_region: { ...(c.store_region || {}) },
    matches: (c.matches || []).map(m => ({ dev: m.dev, name: m.name })),
    extra: (c.extra || []).map(x => ({
      car: x.car, agency: x.agency, name: x.name, typ: x.typ, fee: comma(x.fee), add: manInput(x.add), memo: x.memo || '',
    })),
    conds: (c.conds || []).map(x => ({
      name: x.name, car: x.car || '', agency: x.agency || '', typ: x.typ, add: manInput(x.add), memo: x.memo || '',
    })),
  };
}

const ctl = /\p{Cc}/u;
/** 모두 빈 줄인지(통신사·유형 고르기는 보지 않아요). 저장 몸의 줄 번호는 빈 줄을 뺀 차례예요. */
export const blankRow = row => Object.entries(row).every(([k, v]) => k === 'car' || k === 'typ' || String(v ?? '').trim() === '');

/**
 * 입력 글 → 저장 몸. 모두 빈 줄은 버리고 번호는 남은 줄로 세요. → {body, err: {field, msg}|null}
 * placeIds(켜진 매장 번호 목록)를 주면 그 밖 매장의 지역은 빼요(꺼진 매장 지역은 서버가 받지 않아요).
 */
export function formBody(form, placeIds) {
  let err = null;
  const fail = (field, msg) => {
    if (!err) err = { field, msg };
  };
  const txt = (v, at, max, need, what) => {
    const s = String(v ?? '').trim();
    if (need && !s) fail(at, `${what}을(를) 적어 주세요`);
    else if ([...s].length > max) fail(at, `${what}은(는) ${max}자까지예요`);
    else if (ctl.test(s)) fail(at, `${what}에 쓸 수 없는 글자가 있어요`);
    return s;
  };
  const add = (v, at) => {
    const w = manToWon(v);
    if (w === null) fail(at, '추가금은 만원 단위 숫자로 적어요(소수 넷째 자리까지)');
    return w;
  };
  const store_region = {};
  const live = placeIds ? new Set(placeIds.map(String)) : null;
  for (const [k, v] of Object.entries(form.store_region || {})) if (v && (!live || live.has(k))) store_region[k] = v;
  const matches = [];
  (form.matches || []).filter(r => !blankRow(r)).forEach((r, i) => {
    const at = `matches.${i}`;
    const dev = txt(r.dev, `${at}.dev`, NAME_MAX, true, '상담 단말 이름');
    const name = txt(r.name, `${at}.name`, NAME_MAX, true, '단가표 기종 이름');
    if (dev && matches.some(m => m.dev === dev)) fail(`${at}.dev`, '같은 상담 단말 이름이 두 번 있어요');
    matches.push({ dev, name });
  });
  const extra = [];
  (form.extra || []).filter(r => !blankRow(r)).forEach((r, i) => {
    const at = `extra.${i}`;
    const car = CARS.includes(r.car) ? r.car : (fail(`${at}.car`, '통신사를 골라 주세요'), r.car);
    const agency = txt(r.agency, `${at}.agency`, AGENCY_MAX, true, '대리점');
    const name = txt(r.name, `${at}.name`, NAME_MAX, true, '단가표 기종 이름');
    const typ = TYP_KEYS.includes(r.typ) ? r.typ : (fail(`${at}.typ`, '유형을 골라 주세요'), r.typ);
    const fee = wonOf(r.fee);
    if (fee === null || fee < 1 || fee > MONEY_MAX) fail(`${at}.fee`, '요금제 월정액을 원으로 적어 주세요(예: 77,000)');
    const a = add(r.add, `${at}.add`);
    const memo = txt(r.memo, `${at}.memo`, MEMO_MAX, false, '메모');
    extra.push({ car, agency, name, typ, fee, add: a, memo });
  });
  const conds = [];
  (form.conds || []).filter(r => !blankRow(r)).forEach((r, i) => {
    const at = `conds.${i}`;
    const name = txt(r.name, `${at}.name`, NAME_MAX, true, '조건 이름');
    const car = ['', ...CARS].includes(r.car || '') ? r.car || '' : (fail(`${at}.car`, '통신사를 골라 주세요'), r.car);
    const agency = txt(r.agency, `${at}.agency`, AGENCY_MAX, false, '대리점');
    const typ = TYP_KEYS.includes(r.typ) ? r.typ : (fail(`${at}.typ`, '유형을 골라 주세요'), r.typ);
    const a = add(r.add, `${at}.add`);
    const memo = txt(r.memo, `${at}.memo`, MEMO_MAX, false, '메모');
    if (name && conds.some(c => c.name === name && c.car === car && c.agency === agency)) {
      fail(`${at}.name`, '이름·통신사·대리점이 같은 줄이 이미 있어요');
    }
    conds.push({ name, car, agency, typ, add: a, memo });
  });
  return { body: { v: form.v || 0, store_region, matches, extra, conds }, err };
}

/** 올린 결과 → 보여 줄 줄들(지역마다 수, 마지막 줄은 지난 판과 견준 것). */
export function summaryLines(r) {
  const out = [];
  for (const [region, s] of Object.entries((r && r.summary) || {})) {
    out.push(`${region}: 기종 ${s.models}줄 · 가격 칸 ${s.cells} · 재고없음 ${s.out} · 문의 ${s.ask} · 부가 ${s.addons} · 읽지 못한 줄 ${s.skipped}`);
  }
  const d = r && r.diff;
  out.push(d
    ? `지난 판과 견주면: 새 기종 ${d.added_n} · 빠진 기종 ${d.removed_n} · 바뀐 가격 칸 ${d.changed_cells}`
    : '처음 올린 단가표예요');
  return out;
}

/** 지난 판 목록의 한 줄 요약: '서울 기종 12 · 충청 기종 9'. */
export function tableLine(t) {
  return Object.entries((t && t.summary) || {}).map(([region, s]) => `${region} 기종 ${(s && s.models) || 0}`).join(' · ');
}

/** 파일 크기 글: 1MB 넘으면 소수 한 자리 MB, 아니면 KB(올림). */
export function sizeText(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1_048_576) return `${Math.round(n / 104_857.6) / 10}MB`;
  return `${Math.max(1, Math.ceil(n / 1024))}KB`;
}

/** 올릴 파일 검사(서버에 보내기 전에): '' = 괜찮아요. */
export const FILE_MAX = 16 * 1_048_576;
export function fileCheck(name, size) {
  if (!/\.(xlsx|xlsm)$/i.test(String(name || ''))) return '엑셀 파일(.xlsx · .xlsm)만 올려요';
  if (!(size > 0)) return '빈 파일이에요';
  if (size > FILE_MAX) return '파일이 너무 커요(16MB까지)';
  return '';
}

/** 올리기 실패 → 보여 줄 글. */
export function upErrText(e) {
  const x = e || {};
  if (x.code === 'price_file' && x.reason === 'not_xlsx') return '엑셀 파일이 아니거나 깨졌어요. 엑셀에서 다시 저장해 주세요';
  if (x.code === 'price_file' && x.reason === 'too_big') return '엑셀 안의 표가 너무 커요';
  if (x.code === 'too_large' || x.status === 413) return '파일이 너무 커요(16MB까지)';
  return String(x.message || '올리지 못했어요');
}
