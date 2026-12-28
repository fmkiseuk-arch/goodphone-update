// PC 화면의 글·값 바꾸기. DOM을 쓰지 않아서 노드가 바로 시험해요(pc/test/logic.test.mjs).

/** 확인 대기 수 · 확인할 것 수 → 창 제목: '(3) 확인 대기 · 확인할 것 2', 둘 다 0이면 '굳폰 재고'. */
export function titleFor(pendingCount, checkCount = 0) {
  const parts = [];
  if (pendingCount > 0) parts.push(`(${pendingCount}) 확인 대기`);
  if (checkCount > 0) parts.push(`확인할 것 ${checkCount}`);
  return parts.length ? parts.join(' · ') : '굳폰 재고';
}

// 서버 normalize_query와 같은 빈칸(러스트 char::is_whitespace = 유니코드 White_Space)과 '-'를 빼요.
const QUERY_DROP = /[\t-\r \u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000-]/g;

/** 번호 하나를 서버의 찾기 모양으로 맞춰요(빈칸·'-'를 빼고 대문자). */
export function normalizeQuery(text) {
  return String(text).replace(QUERY_DROP, '').toUpperCase();
}

/** 붙여 넣은 글 → 번호 목록: 줄·쉼표·탭(엑셀의 옆 칸)으로 나누고 맞춘 뒤 빈 것·겹친 것을 빼요(처음 차례를 지켜요). */
export function splitNumbers(text) {
  const out = [];
  const seen = new Set();
  for (const part of String(text).split(/[\n\t,]/)) {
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

/** [위치 고치기]에서 고를 위치 [[값, 이름]…]: 지금 위치는 빼요(그대로 [확인]해 409 '이미 그 위치예요'가 나지 않게). */
export function placeFixChoices(places, currentId) {
  return (places || []).filter(p => p.place_id !== currentId).map(p => [String(p.place_id), p.name]);
}

/** 고르기 창의 처음 값: 지금 값이 목록에 있으면 그것, 없으면(쓰지 않는 위치·지운 거래처) 첫 줄, 목록이 비면 null. */
export function pickStart(options, current) {
  if (!options.length) return null;
  const want = current === null || current === undefined ? null : String(current);
  return options.some(([v]) => v === want) ? want : options[0][0];
}

/** 한 대 버튼이 거절됐을 때의 글: 409 number_alive면 어디에 살아 있는지(units[].message)를 붙여요. */
export function unitErrText(e) {
  const where = e && e.code === 'number_alive' && Array.isArray(e.units)
    ? e.units.map(u => u && u.message).filter(Boolean) : [];
  return where.length ? `${e.message}(${where.join(', ')})` : (e && e.message);
}

/** 번호 찾기의 입고가 글: 있으면 원(저절로 넣었으면 표시), 없으면 서버 [원가 대기] 목록과 같게 거절된 폰만 '없음'이고
 *  나머지(확인 대기·판매·이동 중·고객분출 포함)는 '원가 대기'(전체 점검 2B-6). */
export function costText(u) {
  if (u.cost !== null && u.cost !== undefined) return `${fmtWon(u.cost)}${u.cost_auto ? ' (저절로)' : ''}`;
  return u.state === 'rejected' ? '없음' : '원가 대기';
}

/** 돈 칸 글 → 정수: 쉼표·빈칸·앞의 '₩'('￦')·끝의 '원'을 빼요. 빈 글은 null, 숫자가 아니면 NaN. */
export function parseMoney(text) {
  let t = String(text ?? '').replace(/[,\s]/g, '');
  if (t.startsWith('₩') || t.startsWith('￦')) t = t.slice(1);
  if (t.endsWith('원')) t = t.slice(0, -1);
  if (t === '') return null;
  if (!/^\d+$/.test(t)) return NaN;
  const n = Number(t);
  return Number.isSafeInteger(n) ? n : NaN;
}

/** 출고가를 모를 때 입고가로 볼 만한 금액(원). 이 밖이면 줄여 쳤거나(95만원을 95) 순번 · 날짜일 수 있어요. */
export const COST_LOW = 10_000;
export const COST_HIGH = 10_000_000;

/**
 * 입고가를 한꺼번에 넣기 전에 물을 글(점검 SRVREST-4): 0원이거나, 출고가의 10%보다 작거나 150%보다 크거나, 출고가를 모르면 만 원보다 작거나
 * 천만 원보다 클 때 'n대에 입고가 ○원을 넣을까요? (출고가 ○원)', 아니면 ''(묻지 않아요). 잘못 친 값(0 · 줄여 친 값 · 0 하나 더)을 막아요.
 */
export function costAskText(n, cost, price) {
  if (!oddCost(cost, price)) return '';
  return `${n}대에 입고가 ${fmtWon(cost)}을 넣을까요?${isPriced(price) ? ` (출고가 ${fmtWon(price)})` : ''}`;
}

const isPriced = price => typeof price === 'number' && price > 0;

/** 물어야 할 입고가면 까닭: 'far' 0원이거나 출고가와 많이 달라요 · 'low' 너무 작아요 · 'high' 너무 커요(둘은 출고가를 모를 때). 아니면 ''. */
function oddCost(cost, price) {
  if (cost === 0 || (isPriced(price) && (cost < price * 0.1 || cost > price * 1.5))) return 'far';
  return isPriced(price) ? '' : cost < COST_LOW ? 'low' : cost > COST_HIGH ? 'high' : '';
}

/**
 * 붙여넣기 [넣기] 전에 물을 글: 넣을 줄(matched, 줄마다 그 폰 모델의 release_price)에 costAskText와 같은 기준으로
 * 걸리는 줄이 있으면 까닭마다 그 수와 번호(3개까지), 없으면 ''(점검 SRVREST-4).
 */
export function pasteAskText(matched) {
  const says = [['far', '0원이거나 출고가와 많이 다른'], ['low', '너무 작은'], ['high', '너무 큰']].flatMap(([why, what]) => {
    const odd = (matched || []).filter(m => oddCost(m.cost, m.release_price) === why).map(m => m.number);
    const shown = odd.slice(0, 3).join(', ') + (odd.length > 3 ? ` 외 ${odd.length - 3}개` : '');
    return odd.length ? [`입고가가 ${what} 줄이 ${odd.length}개 있어요(${shown})`] : [];
  });
  return says.length ? `${says.join('. ')}. 그래도 넣을까요?` : '';
}

/**
 * 모델의 출고가를 저장하기 전에 물을 글, 아니면 ''(셋째 점검 PASTEOFFICE-4). 만 단위로 친 값(125만을 125로)이 그대로 들어가면 [확인]이 그 모델의
 * 폰마다 입고가로 넣어요. 만 원보다 싼 물건도 '예'면 넣어요.
 */
export function priceAskText(price) {
  return price !== null && (price < COST_LOW || price > COST_HIGH) ? `출고가 ${fmtWon(price)}이 맞나요? 원 단위로 적어 주세요` : '';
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

/** [번호 복사]: 반려만 빼고 모든 폰의 번호를 줄마다(판매·이동중·고객분출도 들어온 폰이에요, 대량입고 파일과 같아요). */
export function copyNumbers(units) {
  return units
    .filter(u => u.state !== 'rejected')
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

/** [확인] 뒤 글: '확인했어요. 재고 5대, 판매됨 1대, 원가 대기 2대'(판매됨 0이면 빼요). */
export function confirmDoneText(r) {
  const sold = r.sold_count > 0 ? `, 판매됨 ${r.sold_count}대` : '';
  return `확인했어요. 재고 ${r.stock_count}대${sold}, 원가 대기 ${r.cost_wait_count}대`;
}

/** [확인 취소] 뒤 글: 판매·이동돼서 그대로 둔 폰이 있으면 그 수를 말해요. */
export function undoConfirmText(r) {
  return r.kept > 0 ? `확인을 취소했어요. 판매·이동된 ${r.kept}대는 그대로 뒀어요` : '확인을 취소했어요';
}

/** 잠금(429)의 남은 초 → 올림 분 글. */
export function retryText(seconds) {
  const min = Math.max(1, Math.ceil(Number(seconds) / 60) || 1);
  return `${min}분 뒤에 다시 해 주세요`;
}

/** 로그인 잠금(429) 글. 처음 쓰는 브라우저 몫이 차서 막혔으면(`scope: new_browser`) 이유와 할 일을 같이 말해요
 * (2차 점검 MFLOWADMIN-2: 남은 분만 보여서 사장님이 왜 막혔는지 몰랐어요). 여러 곳의 틀림을 합친 몫이 차서
 * 막혔으면(`scope: all`) 어느 브라우저로도 안 된다고 말해요(새 눈 MFLOWADMIN-2). */
export function lockedText(e) {
  const after = retryText(e && e.retry_after_s);
  if (e && e.scope === 'all') {
    return `여러 곳에서 관리자 비밀번호가 여러 번 틀려서 모든 브라우저의 관리자 로그인이 잠시 막혔어요. ${after}`;
  }
  if (!e || e.scope !== 'new_browser') return after;
  return '관리자 비밀번호가 여러 번 틀려서 처음 쓰는 브라우저는 관리자 로그인이 잠시 막혔어요. ' +
    `전에 관리자로 로그인한 브라우저에서 하거나 ${after}`;
}

// 왼쪽 메뉴(화면 U1): 오늘 → 판매 → 입고 → 재고 → 관리. badge는 숫자 표시의 열쇠예요
// (pending 확인 대기 · cost 원가 대기 · checks 할 일 · devices 기기 기다림).
const MENU_OFFICE = [
  { group: null, items: [{ id: 'today', label: '오늘' }] },
  { group: '판매', items: [{ id: 'consult', label: '상담' }, { id: 'slips', label: '접수' }] },
  {
    group: '입고',
    items: [
      { id: 'intake', label: '입고하기' },
      { id: 'pending', label: '확인 대기', badge: 'pending' },
      { id: 'confirmed', label: '최근 확인' },
      { id: 'rejected', label: '최근 반려' },
      { id: 'cost', label: '원가 대기', badge: 'cost' },
    ],
  },
  {
    group: '재고',
    items: [
      { id: 'stock', label: '재고 현황' },
      { id: 'moves', label: '이동', badge: 'checks' },
      { id: 'stocktakes', label: '재고조사' },
      { id: 'lookup', label: '번호 찾기' },
    ],
  },
  {
    group: '관리',
    items: [
      { id: 'models', label: '모델 표' },
      { id: 'suppliers', label: '거래처' },
      { id: 'salesdata', label: '자료' },
    ],
  },
];
// 관리자만 [관리] 묶음 뒤에 더 보는 것.
const MENU_ADMIN_MORE = [
  { id: 'pkimport', label: '폰클 가져오기' },
  { id: 'status', label: '서버 상태' },
  { id: 'settings', label: '설정', badge: 'devices' },
];

/** 역할마다 왼쪽 메뉴: 직원은 [상담]·[입고하기]·[내 접수](판매 ② 설계 5-4), 개통실은 묶음 다섯([판매]에 [접수]), 관리자는 [관리]에 셋 더.
 *  늘 새 사본이에요. */
export function menuFor(role) {
  if (role === 'staff') return [{ group: null, items: [{ id: 'consult', label: '상담' }, { id: 'intake', label: '입고하기' }, { id: 'myslips', label: '내 접수' }] }];
  const menu = MENU_OFFICE.map(g => ({ group: g.group, items: g.items.map(i => ({ ...i })) }));
  if (role === 'admin') menu[menu.length - 1].items.push(...MENU_ADMIN_MORE.map(i => ({ ...i })));
  return menu;
}

/** 역할마다 탭 = 메뉴를 차례대로 편 것({id, label}만). */
export function tabsFor(role) {
  return menuFor(role).flatMap(g => g.items.map(i => ({ id: i.id, label: i.label })));
}

/** 역할의 기본 탭: 직원 [상담], 그 밖 [오늘]. */
export function defaultTab(role) {
  return role === 'staff' ? 'consult' : 'today';
}

// 일이 멈추는 알림(빨강). 나머지는 주의(노랑)예요.
const BAD_NOTICES = new Set(['not_active', 'clock_off', 'disk_low', 'door_down', 'server_off']);

/** 알림 코드 → 단계: 'bad'(일이 멈춰요) 또는 'warn'(알아 두세요). */
export function noticeLevel(code) {
  return BAD_NOTICES.has(code) ? 'bad' : 'warn';
}

/** 메뉴 옆 숫자: 0·음수·숫자 아님은 빈 글(안 보임), 100부터 '99+'. */
export function badgeText(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 1) return '';
  return n >= 100 ? '99+' : String(Math.floor(n));
}

/** 기억해 둔 로그인 역할: 모르는 값은 개통실. */
export function savedRole(v) {
  return v === 'staff' || v === 'admin' ? v : 'office';
}

/** 자동 로그아웃까지 손 놓은 시간의 처음 값(30분). */
export const IDLE_MS = 1_800_000;

/** 마지막 손댄 때(ms)부터 ms(처음 30분)가 지났나요? 모르는 때(숫자 아님)는 거짓이에요. */
export function idleOver(lastMs, nowMs, ms = IDLE_MS) {
  return typeof lastMs === 'number' && Number.isFinite(lastMs) && nowMs - lastMs >= ms;
}

/** [설정] ⑨에서 고를 수 있는 자동 로그아웃 시간(분). 서버의 `IDLE_MINUTES`와 같아요. */
export const IDLE_MINUTES = [10, 20, 30, 60, 120, 240, 480];

/** 세션 답의 `idle_minutes`(분)를 ms로. 고를 수 있는 값이 아니면 30분이에요. */
export function idleMs(session) {
  const m = session ? session.idle_minutes : undefined;
  return IDLE_MINUTES.includes(m) ? m * 60_000 : IDLE_MS;
}

/** 자동 로그아웃 시간 글: 60분부터는 'n시간'. */
export function idleMinutesText(m) {
  return m >= 60 && m % 60 === 0 ? `${m / 60}시간` : `${m}분`;
}

/**
 * 이 세션의 자동 로그아웃을 켰나요([설정] ⑨)? 관리자는 세션 답의 `idle_logout`이 거짓일 때만 꺼짐(없거나 모르면 켜짐),
 * 개통실·직원은 참일 때만 켜짐이에요(없거나 모르면 꺼짐: 사장님 요청 2026-12-19, 로그인 그대로가 기본).
 */
export function idleLogoutOn(session) {
  if (session && (session.role === 'office' || session.role === 'staff')) return session.idle_logout === true;
  return !(session && session.idle_logout === false);
}

const IDLE_ROLES = new Set(['admin', 'office', 'staff']);

/** 손댈 때 할 일: 자동 로그아웃이 켜져 있고(on) 고른 시간(ms) 넘게 손 놓았으면 'logout'(PC가 잠들어 멈춘 타이머보다
 *  손이 먼저 와도), 아니면 'mark'(지금을 적어요. 꺼져 있어도 적어서 나중에 켜도 바로 끊기지 않아요), 모르는 역할은 'none'. */
export function activityStep(role, lastMs, nowMs, on = true, ms = IDLE_MS) {
  if (!IDLE_ROLES.has(role)) return 'none';
  return on && idleOver(lastMs, nowMs, ms) ? 'logout' : 'mark';
}

/** 손댄 것을 서버에 알리는(`POST session/active`) 간격: 1분에 한 번까지. 서버는 고른 시간에 여유 2분을 더 봐요. */
const PING_EVERY_MS = 60_000;

/** 지금 서버에 '손댔어요'를 알릴 때인가요? 마지막으로 알린 때(lastMs)가 없거나(0), 시계가 뒤로 갔거나, 1분이 지났으면 참. */
export function pingDue(lastMs, nowMs) {
  if (!(lastMs > 0)) return true;
  return nowMs < lastMs || nowMs - lastMs >= PING_EVERY_MS;
}

/** 로그인이 끝나기 이만큼(분) 전부터 알림 줄에 알려요(실무자 점검 SLIP-6 · UX-2). */
const EXPIRY_WARN_MIN = 15;

/** 로그인이 끝날 때(세션 답의 `expires_at`, ms)까지 남은 분(올림). 이미 끝났으면 0, 끝나는 때나 지금을 모르면 null. */
export function minutesLeft(expiresAt, nowMs) {
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || !Number.isFinite(nowMs)) return null;
  return Math.max(0, Math.ceil((expiresAt - nowMs) / 60_000));
}

/**
 * 로그인이 끝나는 때를 이 브라우저 시계로 바꿔요. 서버 PC와 이 PC의 시계가 달라도 남은 시간이 맞게, 세션 답을 받은
 * 때(gotAt, 브라우저 시계)에 서버가 말한 남은 시간(`expires_at - now`, 둘 다 서버 시계)을 더해요. 셋 중 하나라도 숫자가
 * 아니면 null이에요(브라우저 시계로 어림하지 않아요: 시계가 틀린 PC에서 '곧 끝나요'가 잘못 뜨지 않게).
 */
export function endsAtLocal(session, gotAt) {
  const s = session || {};
  const num = v => typeof v === 'number' && Number.isFinite(v);
  if (!num(s.expires_at) || !num(s.now) || !num(gotAt)) return null;
  return gotAt + (s.expires_at - s.now);
}

/**
 * 알림 줄에 더할 '로그인이 곧 끝나요' 글: PC 로그인은 로그인한 때부터 12시간이고 써도 늘지 않아요. 끝나면 적던 접수가
 * 지워져서, 끝나기 15분 전부터 알려요. 그 전이거나 끝나는 때를 모르면 빈 글이에요. 손님 값은 넣지 않아요.
 */
export function expiryNotice(expiresAt, nowMs) {
  const left = minutesLeft(expiresAt, nowMs);
  if (left === null || left > EXPIRY_WARN_MIN) return '';
  const when = left > 0 ? `로그인이 ${left}분 뒤(${fmtKst(expiresAt).slice(-5)})에 끝나요` : '로그인이 곧 끝나요';
  return `${when}(로그인은 12시간까지예요). 끝나면 적던 접수가 지워지니 접수를 먼저 마쳐 주세요. 새 접수는 다시 로그인한 뒤에 적어 주세요.`;
}

/**
 * 30초 새로 고침이 서버에 닿지 못했을 때 알림 줄 맨 위에 더할 빨간 줄(점검 PCADMIN-2). 메뉴 숫자 · [오늘] · 목록은 앞서 읽은
 * 그대로 남으니 언제 것인지 말해요. okAt은 마지막으로 답을 받은 때(ms)이고, 하루가 바뀌었으면 날짜도 적어요. 직원 화면에는
 * 그 숫자가 없어서(상담 자료의 때는 상담 화면이 말해요) 할 일만 말해요.
 */
export function serverOffNotice(role, okAt, nowMs) {
  const at = fmtKst(okAt);
  const when = at.slice(0, 5) === fmtKst(nowMs).slice(0, 5) ? at.slice(-5) : at;
  const tail = role === 'staff' ? '인터넷 연결을 확인해 주세요' : `아래 숫자는 ${when} 것이에요`;
  return { code: 'server_off', message: `서버에 닿지 않아요. ${tail}` };
}

/**
 * 서버가 로그인을 끝냈을 때(401) 로그인 화면에 보일 글(UX-2). 끝나는 때(expiresAt)가 됐거나 1분 안으로 남았으면 12시간이
 * 다 된 것이고, 아니면 다른 까닭(기기 해제 · 개통실에서 빠짐 · 명단에서 빠짐 · 서버의 자동 로그아웃)이라 12시간을 말하지 않아요.
 * 어느 쪽이든 적던 접수는 지워졌어요(2차 점검 MFLOWADMIN-5).
 */
export function loggedOutNote(expiresAt, nowMs) {
  if (typeof expiresAt === 'number' && Number.isFinite(expiresAt) && nowMs >= expiresAt - 60_000) {
    return '로그인한 지 12시간이 지나 로그인이 끝났어요. 다시 로그인해 주세요. 적던 접수는 지워졌어요.';
  }
  return '로그인이 끝났어요. 다시 로그인해 주세요. 적던 접수가 있었다면 지워졌어요.';
}

/**
 * 로그아웃 뒤 로그인 화면 글(note)에, 지운 것 가운데 답을 못 받은 접수(서버에 들어갔을 수 있음)가 있었으면(unsure) [내 접수]부터
 * 보라는 말을 붙여요(3차 점검 A7-logout-4 · A9-seams-3): 다시 적어 보내면 유심만 · 개통실이 채워요 · 유선 접수는 서버가 겹침을
 * 못 봐서 두 번 들어가요. 손님 값은 넣지 않아요. 로그인 화면은 아직 역할을 모르는 자리라, [내 접수]가 없는 개통실·관리자
 * (대신 접수)에게도 맞게 [접수]를 같이 말해요(4차 점검 B7-seams-1).
 */
export function outNoteWithUnsure(note, unsure) {
  if (!unsure) return note;
  const more = '보낸 접수가 들어갔을 수 있으니 다시 적기 전에 [내 접수](개통실·관리자는 [접수])에서 먼저 확인해 주세요.';
  return note ? `${note} ${more}` : more;
}

/**
 * 접수 칸 글(앱과 같이 쓰는 slip-fields.js 글 · 답을 못 받은 줄)의 '[내 접수]'를 역할의 메뉴 이름으로 바꿔요(5차 점검 G2-2 ·
 * B7-seam-office-words): 개통실·관리자 메뉴에는 [내 접수]가 없고 [판매 → 접수]만 있어서, 대신 접수하는 개통실·관리자에게는
 * '왼쪽 메뉴 [접수] 목록'으로 보여요. 접수 칸에는 이름이 같은 [접수] 단추가 바로 붙어 있어서, 그냥 '[접수]'라고 하면 그 단추를
 * 가리키는 것처럼 읽혀요. 직원 · 역할을 모를 때는 그대로예요.
 */
export function slipListWord(role, text) {
  return role === 'office' || role === 'admin' ? String(text).replaceAll('[내 접수]', '왼쪽 메뉴 [접수] 목록') : text;
}

/** 목록을 읽은 때 글(UX-6): 한국 시각 'HH:mm 기준'. 때를 모르면 빈 글. */
export function asOfText(ms) {
  return Number.isFinite(ms) ? `${fmtKst(ms).slice(-5)} 기준` : '';
}

/** 방금 표 위에서 마우스를 움직였다고 보는 시간: 그 안에는 줄 차례를 바꾸지 않아요. */
const AIM_MS = 2_000;

/**
 * 목록을 30초마다 스스로 다시 읽는 차례(UX-6)를 이번에 건너뛸지(새 눈 점검 UX-6). 표를 통째로 새 것으로 바꾸니, 만지는
 * 중이면 건드리지 않아요: 창이 떠 있음(dialog) · 매장 고르기에 커서(picking) · 표 안 단추가 답을 기다리는 중(busy:
 * [다시 넣기]) · 표의 글을 끌어 골라 둔 채(selecting) · 표 위에서 마우스 단추를 누르고 있음(pressing) · 표 위에서 마우스를
 * 움직인 지 2초가 안 됨(movedAgo, ms. 움직인 적이 없으면 null).
 */
export function autoReloadSkip(now) {
  const s = now || {};
  if (s.dialog === true || s.picking === true || s.busy === true || s.selecting === true || s.pressing === true) return true;
  return typeof s.movedAgo === 'number' && s.movedAgo >= 0 && s.movedAgo < AIM_MS;
}

/** 로그인 거절 글: 개통실로 골랐는데 개통실 사람이 아니면(forbidden) 직원 안내, 그 밖은 받은 글. */
export function loginRefusalText(role, err) {
  if (!err) return '로그인하지 못했어요';
  if (role === 'office' && err.code === 'forbidden') return '개통실 사람이 아니에요. 직원이면 [직원]을 골라 주세요';
  return err.message || '로그인하지 못했어요';
}

/** 머리 제목(창 제목도 같아요): 직원 '굳폰 상담', 그 밖 '굳폰 재고'. */
export function headTitle(role) {
  return role === 'staff' ? '굳폰 상담' : '굳폰 재고';
}

// '#<탭>/<값>'을 받는 탭: 번호 찾기(번호들), 이동 보기, 재고조사 보기.
const SUB_TABS = new Set(['lookup', 'moves', 'stocktakes']);

/**
 * 주소의 '#…' → {tab, batchId, sub}. 모르는 탭·그 역할에 없는 탭은 그 역할의 기본 탭이고(직원이 '#stock'을 쳐도
 * [상담]), 값은 풀어서(못 풀면 null) 줘요. 역할이 없으면 개통실로 봐요.
 */
export function parseHash(hash, role = 'office') {
  const h = String(hash || '').replace(/^#/, '');
  const ids = new Set(tabsFor(role).map(t => t.id));
  const fallback = { tab: defaultTab(role), batchId: null, sub: null };
  if (h.startsWith('batch/') && h.length > 'batch/'.length) {
    if (!ids.has('pending')) return fallback;
    return { tab: 'pending', batchId: h.slice('batch/'.length), sub: null };
  }
  const slash = h.indexOf('/');
  const tab = slash < 0 ? h : h.slice(0, slash);
  if (!ids.has(tab)) return fallback;
  let sub = null;
  const raw = slash < 0 ? '' : h.slice(slash + 1);
  if (raw !== '' && SUB_TABS.has(tab)) {
    try {
      sub = decodeURIComponent(raw);
    } catch {
      sub = null;
    }
  }
  return { tab, batchId: null, sub };
}

/** [번호 찾기] 바로 가기 주소: '#lookup/0000001,TESTSN0001'. */
export function lookupHash(numbers) {
  return `#lookup/${numbers.map(n => encodeURIComponent(n)).join(',')}`;
}

/** 이 실패 답이면 화면을 로그인으로 돌리는지: 세션이 끝난 401만이에요(로그인 화면의 요청은 빼요). */
export function shouldLogout(status, code, opts) {
  return status === 401 && code === 'unauthorized' && !opts?.keepScreen;
}

/** 두 세션이 같은 사람인지(역할 · 이름). 다른 탭에서 로그아웃하고 다른 사람이 로그인했으면 이 탭의 앞 사람 화면을
 *  그대로 이어 쓰지 않게 비교해요(새 눈 점검 2-1). */
export function sameUser(a, b) {
  return Boolean(a && b) && a.role === b.role && a.name === b.name;
}

// ── 개통실 화면의 글(Task 14) ──

/** 통신사 글: 'unknown'은 어디서나 '모름'. */
export function carrierText(carrier) {
  return carrier === 'unknown' ? '모름' : String(carrier ?? '');
}

/** 거래처로 몰라서 모델의 평소 통신사로 채운 폰의 말. */
export const GUESS_CARRIER = '거래처로는 몰라서 모델로 짐작했어요. 통신사가 맞나요?';
/** 거래처로도 모델로도 몰라서 다른 거래처에 지난번에 넣은 통신사로 채웠을 때. */
export const LAST_CARRIER = '거래처로도 모델로도 몰라서 지난번 통신사로 넣었어요. 통신사가 맞나요?';
/** 확인 화면이 하는 말: 서버는 짐작이라는 것만 알고, 무엇으로 짐작했는지는 몰라요. */
export const GUESSED_CARRIER = '거래처로는 몰라서 짐작으로 넣은 통신사예요. 맞나요?';

/**
 * 통신사가 평소(usual)와 다를 때의 말. by: 무엇과 다른지 'default'(사람이 정한 거래처의 기본) · 'supplier'(거래처의 평소) · 'model'(모델의 평소).
 * how: 'most'면 다른 것도 섞여 있었고, 'few'면 아직 몇 대뿐이라 '늘'이라고 하지 않아요.
 */
export function usualCarrierText(usual, by, how = 'all') {
  const end = iga(usual) === '이';
  if (by === 'default') return `이 거래처의 기본은 ${usual}${end ? '이에요' : '예요'}`;
  const often = { few: '지난번에', most: '지금까지 거의' }[how] || '지금까지 늘';
  return `이 ${by === 'supplier' ? '거래처는' : '모델은'} ${often} ${usual}${end ? '이었어요' : '였어요'}`;
}

/**
 * 묶음 marks → '판매됨 1대(확인 전) · 예전에 나감 1대 · 모델 이름 붙일 것 2가지 · 글과 다른 모델 1대 · 바코드와 다른 모델 1대 ·
 * 손입력 1 · 통신사 모름 2대 · 사진 1/2 · 원가 대기 3'(0은 빼요). 이름은 폰 수가 아니라 글의 가짓수예요: 같은 글의 폰에는 한 번에 붙일 수 있어요.
 * 원가 대기는 사람이 넣을 것(`cost_left`)만이에요: [확인]하면 출고가가 들어갈 폰까지 세면 어느 묶음에 입고가를 쳐야 하는지 알 수 없어요.
 */
export function markText(marks) {
  const m = marks || {};
  const out = [];
  if (m.sold_unconfirmed) out.push(`판매됨 ${m.sold_unconfirmed}대(확인 전)`);
  if (m.out_before) out.push(`예전에 나감 ${m.out_before}대`);
  if (m.name_kinds) out.push(`모델 이름 붙일 것 ${m.name_kinds}가지`);
  if (m.text_differs) out.push(`글과 다른 모델 ${m.text_differs}대`);
  if (m.key_differs) out.push(`바코드와 다른 모델 ${m.key_differs}대`);
  if (m.manual) out.push(`손입력 ${m.manual}`);
  if (m.carrier_unknown) out.push(`통신사 모름 ${m.carrier_unknown}대`);
  if (m.carrier_odd) out.push(`통신사가 평소와 달라요 ${m.carrier_odd}대`);
  if (m.carrier_guess) out.push(`통신사를 짐작으로 넣었어요 ${m.carrier_guess}대`);
  if (m.photos_want > 0) out.push(`사진 ${m.photos_have ?? 0}/${m.photos_want}`);
  const cost = m.cost_left ?? m.cost_wait;
  if (cost) out.push(`원가 대기 ${cost}`);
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

/**
 * [거래처] 줄 [저장]의 PATCH 몸: 바뀐 칸만(`s` = 지금 줄, `v` = 칸 값). 이름을 비웠으면 보내지 않고 할 일을 말해요
 * (서버는 빈 이름을 받지 않아 '보낸 내용이 맞지 않아요'만 나왔어요, 점검 FLOWS-6). 기본 결제는 고르지 않으면 보내지 않고,
 * 기본 통신사 '없음'('')은 null이에요. 몸이 비었으면 바뀐 것이 없는 거예요.
 */
export function supplierBody(s, v) {
  const name = String(v.name ?? '').trim();
  if (!name) return { error: '거래처 이름을 적어 주세요', body: null };
  const body = {};
  if (name !== s.name) body.name = name;
  if (v.cost_rule !== s.cost_rule) body.cost_rule = v.cost_rule;
  if (v.default_payment && v.default_payment !== s.default_payment) body.default_payment = v.default_payment;
  const carrier = v.default_carrier || null;
  if (carrier !== s.default_carrier) body.default_carrier = carrier;
  if (v.active !== s.active) body.active = v.active;
  return { error: null, body };
}

/** 메뉴·주소로 화면을 떠날 때 물을 글: 저장 안 한 줄이 있을 때만이고, 30초 새로 고침(`refresh`)은 묻지 않아요(점검 FLOWS-6). */
export function leaveAsk(refresh, unsaved) {
  if (refresh || !(unsaved > 0)) return null;
  return `저장 안 한 줄 ${unsaved}개의 고친 값이 사라져요. 계속할까요?`;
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

const OUT_KIND_TEXT = { sale: '판매', return: '반품', lost: '분실' };

/** 한 대의 상태 글(약속 1-1): '이동중(창동→다산)' · '나감(판매) · 확인 전' 등. fromName은 이동중일 때 보낸 곳이에요. */
export function unitStateText(u, fromName = u.place_name) {
  switch (u.state) {
    case 'transit': return `이동중(${fromName ?? ''}→${u.to_place_name ?? ''})`;
    case 'customer_out': return '고객분출';
    case 'unknown': return '등록 안 됨';
    case 'out':
      if (u.confirmed === false) return '나감(판매) · 확인 전';
      return `나감(${OUT_KIND_TEXT[u.out_kind] || u.out_kind || ''})`;
    default: return stateText(u.state);
  }
}

const ACTION_KIND_TEXT = {
  sell: '판매(개통)',
  customer_out: '고객분출',
  customer_back: '되돌림',
  send: '보내기',
  receive: '받기',
  receive_other: '수령 변경',
  take_over: '이관',
  revive: '철회 재입고',
  defect_on: '불량',
  defect_off: '정상',
  cancel_send: '보내기 취소',
  return: '반품',
  lost: '분실',
  cancel_out: '나감 취소',
  fix_place: '위치 고치기',
};

/** 일의 종류 글(약속 1-2). */
export function actionKindText(kind) {
  return ACTION_KIND_TEXT[kind] || String(kind ?? '');
}

// 2단계 기록 글(약속 1-9). 사유가 있으면 '글: 사유'예요.
const EVENT2_TEXT = {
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
  check_done: '확인했어요',
  stocktake_done: '재고조사',
  stocktake_found: '재고조사 나중에 찾음',
};

/** 재고조사 없는 것 줄의 '나중에 찾음' 칸(화면 U4): '찾음 · 12-18 10:05 · 김시험', 없으면 ''. 손으로 넣은 번호면 끝에 '손입력'. */
export function foundText(found) {
  if (!found) return '';
  return ['찾음', fmtKst(found.at), found.by, found.manual ? '손입력' : ''].filter(Boolean).join(' · ');
}

/** 모델 글: '모델명 · 펫네임 · 색상'(빈 칸은 빼요), null → '모델 없음'. */
export function modelText(model) {
  if (!model) return '모델 없음';
  return [model.model_name, model.pet_name, model.colour].filter(Boolean).join(' · ');
}

/** 앱이 읽은 이름: '앱이 읽은 이름: 갤럭시 A17 그레이 128GB', null → ''. 라벨을 못 읽어서 상품 바코드로 얻은 이름(from)은 '앱이 보여 준 이름'이에요. */
export function appModelText(appModel) {
  if (!appModel) return '';
  const parts = [appModel.model, appModel.colour, appModel.capacity].filter(Boolean);
  const said = appModel.from === 'gtin' ? '앱이 보여 준 이름' : '앱이 읽은 이름';
  return parts.length ? `${said}: ${parts.join(' ')}` : '';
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
    case 'model_bound': return d.after === null ? '모델 이름 비움' : '모델 이름 붙임';
    case 'pk_done': return d.done ? '폰클에 넣음' : '폰클 넣음 표시 지움';
    case 'stock_imported': return '폰클에서 가져옴';
    case 'stock_import_undone': return '폰클 가져오기 되돌림';
    case 'obs_same_number_other_model': return '같은 번호 다른 모델?';
    case 'unit_defect': return String(ev.reason ?? '불량');
    default:
      if (EVENT2_TEXT[ev.kind]) return ev.reason ? `${EVENT2_TEXT[ev.kind]}: ${ev.reason}` : EVENT2_TEXT[ev.kind];
      return String(ev.kind);
  }
}

/** 기록 한 줄: '<MM-DD HH:mm> <누가> · <무엇을>'. */
export function eventLine(ev) {
  const actor = ev.actor || {};
  const who = actor.display || actor.name || '서버';
  return `${fmtKst(ev.at)} ${who} · ${eventText(ev)}`;
}

// ── 표 화면과 관리자 화면의 글(Task 15) ──

const UNKNOWN = '아직 몰라요';
const MODE_TEXT = {
  normal: '정상',
  moving: '옮기는 중(보기만 돼요)',
  not_active: '쉬는 서버',
  clock_wrong: '시계가 틀림',
};
// 출퇴근 연결 상태(door.state) → 까닭. statusSummary와 statusRows가 같이 써요. 모르는 상태는 '안 돼요'예요.
const DOOR_TEXT = {
  ok: '연결됨',
  bad_key: '연결 키가 달라요',
  not_active: '이 PC가 재고 서버가 아니에요',
  old_deploy: '출퇴근 코드가 예전 버전이에요',
  access_setting: '웹 앱 접근 설정이 바뀌었어요',
  quota: '구글 사용량이 넘쳤어요',
  unreachable: '닿지 않아요(인터넷 확인)',
};
/** 연결 상태의 까닭 글, 모르는 상태면 null. */
const doorText = state => (Object.prototype.hasOwnProperty.call(DOOR_TEXT, state) ? DOOR_TEXT[state] : null);
const SAC_TEXT = { off: '꺼짐', on: '켜짐', eval: '평가 중', unknown: UNKNOWN };
const TUNNEL_TEXT = { running: '돌아가요', stopped: '멈춤', missing: '없음', unknown: UNKNOWN };
const UPDATE_TEXT = {
  none: '아직 없음',
  staged: '새 판 받아 둠(다시 켤 때 바뀌어요)',
  installed: '새 판으로 바꿈',
  rolled_back: '새 판이 안 돼서 이전 판으로 되돌림',
  bad_signature: '서명이 맞지 않아 받지 않음',
  self_test_failed: '새 판 점검 실패',
  skipped: '윈도우가 다시 시작을 기다려서 건너뜀',
};
/** 문제(빨강)로 보는 업데이트 결과. */
const UPDATE_BAD = new Set(['rolled_back', 'bad_signature', 'self_test_failed']);
/** 남은 디스크가 이보다 적으면 주의(MB). */
const DISK_LOW_MB = 2048;
const DAY_MS = 86_400_000;

/** 업데이트 결과 코드 → 쉬운 말(모르는 코드는 '알 수 없음'). */
export function updateResultText(code) {
  return UPDATE_TEXT[code] || '알 수 없음';
}

/** MB 글: null 아직 몰라요, 1024 이상은 GB(소수 한 자리). */
function mbText(mb) {
  if (mb === null || mb === undefined) return UNKNOWN;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)}GB` : `${mb}MB`;
}

/** 서버 상태 → 가장 급한 것 한 줄 {level, text}. 차례: 모드 → 출퇴근 연결 → 업데이트 실패(문제) → 남은 디스크
 *  → 전체 백업(실패·하루 넘음) → 10분 백업·사진 백업(실패) → 스마트 앱 컨트롤(주의) → '서버 정상'. '하루'는 상태의
 *  sent_at(서버 시각) 기준이에요. */
export function statusSummary(status) {
  const s = status || {};
  const door = s.door || {};
  const update = s.update || {};
  const backup = s.backup || {};
  const sac = (s.windows || {}).smart_app_control;
  if (s.mode !== 'normal') return { level: 'bad', text: `서버 상태: ${MODE_TEXT[s.mode] || UNKNOWN}` };
  if (door.state !== 'ok') {
    const why = doorText(door.state);
    return { level: 'bad', text: why ? `출퇴근 연결이 안 돼요: ${why}` : '출퇴근 연결이 안 돼요' };
  }
  if (UPDATE_BAD.has(update.last_result)) {
    return { level: 'bad', text: `업데이트: ${updateResultText(update.last_result)}` };
  }
  if (Number.isFinite(s.disk_free_mb) && s.disk_free_mb < DISK_LOW_MB) {
    return { level: 'warn', text: `남은 디스크가 적어요 (${mbText(s.disk_free_mb)})` };
  }
  if (backup.full_ok === false) return { level: 'warn', text: '마지막 전체 백업이 실패했어요' };
  if (Number.isFinite(backup.full_at) && Number.isFinite(s.sent_at) && s.sent_at - backup.full_at > DAY_MS) {
    return { level: 'warn', text: '전체 백업이 하루 넘게 없어요' };
  }
  // 전체 백업은 되는데 10분 백업 · 사진 백업만 안 될 수 있어요(점검 CONTRACT-1 · OPSSAFE-2). 전체 백업보다 먼저 실패한 10분
  // 백업은 말하지 않아요: 바뀐 것이 그 전체 백업에 다 들어 있고, 다음에 바뀔 때까지 실패로 남아 있을 뿐이에요.
  if (backup.delta_ok === false && Number.isFinite(backup.delta_at) && Number.isFinite(backup.full_at)
    && backup.delta_at > backup.full_at) {
    return { level: 'warn', text: '10분 백업이 실패했어요' };
  }
  if (backup.photos_ok === false) return { level: 'warn', text: '사진 백업이 실패했어요' };
  if (sac === 'on' || sac === 'eval') return { level: 'warn', text: `스마트 앱 컨트롤: ${SAC_TEXT[sac]}` };
  return { level: 'ok', text: '서버 정상' };
}

/** 마지막 전체 백업의 결과. 하는 중에 서버가 꺼지면 결과가 끝내 안 적혀서, 한 시간이 넘었으면 끝나지 않은 것으로 봐요. */
function fullBackupText(at, ok, now) {
  if (ok === true) return '성공';
  if (ok === false) return '실패';
  return Number.isFinite(now) && now - at > 3_600_000 ? '끝나지 않음' : '하는 중';
}

/** 서버 상태(GET /status) → [[이름, 글], …] 15줄. */
export function statusRows(status) {
  const s = status || {};
  const door = s.door || {};
  const backup = s.backup || {};
  const update = s.update || {};
  const windows = s.windows || {};
  const tunnel = s.cloudflared || {};
  const drive = s.drive || {};
  let script;
  if (door.needs_redeploy) script = '새 버전으로 다시 배포해 주세요';
  else script = door.code_ver ?? UNKNOWN;
  let fullBackup = UNKNOWN;
  if (backup.full_at !== null && backup.full_at !== undefined) {
    fullBackup = `${fmtKst(backup.full_at)} · ${fullBackupText(backup.full_at, backup.full_ok, s.sent_at)}`;
  }
  const updateText = update.last_check_at === null || update.last_check_at === undefined
    ? UNKNOWN
    : `${fmtKst(update.last_check_at)} · ${updateResultText(update.last_result)}`;
  const tunnelText = `${TUNNEL_TEXT[tunnel.service] || UNKNOWN}${tunnel.version ? ` · ${tunnel.version}` : ''}`;
  const driveParts = [];
  if (Number.isFinite(drive.free_mb)) driveParts.push(`${mbText(drive.free_mb)} 남음`);
  if (Number.isFinite(drive.used_mb)) driveParts.push(`${mbText(drive.used_mb)} 씀`);
  return [
    ['서버 판', s.server_version ?? UNKNOWN],
    ['상태', MODE_TEXT[s.mode] || String(s.mode ?? UNKNOWN)],
    ['켠 때', s.started_at === null || s.started_at === undefined ? UNKNOWN : fmtKst(s.started_at)],
    ['남은 디스크', mbText(s.disk_free_mb)],
    ['DB 크기', mbText(s.db_size_mb)],
    ['사진 크기', mbText(s.photos_size_mb)],
    ['시계 차이', s.clock_offset_ms === null || s.clock_offset_ms === undefined
      ? UNKNOWN : `${Math.round(s.clock_offset_ms / 1000)}초`],
    ['출퇴근 연결', doorText(door.state) ?? '안 돼요'],
    ['출퇴근 스크립트', script],
    ['터널', tunnelText],
    ['마지막 전체 백업', fullBackup],
    ['드라이브', driveParts.length ? driveParts.join(' · ') : UNKNOWN],
    ['업데이트', updateText],
    ['스마트 앱 컨트롤', SAC_TEXT[windows.smart_app_control] || UNKNOWN],
    ['되살린 서버', s.restored ? `${fmtKst(s.restored.at)}에 되살림` : '아니요'],
  ];
}

/** 대기 중인 앱 기기를 승인하면 해제될 예전 폰이 있을 때의 물음, 없으면 null. */
export function replacesQuestion(device) {
  if (!device || !device.replaces) return null;
  const model = device.replaces.model ?? '모델 모름';
  return `승인하면 ${device.person} 님의 예전 폰(${model})이 해제돼요. 승인할까요?`;
}

/** 한 줄에 하나인 글 → 목록: 앞뒤 빈칸을 빼고 빈 줄·겹친 줄을 빼요. */
export function linesToList(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    const v = line.trim();
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

const DEVICE_STATE_TEXT = { pending: '대기', approved: '승인됨', rejected: '거절됨', released: '해제됨' };
const DEVICE_AS_TEXT = { staff: '직원으로', office: '개통실로', admin: '관리자로' };

/** 기기 글: '브라우저 · 대기' · '공용 폰 · 승인됨'. PC 줄의 `as`(가장 최근 역할)가 있으면 ' · 직원으로' 꼴을 붙여요. */
export function deviceText(device) {
  let kind;
  if (device.kind === 'pc') kind = '브라우저';
  else kind = device.shared ? '공용 폰' : '폰';
  const tail = DEVICE_AS_TEXT[device.as] ? ` · ${DEVICE_AS_TEXT[device.as]}` : '';
  const app = device.app_version ? ` · 앱 ${device.app_version}` : '';
  return `${kind} · ${DEVICE_STATE_TEXT[device.state] || device.state}${tail}${app}`;
}

/** 기다리는 기기의 종류와 역할: '브라우저 · 직원으로' · '폰'. */
export function waitKindText(device) {
  const kind = device.kind === 'pc' ? '브라우저' : '폰';
  return DEVICE_AS_TEXT[device.as] ? `${kind} · ${DEVICE_AS_TEXT[device.as]}` : kind;
}

/** 기기 목록 → 승인을 기다리는 줄만, 요청 시각(`requested_at`) 늦은 것부터(없으면 맨 뒤). */
export function pendingDevices(list) {
  const at = d => (Number.isFinite(d.requested_at) ? d.requested_at : -Infinity);
  return (Array.isArray(list) ? list : []).filter(d => d.state === 'pending').sort((a, b) => at(b) - at(a));
}

/** 기기 줄의 단추(차례대로): 'approve' · 'reject' · 'share' · 'release'. 거절된 줄도 해제할 수 있어요. */
export function deviceActions(device) {
  if (device.state === 'pending') return ['approve', 'reject'];
  if (device.state === 'approved' && device.kind === 'app' && !device.shared) return ['share', 'release'];
  if (device.state === 'approved' || device.state === 'rejected') return ['release'];
  return [];
}

/**
 * [공용 폰으로]를 누르면 먼저 물을 글(실무자 점검 ADMIN-10): 누르면 그 폰의 열쇠가 사람을 잊어서 접수와 단가표 칸을 쓸 수
 * 없고, 그 줄에는 [해제]만 남아요. 사람·모델을 모르면 '이 폰을'로 물어요.
 */
export function shareQuestion(device) {
  const person = device && device.person;
  const model = device && device.model;
  const which = person ? `${person} 님의 폰${model ? `(${model})` : ''}을` : '이 폰을';
  return `${which} 공용 폰으로 바꾸면 이 폰은 이름 없이 열리고 접수와 단가표 칸을 쓸 수 없어요. `
    + '되돌리려면 [해제]한 뒤 그 폰에서 다시 로그인해야 해요. 바꿀까요?';
}

/**
 * [설정] ④ 위치의 '쓰기'를 끌 때 물을 글(실무자 점검 ADMIN-12): 그 위치가 ⑤ 매장 짝으로 쓰이면(stores = 그 출퇴근 매장
 * 이름들) 그 매장 직원은 재고 위치가 없는 것으로 돼요. 짝이 없으면 null(묻지 않아요).
 */
export function placeOffQuestion(placeName, stores) {
  const list = [];
  for (const s of Array.isArray(stores) ? stores : []) {
    if (typeof s === 'string' && s && !list.includes(s)) list.push(s);
  }
  if (!list.length) return null;
  return `'${placeName}' 위치는 출퇴근 매장 ${list.join(', ')}의 짝이에요. 쓰기를 끄면 그 매장 직원 앱에 `
    + "'재고 위치와 이어지지 않았어요'가 나와요. 끌까요?";
}

/**
 * [설정] ① 개통실 사람 저장에 보낼 이름: 고른 이름(checkedNames) 가운데 명단(rosterNames)에 있는 것만 보내고(send),
 * 명단에 없는 것은 뺀 것(dropped)으로 돌려줘요. 서버는 명단에 없는 이름이 하나라도 섞이면 저장을 통째로 거절해요.
 * 겹친 이름은 한 번만이에요.
 */
export function officeToSend(checkedNames, rosterNames) {
  const roster = new Set(Array.isArray(rosterNames) ? rosterNames : []);
  const send = [];
  const dropped = [];
  for (const name of Array.isArray(checkedNames) ? checkedNames : []) {
    const to = roster.has(name) ? send : dropped;
    if (!to.includes(name)) to.push(name);
  }
  return { send, dropped };
}

/**
 * ① 개통실 사람을 저장할 때 보낼 이름(점검 PCADMIN-8: 화면을 연 뒤 다른 PC가 넣은 사람을 이 화면의 [저장]이 말없이 뺐어요). 저장하기 바로
 * 전에 다시 읽은 저장된 이름(saved)에 이 화면에서 바꾼 체크(changed: [이름, 참·거짓] 짝들)만 얹고 명단(rosterNames) 차례로 세워요.
 * 돌려주는 꼴은 officeToSend와 같아요.
 */
export function officeMerge(saved, changed, rosterNames) {
  const on = new Set(Array.isArray(saved) ? saved : []);
  for (const [name, checked] of changed || []) {
    if (checked) on.add(name);
    else on.delete(name);
  }
  const roster = Array.isArray(rosterNames) ? rosterNames : [];
  return officeToSend([...roster.filter(name => on.has(name)), ...on], roster);
}

/** ① 개통실 사람을 저장한 뒤 글: 명단에 없어서 뺀 이름이 있으면 같이 알려요. */
export function officeSavedText(dropped) {
  const list = Array.isArray(dropped) ? dropped : [];
  return list.length ? `저장했어요. 명단에 없는 ${list.join(', ')}은(는) 개통실에서 뺐어요` : '저장했어요';
}

/**
 * [명단 새로 받기] 뒤 글(3차 점검 A5-setup-1): 서버 답의 ended(이번에 끊은 로그인 수)를 알려요. 0이면 까닭을 단정하지 않고,
 * 이미 끊겼거나 마지막 근무일이 오늘이나 앞날인 퇴사 예정은 아직 출퇴근 명단에 있어서 다음 날 끊긴다고 같이 말해요(비밀번호를
 * 바꾼 사람의 앱이 먼저 끊었어도 0이에요). 수를 모르면 받았다는 말만 해요.
 */
export function rosterRefreshText(r) {
  const n = r && r.ended;
  if (!Number.isInteger(n) || n < 0) return '명단을 새로 받았어요';
  return n === 0
    ? '명단을 새로 받았어요. 이번에 새로 끊은 로그인은 없어요(이미 끊겼거나, 퇴사 예정인 사람은 마지막 근무일 다음 날 끊겨요)'
    : `명단을 새로 받았어요. 명단에서 빠졌거나 비밀번호가 바뀐 사람의 로그인 ${n}개를 끊었어요`;
}

/**
 * [명단 새로 받기]를 못 했을 때 옆에 남길 글(5차 점검 G2-3): 서버가 출퇴근에 닿지 못하면(503) 아무 로그인도 끊지 못했어요. 4초
 * 토스트로만 띄우면 놓치고 끊긴 줄 알아서, 못 받았다는 말과 서버가 준 까닭(무엇을 하면 되는지)을 남겨요. 까닭이 없으면 다시
 * 누르라고만 해요.
 */
export function rosterFailText(e) {
  const why = e && typeof e.message === 'string' ? e.message.trim() : '';
  return why ? `명단을 받지 못해 로그인을 끊지 못했어요: ${why}` : '명단을 받지 못해 로그인을 끊지 못했어요. 잠시 뒤 다시 눌러 주세요';
}

/**
 * [명단 새로 받기] 옆 흐린 글: 방금 받은 결과(note, rosterRefreshText)와 받은 때. 결과 글은 4초 토스트로만 띄우면 놓치고 다시
 * 확인할 곳이 없어서, 다시 그린 ① · ⑤ 칸에도 남겨요(4차 점검 B6-roster-1). note가 비었으면 받은 때 글만이에요.
 */
export function rosterBarText(note, fetchedAt) {
  const at = Number.isFinite(fetchedAt) ? `출퇴근 명단 받은 때 ${fmtKst(fetchedAt)} · 한 시간마다 저절로 받아요` : '한 시간마다 저절로 받아요';
  return [note, at].filter(Boolean).join(' · ');
}

/**
 * ① 개통실 사람 체크 칸의 처음 값. 보통은 저장된 이름(saved)이면 체크예요. [명단 새로 받기]로 다시 그릴 때는 화면에 있던
 * 체크(kept: 이름 → 참·거짓, 저장하지 않은 것)를 그대로 얹어요(새 눈 점검 DOOR-3: 체크만 해 둔 것이 말없이 풀렸어요).
 * kept에 없는 이름(바꾸지 않은 사람 · 명단에 새로 들어온 사람)은 저장된 값이에요.
 */
export function officeChecked(name, saved, kept) {
  if (kept instanceof Map && kept.has(name)) return kept.get(name) === true;
  return Array.isArray(saved) && saved.includes(name);
}

const U32_MAX = 4_294_967_295;

/** '숫자.숫자.숫자' → [a, b, c]. 그 꼴이 아니면 null(서버 `version_triplet`과 같아요: 숫자만, 칸마다 4294967295까지). */
function versionTriplet(text) {
  if (typeof text !== 'string') return null;
  const parts = text.split('.');
  if (parts.length !== 3 || !parts.every(p => /^[0-9]+$/.test(p))) return null;
  const nums = parts.map(Number);
  return nums.every(n => n <= U32_MAX) ? nums : null;
}

/** 판 둘을 견줘요: a가 낮으면 음수, 같으면 0, 높으면 양수(숫자로 견줘서 0.10.0이 0.9.0보다 높아요). */
function versionCompare(a, b) {
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

/** 승인된 폰(공용 폰도)만. 브라우저와 대기·해제·거절된 기기는 최소 앱 버전과 상관없어요. */
function approvedPhones(devices) {
  return (Array.isArray(devices) ? devices : []).filter(d => d && d.kind === 'app' && d.state === 'approved');
}

/**
 * [설정] ③ 최소 앱 버전을 저장하기 전에 봐요(실무자 점검 ADMIN-7: 0.7.3을 7.0.3으로 잘못 치면 모든 폰 앱이 막혀요).
 * next는 저장할 글(앞뒤 빈칸을 뺀 것), saved는 지금 값, devices는 `GET devices`의 목록(읽지 못했으면 null)이에요.
 * - 꼴이 틀리면 { error }: 저장하지 않아요.
 * - 아니면 { blocked, unknown, question }: blocked는 마지막으로 본 앱 판이 next보다 낮은 승인된 폰 수, unknown은 판을
 *   모르는(아직 입고·이동을 안 한) 승인된 폰 수예요. question은 저장 전에 물을 글이고, 물을 것이 없으면 null이에요:
 *   지금 값과 같으면 묻지 않고, 막히는 폰이 있으면 묻고, 올리는데 판을 모르는 폰이 있거나 목록을 읽지 못했어도 물어요.
 */
export function minVersionCheck(next, saved, devices) {
  const want = versionTriplet(next);
  if (!want) return { error: '숫자.숫자.숫자로 적어 주세요(예: 0.7.3)' };
  const phones = approvedPhones(devices);
  let blocked = 0;
  let unknown = 0;
  for (const d of phones) {
    const has = versionTriplet(d.app_version);
    if (!has) unknown += 1;
    else if (versionCompare(has, want) < 0) blocked += 1;
  }
  const now = versionTriplet(saved);
  const same = now !== null && versionCompare(want, now) === 0;
  const raising = now === null || versionCompare(want, now) > 0;
  const more = raising && unknown > 0 ? ` 판을 모르는 폰 ${unknown}대도 막힐 수 있어요.` : '';
  let question = null;
  if (same) question = null;
  else if (blocked > 0) {
    question = `최소 앱 버전을 ${next}(으)로 저장하면 그보다 낮은 판인 폰 ${blocked}대는 업데이트할 때까지 앱을 쓸 수 없어요.${more} 저장할까요?`;
  } else if (raising && unknown > 0) {
    question = `최소 앱 버전을 ${next}(으)로 올리면 판을 모르는 폰 ${unknown}대가 막힐 수 있어요(그보다 낮은 판이면 앱을 쓸 수 없어요). 저장할까요?`;
  } else if (raising && !Array.isArray(devices)) {
    question = `폰들의 앱 판을 읽지 못했어요. 최소 앱 버전을 ${next}(으)로 올리면 그보다 낮은 판인 폰은 앱을 쓸 수 없어요. 저장할까요?`;
  }
  return { blocked, unknown, question };
}

/** ③ 최소 앱 버전 칸 옆의 '지금 폰 앱 판' 글: 승인된 폰을 판마다 세어 높은 판부터, 판을 모르는 폰은 맨 뒤에 '모름'. */
export function appVersionsText(devices) {
  if (!Array.isArray(devices)) return '읽지 못했어요';
  const phones = approvedPhones(devices);
  if (!phones.length) return '승인된 폰이 없어요';
  const counts = new Map();
  let unknown = 0;
  for (const d of phones) {
    const v = versionTriplet(d.app_version);
    if (!v) unknown += 1;
    else counts.set(v.join('.'), { v, n: (counts.get(v.join('.')) || { n: 0 }).n + 1 });
  }
  const parts = [...counts.entries()]
    .sort((a, b) => versionCompare(b[1].v, a[1].v))
    .map(([text, c]) => `${text} ${c.n}대`);
  if (unknown) parts.push(`모름 ${unknown}대`);
  return parts.join(' · ');
}

/** 모델 표 붙여넣기 답 → '새 모델명 1 · 새 색상 2 · 바뀜 1 · 그대로 1'. */
export function importText(answer) {
  const a = answer || {};
  return `새 모델명 ${a.add_names ?? 0} · 새 색상 ${a.add_colours ?? 0} · 바뀜 ${a.change ?? 0} · 그대로 ${a.same ?? 0}`;
}

/** 앱 주소 글: 그대로, 없으면 '설치 전이에요'. */
export function addressText(publicUrl) {
  return publicUrl ? String(publicUrl) : '설치 전이에요';
}

// ── 재고 현황(2단계 계획 2B Task 3) ──

const STOCK_Q_MIN = 2;
const STOCK_Q_MAX = 40;

/** 모델명 찾기 글: 빈칸만이면 거르지 않고({q:''}), 빈칸 뺀 글자가 2~40이면 {q}, 아니면 {error}. 서버 한도와 같아요. */
export function stockQuery(text) {
  const t = String(text ?? '').trim();
  const n = [...t].filter(c => !/\s/u.test(c)).length;
  if (n === 0) return { q: '' };
  if (n < STOCK_Q_MIN || n > STOCK_Q_MAX) return { error: '두 글자에서 40글자까지 넣어 주세요' };
  return { q: t };
}

/** 위치 칸 글: 재고(확인 대기는 괄호) '3(+1)', 둘 다 0이거나 없으면 ''. */
export function stockCellText(cell) {
  const stock = cell?.stock ?? 0;
  const pending = cell?.pending ?? 0;
  if (stock === 0 && pending === 0) return '';
  return pending > 0 ? `${stock}(+${pending})` : String(stock);
}

/** 숫자 하나 칸: 0이거나 없으면 ''. */
export function countCell(n) {
  return n ? String(n) : '';
}

/** 현황 줄의 모델·색상 글: '모델명(펫네임)', 모델 없음 줄은 '모델 없음'. */
export function stockModelText(row) {
  if (row.model_id === null || row.model_id === undefined) return { model: '모델 없음', colour: '' };
  const model = row.pet_name ? `${row.model_name}(${row.pet_name})` : String(row.model_name ?? '');
  return { model, colour: row.colour ?? '' };
}

/** 칸의 번호 목록 주소. model_id null은 'none', 위치·거래처는 있을 때만. */
export function stockUnitsPath({ model_id, column, place_id, supplier_id }) {
  const q = [`model_id=${model_id === null || model_id === undefined ? 'none' : encodeURIComponent(model_id)}`,
    `column=${encodeURIComponent(column)}`];
  if (place_id !== null && place_id !== undefined) q.push(`place_id=${encodeURIComponent(place_id)}`);
  if (supplier_id !== null && supplier_id !== undefined) q.push(`supplier_id=${encodeURIComponent(supplier_id)}`);
  return `/stock/units?${q.join('&')}`;
}

// ── 이동 · 확인할 것(2단계 계획 2B Task 4) ──

const MOVE_STATE_TEXT = {
  open: '이동중', partial: '일부 받음', done: '다 받음', cancelled: '취소', done_diff: '끝남(차이 있음)',
};

/** 이동 상태 글(약속 1-7). */
export function moveStateText(state) {
  return MOVE_STATE_TEXT[state] || String(state ?? '');
}

/** 이동 대수 글: '3대 · 받음 1 · 남음 2'(0은 빼요). `lost`는 서버가 이동 중 반품과 분실을 같이 센 수예요. */
export function moveCountText(m) {
  const parts = [`${m.count}대`];
  for (const [key, label] of [['received', '받음'], ['cancelled', '취소'], ['lost', '반품·분실'], ['left', '남음']]) {
    if (m[key] > 0) parts.push(`${label} ${m[key]}`);
  }
  return parts.join(' · ');
}

const RESULT_TEXT = {
  received: '받음', received_other: '수령 변경', sold: '받고 판매', cancelled: '취소', returned: '반품', lost: '분실',
};

/** 이동 안 폰 한 대의 결과 글(null은 아직). */
export function resultText(result) {
  if (result === null || result === undefined) return '아직';
  return RESULT_TEXT[result] || String(result);
}

const CHECK_KIND_TEXT = {
  take_over: '이관',
  receive_other: '수령 변경',
  revive: '철회 재입고',
  late_conflict: '늦게 와서 안 들어간 일',
  replay_failed: '되살린 뒤 안 들어간 일',
  customer_out_long: '고객분출 4일 넘음',
  move_late: '이동 24시간 넘음',
  place_changed: '매장 바꿔서 처리',
};

/** 확인할 것 종류 글(약속 1-8). */
export function checkKindText(kind) {
  return CHECK_KIND_TEXT[kind] || String(kind ?? '');
}

/** [확인했어요]가 되는 줄: 저장한 줄(번호 있음)이고 아직 확인 안 함. */
export function checkCanDone(c) {
  return c.check_id !== null && c.check_id !== undefined && (c.done_at === null || c.done_at === undefined);
}

/** 확인할 것 줄의 내용 글: 매장 바꿈은 '3번 · 표시', 늦게 온 일·되살린 일은 '받기 2대', 그 밖은 ''. */
export function checkDetailText(c) {
  if (c.kind === 'place_changed') return `${c.count ?? 0}번 · ${flagText(c.flags)}`;
  if (c.kind === 'late_conflict' || c.kind === 'replay_failed') {
    const req = c.body && typeof c.body === 'object' ? c.body.request : null;
    if (!req || typeof req !== 'object' || !Array.isArray(req.units)) return '';
    return `${actionKindText(req.kind)} ${req.units.length}대`;
  }
  return '';
}

/** 확인할 것 줄의 번호들: '0000001 (다산에서)'. */
export function checkUnitsText(units) {
  return (units || []).map(u => (u.from_place_name ? `${u.number} (${u.from_place_name}에서)` : String(u.number)));
}

// ── 한 대 버튼(2단계 계획 2B Task 5) ──

const OUT_FROM = new Set(['stock', 'customer_out', 'transit']);
const LIVE_STATES = new Set(['pending', 'stock', 'transit', 'customer_out']);

/** 한 대 줄의 버튼(차례 고정): 반품·분실 · 불량/정상 · 보내기 취소 · 나감 취소(관리자) · 위치 고치기(약속 1-2·3-1). */
export function unitButtons(u, role) {
  const out = [];
  if (OUT_FROM.has(u.state)) out.push({ id: 'return', label: '반품' }, { id: 'lost', label: '분실' });
  if (LIVE_STATES.has(u.state)) out.push({ id: 'defect', label: u.defect ? '정상으로' : '불량으로' });
  if (u.state === 'transit') out.push({ id: 'cancel_send', label: '보내기 취소' });
  if (u.state === 'out' && role === 'admin') out.push({ id: 'cancel_out', label: '나감 취소' });
  if (u.state === 'stock' || u.state === 'pending') out.push({ id: 'fix_place', label: '위치 고치기' });
  return out;
}

/** 재고조사 결과 한 줄: '기록 190대 중 찍힘 183 · 없는 것 7 · 남는 것 2'. 손으로 넣은 번호가 있으면 ' · 손으로 넣음 n'이 붙어요. */
export function stocktakeCountsText(counts) {
  const c = counts || {};
  const text = `기록 ${c.expected ?? 0}대 중 찍힘 ${c.seen ?? 0} · 없는 것 ${c.missing ?? 0} · 남는 것 ${c.extra ?? 0}`;
  const manual = c.manual > 0 ? `${text} · 손으로 넣음 ${c.manual}` : text;
  // 예전 앱은 번호마다 찍었는지 손으로 넣었는지를 안 보내서 몰라요(점검 MFLOWSTOCK-4, 칸이 없는 예전 조사는 그대로).
  return c.manual_known === false ? `${manual} · 손입력 여부 모름(예전 앱)` : manual;
}

/** 조사 보기의 손으로 넣은 번호 줄(앱에서 손으로 치거나 고친 번호): '손으로 넣은 번호 2대(찍어서 읽은 번호가 아니에요): 0000002 · 0000009', 없으면 ''. */
export function stocktakeManualText(manual) {
  const list = (Array.isArray(manual) ? manual : []).map(u => u && u.number).filter(Boolean);
  return list.length ? `손으로 넣은 번호 ${list.length}대(찍어서 읽은 번호가 아니에요): ${list.join(' · ')}` : '';
}

/** 재고조사의 확인 대기: '확인 대기 찍힘 4 · 안 찍힘 1'(둘 다 0이면 ''). */
export function stocktakePendingText(counts) {
  const seen = counts?.pending_seen ?? 0;
  const missing = counts?.pending_missing ?? 0;
  if (!seen && !missing) return '';
  return `확인 대기 찍힘 ${seen} · 안 찍힘 ${missing}`;
}

/** 남는 것(이 위치 기록에 없는데 찍힌 폰)의 지금 기록. 줄 모양은 찍으면 할 일의 줄(약속 2-2)이에요. */
export function extraNowText(line) {
  const where = line.place?.name ?? '';
  switch (line.state) {
    case 'unknown': return '등록 안 됨';
    case 'stock': return `${where} 재고`;
    case 'pending': return `${where} 확인 대기`;
    case 'transit': return `${where}→${line.to_place?.name ?? ''} 이동중`;
    case 'customer_out': return `${where} 고객분출`;
    case 'out': return [unitStateText(line), line.out_date].filter(Boolean).join(' · ');
    default: return unitStateText(line);
  }
}

// ── 판매 ① [자료] 탭(3C Task 7) ──

const commas = n => String(Number(n) || 0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const RUN_RESULT = { running: '받는 중', ok: '성공', partial: '일부 어제 자료', failed: '실패' };

/** 걸린 시간 글: 45초 · 2분 · 3분 20초 · 1시간 5분. */
function tookText(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}초`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
  return sec > 0 ? `${m}분 ${sec}초` : `${m}분`;
}

/** 받기 기록(약속 1-6) 한 줄 → { when, who, result, took, calls }. 받는 중이면 took은 지금까지 'n분째'. */
export function runText(run, nowMs) {
  const running = run.result === 'running';
  let took;
  if (running) {
    const min = Math.floor(Math.max(0, nowMs - run.started_at) / 60000);
    took = min < 1 ? '방금 시작' : `${min}분째`;
  } else {
    took = run.ended_at === null || run.ended_at === undefined ? '' : tookText(run.ended_at - run.started_at);
  }
  return {
    when: fmtKst(run.started_at),
    who: run.by === 'auto' ? '매일 자동' : String(run.by ?? ''),
    result: RUN_RESULT[run.result] || String(run.result ?? ''),
    took,
    calls: `받기 ${commas(run.calls)} · 실패 ${commas(run.failed_calls)}`,
  };
}

/** 한국 시각의 날짜 조각 {y, m, d, hh, mm}. */
function kstParts(ms) {
  const d = new Date(ms + 9 * 3_600_000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh: d.getUTCHours(), mm: d.getUTCMinutes() };
}

/** [자료] 맨 위 한 줄: 받는 중 → '받는 중이에요', 마지막으로 끝난 받기가 오늘(한국)이면 '오늘 9:15 받기 성공 ·
 *  달라진 것 12개'(실패는 달라진 것 없이), 아니면 '오늘은 아직 안 받았어요 · 마지막: 12월 16일 9:15 성공'. */
export function runSummary(runs, nowMs) {
  const list = Array.isArray(runs) ? runs : [];
  if (list.some(r => r.result === 'running')) return '받는 중이에요';
  const last = list.find(r => r.result !== 'running');
  if (!last) return '아직 받은 기록이 없어요';
  const at = kstParts(last.started_at);
  const now = kstParts(nowMs);
  const time = `${at.hh}:${String(at.mm).padStart(2, '0')}`;
  const result = RUN_RESULT[last.result] || String(last.result ?? '');
  if (at.y === now.y && at.m === now.m && at.d === now.d) {
    const tail = last.result === 'failed' ? '' : ` · 달라진 것 ${last.changes ?? 0}개`;
    return `오늘 ${time} 받기 ${result}${tail}`;
  }
  return `오늘은 아직 안 받았어요 · 마지막: ${at.m}월 ${at.d}일 ${time} ${result}`;
}

/** 달라진 것 줄 → 묶음: '공시' · '출고가' · '새 단말' · '빠진 것' · '그 밖'. */
export function changeKindOf(line) {
  switch (line && line.what) {
    case 'sup': return '공시';
    case 'dev_price': return '출고가';
    case 'dev_add': return '새 단말';
    case 'dev_del':
    case 'plan_del': return '빠진 것';
    default: return '그 밖';
  }
}

const CHANGE_WHAT = {
  dev_add: '새 단말', dev_del: '빠진 단말', dev_price: '출고가', sup: '공시', plan_add: '새 요금제', plan_del: '빠진 요금제',
  plan_fee: '요금제 월요금', sup_fee: '부가 월요금', ins_fee: '보험 월요금', card: '카드', wired: '유선', more: '',
};
const CHANGE_CAR = { SKT: 'SK', KT: 'KT', LGUPLUS: 'LG' };
const CHANGE_WCAR = { SKB: 'SK 유선', KT: 'KT 유선', LGUPLUS: 'LG 유선', ETC: '기타 유선' };

/** 달라진 것(약속 1-7) 한 줄 → { car, what, name, text }. 유선 줄의 car는 wcar예요. */
/** 바뀐 것 수: 줄마다 1, `what:'more'` 줄은 글 '외 N건'의 N(못 읽으면 0). 배열이 아니면 0. */
export function changeCount(lines) {
  if (!Array.isArray(lines)) return 0;
  let n = 0;
  for (const l of lines) {
    if (!l || typeof l !== 'object') continue;
    if (l.what === 'more') {
      const m = String(l.text ?? '').match(/^외 (\d+)건$/);
      n += m ? Number(m[1]) : 0;
    } else n += 1;
  }
  return n;
}

export function changeText(line) {
  const what = line.what;
  const car = what === 'more' ? ''
    : what === 'wired' ? (CHANGE_WCAR[line.car] || String(line.car ?? ''))
      : (CHANGE_CAR[line.car] || String(line.car ?? ''));
  return {
    car,
    what: what in CHANGE_WHAT ? CHANGE_WHAT[what] : String(what ?? ''),
    name: what === 'more' ? '' : String(line.name ?? ''),
    text: String(line.text ?? ''),
  };
}

// ── 판매 ① [자료] 관리 값 고치기(3C Task 8) ──

const ROW_CARS = ['SK', 'KT', 'LG'];
/** 약속 1-2 `set`·`note`의 이름(서버 admin_vals.rs와 같은 차례). */
export const SET_NAMES = ['주요요금제 5G', '주요요금제 LTE', '주요요금제 키즈', '주요요금제 워치', '주요요금제 태블릿',
  '추가지원금 모바일', '추가지원금 세컨', '보험 기본', '새 항목 보이기'];
export const NOTE_NAMES = ['요금제 유지일', '부가 해지 가능일', '인터넷TV 유지일'];
/** 약속 1-2의 아홉 키(이 차례로 넣어요). */
export const ADMIN_KEYS = ['set', 'note', 'hide', 'adds', 'insfix', 'combos', 'cardx', 'xdev', 'xsup'];

const col = (n, t = 'text', extra = {}) => ({ n, t, ...extra });
const carCol = () => col('통신사', 'pick', { o: ROW_CARS });
const named = () => [col('이름', 'fixed'), col('SK'), col('KT'), col('LG')];

/**
 * 표마다 칸: n 이름, t 종류(text 글 · fixed 고정 글 · pick 고르기(o) · int 정수 · intOrNull 빈 칸 = null ·
 * bool 체크 · speed 빈 칸 = null/숫자/글 · money 빈 칸 = ''/숫자), def는 새 줄의 처음 값.
 */
export const GRID_COLS = {
  adds: [carCol(), col('칸', 'pick', { o: ['부가1', '부가2', '부가3'] }), col('이름'), col('월요금', 'int'),
    col('기본', 'bool', { def: 'false' }), col('보이기', 'bool', { def: 'true' })],
  combos: [carCol(), col('결합명'), col('조건'), col('100M', 'speed'), col('200M', 'speed'), col('500M', 'speed'),
    col('1G', 'speed'), col('10G', 'speed'), col('기타 할인'), col('비고'), col('확인일'), col('사용', 'bool', { def: 'true' })],
  xdev: [carCol(), col('구분', 'pick', { o: ['5G', 'LTE', '키즈', '워치', '태블릿'] }), col('제조사'), col('펫네임'),
    col('모델명'), col('출고가', 'int'), col('출시일')],
  xsup: [carCol(), col('단말'), col('요금제 칸'), col('번호이동', 'int'), col('기변', 'intOrNull'), col('신규', 'intOrNull'),
    col('정확한 이름', 'bool', { def: 'false' })],
  cardx: [col('카드'), col('신청 주소')],
  insfix: [col('보험', 'fixed'), col('계열'), col('보장'), col('기종'), col('출고가 아래', 'money'), col('출고가 위', 'money')],
  set: named(),
  note: named(),
};

const NAMED_CARS = ['SKT', 'KT', 'LGUPLUS'];

function cellText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return String(v);
}

/**
 * 관리 값 → 표 줄(모두 글). `insfix`는 `keys`(보험 `통신사|이름` 전부)가 있으면 그 줄 모두를 만들고 고친 칸만 채워요.
 * `set`·`note`는 약속 1-2의 이름 전부(값이 없는 이름은 빈 칸).
 */
export function gridRows(key, value, keys) {
  const v = value ?? (key === 'set' || key === 'note' || key === 'insfix' || key === 'cardx' ? {} : []);
  if (key === 'set' || key === 'note') {
    return (key === 'set' ? SET_NAMES : NOTE_NAMES).map(n => [n, ...NAMED_CARS.map(c => cellText(v[n] && v[n][c]))]);
  }
  if (key === 'cardx') return Object.entries(v).map(([k, urls]) => [k, cellText(Array.isArray(urls) ? urls[0] : urls)]);
  if (key === 'insfix') {
    const list = keys ? [...keys, ...Object.keys(v).filter(k => !keys.includes(k))] : Object.keys(v);
    return list.map(k => [k, ...Array.from({ length: 5 }, (_, i) => cellText(v[k] ? v[k][i] : ''))]);
  }
  const cols = GRID_COLS[key];
  return v.map(r => cols.map((_, i) => cellText(r[i])));
}

/** 두 값이 같은 JSON인지(객체 열쇠의 차례는 보지 않아요: 서버가 보낸 것과 다른 차례로 돌려줘요). */
export function sameJson(a, b) {
  const sorted = (_, v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  return JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
}

/** 받침이 있으면 '이', 없으면 '가'(한글이 아닌 끝 글자는 '이(가)'). */
export function iga(word) {
  const c = word.charCodeAt(word.length - 1);
  if (c < 0xac00 || c > 0xd7a3) return '이(가)';
  return (c - 0xac00) % 28 ? '이' : '가';
}

/** 칸 하나 글 → 값. 틀리면 { error }. */
function cellValue(c, text, line) {
  const t = String(text ?? '').trim();
  const bad = what => ({ error: `${line}번째 줄 ${c.n}${iga(c.n)} ${what}` });
  switch (c.t) {
    case 'pick':
      return c.o.includes(t) ? { v: t } : bad(`${c.o.join('·')} 중 하나가 아니에요`);
    case 'int': {
      const n = parseMoney(t);
      if (n === null) return bad('비었어요');
      return Number.isNaN(n) ? bad('숫자가 아니에요') : { v: n };
    }
    case 'intOrNull': {
      const n = parseMoney(t);
      return Number.isNaN(n) ? bad('숫자가 아니에요') : { v: n };
    }
    case 'money': {
      const n = parseMoney(t);
      if (n === null) return { v: '' };
      return Number.isNaN(n) ? bad('숫자가 아니에요') : { v: n };
    }
    case 'speed': {
      const n = parseMoney(t);
      if (n === null) return { v: null };
      return { v: Number.isNaN(n) ? t : n };
    }
    case 'bool':
      return { v: t === 'true' };
    default:
      return { v: t };
  }
}

/** 고칠 수 있는 칸이 모두 빈 줄인지(bool 칸·고정 칸은 보지 않아요). */
function blankRow(cols, r) {
  return cols.every((c, i) => c.t === 'fixed' || c.t === 'bool' || (c.t === 'pick' && !r[i]) || String(r[i] ?? '').trim() === '');
}

/** 표 줄 → 관리 값 { value } 또는 첫 틀린 칸의 { error }. 빈 줄은 빼요. */
export function gridValue(key, rows) {
  const cols = GRID_COLS[key];
  const out = [];
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    if (blankRow(cols, r)) continue;
    const vals = [];
    for (let j = 0; j < cols.length; j += 1) {
      const got = cellValue(cols[j], r[j], i + 1);
      if (got.error) return { error: got.error };
      vals.push(got.v);
    }
    out.push([i + 1, vals]);
  }
  if (key === 'set' || key === 'note') {
    const value = {};
    for (const [, [n, ...cars]] of out) value[n] = Object.fromEntries(NAMED_CARS.map((c, k) => [c, cars[k]]));
    return { value };
  }
  if (key === 'cardx') {
    const value = {};
    for (const [line, [k, url]] of out) {
      if (!k) return { error: `${line}번째 줄 카드가 비었어요` };
      if (url) value[k] = [url];
    }
    return { value };
  }
  if (key === 'insfix') return { value: Object.fromEntries(out.map(([, [k, ...cells]]) => [k, cells])) };
  return { value: out.map(([, vals]) => vals) };
}

const HIDE_CAR = { SKT: 'SK', KT: 'KT', LGUPLUS: 'LG' };
const HIDE_WCAR = { SKB: 'SKT', KT: 'KT', LGUPLUS: 'LG U+' };
const WIRED_TYPE = { INTERNET: '인터넷', WIFI: '와이파이', TV: 'TV', SETTOP: '셋톱', PHONE: '집전화' };

/**
 * 보이기·숨기기 목록: 자료 묶음의 그 종류·통신사 항목을 숨김 키(약속 1-2 `hide`)와 글로.
 * `car`는 SKT·KT·LGUPLUS, 유선은 SKB·KT·LGUPLUS(키 앞은 사본 WCAR 이름).
 */
export function hideItems(snap, kind, car) {
  const out = [];
  const seen = new Set();
  const put = (key, label) => {
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ key, label });
  };
  if (!snap) return out;
  if (kind === '유선') {
    const w = (snap.wired || {})[car] || {};
    const pre = HIDE_WCAR[car] || car;
    for (const [type, list] of Object.entries(w)) {
      for (const p of list || []) put(`${pre}|${p[0]}`, `${WIRED_TYPE[type] || type} · ${p[1]}`);
    }
    return out;
  }
  const C = (snap.car || {})[car] || {};
  const cs = HIDE_CAR[car] || car;
  if (kind === '단말') for (const d of C.devs || []) put(`${cs}|${d[0]}`, `${d[1]} (${d[0]})`);
  if (kind === '요금제') for (const p of C.plans || []) put(`${cs}|${p[1]}`, p[1]);
  if (kind === '보험') for (const x of C.ins || []) put(`${cs}|${x[0]}`, x[0]);
  if (kind === '부가') for (const x of C.sups || []) put(`${cs}|${x[0]}`, x[0]);
  if (kind === '카드') {
    const cards = C.cards || {};
    for (const r of cards.pre || []) put(`${cs}|제휴카드|${r[1]}`, `제휴카드 · ${r[1]}`);
    for (const r of cards.post || []) put(`${cs}|DC카드|${r[1]}`, `DC카드 · ${r[1]}`);
  }
  return out;
}

