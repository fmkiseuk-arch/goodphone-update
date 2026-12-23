// 접수 칸에 붙인 글의 순수 규칙이에요(설계 4-4 · 4-3): 손님 글은 칸마다 나눠 넣고, 일련번호 칸에는 번호만 넣어요. 화면 · 저장소 · 시계를 쓰지 않아요.
// 글을 읽는 것은 paste-read.js, 칸의 규칙은 slip-fields.js예요(둘 다 PC와 같은 파일). 붙인 글은 손님 정보라 여기도 slip.js도 기록 · 저장소 ·
// 오류 글에 안 남겨요. 시험은 ui-test/app-extra.test.mjs에 있어요.
import { numbersIn, oneNumber, splitCustomer } from './paste-read.js';
import { SLIP_FIELDS, cleanField, minorAsAdult, normSerial } from './slip-fields.js';

/** splitCustomer의 열쇠 → 접수 칸 · 알림에 쓰는 이름(알림에 적는 차례). */
const PARTS = [
  ['name', 'cust.name', '이름'], ['phone', 'cust.phone', '전화'], ['rrn', 'cust.rrn', '주민번호'], ['addr', 'cust.addr', '주소'],
  ['agent', 'cust.agent', '대리인'], ['agent_rel', 'cust.agent_rel', '관계'], ['agent_phone', 'cust.agent_phone', '대리인 전화'],
  ['agent_rrn', 'cust.agent_rrn', '대리인 주민번호'], ['bank', 'deal.bank', '은행'], ['account', 'deal.account', '계좌'],
  ['holder', 'deal.holder', '예금주'], ['serial', 'deal.serial', '일련번호'], ['usim', 'deal.usim', '유심'],
];
/** 손님 글을 붙이면 나누는 칸이에요. 일련번호 칸은 번호만 넣고(serialPaste), 유심 칸은 지금처럼 그대로예요. */
export const SPLIT_AT = PARTS.map(([, fid]) => fid).filter((fid) => fid !== 'deal.serial' && fid !== 'deal.usim');
const AGENT = PARTS.filter(([key]) => key.startsWith('agent')).map(([, fid]) => fid);
const REST_MAX = 200;
const NOT_FOUND = '이 글에서 일련번호를 못 찾았어요(갤럭시 7자리 숫자, 아이폰 10자리)';

const maxOf = (fid) => (SLIP_FIELDS.find((f) => f.id === fid) || {}).max || Infinity;
const valueOf = (now, fid) => { const [group, key] = fid.split('.'); return String(now[group][key] ?? '').trim(); };
/** 이름표들 뒤의 '을'/'를' · '은'/'는'. */
const tail = (names, [yes, no]) => { const s = names.join(' · '); return s + ((s.charCodeAt(s.length - 1) - 0xac00) % 28 ? yes : no); };

/**
 * 글을 보고 바꿀 구분(없으면 null). '개인'은 처음 값이라 확실할 때만 바꿔요: 법인번호가 있거나, 주민번호가 미성년자면서 대리인도 적혀 있을 때.
 * 그래야 대리인 칸이 보여요. 법인번호는 생년월일처럼 보이는 것이 많아서(110111-…) 이름표로 봐요.
 */
function kindFor(text, v, cust, today) {
  if (cust.kind !== '개인') return null;
  const typed = String(cust.rrn || '').trim();
  if (v.rrn && !typed && /법인\s*(?:등록)?\s*번호/.test(text)) return '법인';
  return (v.agent || v.agent_phone || v.agent_rrn) && minorAsAdult({ kind: '개인', rrn: typed || v.rrn }, today) ? '미성년자' : null;
}

