// 판매 ② [내 접수](직원)·[접수](개통실·관리자) 탭(설계 5-4·5-5, 약속 1-2·2-3·2-6·3장).
// 접수는 고칠 수 없어요: 목록·상세 어디에도 고치기·취소 단추가 없고, 고칠 것은 개통실과 카톡으로 해요.
// 손님 값은 가리지 않고 서버가 준 그대로 보여요(사장님 결정 2026-12-19). 서버가 준 글은 모두 h(=textContent)로만 넣어요.
// 판매 ③: 상세 창의 [서식지 다시 인쇄]는 접수에 붙은 인쇄 값 그대로 지금 위치표로 인쇄해요(설계 5-7).
import { api } from './api.js';
import { h, clear, toast, askYes } from './dom.js';
import { fmtKst, ledgerFailText, officeLedgerText, slipsMoreText, asOfText, autoReloadSkip } from './logic.js';
import { ledgerText, usimPrintAsk } from './slip-fields.js';
import { reprint, REPRINT_MSG } from './forms-print.js';
import { priceFacts } from './price-box.js';

const FIRST_NOTE = '판매사가 처음 입력한 기록이에요. 장부에서 고친 값과 다를 수 있어요.';
const KAKAO_NOTE = '고칠 것은 개통실에 카톡으로 알려 주세요.';
/** 못 넣은 접수가 있는 동안 [접수] 표 위의 한 줄: 손으로 적으면 풀린 뒤 서버가 또 넣어 같은 손님이 두 줄이 돼요(설치 전 점검 SRVSLIP-2). */
const NO_HAND_NOTE = '장부에 손으로 적지 마세요. 풀리면 서버가 저절로 넣어요.';
const DAYS = [[7, '7일'], [31, '31일']];
/** 목록을 스스로 다시 읽는 간격(실무자 점검 UX-6). */
const AUTO_MS = 30_000;
/** 표의 글을 골라 둔 채면 다시 읽기를 이만큼(2분)까지만 미뤄요: 골라 둔 채 자리를 떠도 목록이 멈춰 있지 않게요. */
const SELECT_HOLD_TURNS = 4;

const str = v => (v == null ? '' : String(v));
const list = v => (Array.isArray(v) ? v : []);

/** 손님: '손님시험 · 010-1234-5678'. */
function custText(s) {
  const c = s.cust || {};
  return [str(c.name), str(c.phone)].filter(Boolean).join(' · ');
}

/** 표의 손님 칸. 보이는 글은 custText와 같고, 긴 이름(법인 상호)은 줄을 바꿔요: 한 줄로 두면 모든 줄의 장부 · 경고가 화면 밖으로 밀려요
 *  (설치 전 점검 HANDSELL-8). 전화는 중간에서 끊지 않아요. */
function custCell(s) {
  const c = s.cust || {};
  const name = str(c.name), phone = str(c.phone);
  return h('td', { class: 'slip-cust' }, name, name && phone ? ' · ' : null, phone ? h('span', { class: 'nowrap' }, phone) : null);
}

/** 일련번호 칸: 유심만 바꿈 → '유심만', 개통실이 채울 것 → '개통실이 채워요'. */
function serialCell(s) {
  if (s.usim_only) return '유심만';
  if (s.serial_later && !s.serial) return '개통실이 채워요';
  return str(s.serial);
}

/** 경고 수: 서버 경고와 장부에 없던 칸. */
function warnCount(s) {
  return list(s.warn).length + list(s.ledger && s.ledger.missing).length;
}

/** 경고 줄들(노란 줄). */
function warnLines(s) {
  const out = list(s.warn).map(w => str(w));
  const missing = list(s.ledger && s.ledger.missing).map(m => str(m)).filter(Boolean);
  if (missing.length) out.push(`장부에 없는 칸이라 못 넣었어요: ${missing.join(', ')}`);
  if (s.dup_of) out.push(`겹친 일련번호를 알고 넣었어요(앞 접수 ${str(s.dup_of)})`);
  return out;
}

/** 로그아웃마다 커져요: 로그아웃 전에 연 상세가 늦게 와도 그리지 않아요. */
let detailGen = 0;

/** 로그아웃 때: 떠 있는 접수 상세 창을 닫고(손님 값이 로그인 화면 위에 남지 않게), 보던 목록도 놓아요. */
export function closeSlipDetails() {
  detailGen += 1;
  reloadShown = () => {};
  for (const d of document.querySelectorAll('dialog.slip-detail')) {
    if (d.open) d.close();
    d.remove();
  }
}

