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
/** 한 사람(한 계좌)의 칸들: 섞이면 안 돼요. */
const AGENT_KEYS = ['agent', 'agent_rel', 'agent_phone', 'agent_rrn'];
const BANK_KEYS = ['bank', 'account', 'holder'];
/** 못 넣은 글은 이만큼 보여요. */
const LOST_LONG = 300;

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

// ── 누구의 글인지 ──
// 빈칸은 아홉 개까지만 봐요({0,9}): 시트의 빈 칸 수천 개가 이어진 글에서 화면이 멈추지 않게요.

const ID13 = '\\d{6}\\s?-?\\s?\\d{7}(?!\\d)';
/** '법인(등록)번호'라고 적은 이름표. */
const CORP = '법인\\s?(?:등록)?\\s?번호';
/** 법인번호의 앞자리(등기소의 번호예요). */
const CORP_HEAD = /^(?:1[1-9]|2[0-2])/;
/** 주민번호와 법인번호를 같이 적은 이름표: 어느 쪽인지는 번호를 봐요. */
const EITHER = /주민\s?(?:등록)?\s?(?:번호)?\s?[(/·,]\s?법인\s?(?:등록)?\s?(?:번호)?\)?(?:\s?(?:등록)?\s?번호)?/g;
/** 이름 뒤에 적은 관계(이시험 모 010-…). */
const TIE = /(?<![가-힣])(?!관계|보호자|대리인|친권자)([가-힣]{2,4})[^\S\n]{1,9}(모친?|부친?|엄마|아빠|어머[니님]|아버[지님])(?=[^\S\n]{0,9}(?:[\n,/|:(\d+]|$|연락처|전화|번호|휴대폰|핸드폰|주민))/g;
/** 손님 것이라고 적은 이름표(고객명: · [가입자] · 명의자 김가상). 대화방에서 붙인 글의 '[시험 손님]'처럼 앞에 다른 말이 있으면 아니에요. */
const OWN = '(?:^|\\n|[^가-힣\\w\\s])\\s{0,9}(?:고객|손님|가입자|명의자|개통자|신청[자인]|계약자|구매자|회원|본인|자녀|미성년자?|상호|법인명|업체명)(?:님|분)?의?\\s?(?:명|성함|성명|이름|정보|인적사항|연락처|전화번호|전화|휴대폰|핸드폰|번호)?\\s{0,9}';
const quote = name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** splitCustomer가 헷갈리는 글을 뜻이 같은 뚜렷한 꼴로 바꿔요. */
function ready(text, at, now) {
  let plain = tidy(text).replace(EITHER, '등록번호')
    .replace(/(임시|안심)\s?(?:전화\s?)?번호[^\S\n]{0,9}:?[^\S\n]{0,9}(?=\d)/g, '$1번호: ')
    .replace(/[^\S\n]{0,9},?[^\S\n]{0,9}(?=010\s?끝\s?(?:번호|자리))/g, '\n')
    .replace(/((?:법정\s?)?대리인|보호자|친권자)[^\S\n]{0,9}\(?(모친?|부친?|엄마|아빠|어머[니님]|아버[지님])\)?(?=[^\S\n]{0,9}:?[^\S\n]{0,9}\d)/g, '관계: $2\n$1');
  // 신청한 사람을 먼저 적었어도 개통할 사람이 손님이에요
  const asker = plain.search(/신청[자인]/);
  const opener = plain.search(/(?:개통자|명의자|가입자)(?:님|\s?(?:성함|성명|이름|명))?\s{0,9}[:=]?\s{0,9}(?!본인|동일|상동)[가-힣]{2,4}(?![가-힣])/);
  if (asker >= 0 && /[가-힣]{2}|\d{3}/.test(plain.slice(asker + 3, Math.max(opener, 0)))) plain = `${plain.slice(opener)}\n${plain.slice(0, opener)}`;
  // 대리인 칸에 붙인 '이시험 모'는 어머니 이시험이에요. 적힌 손님의 이름이면 그 손님의 어머니고요
  return at.startsWith('agent') ? plain.replace(TIE, (all, name, rel) => (flat('name', name) === flat('name', now.name) ? all : `${name}(${rel})`)) : plain;
}

/** 글에서 법인번호라고 적은 번호들(적힌 그대로): 이름표의 바로 뒤나 다음 줄, 표에서는 이름표 아래 칸이에요. */
function corpNumbers(plain) {
  const beside = new RegExp(`(?:${CORP}[^\\S\\n]{0,9}[:=]?[^\\S\\n]{0,9}|^[^\\S\\n]{0,9}${CORP}[^\\S\\n]{0,9}[:=]?\\n[^\\S\\n]{0,9})(${ID13})`, 'gm');
  const rows = plain.split('\n').map(line => line.split('\t'));
  const under = rows.slice(1).flatMap((row, i) => row.filter((cell, j) => new RegExp(`^\\s{0,9}${CORP}\\s{0,9}$`).test(rows[i][j] || '') && new RegExp(`^\\s{0,9}${ID13}\\s{0,9}$`).test(cell)));
  return [...new Set([...[...plain.matchAll(beside)].map(m => m[1]), ...under.map(cell => cell.trim())])];
}

/**
 * 손님 글을 읽고 구분과 붙인 칸(at)을 보고 누구의 것인지 정해요 → {values: 칸마다의 값, lost: 못 넣는 글들, missing: 지금 구분에 없는 칸들,
 * note: 왜 그 칸인지, sign: 글로 보면 맞는 구분(뚜렷할 때만)}. 잘못 넣으면 남의 번호로 개통하게 돼서, 모르는 것은 lost로 가요.
 */
function readCustomer(text, at, now) {
  const { kind, today } = now;
  const lost = [];
  const missing = new Set();
  let note = '';
  let plain = ready(text, at, now);
  const corp = corpNumbers(plain);
  const ofCorp = rrn => corp.some(number => bare(number) === bare(rrn));
  // 회사(손님) 것이라고 적어 두면 대표의 이름 뒤에 있어도 대표의 것이 안 돼요
  if (kind === '법인') plain = plain.replace(new RegExp(CORP, 'g'), '고객 $&');
  let read = splitCustomer(plain);
  if (kind !== '법인' && corp.length) {
    // 넣을 칸이 없는 번호예요. 빼고 읽어서 주민번호가 따로 있으면 그것을 써요
    const cut = splitCustomer(corp.reduce((left, number) => left.split(number).join(''), plain));
    if (cut.values.rrn !== undefined || cut.values.agent_rrn !== undefined) read = cut;
    for (const key of ['rrn', 'agent_rrn']) if (ofCorp(read.values[key])) delete read.values[key];
    lost.push(...corp.map(number => `법인번호 ${number}`));
    missing.add('법인번호');
  }
  let { values, rest } = read;
  rest = rest.map(line => line.replace(/고객 (?=법인)/g, ''));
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
      if (!told()) lost.push([drop('name'), drop('phone')].filter(Boolean).map(v => phoneShape(v) || v).join(' '));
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
  if (kind !== '개인' && (!told() || nameless) && !same) {
    const old = grown(values.rrn, today);
    const own = corp.length || ['serial', 'usim'].some(key => values[key] !== undefined) || new RegExp(`${OWN}(?:[:=\\])】>\\t]${values.name ? `|${quote(values.name)}` : ''})`).test(plain);
    if ((box && old) || (!own && (nameless || (box && values.rrn === undefined) || (kind === '미성년자' && old) || agrees('agent', rename(values, TO_AGENT), now)))) {
      values = rename(values, TO_AGENT);
      if (!box && old) note = '어른의 주민번호라 대리인 칸에 넣었어요';
    }
  }
  // 개인이면 '가상상사 대표 김가상'도 본인이에요
  if (kind === '개인' && told() && !corp.length && ['name', 'rrn', 'phone', 'agent_rel'].every(key => values[key] === undefined) && /대표/.test(plain) && !/대리인|보호자|부모|친권|법대/.test(plain)) {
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
  for (const key of Object.keys(values)) values[key] = (key.endsWith('phone') && phoneShape(values[key])) || cleanField(key, values[key]);
  // 구분이 '개인'은 아닌 뚜렷한 증거: 법인번호가 있고 손님의 주민번호는 없거나, 어린 손님에게 대리인이 있어요
  let sign = '';
  if (kind === '개인' && corp.length) sign = values.rrn === undefined && corp.some(number => CORP_HEAD.test(number)) ? '법인' : '';
  else if (kind === '개인' && AGENT_KEYS.some(key => values[key] !== undefined) && young(values.rrn || now.rrn, today)) sign = '미성년자';
  return { values, lost, rest, missing, note, sign };
}

/** customerPlan의 셈. none은 '…칸이 없어요' 줄이에요. keep은 값이 now에 없어도 적혀 있는 칸들이에요(견주지 않고 그대로 둬요). */
function plan(text, at, now, room, over = false, keep = []) {
  const { values, lost, rest, missing, note, sign } = readCustomer(text, at, now);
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
    return { puts: [], lines, none: '', sign: '' };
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
  const no = [...lost, ...rest].join(', ');
  const none = [...missing].join(' · ');
  return {
    puts,
    sign,
    none: none && `구분이 ${now.kind}${josa(now.kind, '이라', '라')} ${none} 칸이 없어요. 구분을 바꾸고 다시 붙여 주세요`,
    lines: [
      put && `${put}${josa(put, '을', '를')} ${puts.length > 1 ? '나눠 ' : ''}넣었어요`,
      puts.length && note,
      now.kind === '미성년자' && puts.some(([key, value]) => key === 'rrn' && grown(value, now.today)) && '주민번호로 보면 어른이에요. 구분을 확인해 주세요',
      ...why,
      kept.length && `${list(kept)}${josa(list(kept), '은', '는')} 이미 적혀 있어서 그대로 뒀어요`,
      no && `이 글은 못 넣었어요: ${no.length > LOST_LONG ? `${no.slice(0, LOST_LONG)}…` : no}`,
    ].filter(Boolean),
  };
}

/**
 * 접수의 at 칸에 붙인 손님 글 → {puts: [[칸, 값]…], lines: 알림 줄들}. 두 가지 넘는 정보가 아니면 null이에요(그 칸에 그대로 붙어요).
 * now는 지금 적힌 값들(구분 kind까지)과 오늘(today), room(칸)은 그 칸에 들어가는 글자 수(지금 없거나 잠긴 칸이면 0), over는 at 칸의 글을
 * 통째로 골라 덮어 붙였는지예요. 적힌 손님과 다른 사람의 글이면 하나도 안 넣어요.
 */
export function customerPlan(text, at, now, room, over = false) {
  const got = plan(text, at, now, room, over);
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
// 칸이 달라요). split은 {at: 붙인 칸, lines, none, offer, undo}예요. 붙인 글은 단추(offer)가 있을 때만 거기 있고, 알림과 같이 없어져요.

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

/** at 칸에 글을 붙였어요. 앞의 넷은 customerPlan과 같고, last는 지금 보이는 알림(split)이에요: 하나도 안 넣었으면 앞에 넣은 것을 되돌릴 수 있어요. */
export function customerPaste(text, at, now, room, over, last) {
  const got = plan(text, at, now, room, over);
  if (!got) return null;
  const { puts, lines, none, sign } = got;
  const old = over ? { [at]: now[at] } : {};
  const then = sign && plan(text, at, { ...now, kind: sign }, roomIn(room), over);
  const offer = then && then.puts.some(([key]) => SWITCH[sign].need.includes(key)) ? { at, kind: sign, line: SWITCH[sign].line, text, puts, old } : null;
  return { kind: '', cells: puts, split: { at, lines, none, offer, undo: puts.length ? { puts, old } : last ? last.undo : null } };
}

/** 구분을 바꾸고 넣는 단추를 눌렀어요: 방금 넣은 것을 거두고 같은 글을 처음부터 다시 나눠요. 그 뒤에 손으로 고친 칸은 그대로 둬요. */
export function customerSwitch(split, now, room) {
  const { offer } = split;
  const { at, kind, text, puts, old } = offer;
  const back = backTo(puts, now, old);
  const before = { ...now, ...Object.fromEntries(back) };
  const keep = puts.map(([key]) => key).filter(key => !back.some(([k]) => k === key) && bare(now[key]));
  const over = at in old && before[at] === old[at];
  const got = plan(text, at, { ...before, ...Object.fromEntries(keep.map(key => [key, ''])), kind }, roomIn(room), over, keep);
  // 그 사이에 다른 손님의 것을 적었어요. 고치고 다시 누를 수 있어요
  if (!got || !got.puts.length) return { kind: '', cells: [], split: { ...split, offer: { ...offer, line: got ? got.lines[0] : offer.line } } };
  const cells = Object.entries({ ...Object.fromEntries(back), ...Object.fromEntries(got.puts) }).filter(([key, value]) => now[key] !== value);
  const was = { kind, cells: Object.fromEntries([...AGENT_KEYS, ...SWITCH[kind].need].map(key => [key, before[key]])) };
  return { kind, cells, split: { at, lines: [SWITCH[kind].done, ...got.lines], none: got.none, offer: null, undo: { puts: got.puts, old: over ? old : {}, was } } };
}

/**
 * [되돌리기]를 눌렀어요. 단추로 바꾼 구분도 돌려요. 그 뒤에 그 구분의 칸(대리인 · 법인번호)을 적었으면 안 보이게 되니까 그대로 둬요. all은
 * 그대로 둔 것 없이 다 되돌렸는지예요.
 */
export function customerBack({ at, undo: { puts, old, was } }, now) {
  const cells = backTo(puts, now, old);
  const left = { ...now, ...Object.fromEntries(cells) };
  const switched = Boolean(was) && now.kind === was.kind;
  const wrote = switched && Object.entries(was.cells).some(([key, value]) => bare(left[key]) && left[key] !== value);
  const kindLine = wrote ? '구분은 그 뒤에 적은 칸이 있어서 그대로 뒀어요' : '구분을 개인으로 되돌렸어요';
  return { kind: switched && !wrote ? '개인' : '', cells, all: cells.length === puts.length && !wrote, split: { at, lines: [customerUndo(puts, now, old).line, ...(switched ? [kindLine] : [])], none: '', offer: null, undo: null } };
}

/** 알림에 보일 것: {at: 둘 칸, lines, button: 구분을 바꾸고 넣는 단추 글(없으면 '')}. 구분을 손으로 바꿨으면 단추는 없어요. */
export function customerNotice({ at, lines, none, offer }, kind) {
  const on = Boolean(offer) && kind === '개인';
  return {
    at: at.startsWith('agent') && kind === '개인' ? 'name' : at, // 개인이면 대리인 칸이 없어요
    lines: [...lines, on ? offer.line : none].filter(Boolean),
    button: on ? SWITCH[offer.kind].button : '',
  };
}

/** [접수]를 눌렀을 때: 구분은 미성년자인데 손님의 주민번호가 어른의 것인지(부모의 번호를 손님 칸에 적기 쉬워요). */
export const grownAsMinor = (cust, today) => cust.kind === '미성년자' && !young(cust.rrn, today);
export const GROWN_ASK = '주민번호로 보면 어른이에요. 부모님 번호면 대리인 칸에 적고, 손님이 어른이면 구분을 바꿔 주세요';
