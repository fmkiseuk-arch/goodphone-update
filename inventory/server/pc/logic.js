// PC 화면의 글·값 바꾸기. DOM을 쓰지 않아서 노드가 바로 시험해요(pc/test/logic.test.mjs).

/** 확인 대기 수 → 창 제목. */
export function titleFor(pendingCount) {
  return pendingCount > 0 ? `(${pendingCount}) 확인 대기` : '굳폰 재고';
}

// 서버 normalize_query와 같은 빈칸(러스트 char::is_whitespace = 유니코드 White_Space)과 '-'를 빼요.
const QUERY_DROP = /[\t-\r \u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000-]/g;

/** 번호 하나를 서버의 찾기 모양으로 맞춰요(빈칸·'-'를 빼고 대문자). */
export function normalizeQuery(text) {
  return String(text).replace(QUERY_DROP, '').toUpperCase();
}

/** 붙여 넣은 글 → 번호 목록: 줄·쉼표로 나누고 맞춘 뒤 빈 것·겹친 것을 빼요(처음 차례를 지켜요). */
export function splitNumbers(text) {
  const out = [];
  const seen = new Set();
  for (const part of String(text).split(/[\n,]/)) {
    const n = normalizeQuery(part);
    if (n && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

/** 원 글: 319000 → '319,000원', null → '원가 대기'. */
export function fmtWon(n) {
  if (n === null || n === undefined) return '원가 대기';
  return `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}원`;
}

/** 돈 칸 글 → 정수: 쉼표·빈칸·끝의 '원'을 빼요. 빈 글은 null, 숫자가 아니면 NaN. */
export function parseMoney(text) {
  let t = String(text ?? '').replace(/[,\s]/g, '');
  if (t.endsWith('원')) t = t.slice(0, -1);
  if (t === '') return null;
  if (!/^\d+$/.test(t)) return NaN;
  const n = Number(t);
  return Number.isSafeInteger(n) ? n : NaN;
}

const KST_MS = 9 * 3600 * 1000;
const pad2 = n => String(n).padStart(2, '0');

/** 밀리초 → 한국 시각 'MM-DD HH:mm'. */
export function fmtKst(ms) {
  const d = new Date(ms + KST_MS);
  return `${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/** 지난 시간: 1분 안 '방금', 그 뒤 'n분째' · 'n시간째' · 'n일째'(내림). */
export function fmtAgo(nowMs, atMs) {
  const s = Math.floor((nowMs - atMs) / 1000);
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분째`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간째`;
  return `${Math.floor(s / 86400)}일째`;
}

/** [번호 복사]: 확인 대기·재고 폰의 번호를 줄마다. */
export function copyNumbers(units) {
  return units
    .filter(u => u.state === 'pending' || u.state === 'stock')
    .map(u => u.number)
    .join('\n');
}

const BLOCKER_TEXT = {
  own_batch: '내가 등록한 묶음은 다른 사람이 확인해요',
  supplier_missing: '거래처를 골라 주세요',
  model_missing: '모델 이름을 붙여 주세요',
  carrier_unknown: "통신사 '모름'을 채워 주세요",
  not_pending: '확인할 폰이 없어요',
};

/** 묶음 보기 → [확인]이 눌리는지와 막힌 까닭(서버가 준 차례대로). */
export function confirmState(view) {
  const blockers = view.confirm_blockers || [];
  return {
    enabled: blockers.length === 0,
    reasons: blockers.map(b => BLOCKER_TEXT[b] || b),
  };
}

/** 잠금(429)의 남은 초 → 올림 분 글. */
export function retryText(seconds) {
  const min = Math.max(1, Math.ceil(Number(seconds) / 60) || 1);
  return `${min}분 뒤에 다시 해 주세요`;
}

const OFFICE_TABS = [
  { id: 'pending', label: '확인 대기' },
  { id: 'confirmed', label: '최근 확인' },
  { id: 'rejected', label: '최근 반려' },
  { id: 'cost', label: '원가 대기' },
  { id: 'lookup', label: '번호 찾기' },
  { id: 'models', label: '모델 표' },
  { id: 'suppliers', label: '거래처' },
];
const ADMIN_TABS = [
  { id: 'status', label: '서버 상태' },
  { id: 'settings', label: '설정' },
];

/** 역할마다 탭: 개통실 일곱, 관리자는 뒤에 둘 더. */
export function tabsFor(role) {
  const tabs = OFFICE_TABS.map(t => ({ ...t }));
  if (role === 'admin') tabs.push(...ADMIN_TABS.map(t => ({ ...t })));
  return tabs;
}

const TAB_IDS = new Set([...OFFICE_TABS, ...ADMIN_TABS].map(t => t.id));

/** 주소의 '#…' → {tab, batchId}. 모르는 값은 확인 대기예요. */
export function parseHash(hash) {
  const h = String(hash || '').replace(/^#/, '');
  if (h.startsWith('batch/') && h.length > 'batch/'.length) {
    return { tab: 'pending', batchId: h.slice('batch/'.length) };
  }
  return { tab: TAB_IDS.has(h) ? h : 'pending', batchId: null };
}

/** 이 실패 답이면 화면을 로그인으로 돌리는지: 세션이 끝난 401만이에요(로그인 화면의 요청은 빼요). */
export function shouldLogout(status, code, opts) {
  return status === 401 && code === 'unauthorized' && !opts?.keepScreen;
}