/**
 * ⑥ 보이기·숨기기를 저장할 값(약속 1-2 `hide` 전체): 방금 다시 읽은 숨김 표(freshHide)에서 시작해 이 화면에서 바꾼
 * 것(pending: 숨김 키 → 보이기 참·거짓)만 그 종류(kind)에 얹어요. 화면을 연 뒤 서버가 저절로 숨긴 새 항목과 다른
 * 종류의 목록은 그대로 남아요(실무자 점검 ADMIN-5). 받은 값은 고치지 않고 새 값을 돌려줘요.
 */
export function hideValue(freshHide, kind, pending) {
  const fresh = freshHide && typeof freshHide === 'object' && !Array.isArray(freshHide) ? freshHide : {};
  const list = Array.isArray(fresh[kind]) ? [...fresh[kind]] : [];
  for (const [key, show] of pending || []) {
    const at = list.indexOf(key);
    if (show && at >= 0) list.splice(at, 1);
    if (!show && at < 0) list.push(key);
  }
  return { ...fresh, [kind]: list };
}

/** [파일로 넣기]: JSON 글 → 키 차례(약속 1-2 표)대로 { puts: [[키, 값]] } 또는 { error }. 값 검사는 서버가 해요. */
export function importAdmin(text) {
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    return { error: 'JSON 파일이 아니에요' };
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return { error: 'JSON 파일이 아니에요' };
  for (const k of Object.keys(v)) if (!ADMIN_KEYS.includes(k)) return { error: `모르는 항목이 있어요: ${k}` };
  const puts = ADMIN_KEYS.filter(k => Object.prototype.hasOwnProperty.call(v, k)).map(k => [k, v[k]]);
  if (!puts.length) return { error: '넣을 항목이 없어요' };
  return { puts };
}