/** 장부 칸 글: 개통실·관리자(`office`)에게는 못 넣은 까닭을 붙여요(직원 글 '개통실에 알려 주세요' 대신). */
function stateText(ledger, office) {
  return (office && officeLedgerText(ledger)) || ledgerText(ledger);
}

/** 상세 창을 여는 중이에요: 접수번호를 빨리 두 번 눌러도 창은 하나만 떠요. */
let detailOpening = false;

/** 상세 창: 접수 한 건과 처음 입력한 기록(`first`). 이미 떠 있거나 여는 중이면 그대로 둬요. */
async function showDetail(no, office) {
  if (detailOpening || document.querySelector('dialog.slip-detail[open]')) return;
  detailOpening = true;
  try {
    await openDetail(no, office);
  } finally {
    detailOpening = false;
  }
}

async function openDetail(no, office) {
  const gen = detailGen;
  let r;
  try {
    r = await api('GET', `/slips/${encodeURIComponent(no)}`);
  } catch (e) {
    if (gen === detailGen) toast(e.status === 404 ? '접수를 찾지 못했어요' : e.message);
    return;
  }
  if (gen !== detailGen) return;
  const s = (r && r.slip) || {};
  const dlg = h('dialog', { class: 'slip-detail', 'aria-label': `접수 ${str(s.no)}` });
  const close = () => {
    if (dlg.open) dlg.close();
    dlg.remove();
  };
  dlg.addEventListener('close', () => dlg.remove());
  const facts = [
    ['접수번호', str(s.no)],
    ['때', s.at ? fmtKst(s.at) : ''],
    ['매장', str(s.store)],
    ['판매자', s.by && s.by !== s.seller ? `${str(s.seller)} (누른 사람 ${str(s.by)})` : str(s.seller)],
    ['손님', custText(s)],
    ['상품', str(s.goods)],
    ['일련번호', serialCell(s)],
    ['장부', stateText(s.ledger, office)],
  ];
  const first = list(s.first);
  // [서식지 다시 인쇄]의 알림 줄: 이 창은 모달이라 토스트는 뒤에 흐리게 가려져요. 창 안에 남겨요.
  const reMsg = h('p', { class: 'note slip-reprint-msg', role: 'status' });
  // 판매 ④: 서버가 접수 때 다시 계산해 남긴 단가표 값(없으면 안 보여요).
  const pf = priceFacts(s.price, fmtKst);
  // 창은 맨 위(접수번호)부터 보여요: 커서를 제목에 둬요. 그냥 두면 브라우저가 맨 아래 첫 단추([서식지 다시 인쇄])에 커서를 줘서
  // 창이 밑으로 내려간 채 열리고, Enter 한 번에 다시 인쇄가 됐어요(설치 전 점검 PCSLIP-5).
  const title = h('h2', {}, `접수 ${str(s.no)}`);
  title.tabIndex = -1;
  // append는 배열 · null을 글자로 바꿔 넣어요('[object …]' · 'null'): 펴서 빈 것을 뺀 뒤 넣어요(설치 전 점검 PCSLIP-1).
  dlg.append(...[
    title,
    h('p', { class: 'notice slip-first-note' }, FIRST_NOTE),
    h('table', { class: 'facts' }, h('tbody', {}, facts.map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v))))),
    warnLines(s).map(w => h('p', { class: 'cs-warn' }, w)),
    pf.length ? h('h3', {}, '단가표 기준') : null,
    pf.length ? h('table', { class: 'facts slip-price' }, h('tbody', {}, pf.map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v))))) : null,
    h('h3', {}, '처음 입력한 기록'),
    first.length
      ? h('div', { class: 'scroll slip-first-scroll' }, h('table', { class: 'facts slip-first' },
        h('tbody', {}, first.map(pair => h('tr', {}, h('th', {}, str(pair && pair[0])), h('td', {}, str(pair && pair[1])))))))
      : h('p', { class: 'empty' }, '기록이 없어요'),
    office ? null : h('p', { class: 'muted' }, KAKAO_NOTE),
    s.form ? null : h('p', { class: 'muted slip-no-form' }, REPRINT_MSG.NO_FORM),
    s.form ? reMsg : null,
    h('div', { class: 'buttons' }, s.form ? reprintButton(s, gen, reMsg) : null, h('button', { type: 'button', on: { click: close } }, '닫기')),
  ].flat().filter(Boolean));
  document.body.appendChild(dlg);
  dlg.showModal();
  title.focus();
}

