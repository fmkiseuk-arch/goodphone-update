// 접수 칸에 붙인 글의 앱 쪽 순수 규칙이에요(설계 4-4 · 4-3): 손님 글이 갈 칸과, 일련번호 칸에 붙인 글. 화면 · 저장소 · 시계를 쓰지 않아요.
// 손님 글을 나누는 규칙은 PC와 같은 파일(customer-split.js)이에요. 붙인 글은 손님 정보라 여기도 slip.js도 기록 · 저장소 · 오류 글에 안 남겨요.
// 시험은 ui-test/app-extra.test.mjs에 있어요.
import { CUST_BOXES, joinIds } from './customer-split.js';
import { numbersIn, oneNumber, splitCustomer, tidy } from './paste-read.js';
import { BACK_RRN } from './paste-rules.js';
import { normSerial } from './slip-fields.js';

/** customer-split.js의 칸 이름 → 접수 칸. */
export const fidOf = (key) => `${['bank', 'account', 'holder', 'serial', 'usim'].includes(key) ? 'deal' : 'cust'}.${key}`;
/** 손님 글을 붙이면 나누는 칸이에요. 일련번호 칸은 번호만 넣고(serialPaste), 유심 칸은 지금처럼 그대로예요. */
export const SPLIT_AT = CUST_BOXES.map(fidOf);
const NOT_FOUND = '이 글에서 일련번호를 못 찾았어요(갤럭시 7자리 숫자, 아이폰 10자리)';

/** 일련번호로 볼 수 있는 토막인가요(손님의 전화 · 주민번호는 아니에요). */
function serialLike(s) {
  const { phone, rrn } = splitCustomer(s).values;
  return !!normSerial(s) && !phone && !rrn;
}

/**
 * 일련번호 칸에 붙인 글 → `{value, note}`: 번호가 하나면 그 번호만, 여럿이거나 없으면 value는 ''이고 note가 까닭이에요(칸은 그대로 둬요).
 * 다른 글 없이 번호 같은 토막 하나뿐이거나 짧은 글이면 null이에요(지금처럼 그대로 들어가고, 맞는지는 서버가 봐요).
 * 떼어 적은 주민번호는 올해(year)로 나이를 보고 먼저 이어요: 안 이으면 뒤 일곱 자리가 일련번호로 들어가고 서버에도 가요. '주민번호: 뒷자리 …'처럼
 * 뒷자리만 적은 것도 먼저 지워요.
 */
export function serialPaste(pasted, year) {
  const text = joinIds(tidy(pasted), year).replace(BACK_RRN, ' ');
  const one = oneNumber(text);
  if (one) return { value: one, note: '' };
  const all = numbersIn(text).filter((n) => normSerial(n) === n && serialLike(n));
  if (all.length > 1) {
    return { value: '', note: `번호가 ${all.length}개예요(${all.slice(0, 3).join(' · ')}${all.length > 3 ? ' …' : ''}). 팔 폰의 번호 하나만 붙여 주세요` };
  }
  return pasted.trim().length < 4 || serialLike(text) ? null : { value: '', note: NOT_FOUND };
}