/** 약속 1-2 키 → [자료] 화면의 마디 제목(④~⑫). */
export const ADMIN_KEY_NAMES = {
  set: '④ 통신사별 기본값', note: '⑤ 날 수', hide: '⑥ 보이기·숨기기', adds: '⑦ 부가서비스 칸', insfix: '⑧ 보험 분류',
  combos: '⑨ 결합 할인 표', cardx: '⑩ 카드 신청 주소', xdev: '⑪ 직접 넣는 단말', xsup: '⑫ 직접 넣는 공시',
};

/**
 * [지금 값 내려받기](실무자 점검 ADMIN-8): 관리 값(`GET sales/admin`의 `values`)을 [파일로 넣기]가 그대로 받는 JSON 글로.
 * 아홉 키만 약속 1-2 차례로 넣어요(다른 칸이 섞이면 [파일로 넣기]가 '모르는 항목'으로 거절해요). 값은 고치지 않아요.
 */
export function exportAdmin(values) {
  const v = values !== null && typeof values === 'object' && !Array.isArray(values) ? values : {};
  const out = {};
  for (const k of ADMIN_KEYS) {
    if (Object.prototype.hasOwnProperty.call(v, k) && v[k] !== undefined) out[k] = v[k];
  }
  return JSON.stringify(out, null, 1);
}