/**
 * [서식지 다시 인쇄]: 그 접수의 인쇄 값(`GET /slips/<no>/form`)을 받아 다시 인쇄해요. 누르는 동안 잠가요.
 * 못 한 까닭(위치표 없음 · 못 받음 · 남은 서식 없음)은 창 안 글 줄 msg에 남기고, 다시 누르면 지워요.
 * 유심만 접수면 접수 칸의 인쇄와 같은 글로 먼저 물어요(자리만 채운 단말·할부 금액이 찍혀요, 전체 점검 SLIP-1).
 */
function reprintButton(s, gen, msg) {
  const btn = h('button', { type: 'button', class: 'slip-reprint', on: { click: go } }, '서식지 다시 인쇄');
  const say = text => {
    msg.textContent = text;
  };
  async function go() {
    if (btn.disabled) return;
    btn.disabled = true;
    say('');
    try {
      if (s.usim_only && !(await askYes(usimPrintAsk('서식지')))) return;
      if (gen !== detailGen) return;
      const r = await api('GET', `/slips/${encodeURIComponent(str(s.no))}/form`);
      if (gen !== detailGen) return;
      // 그림을 기다리는 사이 로그아웃하면(detailGen이 바뀜) 로그인 화면 위에서 인쇄하지 않아요(4차 점검 B8-floor-1).
      await reprint(r && r.form, say, () => gen === detailGen);
    } catch (e) {
      if (gen === detailGen) say(e && e.message ? e.message : REPRINT_MSG.NO_FORM);
    } finally {
      btn.disabled = false;
    }
  }
  return btn;
}

/** [다시 넣기]의 답을 기다리는 접수번호들. 그동안 목록을 새로 그려도([새로 보기] · 기간 · 매장) 그 줄의 단추는 꺼져 있어요. */
const resending = new Set();

/** 지금 떠 있는 [접수] 목록을 다시 읽는 일. [다시 넣기]의 답은 다른 메뉴에 다녀온 뒤에도 와요: 누른 때의 목록이 아니라 지금 보는 목록을
 *  다시 읽어야 그 줄의 단추가 꺼진 채 남지 않아요(설치 전 점검 SEAMPC-3). */
let reloadShown = () => {};

/** [다시 넣기]의 답 글. 아직이면 관리자에게 표와 같은 까닭을 말하고, 못 넣었다고 단정하지 않아요: 서버는 6초까지만 기다렸다 답해서
 *  그 뒤에 들어갈 수 있어요(설치 전 점검 SRVSLIP-5). */
function resentText(ledger) {
  const l = ledger || {};
  if (l.state === 'sent') return ledgerText(l);
  const why = l.err ? ` · ${ledgerFailText(l.err, l.state === 'stuck').replace(/\.$/, '')}` : '';
  return `아직 장부에 안 들어갔어요${why}. 30초쯤 뒤 목록을 다시 봐 주세요`;
}

/** [다시 넣기](관리자, 장부에 아직 안 들어간 줄만). 답을 기다리는 동안에는 그 접수의 단추를 꺼 둬요(겹쳐 보내지 않게). */
function resendButton(s, reload) {
  const no = str(s.no);
  const b = h('button', {
    type: 'button',
    class: 'slip-resend',
    on: {
      click: async () => {
        if (resending.has(no)) return;
        resending.add(no);
        b.disabled = true;
        try {
          const r = await api('POST', `/slips/${encodeURIComponent(s.no)}/resend`, {});
          toast(`접수 ${no} · ${resentText(r && r.slip && r.slip.ledger)}`);
        } catch (e) {
          toast(e.message);
        } finally {
          resending.delete(no);
        }
        await reload();
      },
    },
  }, '다시 넣기');
  b.disabled = resending.has(no);
  return b;
}

/** 접수 표. opts.office면(개통실·관리자) 못 넣은 까닭을 보이고, opts.resend가 있으면(관리자) 못 넣은 줄에 [다시 넣기]. */
function slipTable(rows, opts) {
  const heads = ['접수번호', '때', '매장', '판매자', '손님', '상품', '일련번호', '장부', '경고'];
  if (opts.resend) heads.push('');
  return h('div', { class: 'scroll' }, h('table', { class: 'slips' },
    h('thead', {}, h('tr', {}, heads.map(t => h('th', {}, t)))),
    h('tbody', {}, rows.map(s => {
      const state = s.ledger && s.ledger.state;
      const n = warnCount(s);
      return h('tr', { class: state === 'stuck' ? 'slip-stuck' : state === 'wait' ? 'slip-wait' : null },
        h('td', {}, h('button', { type: 'button', class: 'link', on: { click: () => showDetail(s.no, Boolean(opts.office)) } }, str(s.no))),
        h('td', { class: 'nowrap' }, s.at ? fmtKst(s.at) : ''),
        h('td', {}, str(s.store)),
        h('td', {}, str(s.seller)),
        custCell(s),
        h('td', {}, str(s.goods)),
        h('td', { class: 'number' }, serialCell(s)),
        h('td', { class: 'slip-state' }, stateText(s.ledger, Boolean(opts.office))),
        h('td', { class: 'num' }, n ? h('span', { class: 'tag' }, `${n}건`) : ''),
        opts.resend ? h('td', {}, state === 'wait' || state === 'stuck' ? resendButton(s, opts.reload) : null) : null);
    }))));
}

