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

/** 금액 글(사본 `won`): 반올림, 세 자리마다 쉼표, 음수는 앞에 `-`. 숫자가 아니면 0이에요. */
export function wonText(n) {
  const r = Math.round(Number(n) || 0);
  const s = String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return r < 0 ? `-${s}` : s;
}

/** 3사 비교 줄의 유리 칸 글(사본 `tables`): `{ w, dd }` → '공시 유리 12,000원' · '비슷'. */
export function cmpVerdict(row) {
  const w = row && row.w;
  if (w !== '공시' && w !== '선약') return '비슷';
  return row.dd ? `${w} 유리 ${wonText(row.dd)}원` : w;
}

/** 월 납부 표 칸(사본 `csRender`의 `row`): 정수는 금액 글, 글은 그대로, 빈 글·없음은 '없음'. */
export function csCell(v) {
  if (typeof v === 'number') return wonText(v);
  return v == null || v === '' ? '없음' : String(v);
}

/** [견적 문구 복사]의 글(사본 `copyText`): 빈 줄은 빼고 줄바꿈으로 이어요. */
export function estimateClip(lines) {
  return (Array.isArray(lines) ? lines : []).filter(Boolean).join('\n');
}

/** 요금제 정보 줄(사본 `piOf`): 상세(약속 1-3 `plan`)의 통화·문자·데이터·영상/부가 중 빈 것 빼고 `[이름, 글]`. */
export function planInfoRows(detail) {
  if (!detail || typeof detail !== 'object') return [];
  return [
    ['통화', detail.voice],
    ['문자', detail.sms],
    ['데이터', detail.data_text],
    ['영상/부가', detail.video],
  ]
    .filter(([, v]) => v !== undefined && v !== null && String(v) !== '')
    .map(([k, v]) => [k, String(v)]);
}

/** 인터넷 속도(사본 `sp`): Mbps 숫자 → '1G'·'500M', 0이면 빈 글. */
export function speedText(m) {
  const v = Number(m) || 0;
  if (!v) return '';
  return v >= 1000 ? `${v / 1000}G` : `${v}M`;
}