/** 내려받는 관리 값 파일 이름: 'goodphone-admin-2026-12-19-1530.json'(한국 시각). 영문 · 숫자만 써요: 한글 이름은 글자
 *  설정이 다른 PC의 브라우저가 적지 못하고 'download'로 바꿔 버려요. */
export function adminFileName(nowMs) {
  const d = new Date(nowMs + KST_MS);
  const day = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  return `goodphone-admin-${day}-${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}.json`;
}

/** [파일로 넣기] 확인 글: 바뀔 마디 이름을 말하고, [예]를 누르면 지금 값을 먼저 내려받아 둔다고 알려요. */
export function importQuestion(puts) {
  const names = (Array.isArray(puts) ? puts : []).map(([key]) => ADMIN_KEY_NAMES[key] || key);
  return `관리 값 ${names.length}가지(${names.join(', ')})를 파일 값으로 바꿀까요? `
    + '[예]를 누르면 지금 값을 먼저 파일로 내려받아 둬요.';
}

/**
 * [파일로 넣기]가 끝난 뒤(도중에 멈췄을 때도) 보이는 글(새 눈 점검 ADMIN-8): 넣기 전 값을 받아 둔 파일 이름을 말해요.
 * 브라우저가 저절로 내려받기를 막았거나 저장을 취소했을 수 있어서, 그 자리에서 다시 받는 단추도 알려요.
 */