/**
 * 목록을 30초마다 스스로 다시 읽어요(실무자 점검 UX-6: 열어 둔 목록이 예전 그대로이던 것). area가 화면에서 빠지면 멈춰요.
 * 만지는 중이면 그 차례는 건너뛰어요(autoReloadSkip): 창(접수 상세 · 묻기)이 떠 있거나, 매장 고르기를 만지거나,
 * [다시 넣기]의 답을 기다리거나, 표의 글을 끌어 골라 뒀거나(2분까지), 표 위에서 마우스 단추를 누르고 있거나, 방금 표 위에서
 * 마우스를 움직였을 때예요. again은 조용히 읽는 load(true)예요.
 */
function autoReload(area, again) {
  let movedAt = null;
  let selTurns = 0;
  area.addEventListener('pointermove', () => {
    movedAt = Date.now();
  });
  const timer = setInterval(() => {
    if (!area.isConnected) {
      clearInterval(timer);
      return;
    }
    const el = document.activeElement;
    const sel = document.getSelection();
    const selected = Boolean(sel && !sel.isCollapsed && (area.contains(sel.anchorNode) || area.contains(sel.focusNode)));
    selTurns = selected ? selTurns + 1 : 0;
    if (autoReloadSkip({
      dialog: document.querySelector('dialog[open]') !== null,
      picking: Boolean(el && el.id === 'slips-store'),
      busy: resending.size > 0,
      selecting: selected && selTurns <= SELECT_HOLD_TURNS,
      pressing: area.matches(':active'),
      movedAgo: movedAt === null ? null : Date.now() - movedAt,
    })) return;
    again();
  }, AUTO_MS);
}

/** 목록을 새 것으로 바꿔요(빈 것 null은 건너뛰어요: 표 위 알림 줄이 없을 때). 표를 옆으로 민 자리와, 줄의 단추(접수번호 · [다시 넣기])에 있던 커서(같은 접수번호 줄)를 지켜요.
 *  새 표의 그 줄에 [다시 넣기]가 없으면(장부에 들어갔어요) 그 줄의 접수번호로 가요. */
function swapList(area, ...nodes) {
  const box = area.querySelector('.scroll');
  const x = box ? box.scrollLeft : 0;
  const el = document.activeElement;
  const row = el && el.tagName === 'BUTTON' && area.contains(el) ? el.closest('tr') : null;
  const link = row ? row.querySelector('button.link') : null;
  const no = link ? link.textContent : null;
  const onResend = Boolean(el && el.classList.contains('slip-resend'));
  clear(area).append(...nodes.filter(Boolean));
  const next = area.querySelector('.scroll');
  if (next && x) next.scrollLeft = x;
  if (no === null) return;
  for (const b of area.querySelectorAll('button.link')) {
    if (b.textContent === no) {
      const again = onResend ? b.closest('tr').querySelector('button.slip-resend:not(:disabled)') : null;
      (again || b).focus({ preventScroll: true });
      return;
    }
  }
}

/** [새로 보기] 옆 '14:05 기준' 글 칸. */
function asOfSlot() {
  return h('span', { class: 'muted slips-asof' });
}

