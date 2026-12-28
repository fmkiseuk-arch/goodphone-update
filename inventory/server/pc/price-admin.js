// 판매 ④ 관리자 [자료] ⑯ 단가표의 순수 도우미(화면을 읽지 않아요): 설정 ↔ 입력 글, 올린 결과 글.
// 추가금은 화면에서 만원으로 적고 원으로 저장해요(설계 5-4). 검사는 서버 `price::store::conf_put`과 같은 field를 줘요.
import { manText, REGIONS } from './price-calc.js';
import { fmtKst } from './logic.js';

/** 금액의 끝(원). 서버 `slip::body::MONEY_MAX`와 같아요: 꼭 1억 원(10000만)도 화면에서 먼저 막아요(점검 PCADMIN-10). */
const MONEY_MAX = 99_999_999;
/** 추가금이 이보다 크면(원) 저장하기 전에 한 번 물어요: 5천 원을 5000으로 적으면 5,000만 원이 돼요. */
const ADD_ASK = 2_000_000;
/** 추가 조건 요금제 월정액의 가장 작은 값(원). 77처럼 만원으로 적은 값을 걸러요(서버 `conf_put`과 같아요). */
const FEE_MIN = 1000;
const NAME_MAX = 80;
const AGENCY_MAX = 60;
const MEMO_MAX = 200;
export const CARS = ['SK', 'KT', 'LG'];
export const TYPS = [['all', '모두'], ['mnp', '이동'], ['chg', '기변']];
const TYP_KEYS = TYPS.map(t => t[0]);

/** 만원 글 → 원(소수 넷째 자리까지, ±1억 원 아래). `15만`·`+2`도 받아요. 틀리면 null. */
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
    else if (fee < FEE_MIN) fail(`${at}.fee`, '요금제 월정액은 원으로 적어요(77 → 77,000)');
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

/** 저장할 몸(formBody의 body)에 200만 원이 넘는 추가금이 있으면 저장하기 전에 물을 글, 없으면 ''(점검 PCADMIN-10). */
export function bigAddQuestion(body) {
  const big = [...body.extra, ...body.conds].map(r => r.add).filter(won => Math.abs(won) > ADD_ASK);
  if (!big.length) return '';
  const texts = [...new Set(big)].map(won => `${(won / 10_000).toLocaleString('ko-KR', { maximumFractionDigits: 4 })}만 원`);
  return `추가금 ${texts.join(' · ')}이 맞나요? 추가금은 만원 단위예요(5천 원은 0.5)`;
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

const own = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);

/**
 * 이미 올린 파일(지문이 같은 것)을 또 올렸을 때의 경고 한 줄. same = 서버 답의 `same_as` {table_id, at}(없으면 null).
 * 어제 파일을 잘못 고른 것을 알아채게 해요(막지 않아요). 같은 판이 없거나 값이 이상하면 ''.
 */
export function sameFileText(same) {
  const id = Number(same && same.table_id);
  const at = Number(same && same.at);
  if (!Number.isInteger(id) || id < 1 || !Number.isFinite(at)) return '';
  return `판 ${id}(${fmtKst(at)})과 같은 파일이에요. 오늘 파일이 맞는지 확인해 주세요`;
}

/**
 * 올린 결과의 경고 줄(막지 않아요, 올리기는 그대로 저장돼요): 이미 올린 파일과 같음 · 못 찾은 지역 탭 ·
 * 기종을 한 줄도 읽지 못한 탭. 요약이 없는 답에는 지역 경고를 지어내지 않아요. → 글 목록(없으면 []).
 */
export function uploadWarns(r) {
  const out = [];
  const same = sameFileText(r && r.same_as);
  if (same) out.push(same);
  const sum = r && r.summary;
  if (!sum || typeof sum !== 'object') return out;
  for (const region of REGIONS) {
    if (!own(sum, region)) out.push(`'시세표 ${region}' 탭을 찾지 못했어요 — ${region} 매장 상담에는 단가가 나오지 않아요`);
    else if (!(Number(sum[region] && sum[region].models) > 0)) {
      out.push(`'시세표 ${region}' 탭에서 기종을 한 줄도 읽지 못했어요(머리 줄을 확인해 주세요)`);
    }
  }
  return out;
}

/** 읽지 못한 줄 하나의 글. 머리 줄을 찾지 못한 탭은 줄 번호가 0이라 번호 없이 까닭만 보여요. */
export function skipLine(s) {
  const x = s || {};
  if (!(Number(x.row) > 0)) return String(x.why || '');
  return `${x.row}번 줄${x.col ? ` ${x.col}칸` : ''}: ${x.why}`;
}

