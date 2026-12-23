// 앱 화면 규칙(화면 U4, 설계 5-6): 첫 화면 '할 일'·'하던 일' 글, 폰 뒤로 가기 단계, 찍어서 처리의 확인 글·사유 단추 ….
// 순수 규칙이에요: 화면·저장소·시계를 쓰지 않아요(시각이 필요하면 인자로 받아요). 노드 시험(ui-test/app-extra.test.mjs)이 봐요.

import { numbersIn, oneNumber } from './paste-read.js';

/** 보내기 대기 건수(보내는 중 + 고칠 것 있음). */
function waiting(status) {
  const o = (status && status.outbox) || {};
  return (o.sending || 0) + (o.needs_fix || 0);
}

/**
 * 첫 화면 '할 일' 띠: `{moves: '받을 이동 2건', outbox: '⚠ 보내기 대기 2건'}`. 받을 이동 수를 모르면 수를 빼요.
 * 고칠 것이 있으면 ⚠를 맨 앞에 둬요(360px 폰에서 글 끝이 잘려도 보이게, 전체 점검 U4-8).
 */
export function homeTodo(status) {
  const s = status || {};
  const o = s.outbox || {};
  return {
    moves: typeof s.incoming === 'number' ? `받을 이동 ${s.incoming}건` : '받을 이동',
    outbox: `${o.needs_fix ? '⚠ ' : ''}보내기 대기 ${waiting(s)}건`,
  };
}

const DOING = [
  ['stocktake', (n) => `재고조사 ${n}대`],
  ['act', (n) => `처리 ${n}대`],
  ['intake', (n) => `입고 초안 ${n}대`],
];

/** 첫 화면 '하던 일'(status.doing): `[{key, text}]`, 재고조사·처리·입고 차례. 0이거나 없으면 빼요. */
export function homeDoing(doing) {
  const d = doing || {};
  return DOING.filter(([key]) => typeof d[key] === 'number' && d[key] > 0).map(([key, text]) => ({ key, text: text(d[key]) }));
}

/**
 * 폰 뒤로 가기(history): 기록은 늘 첫 화면 위에 한 칸이에요. `stateScreen`은 지금 기록의 화면(`history.state.s`, 없으면 null).
 * 첫 화면·로그인 화면으로 갈 때 기록이 있으면 'back', 없으면 'none'(로그인 화면에서도 뒤로 가기로 앱을 나가요, 전체 점검 U4-6).
 * 다른 화면은 기록이 있으면 'replace', 없으면 'push'.
 */
export function navStep(stateScreen, id) {
  if (id === 'inv-home' || id === 'inv-login') return stateScreen ? 'back' : 'none';
  return stateScreen ? 'replace' : 'push';
}

/** [찍어서 처리] 사유 칸 위의 자주 쓰는 사유 단추(설계 5-6, 9장: 글은 만드는 사람 몫). 누르면 칸을 채우고 고칠 수 있어요.
 *  잘못 누른 판매는 관리자가 PC [나감 취소]로 되돌려요(판매 뒤 글 · 안내와 같은 길). 그래서 [철회 재입고]에 그 사유 단추를 두지 않아요
 *  (점검 MSEAMAPP-5 · MFLOWAPP-1). */
export const REASONS = {
  receive_other: ['다른 매장 박스였어요', '받을 매장이 바뀌었어요'],
  take_over: ['다른 매장 재고를 가져왔어요', '매장끼리 옮겼어요'],
  revive: ['개통 철회', '손님이 돌려줬어요'],
  cancel_send: ['잘못 보냈어요', '보낼 일이 취소됐어요'],
};

/** 단추 번호들의 모델 요약: `'갤럭시 A17 블랙 2 · 아이폰 16 1'`(나온 차례). 모델 글(`model`)이 없으면 '모델 모름'으로 세요. */
export function modelSummary(units) {
  const counts = new Map();
  for (const u of Array.isArray(units) ? units : []) {
    const m = u && typeof u.model === 'string' && u.model.trim() ? u.model.trim() : '모델 모름';
    counts.set(m, (counts.get(m) || 0) + 1);
  }
  return [...counts].map(([m, n]) => `${m} ${n}`).join(' · ');
}

/** '오는 중' 줄의 [판매(개통)] 확인 글(받기와 헷갈리지 않게). */
export function sellConfirmText(units) {
  return `${modelSummary(units)} · 받기가 아니라 판매예요`;
}