/** [내 접수](직원): 오늘 포함 7일 동안 내가 낸 접수와 장부 상태. */
export async function renderMySlips(root) {
  const area = h('div', {});
  const asOf = asOfSlot();
  // 요청 차례: [새로 보기]를 빨리 두 번 눌러도 늦게 온 앞 답이 새 답을 덮지 않아요.
  let seq = 0;
  // quiet(30초마다 스스로 읽기)면 못 읽었을 때 보던 표를 그대로 둬요.
  const load = async (quiet = false) => {
    const my = ++seq;
    let r;
    try {
      r = await api('GET', '/slips/mine');
    } catch (e) {
      if (my === seq && quiet !== true) clear(area).append(h('p', { class: 'error' }, e.message));
      return;
    }
    if (my !== seq) return;
    const rows = list(r && r.rows);
    swapList(area, rows.length
      ? slipTable(rows, {})
      : h('p', { class: 'empty' }, '최근 7일에 낸 접수가 없어요'));
    asOf.textContent = asOfText(Date.now());
  };
  root.append(h('section', { class: 'slips' },
    h('div', { class: 'row slips-head' },
      h('h2', {}, '내 접수'),
      h('span', { class: 'slips-fresh' }, asOf, h('button', { type: 'button', on: { click: () => load() } }, '새로 보기'))),
    h('p', { class: 'muted' }, `오늘을 넣어 7일 동안 내가 낸 접수예요. ${KAKAO_NOTE} 줄의 접수번호를 누르면 처음 입력한 기록을 봐요.`),
    area));
  autoReload(area, () => load(true));
  await load();
}

/** [접수](개통실·관리자): 모든 매장(또는 고른 매장)의 접수. 못 넣은 것이 맨 위예요. */
export async function renderSlips(root, ctx) {
  const admin = Boolean(ctx && ctx.session && ctx.session.role === 'admin');
  let days = DAYS[0][0];
  let store = '';
  const area = h('div', {});
  const asOf = asOfSlot();
  const daysBox = h('div', { class: 'choices', role: 'group', 'aria-label': '기간' });
  const storeSel = h('select', { id: 'slips-store', 'aria-label': '매장' },
    h('option', { value: '' }, '모든 매장'));

  // 요청 차례: 기간·매장을 빨리 바꾸면 늦게 온 앞 답이 새 거르기를 덮지 않게 마지막 요청의 답만 그려요.
  let seq = 0;
  // quiet(30초마다 스스로 읽기)면 못 읽었을 때 보던 표를 그대로 둬요. 기간 · 매장은 고른 그대로 읽어요.
  const load = async (quiet = false) => {
    const my = ++seq;
    const q = `?days=${days}${store ? `&store=${encodeURIComponent(store)}` : ''}`;
    const shownDays = days;
    let r;
    try {
      r = await api('GET', `/slips${q}`);
    } catch (e) {
      if (my === seq && quiet !== true) clear(area).append(h('p', { class: 'error' }, e.message));
      return;
    }
    if (my !== seq) return;
    const rows = list(r && r.rows);
    // 한도에서 잘렸으면 먼저 알려요(오래된 못 넣은 접수가 말없이 빠지지 않게, 전체 점검 SLIP-4).
    const more = slipsMoreText(r);
    const noHand = rows.some(s => s.ledger && s.ledger.state === 'stuck') ? h('p', { class: 'notice' }, NO_HAND_NOTE) : null;
    swapList(area, more ? h('p', { class: 'notice slips-more', role: 'status' }, more) : null, noHand, rows.length
      ? slipTable(rows, admin ? { office: true, resend: true, reload: () => reloadShown() } : { office: true })
      : h('p', { class: 'empty' }, `최근 ${shownDays}일에 접수가 없어요`));
    asOf.textContent = asOfText(Date.now());
  };
  reloadShown = load;
  const drawDays = () => {
    clear(daysBox).append(...DAYS.map(([d, label]) => h('button', {
      type: 'button', class: d === days ? 'on' : null, 'aria-pressed': d === days ? 'true' : 'false',
      on: {
        click: () => {
          days = d;
          drawDays();
          load();
        },
      },
    }, label)));
  };
  drawDays();
  storeSel.addEventListener('change', () => {
    store = storeSel.value;
    load();
  });

  root.append(h('section', { class: 'slips' },
    h('div', { class: 'row slips-head' },
      h('h2', {}, '접수'),
      h('span', { class: 'slips-fresh' }, asOf, h('button', { type: 'button', on: { click: () => load() } }, '새로 보기'))),
    h('p', { class: 'muted' }, '장부에 못 넣은 것 → 넣는 중 → 경고 있는 것 → 나머지 차례예요. 줄의 접수번호를 누르면 처음 입력한 기록을 봐요.'),
    h('div', { class: 'row slips-filter' }, daysBox, storeSel),
    area));

  // 매장 고르기 목록은 접수 칸과 같은 목록(`as.places`)이에요. 못 받아도 '모든 매장'으로 봐요.
  try {
    const l = await api('GET', '/slips/lists');
    for (const p of list(l && l.as && l.as.places)) {
      storeSel.append(h('option', { value: str(p.place_id) }, str(p.name)));
    }
  } catch {
    // 목록 없이 '모든 매장'만.
  }
  autoReload(area, () => load(true));
  await load();
}
