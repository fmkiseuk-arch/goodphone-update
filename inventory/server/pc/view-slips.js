// 판매 ② [내 접수](직원)·[접수](개통실·관리자) 탭(설계 5-4·5-5, 약속 1-2·2-3·2-6·3장).
// 접수는 고칠 수 없어요: 목록·상세 어디에도 고치기·취소 단추가 없고, 고칠 것은 개통실과 카톡으로 해요.
// 손님 값은 가리지 않고 서버가 준 그대로 보여요(사장님 결정 2026-12-19). 서버가 준 글은 모두 h(=textContent)로만 넣어요.
// 판매 ③: 상세 창의 [서식지 다시 인쇄]는 접수에 붙은 인쇄 값 그대로 지금 위치표로 인쇄해요(설계 5-7).
import { api } from './api.js';
import { h, clear, toast, askYes } from './dom.js';
import { fmtKst, officeLedgerText, slipsMoreText } from './logic.js';
import { ledgerText, usimPrintAsk } from './slip-fields.js';
import { reprint, REPRINT_MSG } from './forms-print.js';
import { priceFacts } from './price-box.js';

const FIRST_NOTE = '판매사가 처음 입력한 기록이에요. 장부에서 고친 값과 다를 수 있어요.';
const KAKAO_NOTE = '고칠 것은 개통실에 카톡으로 알려 주세요.';
const DAYS = [[7, '7일'], [31, '31일']];

const str = v => (v == null ? '' : String(v));
const list = v => (Array.isArray(v) ? v : []);

/** 손님: '손님시험 · 010-1234-5678'. */
function custText(s) {
  const c = s.cust || {};
  return [str(c.name), str(c.phone)].filter(Boolean).join(' · ');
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

/** 로그아웃 때: 떠 있는 접수 상세 창을 닫아요(손님 값이 로그인 화면 위에 남지 않게). */
export function closeSlipDetails() {
  detailGen += 1;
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
  dlg.append(
    h('h2', {}, `접수 ${str(s.no)}`),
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
  );
  document.body.appendChild(dlg);
  dlg.showModal();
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
      await reprint(r && r.form, say);
    } catch (e) {
      if (gen === detailGen) say(e && e.message ? e.message : REPRINT_MSG.NO_FORM);
    } finally {
      btn.disabled = false;
    }
  }
  return btn;
}

/** [다시 넣기](관리자, 장부에 아직 안 들어간 줄만). */
function resendButton(s, reload) {
  const b = h('button', {
    type: 'button',
    on: {
      click: async () => {
        b.disabled = true;
        try {
          const r = await api('POST', `/slips/${encodeURIComponent(s.no)}/resend`, {});
          toast(`접수 ${str(s.no)} · ${ledgerText(r && r.slip && r.slip.ledger)}`);
        } catch (e) {
          toast(e.message);
        }
        await reload();
      },
    },
  }, '다시 넣기');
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
        h('td', { class: 'nowrap' }, custText(s)),
        h('td', {}, str(s.goods)),
        h('td', { class: 'number' }, serialCell(s)),
        h('td', { class: 'slip-state' }, stateText(s.ledger, Boolean(opts.office))),
        h('td', { class: 'num' }, n ? h('span', { class: 'tag' }, `${n}건`) : ''),
        opts.resend ? h('td', {}, state === 'wait' || state === 'stuck' ? resendButton(s, opts.reload) : null) : null);
    }))));
}

/** [내 접수](직원): 오늘 포함 7일 동안 내가 낸 접수와 장부 상태. */
export async function renderMySlips(root) {
  const area = h('div', {});
  // 요청 차례: [새로 보기]를 빨리 두 번 눌러도 늦게 온 앞 답이 새 답을 덮지 않아요.
  let seq = 0;
  const load = async () => {
    const my = ++seq;
    let r;
    try {
      r = await api('GET', '/slips/mine');
    } catch (e) {
      if (my === seq) clear(area).append(h('p', { class: 'error' }, e.message));
      return;
    }
    if (my !== seq) return;
    const rows = list(r && r.rows);
    clear(area).append(rows.length
      ? slipTable(rows, {})
      : h('p', { class: 'empty' }, '최근 7일에 낸 접수가 없어요'));
  };
  root.append(h('section', { class: 'slips' },
    h('div', { class: 'row slips-head' },
      h('h2', {}, '내 접수'),
      h('button', { type: 'button', on: { click: load } }, '새로 보기')),
    h('p', { class: 'muted' }, `오늘을 넣어 7일 동안 내가 낸 접수예요. ${KAKAO_NOTE} 줄의 접수번호를 누르면 처음 입력한 기록을 봐요.`),
    area));
  await load();
}

/** [접수](개통실·관리자): 모든 매장(또는 고른 매장)의 접수. 못 넣은 것이 맨 위예요. */
export async function renderSlips(root, ctx) {
  const admin = Boolean(ctx && ctx.session && ctx.session.role === 'admin');
  let days = DAYS[0][0];
  let store = '';
  const area = h('div', {});
  const daysBox = h('div', { class: 'choices', role: 'group', 'aria-label': '기간' });
  const storeSel = h('select', { id: 'slips-store', 'aria-label': '매장' },
    h('option', { value: '' }, '모든 매장'));

  // 요청 차례: 기간·매장을 빨리 바꾸면 늦게 온 앞 답이 새 거르기를 덮지 않게 마지막 요청의 답만 그려요.
  let seq = 0;
  const load = async () => {
    const my = ++seq;
    const q = `?days=${days}${store ? `&store=${encodeURIComponent(store)}` : ''}`;
    const shownDays = days;
    let r;
    try {
      r = await api('GET', `/slips${q}`);
    } catch (e) {
      if (my === seq) clear(area).append(h('p', { class: 'error' }, e.message));
      return;
    }
    if (my !== seq) return;
    const rows = list(r && r.rows);
    const out = clear(area);
    // 한도에서 잘렸으면 먼저 알려요(오래된 못 넣은 접수가 말없이 빠지지 않게, 전체 점검 SLIP-4).
    const more = slipsMoreText(r);
    if (more) out.append(h('p', { class: 'notice slips-more', role: 'status' }, more));
    out.append(rows.length
      ? slipTable(rows, admin ? { office: true, resend: true, reload: load } : { office: true })
      : h('p', { class: 'empty' }, `최근 ${shownDays}일에 접수가 없어요`));
  };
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
      h('button', { type: 'button', on: { click: load } }, '새로 보기')),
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
  await load();
}