export function importBackupNote(fileName) {
  return `넣기 전 값은 ${fileName} 파일로 내려받아 뒀어요. 내려받기 폴더에 그 파일이 없으면 [넣기 전 값 다시 내려받기]를 눌러요.`;
}

/** 지난 때를 '…전' 글로: 1분 안 '방금 전', 그 뒤 'n분 전' · 'n시간 전' · 'n일 전'(내림). */
function agoText(nowMs, atMs) {
  const s = Math.floor((nowMs - atMs) / 1000);
  if (s < 60) return '방금 전';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return `${Math.floor(s / 86400)}일 전`;
}

/** 한국 시각의 해·달 열쇠(예: 2026*12+11). */
function kstMonthKey(ms) {
  const d = new Date(ms + KST_MS);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
}

/** 찍은 것보다 없는 것이 많은 조사(몇 대만 찍고 끝낸 것)인지. 수가 없는 줄은 아니에요. */
function thinStocktake(s) {
  const c = s.counts;
  return Boolean(c) && typeof c.seen === 'number' && typeof c.missing === 'number' && c.missing > c.seen;
}

/** 박스를 찍지 않고 손으로 넣은 번호가 찍힘의 절반 이상인 조사인지(점검 MFLOWSTOCK-3). 손으로 넣은 수가 없거나 0이면 아니에요. */
function typedStocktake(s) {
  const c = s.counts;
  return Boolean(c) && typeof c.seen === 'number' && typeof c.manual === 'number' && c.manual > 0
    && c.manual * 2 >= c.seen;
}