/**
 * 붙인 손님 글로 어느 칸에 무엇을 넣을지(칸은 안 바꿔요). 든 정보가 하나 이하면 null이에요(지금처럼 그 칸에 그대로 들어가요).
 * `now`는 지금 적힌 값 `{cust, deal}`, `can(칸, 구분)`은 그 구분일 때 적을 수 있는 칸인지, `today`는 한국 날짜예요.
 * 돌려줘요: `puts`(넣을 `[{fid, value}]`), `kind`(바꿀 구분, 없으면 null), `text`(알림 줄들: 넣은 것 · 그대로 둔 칸 · 못 넣은 글).
 */
export function splitPlan(text, now, can, today) {
  const { values, rest } = splitCustomer(text);
  const got = PARTS.filter(([key]) => values[key]);
  if (got.length < 2) return null;
  const kind = kindFor(text, values, now.cust, today);
  const kindNow = kind || now.cust.kind;
  const puts = [], put = [], kept = [], out = [];
  let hidden = false;
  for (const [key, fid, label] of got) {
    const name = fid === 'cust.rrn' && kindNow === '법인' ? '법인번호' : label;
    const value = cleanField(key, values[key]);
    const room = can(fid, kindNow);
    if (room && valueOf(now, fid)) kept.push(name);
    else if (room && value.length <= maxOf(fid)) { puts.push({ fid, value }); put.push(name); }
    else { out.push(`${name} ${value}`); if (!room && AGENT.includes(fid)) hidden = true; }
  }
  const left = [...out, ...rest].join(' / ').replace(/[\ue000-\uf8ff]/g, ' ');
  return {
    puts, kind,
    text: [
      put.length && `${tail(put, '을를')} 나눠 넣었어요`,
      kind && (kind === '법인' ? '법인번호가 있어서 구분을 법인으로 바꿨어요' : '주민번호로 보면 미성년자라 구분을 미성년자로 바꿨어요'),
      kept.length && `${tail(kept, '은는')} 이미 적혀 있어서 그대로 뒀어요`,
      left && `이 글은 못 넣었어요: ${left.slice(0, REST_MAX)}${left.length > REST_MAX ? '…' : ''}`,
      hidden && '대리인을 넣으려면 구분을 미성년자나 법인으로 바꾸고 다시 붙여 주세요',
    ].filter(Boolean),
  };
}

/** 나눠 넣은 것을 되돌려요(`now`를 바꿔요): 넣은 값 그대로인 칸만 비우고, 바꾼 구분은 대리인 칸이 다 비었을 때만 돌려요(사람이 적은 것이 안 가려지게). */
export function splitUndo(now, { puts, kind }) {
  for (const { fid, value } of puts) {
    const [group, key] = fid.split('.');
    if (now[group][key] === value) now[group][key] = '';
  }
  if (kind && now.cust.kind === kind && AGENT.every((fid) => !valueOf(now, fid))) now.cust.kind = '개인';
}

/** 일련번호로 볼 수 있는 토막인가요(손님의 전화 · 주민번호는 아니에요). */
function serialLike(s) {
  const { phone, rrn } = splitCustomer(s).values;
  return !!normSerial(s) && !phone && !rrn;
}

/**
 * 일련번호 칸에 붙인 글 → `{value, note}`: 번호가 하나면 그 번호만, 여럿이거나 없으면 value는 ''이고 note가 까닭이에요(칸은 그대로 둬요).
 * 다른 글 없이 번호 같은 토막 하나뿐이거나 짧은 글이면 null이에요(지금처럼 그대로 들어가고, 맞는지는 서버가 봐요).
 */
export function serialPaste(text) {
  const one = oneNumber(text);
  if (one) return { value: one, note: '' };
  const all = numbersIn(text).filter((n) => normSerial(n) === n && serialLike(n));
  if (all.length > 1) {
    return { value: '', note: `번호가 ${all.length}개예요(${all.slice(0, 3).join(' · ')}${all.length > 3 ? ' …' : ''}). 팔 폰의 번호 하나만 붙여 주세요` };
  }
  return String(text).trim().length < 4 || serialLike(text) ? null : { value: '', note: NOT_FOUND };
}