/** 유선 상품 줄 `[키, 이름, 월 요금, 설치비, 속도]`의 작은 글(사본 `it`): '속도 1G · 월 38,500원 · 설치비 36,000원'. */
export function wiredSub(p) {
  if (!Array.isArray(p)) return '';
  return [
    p[4] ? `속도 ${speedText(p[4])}` : '',
    p[2] ? `월 ${wonText(p[2])}원` : '',
    p[3] ? `설치비 ${wonText(p[3])}원` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** 색 목록 `[[이름, 그림]]`에서 이름이 같은 색, 없으면 첫째(사본 `pk`). 빈 목록이면 null. */
export function pickColor(colors, name) {
  if (!Array.isArray(colors) || !colors.length) return null;
  return colors.find(x => x[0] === name) || colors[0];
}

/** 카드 혜택 글의 줄 나누기(사본 `cardFmt`에서 HTML 바꾸기를 뺀 것): ■·※·'- '·'1) '·'전월 실적' 앞에서 줄을 바꿔요. */
export function cardFmt(s) {
  return String(s == null ? '' : s)
    .replace(/\s*(■|※)/g, '\n$1')
    .replace(/\s+(-\s|\*\s?|\d\)\s)/g, '\n$1')
    .replace(/\s+(전월\s*실적)/g, '\n$1')
    .replace(/^\n+/, '');
}

/** 실적 구간 `[만 원, 기본 할인, 추가 할인]`(계산 파일 `cardTiers_`) 한 줄. */
export function tierText(t) {
  const [th, base, add] = Array.isArray(t) ? t : [0, 0, 0];
  const sum = (Number(base) || 0) + (Number(add) || 0);
  return `전월 실적 ${th}만 원 이상 · 월 ${wonText(sum)}원${add ? ` (기본 ${wonText(base)} + 추가 ${wonText(add)})` : ''}`;
}

/** 즐겨찾기 넣기(사본과 같아요): 같은 이름이면 그 자리의 `o`만 바꾸고(id 그대로), 아니면 끝에 `{ id, name, o }`. */
export function favPut(list, name, o, id) {
  const L = Array.isArray(list) ? list.slice() : [];
  const i = L.findIndex(x => x && x.name === name);
  if (i >= 0) L[i] = { id: L[i].id, name, o };
  else L.push({ id, name, o });
  return L;
}

/** 즐겨찾기 빼기(받은 목록은 그대로). */
export function favDrop(list, id) {
  return (Array.isArray(list) ? list : []).filter(x => x && x.id !== id);
}

/**
 * 새 자료 알림 글. `S`는 `settle` 앞의 상태예요(`settle`이 없어진 단말의 `devc`를 비워서). 모바일·세컨에서 고른
 * 단말이 앞 자료엔 있고 새 자료엔 없으면 끝에 ' · 고른 단말이 자료에서 빠졌어요'를 붙여요. `after`(`settle` 뒤의 상태)를
 * 주면, 단말은 그대로인데 손으로 고른 요금제가 새 자료에 없어 기본 요금제로 바뀐 것도 붙여요(설치 전 점검 PCCONSULT-4).
 */
export function changedText(oldD, newD, S, after) {
  const when = asofText(newD).line.replace(/ 기준$/, '');
  let t = `새 자료가 들어왔어요 · ${when} 기준으로 다시 계산했어요`;
  const has = (D, car, code) => {
    const C = D && D.car && D.car[car];
    return !!(C && Array.isArray(C.list) && C.list.some(d => d && d.code === code));
  };
  if (S && (S.mode === 'm' || S.mode === 's') && S.devc && has(oldD, S.car, S.devc) && !has(newD, S.car, S.devc)) {
    t += ' · 고른 단말이 자료에서 빠졌어요';
  } else if (S && after && (S.mode === 'm' || S.mode === 's') && S.devc && S.devc === after.devc
    && S.plan != null && !S.planAuto && String(S.plan) !== String(after.plan)) {
    // 넣을 기본 요금제가 없는 단말(태블릿 등)은 요금제 칸이 비어요.
    t += after.plan == null ? ' · 고른 요금제가 자료에서 빠졌어요' : ' · 고른 요금제가 자료에서 빠져 기본 요금제로 바뀌었어요';
  }
  return t;
}

/**
 * 즐겨찾기를 불러왔는데 저장한 요금제(`o.plan`)가 오늘 자료에 없어 다른 요금제로 바뀌었으면 알림에 덧붙일 글, 아니면 빈 글
 * (설치 전 점검 PCCONSULT-4). `S`는 불러온 뒤의 상태, `now`는 지금 견적의 요금제 이름이에요(견적이 없으면 빈 글).
 */
export function favPlanNote(o, S, now) {
  if (!o || !S || !now || (o.mode !== 'm' && o.mode !== 's') || o.plan == null || String(o.plan) === String(S.plan)) return '';
  return ` · 저장한 요금제가 오늘 자료에 없어 ${now}(으)로 바뀌었어요`;
}

/**
 * 현금(`Q.n`이 0)일 때 견적 문구(`estimateText`의 줄)의 ①·② 줄에서 '할부원금 0원'을 '현금가 ○원'으로 바꾼
 * 복사본(사본과 다른 점 ⑤, 화면 U2). 할부·유선·견적 없음은 그대로 복사본만 돌려줘요. 받은 배열은 고치지 않아요.
 */
export function estimateCash(lines, Q, mode) {
  const out = Array.isArray(lines) ? lines.slice() : [];
  if (mode === 'w' || !Q || Q.n || !Q.A || !Q.B) return out;
  return out.map(l => {
    if (typeof l !== 'string') return l;
    const cash = l.startsWith('①') ? Q.A.cash : l.startsWith('②') ? Q.B.cash : null;
    return cash == null ? l : l.replace('할부원금 0원', `현금가 ${wonText(cash)}원`);
  });
}

/**
 * 제휴카드 카드가 · 할부 선납금 · 추가지원금이 ①(공시)과 ②(선약)에서 다르면 그 줄에 두 금액을 다 적은 복사본(설치 전 점검
 * MONEY-3). 셋 다 쪽마다 남은 금액까지만 들어가는데 계산 파일 글은 고른 쪽 것만 적어서, 손님이 안 고른 쪽도 같은 금액인 줄 알았어요.
 * 두 쪽이 같거나 유선 · 견적 없음이면 그대로 복사본만 돌려줘요. 줄 수도 그대로예요(②의 두 줄 위가 출고가 줄, 아래가 선납금 · 카드 줄).
 */
export function estimateSides(lines, Q, mode) {
  const out = Array.isArray(lines) ? lines.slice() : [];
  const at = out.findIndex(l => typeof l === 'string' && l.startsWith('②'));
  if (mode === 'w' || !Q || !Q.A || !Q.B || at < 0) return out;
  const both = (a, b) => `① ${wonText(a)}원 · ② ${wonText(b)}원`;
  const { A, B } = Q;
  const ext = x => Math.max(0, Q.dev.price - x.sd) - x.base;
  if (ext(A) !== ext(B)) out[at - 2] = out[at - 2].replace(/추가지원금 [\d,]+원$/, `추가지원금 ${both(ext(A), ext(B))}`);
  if (Q.n && A.cash !== B.cash) out[at + 1] = `선납금 ${both(A.cash, B.cash)} 빼고 계산`;
  if (A.card !== B.card) out[at + 2] = `제휴카드 ${Q.card ? `${Q.card[1]} ` : ''}카드가 ${both(A.card, B.card)} 빼고 계산`;
  return out;
}

/**
 * 공시지원금을 손으로 고친 견적(`edit`가 있을 때, 상담 덧 규칙 `supEdit`)의 견적 문구(`estimateText`의 줄) 복사본
 * (전체 점검 CONSULT-15): 공시지원금 금액 뒤에 '(직접 입력)'을 붙이고, 끝 줄의 '공시 ○ 기준'을 '○ 자료 기준 ·
 * 공시지원금은 직접 입력'으로 바꿔요(손님이 통신사 공시 금액으로 읽지 않게). 안 고쳤으면 그대로 복사본만 돌려줘요.
 * 받은 배열은 고치지 않아요.
 */
export function estimateSup(lines, edit) {
  const out = Array.isArray(lines) ? lines.slice() : [];
  if (!edit) return out;
  return out.map(l => (typeof l !== 'string' ? l : l
    .replace(/( \/ 공시지원금 [\d,]+원)( \/ )/, '$1(직접 입력)$2')
    .replace(/ \/ 공시 (.+) 기준$/, ' / $1 자료 기준 · 공시지원금은 직접 입력')));
}
