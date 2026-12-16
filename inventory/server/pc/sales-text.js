// 상담 화면의 글 도우미(판매 ① 계획 3C). DOM·window·localStorage·인자 없는 Date를 쓰지 않는 순수 함수만 둬요.
// 앱이 같은 바이트로 써요(계획 3D Task 1): PC 쪽에서만 고치고 스크립트로 옮겨요.

/** 통신사 이름(자료 키 → 화면 글). */
const CAR_SHORT = { SKT: 'SKT', KT: 'KT', LGUPLUS: 'LG' };

/** 자료를 다시 확인하는 간격(ms). */
export const CHECK_MS = 60_000;

/** '2026-12-16 09:15' → '12월 16일 09:15'. 꼴이 다르면 받은 글 그대로예요. */
function whenText(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})/.exec(String(v || ''));
  if (!m) return String(v || '');
  return `${Number(m[2])}월 ${Number(m[3])}일 ${m[4]}`;
}

/**
 * 자료 기준 글(약속 1-1의 `v`·`cv`·`notes`). `line`은 '12월 16일 09:15 기준', `notes`는 통신사마다 기준이 다르면
 * 'LG는 12월 15일 09:15 자료예요' 꼴(사본 `cv` 비교) 다음에 자료 묶음의 `notes`를 그대로 덧붙여요.
 */
export function asofText(D) {
  if (!D || !D.v) return { line: '', notes: [] };
  const notes = [];
  const cv = D.cv && typeof D.cv === 'object' ? D.cv : {};
  for (const car of Object.keys(CAR_SHORT)) {
    const at = cv[car];
    if (at && at !== D.v) notes.push(`${CAR_SHORT[car]}는 ${whenText(at)} 자료예요`);
  }
  for (const n of Array.isArray(D.notes) ? D.notes : []) {
    if (typeof n === 'string' && n) notes.push(n);
  }
  return { line: `${whenText(D.v)} 기준`, notes };
}

/** 앞 확인(`lastMs`, 0이면 아직 없음)에서 60초가 지났으면 참이에요. */
export function needCheck(lastMs, nowMs) {
  return !lastMs || nowMs - lastMs >= CHECK_MS;
}

/** 서버에 닿지 않은 실패(PC `api.js`와 앱 클라이언트의 실패 꼴 둘 다). */
function unreachable(e) {
  const s = e ? e.status : undefined;
  if (s === 0 || s === null || s === undefined || s > 500) return true;
  return ['network', 'offline', 'not_json'].includes(e && e.code);
}

/**
 * 판매 자료를 못 받았을 때의 글. 받은 자료가 없음(404 `sales_no_data`)은 관리자 안내, 닿지 않음이고 자료가
 * 있으면 그 자료로 계산한다는 글, 그 밖에는 서버 글이에요(자료가 있으면 계산은 그대로 해요).
 */
export function salesErrorText(e, hasData, D) {
  const err = e || {};
  if (err.status === 404 && err.code === 'sales_no_data') {
    return '아직 받은 자료가 없어요. 관리자가 [자료] 탭에서 [지금 받기]를 눌러 주세요';
  }
  if (hasData && unreachable(err)) {
    const when = asofText(D).line.replace(' 기준', '');
    return `서버에 닿지 않아요 · ${when} 자료로 계산해요`;
  }
  return typeof err.message === 'string' && err.message
    ? err.message
    : '서버가 답하지 못했어요. 잠깐 뒤 다시 해 주세요';
}

/** 브라우저 시각(ms)의 KST 날짜 'YYYY-MM-DD'(변경 계획의 오늘). */
export function todayKst(nowMs) {
  return new Date(nowMs + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