/**
 * 이번 달(한국 시각) 재고조사를 매장마다 봐요: places({place_id, name, active}) 가운데 쓰는 중(active)인 곳을 차례대로,
 * stocktakes({place:{place_id}, supplier, test, done_at, counts:{seen, missing}})의 이번 달 조사와 견줘요.
 * 시험 계정의 조사(test)는 없는 것과 같고, 거래처로 좁힌 조사(supplier)는 매장 조사로 치지 않아요(점검 STOCK-3).
 * missing은 매장 전체 조사가 없는 곳(좁힌 조사만 있으면 '이름(거래처별 조사만)'), partial은 전체 조사는 했지만
 * 모두 찍은 것보다 없는 것이 많은 곳, typed는 전체 조사가 모두 손으로 넣은 번호가 많은 조사(찍힘의 절반 이상)인
 * 곳의 이름들이에요(점검 MFLOWSTOCK-3).
 */
export function monthStocktakes(places, stocktakes, nowMs) {
  const month = kstMonthKey(nowMs);
  const takes = (stocktakes || []).filter(s => s && s.place && !s.test
    && typeof s.done_at === 'number' && kstMonthKey(s.done_at) === month);
  const missing = [];
  const partial = [];
  const typed = [];
  for (const p of places || []) {
    if (p.active === false) continue;
    const name = String(p.name ?? '');
    const mine = takes.filter(s => s.place.place_id === p.place_id);
    const whole = mine.filter(s => !s.supplier);
    if (!whole.length) missing.push(mine.length ? `${name}(거래처별 조사만)` : name);
    else {
      if (whole.every(thinStocktake)) partial.push(name);
      if (whole.every(typedStocktake)) typed.push(name);
    }
  }
  return { missing, partial, typed };
}