/** [다른 매장으로 보내기] 확인 글. */
export function sendConfirmText(units, toName) {
  return `${modelSummary(units)} → ${toName}`;
}

/**
 * 처리 단추 확인 글의 둘째 줄(`group`은 그 줄의 묶음, `units`는 단추 번호, `toName`은 보내기의 받을 매장).
 * 보내기는 모델과 받을 매장, '오는 중' 줄의 판매는 '받기가 아니라 판매예요', 나머지 단추는 모델 요약이에요
 * (번호 목록이 접힌 줄에서도 무엇을 처리하는지 보이게). 모델 글이 하나도 없으면(서버에 못 닿았을 때 줄) 둘째 줄 없이 null.
 */
export function confirmDetail(kind, group, units, toName) {
  if (kind === 'send') return sendConfirmText(units, toName);
  if (kind === 'sell' && group === 'incoming_here') return sellConfirmText(units);
  const named = (Array.isArray(units) ? units : []).some((u) => u && typeof u.model === 'string' && u.model.trim());
  return named ? modelSummary(units) : null;
}

/** 줄의 번호 목록을 처음부터 펼쳐 둘지(3대까지). */
export function openCount(n) {
  return n >= 1 && n <= 3;
}

const sameNum = (a, b) => !!a && !!b && a.brand === b.brand && String(a.number).trim().toUpperCase() === String(b.number).trim().toUpperCase();

/**
 * 받을 이동 맞춰 보기(설계 5-6): `expect = {units: [{brand, number, line}], done: [{brand, number}], wait: [{brand, number}]}`
 * (`done`·`wait`은 Rust `act_draft_view`가 채워요), `draftUnits`는 찍기 초안 번호.
 * 그 이동 번호를 하나라도 받기 처리했으면 `'이 이동 n대 중 받음 a · 보내기 대기 w · 남음 b'`(w가 0이면 그 칸 없음, missing = 남은 줄),
 * 아니면 `'… 찍음 a · 안 찍힘 b'`(missing = 안 찍힌 줄).
 * 이동에 없는 번호는 세지 않아요. 맞춰 볼 번호가 없으면 null.
 */
export function expectProgress(expect, draftUnits) {
  const units = expect && Array.isArray(expect.units) ? expect.units : [];
  if (!units.length) return null;
  const done = Array.isArray(expect.done) ? expect.done : [];
  const wait = Array.isArray(expect.wait) ? expect.wait : [];
  const drafted = Array.isArray(draftUnits) ? draftUnits : [];
  const got = units.filter((u) => done.some((d) => sameNum(d, u)));
  // 보내기 대기: 받기를 처리했지만 서버가 아직 안 받았거나 막은 번호(받음으로 세지 않아요).
  const held = units.filter((u) => !got.includes(u) && wait.some((d) => sameNum(d, u)));
  const n = units.length;
  if (got.length || held.length) {
    const mid = held.length ? ` · 보내기 대기 ${held.length}` : '';
    const left = units.filter((u) => !got.includes(u) && !held.includes(u));
    return { text: `이 이동 ${n}대 중 받음 ${got.length}${mid} · 남음 ${left.length}`, missing: left.map((u) => u.line) };
  }
  const seen = units.filter((u) => drafted.some((d) => sameNum(d, u)));
  return { text: `이 이동 ${n}대 중 찍음 ${seen.length} · 안 찍힘 ${n - seen.length}`, missing: units.filter((u) => !seen.includes(u)).map((u) => u.line) };
}

/** 받을 이동에서 아직 남은 폰 수: 받음도 보내기 대기도 아닌 그 이동 번호. 맞춰 볼 이동이 없으면 0. */
export function expectLeft(expect) {
  const units = expect && Array.isArray(expect.units) ? expect.units : [];
  const settled = [...(Array.isArray(expect && expect.done) ? expect.done : []), ...(Array.isArray(expect && expect.wait) ? expect.wait : [])];
  return units.filter((u) => !settled.some((d) => sameNum(d, u))).length;
}

/**
 * [찍어서 처리] 아래 띠 주 단추 글: 남은 번호가 있으면 [더 찍기], 아직 안 찍었으면 [찍기], 다 처리했으면 [다음 손님 찍기].
 * 다 처리했어도 받을 이동에 남은 폰이 있으면 [남은 폰 찍기]예요(나눠 받을 때 그 이동을 이어 맞춰 봐요, 전체 점검 U4-4).
 */
