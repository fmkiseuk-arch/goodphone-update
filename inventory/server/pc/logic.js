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

// ── 개통실 화면의 글(Task 14) ──

/** 통신사 글: 'unknown'은 어디서나 '모름'. */
export function carrierText(carrier) {
  return carrier === 'unknown' ? '모름' : String(carrier ?? '');
}

/** 묶음 marks → '새 모델 1 · 손입력 1 · 통신사 모름 2대 · 사진 1/2 · 원가 대기 3'(0은 빼요). */
export function markText(marks) {
  const m = marks || {};
  const out = [];
  if (m.new_model) out.push(`새 모델 ${m.new_model}`);
  if (m.manual) out.push(`손입력 ${m.manual}`);
  if (m.carrier_unknown) out.push(`통신사 모름 ${m.carrier_unknown}대`);
  if (m.photos_want > 0) out.push(`사진 ${m.photos_have ?? 0}/${m.photos_want}`);
  if (m.cost_wait) out.push(`원가 대기 ${m.cost_wait}`);
  return out.join(' · ');
}

const FLAG_TEXT = {
  place_guess: '짐작',
  place_changed: '매장 바꿈',
  no_attendance: '출근 기록 없음',
  phone_clock: '폰 시계',
  test: '시험',
};

/** 묶음 flags → '짐작 · 시험'. */
export function flagText(flags) {
  return (flags || []).map(f => FLAG_TEXT[f] || f).join(' · ');
}

/** 대수: 찍은 수와 넣은 수가 같으면 '2대', 다르면 '2/3대 (까닭)'. */
export function countText(row) {
  if (row.unit_count === row.declared_count) return `${row.unit_count}대`;
  const reason = row.count_reason ? ` (${row.count_reason})` : '';
  return `${row.unit_count}/${row.declared_count}대${reason}`;
}

/** 거래처 글: 목록의 거래처 · 매장이 적은 이름 · 없음. */
export function supplierText(row) {
  if (row.supplier) return row.supplier.name;
  if (row.supplier_name) return `${row.supplier_name} (목록에 없음)`;
  return '거래처 없음';
}

const RECEIVE_TEXT = { parcel: '택배', quick: '퀵', direct: '직접', other: '기타' };

/** 받은 방식 하나의 글. */
export function receiveMethodText(method) {
  return RECEIVE_TEXT[method] || String(method ?? '');
}

/** 받은 방식 + 송장: '택배 · TEST-0001'. */
export function receiveText(row) {
  const tracking = row.tracking_no ? ` · ${row.tracking_no}` : '';
  return `${receiveMethodText(row.receive_method)}${tracking}`;
}

const STATE_TEXT = { pending: '확인 대기', stock: '재고', rejected: '반려' };

/** 폰 상태 글. */
export function stateText(state) {
  return STATE_TEXT[state] || String(state ?? '');
}

/** 모델 글: '모델명 · 펫네임 · 색상'(빈 칸은 빼요), null → '모델 없음'. */
export function modelText(model) {
  if (!model) return '모델 없음';
  return [model.model_name, model.pet_name, model.colour].filter(Boolean).join(' · ');
}

/** 앱이 읽은 이름: '앱이 읽은 이름: 갤럭시 A17 그레이 128GB', null → ''. */
export function appModelText(appModel) {
  if (!appModel) return '';
  const parts = [appModel.model, appModel.colour, appModel.capacity].filter(Boolean);
  return parts.length ? `앱이 읽은 이름: ${parts.join(' ')}` : '';
}

const FIELD_TEXT = {
  carrier: '통신사',
  defect: '상태',
  note: '비고',
  receive_method: '받은 방식',
  tracking_no: '송장',
};

/** 고친 칸의 값 글: null 없음, defect 참 불량·거짓 정상, unknown 모름. */
function editedValue(field, v) {
  if (v === null || v === undefined) return '없음';
  if (field === 'defect') return v ? '불량' : '정상';
  if (field === 'receive_method') return receiveMethodText(v);
  if (v === 'unknown') return '모름';
  return String(v);
}

/** 기록 한 줄의 무엇을: '입고가: 원가 대기 → 300,000원' 등. */
export function eventText(ev) {
  const d = ev.data || {};
  switch (ev.kind) {
    case 'batch_registered': return '등록';
    case 'batch_confirmed': return '확인';
    case 'batch_rejected': return `반려: ${ev.reason ?? ''}`;
    case 'unit_removed': return `빼기: ${ev.reason ?? ''}`;
    case 'undone': return `되돌림: ${ev.reason ?? ''}`;
    case 'cost_set':
      return `입고가: ${fmtWon(d.before)} → ${fmtWon(d.after)}${d.auto ? ' (저절로)' : ''}`;
    case 'payment_set':
      return `결제: ${d.before ?? '없음'} → ${d.after ?? '없음'}`;
    case 'unit_edited':
    case 'batch_edited':
      if (d.field === 'supplier_id') return '거래처 바뀜';
      if (d.field === 'place_id') return `위치 바뀜: ${ev.reason ?? ''}`;
      return `${FIELD_TEXT[d.field] || d.field}: ${editedValue(d.field, d.before)} → ${editedValue(d.field, d.after)}`;
    case 'model_bound': return '모델 이름 붙임';
    case 'obs_same_number_other_model': return '같은 번호 다른 모델?';
    default: return String(ev.kind);
  }
}

/** 기록 한 줄: '<MM-DD HH:mm> <누가> · <무엇을>'. */
export function eventLine(ev) {
  const actor = ev.actor || {};
  const who = actor.display || actor.name || '서버';
  return `${fmtKst(ev.at)} ${who} · ${eventText(ev)}`;
}