/** 이번 달(한국 시각) 매장 전체 재고조사를 안 한 곳의 이름들(`monthStocktakes`의 missing). places 차례 그대로예요. */
export function monthMissingPlaces(places, stocktakes, nowMs) {
  return monthStocktakes(places, stocktakes, nowMs).missing;
}

/**
 * 재고조사 탭 맨 위 줄들 [{kind('missing'|'partial'|'typed'), ok, text}]: 안 한 매장(없으면 '모든 매장에서
 * 조사했어요')과, 있으면 일부만 찍은 매장 · 손으로 넣은 번호가 많은 매장. ok는 초록으로 보여도 되는 줄이에요(일부만
 * 찍은 곳이나 손으로 넣은 번호가 많은 곳이 있으면 초록이 아니에요).
 */
export function monthStocktakeNotes(places, stocktakes, nowMs) {
  const { missing, partial, typed } = monthStocktakes(places, stocktakes, nowMs);
  const notes = [missing.length
    ? { kind: 'missing', ok: false, text: `이번 달 조사 안 한 매장: ${missing.join(' · ')}` }
    : { kind: 'missing', ok: partial.length === 0 && typed.length === 0, text: '이번 달은 모든 매장에서 조사했어요' }];
  if (partial.length) {
    notes.push({
      kind: 'partial', ok: false, text: `일부만 찍은 매장(없는 것이 찍은 것보다 많아요): ${partial.join(' · ')}`,
    });
  }
  if (typed.length) {
    notes.push({
      kind: 'typed', ok: false, text: `손으로 넣은 번호가 많은 매장(찍힘의 절반 이상을 손으로 넣었어요): ${typed.join(' · ')}`,
    });
  }
  return notes;
}

/** 이름 여러 개를 셋까지 쓰고 나머지는 '외 n곳'. */
function namesText(names) {
  const head = names.slice(0, 3).join(', ');
  return names.length > 3 ? `${head} 외 ${names.length - 3}곳` : head;
}

/** [오늘] 자료 카드: 마지막 성공 받기가 이보다 오래면 주의(매일 KST 9:15 받기 + 1시간 여유). */
const RUNS_STALE_MS = 25 * 3_600_000;

/**
 * [오늘] 카드들(화면 U1, 설계 5-2). input의 칸은 주소마다의 답이에요: 못 읽은 주소는 null(그 카드는
 * '읽지 못했어요'), 그 역할이 부르지 않는 주소는 undefined(카드 없음). 카드는
 * {id, title, value, sub, level('ok'|'warn'|'bad'|'none'), go('#탭'), failed}이고, allClear는 주의·문제·못 읽은
 * 카드가 하나도 없을 때예요. 이동은 열린 것이 없으면, 짝 없는 매장은 0곳이면, 재고조사는 한 번도 안 했으면(ever) 숨겨요.
 */