export function moreLabel(drafted, doneAny, expect) {
  if (drafted) return '더 찍기';
  if (!doneAny) return '찍기';
  return expectLeft(expect) ? '남은 폰 찍기' : '다음 손님 찍기';
}

const UNKNOWN = '모델 모름';
const modelName = (s) => (typeof s === 'string' && s.trim() ? s.trim() : UNKNOWN);
/** 모델 글 가나다 차례, 모델 모름은 맨 뒤. */
const koOrder = (a, b) => (a === UNKNOWN) - (b === UNKNOWN) || (a === b ? 0 : a.localeCompare(b, 'ko'));

/** 재고조사 찍은 목록을 모델(`name`)별로 묶어요: `[{name, units}]`(모델 글 차례, 모델 모름은 맨 뒤, 묶음 안은 찍은 차례). */
export function byModel(units) {
  const groups = new Map();
  for (const u of Array.isArray(units) ? units : []) {
    const k = modelName(u && u.name);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(u);
  }
  return [...groups].map(([name, us]) => ({ name, units: us })).sort((a, b) => koOrder(a.name, b.name));
}

/** 이번 찍기에서 새로 붙은 수와 이미 찍었던 수. */
export function roundText({ added, dup }) {
  return `새로 ${added} · 이미 찍음 ${dup}`;
}

/** 없는 것 줄(`번호 · 모델 · …`)을 모델 글 차례로(모델 모름은 맨 뒤, 같은 모델은 받은 차례). 받은 배열은 그대로 둬요. */
export function missingSorted(lines) {
  const list = Array.isArray(lines) ? lines : [];
  return list
    .map((l, i) => ({ l, i, m: modelName(String(l).split(' · ')[1]) }))
    .sort((a, b) => koOrder(a.m, b.m) || a.i - b.i)
    .map((x) => x.l);
}

// 번호 찾기 기록 글(화면 U4): PC logic.js의 eventText와 같은 글이에요(앱은 PC 파일을 못 읽어서 표를 여기 둬요).
// 앱에 오는 기록은 서버 APP_KINDS 종류뿐이고 data 칸이 없어요. 시험이 종류마다 PC 글과 견줘요.
const EVENT_TEXT = {
  unit_sold: '판매(개통)',
  unit_customer_out: '고객분출',
  unit_customer_back: '되돌림',
  unit_sent: '보내기',
  unit_received: '받기',
  unit_received_other: '수령 변경',
  send_cancelled: '보내기 취소',
  unit_taken_over: '이관',
  unit_place_fixed: '위치 고치기',
  unit_revived: '철회 재입고',
  unit_returned: '반품',
  unit_lost: '분실',
  out_cancelled: '나감 취소',
};

/** 기록 한 줄의 무엇을(PC eventText와 같은 글): 사유가 있으면 '글: 사유'. */
export function eventLine(ev) {
  const reason = ev.reason ?? '';
  switch (ev.kind) {
    case 'batch_registered': return '등록';
    case 'batch_confirmed': return '확인';
    case 'batch_rejected': return `반려: ${reason}`;
    case 'unit_removed': return `빼기: ${reason}`;
    case 'undone': return `되돌림: ${reason}`;
    case 'unit_defect': return String(ev.reason ?? '불량');
    default:
      if (EVENT_TEXT[ev.kind]) return ev.reason ? `${EVENT_TEXT[ev.kind]}: ${ev.reason}` : EVENT_TEXT[ev.kind];
      return String(ev.kind);
  }
}

/** 폰 상태(약속 1-3). */
const UNIT_STATE = { pending: '확인대기', stock: '재고', transit: '이동중', customer_out: '고객분출', out: '나감', rejected: '반려' };
const OUT_KIND = { sale: '판매', return: '반품', lost: '분실' };

/** 번호 찾기 상태 줄: 나감은 '나감 · 판매 · 12-16 · 확인 전', 이동중은 '이동중 → 노원', 나머지는 상태 글. */
export function stateLine(u) {
  const state = UNIT_STATE[u.state] || String(u.state ?? '');
  if (u.state === 'transit') return u.to_place_name ? `${state} → ${u.to_place_name}` : state;
  if (u.state !== 'out') return state;
  const date = typeof u.out_date === 'string' && u.out_date.length >= 10 ? u.out_date.slice(5, 10) : null;
  return [state, OUT_KIND[u.out_kind] || u.out_kind, date, u.confirmed === false ? '확인 전' : null].filter(Boolean).join(' · ');
}