/** 지금 단가표(판 내용 book)의 기종 이름: 통신사마다 + 모두(all). 지역 탭을 모두 모아 가나다 차례로. */
export function bookNames(book) {
  const sets = { SK: new Set(), KT: new Set(), LG: new Set() };
  const regions = (book && book.regions) || {};
  for (const key of Object.keys(regions)) {
    for (const b of (regions[key] && regions[key].blocks) || []) {
      for (const row of (b && b.rows) || []) {
        for (const car of CARS) {
          const n = row && own(row.names, car) ? row.names[car] : '';
          if (n) sets[car].add(String(n));
        }
      }
    }
  }
  const out = { all: new Set() };
  for (const car of CARS) {
    out[car] = [...sets[car]].sort();
    for (const n of sets[car]) out.all.add(n);
  }
  return { SK: out.SK, KT: out.KT, LG: out.LG, all: [...out.all].sort() };
}

/**
 * 지금 단가표에 없는 기종 이름을 적은 설정 줄(경고만, 저장은 막지 않아요). 상담 계산은 이름이 글자 그대로 같아야 맞아요:
 * 기종 맞추기는 어느 통신사 칸에든 그 이름이 있어야 하고, 추가 조건은 그 통신사 칸에 있어야 해요.
 * conf는 저장된 설정이나 화면 입력 글(confForm 꼴). 이름이 빈 줄은 보지 않아요. 단가표가 없으면 빈 목록.
 * → {matches: [줄…], extra: [줄…]}(넣은 줄 그대로)
 */
export function staleNames(conf, book) {
  if (!conf || !book || !book.regions) return { matches: [], extra: [] };
  const names = bookNames(book);
  const nameOf = r => String((r && r.name) ?? '').trim();
  const miss = (list, r) => !!nameOf(r) && !list.includes(nameOf(r));
  return {
    matches: (conf.matches || []).filter(r => miss(names.all, r)),
    extra: (conf.extra || []).filter(r => miss(own(names, r && r.car) && r.car !== 'all' ? names[r.car] : [], r)),
  };
}

/** 없는 이름 줄(staleNames 결과) → 올린 결과에 보일 경고 글. 같은 이름은 한 번, 많으면 앞 10개만. 없으면 []. */
export function staleLines(st) {
  const s = st || {};
  const show = list => {
    const u = [...new Set(list)];
    return u.slice(0, 10).join(' · ') + (u.length > 10 ? ` 외 ${u.length - 10}개` : '');
  };
  const m = (s.matches || []).map(r => String(r.name ?? '').trim());
  const x = (s.extra || []).map(r => `${r.car} ${String(r.name ?? '').trim()}`);
  const out = [];
  if (m.length) out.push(`기종 맞추기에 지금 단가표에 없는 이름이 있어요: ${show(m)}`);
  if (x.length) out.push(`추가 조건에 지금 단가표에 없는 이름이 있어요: ${show(x)}`);
  return out;
}

/**
 * 방금 올린 결과 상자 맨 위의 경고 줄: 올린 파일의 경고(uploadWarns) + 설정의 없는 기종 이름(stale = staleNames 결과,
 * 견주지 못했으면 null). → 글 목록(없으면 []).
 */
export function resultWarns(r, stale) {
  return [...uploadWarns(r), ...staleLines(stale).map(l => `${l}. 아래 단가표 설정에서 고쳐 주세요`)];
}

/**
 * 올린 뒤 알림 글. 결과 상자에 경고 줄이 하나라도 있으면(resultWarns: 지역 탭 · 같은 파일 · 설정의 없는 이름)
 * '아래 경고를 확인해 주세요'로 끝나요. 없는 이름은 올린 뒤 다시 그릴 때 알아서, 그 전에는 stale 없이(null) 불러요.
 */
export function upDoneText(r, stale) {
  return `단가표 판 ${r.table_id}을(를) 올렸어요. 지금부터 이 판을 써요`
    + (resultWarns(r, stale).length ? '. 아래 경고를 확인해 주세요' : '');
}

/** 판을 바꾸는 두 물음([단가표 파일 올리기] · [이 판 쓰기])의 같은 끝 글: 누가 언제부터 새 판을 쓰는지. */
export const PRICE_SWITCH_NOTE = '지금부터 새 상담은 이 판을 써요. 열려 있는 상담은 [새로 보기]를 눌러야 바뀌어요';
/** [단가표 파일 올리기]의 물음. name = 고른 파일 이름. */
export const upQuestion = name => `'${name}'을(를) 지금 단가표로 올릴까요? ${PRICE_SWITCH_NOTE}`;
/** [이 판 쓰기]의 물음. t = 지난 판 한 줄 {table_id, file_name}. */
export const useQuestion = t => `판 ${t.table_id}(${t.file_name})을(를) 지금 단가표로 쓸까요? ${PRICE_SWITCH_NOTE}`;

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