export function todayCards(input, role, nowMs) {
  const cards = [];
  const add = (id, title, go, value, sub = '', level = 'none') =>
    cards.push({ id, title, value, sub, level, go, failed: false });
  const failed = (id, title, go) => cards.push({ id, title, value: '읽지 못했어요', sub: '', level: 'none', go, failed: true });

  if (input.pending === null) failed('pending', '확인 대기', '#pending');
  else if (input.pending !== undefined) {
    const n = Number(input.pending.pending_count) || 0;
    const times = (input.pending.batches || []).map(b => b.registered_at).filter(t => typeof t === 'number');
    const sub = n > 0 && times.length ? `가장 오래된 것 ${agoText(nowMs, Math.min(...times))}` : '';
    add('pending', '확인 대기', '#pending', `${n}묶음`, sub, n > 0 ? 'warn' : 'none');
  }
  if (input.cost === null) failed('cost', '원가 대기', '#cost');
  else if (input.cost !== undefined) {
    const n = Number(input.cost.total) || 0;
    add('cost', '원가 대기', '#cost', `${n}대`, n > 0 ? '입고가를 써 주세요' : '', n > 0 ? 'warn' : 'none');
  }
  if (input.checks === null) failed('checks', '확인할 것', '#moves');
  else if (input.checks !== undefined) {
    const n = Number(input.checks.open_count) || 0;
    add('checks', '확인할 것', '#moves', `${n}건`, n > 0 ? '이관 · 철회 재입고 · 늦은 이동 등' : '', n > 0 ? 'warn' : 'none');
  }
  if (input.moves === null) failed('moves', '이동', '#moves');
  else if (input.moves !== undefined) {
    const list = input.moves.moves || [];
    if (list.length) {
      const late = list.filter(m => m.late).length;
      add('moves', '이동', '#moves', `${list.length}건`, late ? `24시간 넘음 ${late}건` : '오는 중', late ? 'warn' : 'none');
    }
  }
  if (input.runs === null) failed('runs', '자료', '#salesdata');
  else if (input.runs !== undefined) {
    const runs = input.runs.runs || [];
    const last = runs.find(r => r.result !== 'running');
    if (last) {
      let level = last.result === 'ok' ? 'ok' : last.result === 'failed' ? 'bad' : 'warn';
      let sub = `제로노트 받기 ${RUN_RESULT[last.result] || last.result}`;
      // 매일 9:15에 받아서, 마지막 성공이 25시간보다 오래면 오늘 받기가 안 된 것이에요.
      if (level === 'ok' && nowMs - last.started_at > RUNS_STALE_MS) {
        level = 'warn';
        sub = '하루 넘게 안 받았어요 · 마지막 성공';
      }
      add('runs', '자료', '#salesdata', fmtKst(last.started_at), sub, level);
    } else if (runs.length) {
      add('runs', '자료', '#salesdata', '받는 중', '제로노트 받기');
    } else {
      add('runs', '자료', '#salesdata', '아직 없음', '제로노트 받기');
    }
  }
  if (input.devices === null) failed('devices', '승인 기다림', '#settings');
  else if (input.devices !== undefined) {
    const n = pendingDevices(input.devices.devices).length;
    add('devices', '승인 기다림', '#settings', `${n}대`, n > 0 ? '[설정]에서 승인해 주세요' : '', n > 0 ? 'warn' : 'none');
  }
  if (input.status === null) failed('status', '서버', '#status');
  else if (input.status !== undefined) {
    const sum = statusSummary(input.status);
    add('status', '서버', '#status', sum.text, sum.level === 'ok' ? '' : '서버 상태를 봐 주세요', sum.level);
  }
  if (input.aliases === null) failed('aliases', '짝 없는 매장', '#settings');
  else if (input.aliases !== undefined) {
    const n = (input.aliases.unmapped || []).length;
    if (n > 0) add('aliases', '짝 없는 매장', '#settings', `${n}곳`, '출퇴근 매장과 재고 위치를 이어 주세요', 'warn');
  }
  if (input.stocktakes !== undefined) {
    if (input.stocktakes === null || input.places === null) failed('stocktakes', '재고조사', '#stocktakes');
    else if (((input.stocktakes.stocktakes || []).length || input.stocktakes.ever) && input.places) {
      // 일부만 찍은 곳(찍은 것보다 없는 것이 많은 조사뿐)이 있으면 초록 '모두 함'이 아니에요(점검 STOCK-3).
      // 손으로 넣은 번호가 많은 조사뿐인 곳도 마찬가지예요(점검 MFLOWSTOCK-3).
      const { missing, partial, typed } = monthStocktakes(input.places.places, input.stocktakes.stocktakes, nowMs);
      const typedTail = typed.length ? ` · 손으로 넣음: ${namesText(typed)}` : '';
      if (missing.length) {
        const thin = partial.length ? ` · 일부만 찍음: ${namesText(partial)}` : '';
        add('stocktakes', '재고조사', '#stocktakes', `${missing.length}곳`,
          `이번 달 안 함: ${namesText(missing)}${thin}${typedTail}`);
      } else if (partial.length) {
        add('stocktakes', '재고조사', '#stocktakes', `일부만 ${partial.length}곳`,
          `없는 것이 찍은 것보다 많아요: ${namesText(partial)}${typedTail}`);
      } else if (typed.length) {
        add('stocktakes', '재고조사', '#stocktakes', `손입력 ${typed.length}곳`, `손으로 넣은 번호가 많아요: ${namesText(typed)}`);
      } else add('stocktakes', '재고조사', '#stocktakes', '모두 함', '이번 달 조사를 다 했어요', 'ok');
    }
  }
  const allClear = !cards.some(c => c.failed || c.level === 'warn' || c.level === 'bad');
  return { cards, allClear };
}

// ── 판매 ② 판매 장부 연결 · 장부 이름표(관리자, 계획 C Task 5) ──

/** 입구 실패 코드 → 글(약속 4-5). key_missing은 서버가 열쇠 없이 못 보낸 것이에요. */
const LEDGER_TEXT = {
  ledger_access: '판매 장부를 열 수 없어요. 출퇴근 스크립트 계정에 장부 편집 권한이 있어야 해요.',
  ledger_no_tab: '판매 장부에 그 탭이 없어요.',
  ledger_shape: '판매 장부의 칸이 약속과 달라요.',
  ledger_busy: '판매 장부가 바빠요. 잠깐 뒤 다시 넣어요.',
  ledger_unset: '아직 판매 장부가 연결되지 않았어요.',
  key_missing: '접수 열쇠가 없어서 못 넣었어요.',
};

/** [연결] 실패 글: 입구 거절(`door_code`)은 약속 4-5 글, 칸이 모자라면 그 칸 이름까지. 장부 번호는 글에 넣지 않아요. */
export function ledgerErrText(e) {
  const err = e || {};
  const code = err.door_code;
  if (code === 'ledger_shape') {
    const missing = Array.isArray(err.missing) ? err.missing.map(String) : [];
    if (missing.includes('줄 번호')) return `${LEDGER_TEXT.ledger_shape} B칸(줄 번호)을 확인해 주세요.`;
    return missing.length ? `${LEDGER_TEXT.ledger_shape} 꼭 있어야 할 칸: ${missing.join(', ')}` : LEDGER_TEXT.ledger_shape;
  }
  if (code === 'ledger_access' || code === 'ledger_no_tab') return LEDGER_TEXT[code];
  if (err.code === 'bad_request' && err.field === 'link') {
    return '링크 모양이 맞지 않아요. 판매 장부 주소창의 링크를 그대로 붙여 넣어 주세요.';
  }
  if (err.code === 'bad_request' && err.field === 'tab') return '탭 이름을 1~50자로 적어 주세요.';
  if (err.code === 'bad_request' && err.field === 'admin_pin') return '관리자 비밀번호를 적어 주세요.';
  return err.message || '연결하지 못했어요';
}

/** 접수 열쇠 상태 글(GET /ledger `key`, 입구에 다른 열쇠가 있어 맡기지 못한 채면 `clash`, 새 눈 I2). */
export function ledgerKeyText(key, clash = false) {
  switch (key) {
    case 'ok': return '맞아요';
    case 'missing': return '열쇠 파일이 없어요. [열쇠 다시 받기]로 입구에 맡긴 열쇠를 받아요';
    case 'wrong': return '열쇠가 지금 접수와 맞지 않아요. [열쇠 다시 받기]로 입구에 맡긴 열쇠를 받아요';
    case 'unescrowed': return clash
      ? '입구에 다른 열쇠가 맡겨져 있어 맡기지 못했어요. [이 PC 열쇠 맡기기]로 바꿔 맡겨요(옛 열쇠도 입구에 남아요)'
      : '아직 입구에 맡기지 못했어요(서버가 다시 맡겨요)';
    default: return '';
  }
}

/** 10분 넘게 '바빠요'(ledger_busy)일 때의 까닭: 장부 칸이 값을 거절해도(드롭다운 '잘못된 값은 거부' · 보호된 칸) 입구는 같은 코드로 답해요.
 *  그런 접수는 기다려도 안 들어가니 볼 곳을 알려요(설치 전 점검 SRVSLIP-1). */
const LEDGER_REFUSED = '장부가 값을 받지 않는 것 같아요. 관리자가 장부 그 칸의 드롭다운(잘못된 값은 거부)이나 보호된 칸을 확인해 주세요';

/** 장부에 못 넣은 까닭(`last_err` 코드) 글. stuck이면 10분 넘게 못 넣은 접수의 까닭이에요. */
export function ledgerFailText(code, stuck = false) {
  if (stuck && code === 'ledger_busy') return LEDGER_REFUSED;
  // 출퇴근 연결이 끊긴 것은 연결 상태(DOOR_TEXT)와 같은 글로 말해요(설치 전 점검 SRVSLIP-X1).
  return LEDGER_TEXT[code] || (doorText(code) ? `출퇴근 연결: ${doorText(code)}. 풀리면 저절로 다시 넣어요` : `실패 코드 ${code}`);
}

/** [접수](개통실·관리자) 표의 장부 칸 글: 못 넣었거나 넣는 중에 실패가 있으면 까닭(`ledger.err`)을 붙여요.
 *  직원 글('개통실에 알려 주세요')은 개통실에 맞지 않아요. 붙일 것이 없으면 null(그때는 공용 ledgerText). */
export function officeLedgerText(ledger) {
  const l = ledger || {};
  const why = l.err ? ` · ${ledgerFailText(l.err, l.state === 'stuck')}` : '';
  if (l.state === 'stuck') return `장부에 못 넣었어요${why}`;
  if (l.state === 'wait' && why) return `장부에 넣는 중이에요${why}`;
  return null;
}

/** [접수](개통실·관리자) 목록이 한도(500줄)에서 잘렸을 때 표 위에 보일 한 줄(전체 점검 SLIP-4). 다 보였으면 ''. */
export function slipsMoreText(answer) {
  return answer && answer.more === true ? '500줄까지만 보여요. 매장을 고르거나 기간을 줄여 주세요' : '';
}

/** [설정] 판매 장부 연결 상태 표의 줄 [[칸, 값]…](GET /ledger). */
export function ledgerStatusRows(s) {
  const v = s || {};
  const missing = Array.isArray(v.missing) ? v.missing.map(String) : [];
  const rows = [['연결', v.set ? `연결됐어요 · '${v.tab ?? ''}' 탭${v.title ? ` · ${v.title}` : ''}` : '아직 연결하지 않았어요']];
  if (v.set) rows.push(['연결한 때', v.set_at ? fmtKst(v.set_at) : '-']);
  rows.push(
    ['장부에 없는 칸', missing.length ? missing.join(', ') : '없어요'],
    ['넣는 중', `${Number(v.wait) || 0}건`],
    ['못 넣음(10분 넘음)', `${Number(v.stuck) || 0}건`],
    ['마지막으로 넣은 때', v.last_ok_at ? fmtKst(v.last_ok_at) : '-'],
  );
  if (v.last_err) rows.push(['마지막 실패', ledgerFailText(v.last_err, Number(v.stuck) > 0)]);
  rows.push(
    ['장부 목록 받은 때', v.lists_at ? fmtKst(v.lists_at) : '아직 안 받았어요'],
    ['접수 열쇠', ledgerKeyText(v.key, v.escrow_clash === true)],
  );
  return rows;
}

/** 장부 목록 '계산' 탭의 통신사 글 → 대리점 이름표의 통신사 짧은 글(SK·KT·LG로 시작하면 그것, 아니면 그대로). */
export function agencyCar(text) {
  const t = String(text ?? '').trim();
  const up = t.toUpperCase();
  for (const car of ['SK', 'KT', 'LG']) if (up.startsWith(car)) return car;
  return t;
}

/** 같은 값은 처음 것만, 빈 글은 빼요. */
function uniqText(list) {
  const out = [];
  for (const x of list) {
    const t = typeof x === 'string' ? x.trim() : '';
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** 요금제 목록(약속 4-3 `plans`)에서 머리글에 그 글이 든 칸의 값들. */
function planCols(lists, words) {
  const p = lists && lists.plans;
  if (!p || !Array.isArray(p.heads) || !Array.isArray(p.cols)) return [];
  const vals = [];
  p.heads.forEach((head, i) => {
    if (words.some(w => String(head ?? '').includes(w)) && Array.isArray(p.cols[i])) vals.push(...p.cols[i]);
  });
  return uniqText(vals);
}

/** 이름표 종류마다 장부 목록에서 고를 이름들(목록이 없거나 그 종류의 목록이 없으면 빈 배열). */
export function nameChoices(kind, lists) {
  const l = lists || {};
  const pairs = v => (Array.isArray(v) ? v.filter(Array.isArray) : []);
  switch (kind) {
    case 'plan': return planCols(l, ['요금제']);
    case 'benefit': return planCols(l, ['기타', '혜택']);
    case 'ins': return planCols(l, ['보험']);
    case 'add': return planCols(l, ['부가']);
    case 'device': return uniqText(pairs(l.devices).map(p => p[1]));
    case 'agency': return uniqText(pairs(l.agencies).map(p => p[1]));
    default: return [];
  }
}

/** 대리점 켜기 표의 줄 [{car, agency, key, on}]: 장부 목록의 대리점과 이미 켠 이름표(`SK|AB`)를 합쳐요.
 *  차례는 SK · KT · LG · 그 밖, 그 안에서는 대리점 글 차례. */
export function agencyRows(lists, rows) {
  const on = new Set((rows || []).map(r => String(r[0])));
  const seen = new Map();
  const add = (car, agency) => {
    const c = String(car ?? '').trim();
    const a = String(agency ?? '').trim();
    if (!c || !a) return;
    const key = `${c}|${a}`;
    if (!seen.has(key)) seen.set(key, { car: c, agency: a, key, on: on.has(key) });
  };
  const pairs = lists && Array.isArray(lists.agencies) ? lists.agencies.filter(Array.isArray) : [];
  for (const [car, agency] of pairs) add(agencyCar(car), agency);
  for (const r of rows || []) {
    const ours = String(r[0] ?? '');
    const bar = ours.indexOf('|');
    if (bar > 0) add(ours.slice(0, bar), ours.slice(bar + 1));
  }
  const rank = c => {
    const i = ['SK', 'KT', 'LG'].indexOf(c);
    return i < 0 ? 3 : i;
  };
  return [...seen.values()].sort((x, y) => rank(x.car) - rank(y.car) || x.car.localeCompare(y.car)
    || x.agency.localeCompare(y.agency));
}