/** 입고 2/3 아래 줄: '찍은 12 / 넣은 12 · 막힘 1'(막힘 0이면 그 조각을 빼요, 넣은 대수가 없으면 -). */
export function intakeBar({ scanned, put, blocked }) {
  const head = `찍은 ${scanned} / 넣은 ${put != null ? put : '-'}`;
  return blocked ? `${head} · 막힘 ${blocked}` : head;
}

/** 입고 2/3 카드 차례: 고칠 카드(`blocked` → `unnamed`)가 앞, 같은 묶음 안은 받은 차례. 받은 배열은 그대로 둬요. */
export function fixFirst(phones) {
  const rank = (p) => (p && p.blocked ? 0 : p && p.unnamed ? 1 : 2);
  return (Array.isArray(phones) ? phones : []).map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map((x) => x.p);
}

/** 이름 뒤 '로'/'으로'(받침이 없거나 ㄹ이면 '로'). 한글이 아니면 읽는 소리로: M·N·0·3·6으로 끝나면 '으로'. */
export function roParticle(word) {
  const last = String(word).slice(-1);
  const c = last.charCodeAt(0);
  if (c >= 0xac00 && c <= 0xd7a3) {
    const jong = (c - 0xac00) % 28;
    return jong === 0 || jong === 8 ? '로' : '으로';
  }
  return /[MmNn036]/.test(last) ? '으로' : '로';
}

/**
 * 입고 [← 1/3으로] 뒤 1/3 통신사를 `before` → `now`로 바꿨을 때 따라 바꿀 폰과 물음(점검 MFLOWAPP-2).
 * 따라가는 폰: 그 통신사(`before`)로 찍은 폰. 상자가 자급제라 자급제가 된 폰과 2/3에서 따로 고친 폰은 그대로예요.
 * 바꿀 폰이 없으면 null. 받은 배열·폰은 바꾸지 않아요.
 */
export function carrierFollow(phones, before, now) {
  if (!Array.isArray(phones) || !now || before === now) return null;
  const follow = phones.filter((dp) => dp && dp.carrier === before && !(dp.carrier === '자급제' && dp.phone && dp.phone.self_dist === true));
  if (!follow.length) return null;
  const name = now === 'unknown' ? '모름' : now;
  return { phones: follow, question: `찍은 폰 ${follow.length}대의 통신사도 ${name}${roParticle(name)} 바꿀까요?` };
}

/** 번호 규칙 밖의 옛 번호로 보이는 낱말: 영문과 숫자가 섞인 11~15자(더 짧으면 모델 이름일 때가 많아요). */
const OLD_NUMBER = /^(?=.*\d)(?=.*[A-Z])[A-Z0-9]{11,15}$/i;

/**
 * [번호 찾기] 칸의 글 → 찾을 번호들(나온 차례, 겹치면 한 번). 번호를 알아보는 것은 같이 쓰는 numbersIn · oneNumber예요(TEXT-8).
 * 글을 통째로 읽히지 않고 줄 · 쉼표마다 읽어요(금액의 쉼표는 빼고): 통째로 읽으면 알아보는 번호 옆의 옛 번호 · 잘못 친 번호가 말없이
 * 빠져요. 한 토막에 번호로 보이는 낱말이 둘 이상이면 낱말마다예요: 아이폰과 갤럭시 번호가 한 줄에 섞이면 numbersIn은 하나만 꺼내요.
 * 하나뿐이면 numbersIn의 답에서 그 번호에 붙은 글만 떼요: '0000001번'의 '번'을 한글 자판으로 친 영문으로 읽어 '0000001QJS'로 답해요.
 */
export function typedNumbers(text) {
  return [...new Set(text.split(/[\n;]|,(?!\d{3}(?!\d))/).flatMap((piece) => {
    // '1,254,000' · '1254000원'은 쉼표와 '원'을 떼면 갤럭시 번호 꼴이라, 낱말로 나누기 전에 금액부터 빼요.
    const words = piece.replace(/\d{1,3}(?:,\d{3})+|\d+\s*원/g, ' ').split(/[\s/·가-힣]+/).filter((w) => w.length > 6 && /\d/.test(w));
    const each = words.map((w) => oneNumber(w) || (OLD_NUMBER.test(w) ? w.toUpperCase() : null)).filter(Boolean);
    return each.length > 1 ? each : numbersIn(piece).map((n) => each.find((w) => n.includes(w)) || n);
  }))];
}
