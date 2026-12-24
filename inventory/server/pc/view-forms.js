// 판매 ③ [자료] ⑮ 서식지(설계 5-1·5-2·5-8·5-9, 약속 1-8·1-9·2장): 머리(상태) · 바탕 그림 받기 · 장 확인(시험 값으로 그려
// 보기 · 옮기기 · 맞음/고칠 것) · '고칠 것' 목록 · 위치표 넣기와 설정(관리자). [자료]는 개통실·관리자만 봐요.
// DOM은 h와 CSSOM으로만 만들어요. 서버가 준 글은 모두 글자로만 넣어요.
import { api } from './api.js';
import { h, clear, askYes, once, toast } from './dom.js';
import { sameJson } from './logic.js';
import { checkKit, KIT_CARS } from './forms-kit.js';
import { testForm } from './forms-vals.js';
import { drawPages, printNow } from './forms-draw.js';
import { loadKit, loadChecks, printLayer, missingBgText, kstDate, kstTime } from './forms-print.js';
import { checkNotice, NOTICE_MSG, NOTICE_MAX_BYTES } from './notice-kit.js';
import { noticeModel, noticeShow, noticeSample } from './notice-vals.js';
import { drawNotice, overText } from './notice-draw.js';
import { loadNotice, forgetNotice, guardNotice, EP_MSG } from './notice-print.js';
import { sales, load as loadSales } from './sales-data.js';

export const FV_MSG = Object.freeze({
  NO_KIT: '서식지 위치표가 아직 없어요. 관리자가 [위치표 파일 넣기]로 넣어 주세요',
  BAD_SHAPE: '위치표 파일을 확인해 주세요: 모양이 틀렸어요',
  STALE: '위치표가 새 판으로 바뀌었어요. 화면을 다시 열어 주세요',
  UNSAVED: '옮긴 양을 아직 저장하지 않았어요',
  NO_DRAW: '이 장은 시험 값으로 그려지지 않아요',
  PICK: '왼쪽에서 장을 골라 주세요',
  NO_NOTICE: '안내장 문구 파일이 아직 없어요',
  BAD_NOTICE: '안내장 문구 파일을 확인해 주세요',
  BIG_NOTICE: '안내장 문구 파일을 확인해 주세요: 파일이 너무 커요(256KB까지)',
  NO_SAMPLE: '판매 자료에 이 통신사 휴대폰이 없어 미리 볼 수 없어요',
});

/** 미리 보기 장 머리에 찍을 지어낸 매장 값(손님 값은 없어요). */
const SAMPLE_STORE = Object.freeze({ name: '굳폰 미리보기점', seller: '판매사', phone: '02-000-0000', on: true });

/** 통신사 열쇠 → 목록 제목. */
const CAR_NAME = Object.freeze({ SKT: 'SKT', KT: 'KT', LGUPLUS: 'LG U+', WSKB: 'SK 유선', WKT: 'KT 유선', WLGUPLUS: 'LG 유선' });
const STATE_TEXT = Object.freeze({ ok: '맞음', fix: '고칠 것', todo: '확인 전' });
/** 바탕 그림을 받는 중이면 상태를 다시 읽는 간격. */
const POLL_MS = 5000;
const MOVE = Object.freeze({ up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] });
const KEYS = Object.freeze({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' });

/** 머리 한 줄(`GET forms/status`): '위치표 t-1 · 서식 4 · 장 5 · 확인 1/5장 · 바탕 그림 4/4장 받아 둠'. */
export function statusHead(st) {
  const k = st && st.kit;
  if (!k) return '위치표가 아직 없어요';
  const bg = (st && st.bg) || {};
  const ck = (st && st.checks) || {};
  const parts = [`위치표 ${k.v}`, `서식 ${k.docs}`, `장 ${k.pages}`, `확인 ${ck.ok || 0}/${k.pages}장`,
    `바탕 그림 ${bg.have || 0}/${bg.all || 0}장 받아 둠`];
  if (bg.failed) parts.push(`못 받음 ${bg.failed}장`);
  if (bg.fetching) parts.push('받는 중');
  return parts.join(' · ');
}

/** 옮긴 양 글: '오른쪽 3 · 아래 2'(음수는 왼쪽·위), 없으면 '옮기지 않음'. */
export function shiftText(dx, dy) {
  const x = Number(dx) || 0;
  const y = Number(dy) || 0;
  const out = [];
  if (x) out.push(`${x > 0 ? '오른쪽' : '왼쪽'} ${Math.abs(x)}`);
  if (y) out.push(`${y > 0 ? '아래' : '위'} ${Math.abs(y)}`);
  return out.length ? out.join(' · ') : '옮기지 않음';
}

/** 옮김 한 걸음: 1px, Shift면 5px. 범위는 −200~200(약속 1-8). */
export function nudge(cur, dir, big) {
  const d = MOVE[dir] || [0, 0];
  const step = big ? 5 : 1;
  const clamp = (v) => Math.max(-200, Math.min(200, v));
  return { dx: clamp((Number(cur && cur.dx) || 0) + d[0] * step), dy: clamp((Number(cur && cur.dy) || 0) + d[1] * step) };
}

/** '고칠 것' 한 줄(글로 복사): '<서식 열쇠> <장+1>장 · <메모> · 오른쪽 n · 아래 n'(빈 메모·옮김 없음은 빼요). */
export function fixLine(row) {
  const r = row || {};
  const parts = [`${r.doc} ${(Number(r.page) || 0) + 1}장`];
  const memo = String(r.memo || '').trim();
  if (memo) parts.push(memo);
  if (Number(r.dx) || Number(r.dy)) parts.push(shiftText(r.dx, r.dy));
  return parts.join(' · ');
}

/** 넣을 위치표 파일 글 → {kit, text} | {error}(화면에서 먼저 보는 검사, 서버도 다시 봐요). 넣을 때는 글을 그대로 보내요. */
export function kitFromText(text) {
  let kit;
  try {
    kit = JSON.parse(String(text));
  } catch {
    return { error: FV_MSG.BAD_SHAPE };
  }
  if (!kit || typeof kit !== 'object' || Array.isArray(kit)) return { error: FV_MSG.BAD_SHAPE };
  const bad = checkKit(kit);
  if (bad) return { error: `위치표 파일을 확인해 주세요: ${bad.field} ${bad.msg}` };
  return { kit, text: String(text) };
}

/** 안내장 문구 상태 줄(`forms/status`의 `notice`): '안내장 문구 t-1 · 항목 48 · 2026-12-18 09:30 김관리'. */
export function noticeHead(n) {
  if (!n) return FV_MSG.NO_NOTICE;
  const at = Number(n.at) || 0;
  const parts = [`안내장 문구 ${n.v}`, `항목 ${Number(n.keys) || 0}`];
  if (at) parts.push(`${kstDate(at)} ${kstTime(at)}${n.by ? ` ${n.by}` : ''}`);
  return parts.join(' · ');
}

/** 넣을 안내장 문구 파일 글 → {kit, text} | {error}(화면에서 먼저 보는 검사, 서버도 다시 봐요). */
export function noticeFromText(text) {
  // 서버가 받는 크기(256KB, UTF-8 바이트)를 먼저 봐요. 넘으면 서버도 413으로 막아요.
  if (new TextEncoder().encode(String(text)).length > NOTICE_MAX_BYTES) return { error: FV_MSG.BIG_NOTICE };
  let kit;
  try {
    kit = JSON.parse(String(text));
  } catch {
    return { error: `${FV_MSG.BAD_NOTICE}: ${NOTICE_MSG.SHAPE}` };
  }
  const bad = checkNotice(kit);
  if (bad) return { error: `${FV_MSG.BAD_NOTICE}: ${bad.field ? `${bad.field} ` : ''}${bad.msg}` };
  return { kit, text: String(text) };
}

/** 서식 열쇠 차례(위치표 통신사 차례 → 파일 차례). */
function docOrder(kit) {
  const keys = Object.keys((kit && kit.docs) || {});
  const out = [];
  for (const car of KIT_CARS) for (const k of keys) if (kit.docs[k].car === car) out.push(k);
  return out;
}

/**
 * ⑮ 서식지 마디. section은 view-salesdata의 마디 만들기(id, 제목, 그리기) → {el, body, msg, reload}(누른 일의 답은 msg.tell로 적어요).
 * 위치표 넣기·설정은 관리자만, 나머지는 개통실·관리자. → 그 마디
 */
export function formsSection(section, ctx) {
  const admin = !!(ctx && ctx.session && ctx.session.role === 'admin');
  let K = null;
  let checks = {};
  let open = null;
  /** 마지막에 누른 장 확인 저장. 누른 차례대로 하나씩 해요: 앞 것의 다시 읽기가 늦어도 나중에 누른 것이 남아요(점검 RACE-4). */
  let saving = Promise.resolve();
  /** 저장이 끝나지 않은 장들. 그사이 그 장을 다시 누르면 저장하던 값 그대로 열어요: 옛 줄로 새로 열면 방금 내가 저장한 것을 다른 사람의 것으로
   *  보고 막거나, 옛 값으로 지웠어요(점검 RACE-4). */
  const sending = new Set();
  /** 같이 줄 선 저장 가운데 저장되지 않은 장(서식/장 → 알림 글). 뒤에 선 장의 답이 지우면 어느 장의 무엇이 빠졌는지 남는 곳이 없어서, 그 답 뒤에 이어
   *  적어요. 줄이 끝나면 비워요(점검 SEAMPC-8). */
  const missed = new Map();
  let pollTimer = null;
  /** 머리 줄에 적은 서버 상태(마지막에 읽은 것). */
  let status = null;
  /** 지금 보이는 장의 '옮긴 양' 글을 다시 적어요(drawEdit이 정해요). */
  let showShift = () => {};
  /** 그리기 차례: 겹친 다시 그리기에서 늦게 끝난 앞 것은 붙이지 않아요. */
  let gen = 0;
  /** 서식지 설정에 적고 아직 저장하지 않은 글(칸 열쇠 → 글). 마디를 다시 그려도([맞음] · [지금 다 받기] · 파일 넣기) 그대로 얹어요
   *  (점검 PCADMIN-5 · HANDOFFICE-4 · SRVSALES-8). confSaved는 그 칸들의 저장된 글이에요. */
  const drafts = new Map();
  const confSaved = new Map();
  /** 서식지 설정의 지금 보이는 칸들(칸 열쇠 → 입력 칸). */
  const confCells = new Map();
  /** 저장되지 않았다는 알림 글을 화면 가운데로 불러오고 잠깐 뜨는 알림으로도 보여요: 단추가 맨 위 알림 글보다 한참 아래라 안 보이면 저장된 줄 알고
   *  넘어가요(점검 RACE-4 · LEFT-8). 틀린 칸(cell)을 알고 그 칸이 화면에 있으면 그 칸을 불러와 빨간 테두리로 표시하고 커서를 넣어요: 알림은 곧
   *  사라지고, 글의 줄 번호는 보낸 줄의 번호라 화면의 줄과 달라요. */
  const notSaved = (cell) => {
    const at = cell && cell.isConnected ? cell : sec.msg;
    if (at === cell) {
      cell.setAttribute('aria-invalid', 'true');
      // 답을 기다리는 사이 다른 칸에 적고 있으면 커서는 그대로 둬요: 이어서 치는 글이 틀린 칸에 들어가요.
      const on = document.activeElement;
      if (!on || on === document.body || on.tagName === 'BUTTON') cell.focus();
    }
    at.scrollIntoView({ block: 'center' });
    toast(sec.msg.textContent);
  };

  const sec = section('sdForms', '⑮ 서식지', async (body, msg) => {
    clearTimeout(pollTimer);
    const g = ++gen;
    const st = await api('GET', '/forms/status');
    if (g !== gen) return;
    status = st;
    K = st.kit ? await loadKit() : null;
    if (g !== gen) return;
    checks = K ? await loadChecks() : {};
    if (g !== gen) return;
    if (open && !(K && K.kit.docs[open.doc] && K.kit.docs[open.doc].p[open.page])) open = null;
    const head = h('p', { class: 'fv-head' }, statusHead(st));
    const fetchBtn = h('button', { type: 'button', disabled: !st.kit, on: { click: fetchAll } }, '지금 다 받기');
    const tools = h('div', { class: 'row fv-tools' }, fetchBtn);
    if (admin) tools.append(kitButton(msg));
    body.append(head, tools);
    // 받는 중이면 머리 줄만 다시 읽어요(마디를 다시 그리면 적던 설정 값·초점·장 확인이 날아가요).
    if (st.bg && st.bg.fetching) pollHead(head, fetchBtn, g);
    if (!K) {
      body.append(h('p', { class: 'notice' }, FV_MSG.NO_KIT));
    } else {
      const list = h('div', { class: 'fv-list' });
      const edit = h('div', { class: 'fv-edit' });
      const fixes = h('div', { class: 'fv-fixes' });
      body.append(h('div', { class: 'fv-main' }, list, edit), fixes);
      const redraw = () => {
        drawList(list, redraw);
        drawEdit(edit, msg, redraw, redrawLists);
        drawFixes(fixes, msg);
      };
      /** 장 확인을 저장한 뒤: 장 목록 · '고칠 것' · 확인 수만 다시 그려요(고른 장과 서식지 설정의 칸은 그대로 둬요). */
      const redrawLists = () => {
        drawList(list, redraw);
        drawFixes(fixes, msg);
        head.textContent = statusHead({ ...status, checks: { ok: Object.values(checks).filter((r) => r.state === 'ok').length } });
      };
      redraw();
    }
    body.append(noticeBox(st, msg));
    if (admin) {
      const box = await confBox(msg);
      if (g !== gen) return;
      body.append(box);
    }

    async function fetchAll() {
      fetchBtn.disabled = true;
      let ok = false;
      try {
        const r = await api('POST', '/forms/bg/fetch', {});
        msg.tell(r.started ? '바탕 그림 받기를 시작했어요' : '이미 받는 중이에요');
        ok = true;
      } catch (e) {
        msg.tell(e.message);
      }
      fetchBtn.disabled = false;
      // 못 받았으면 다시 그리지 않아요: 서버에 닿지 않을 때 다시 그리다 적던 칸과 [저장]까지 사라졌어요(점검 PCADMIN-5).
      if (ok && fetchBtn.isConnected) sec.reload();
    }
  });

  /** 바탕 그림을 받는 동안 POLL_MS마다 상태를 읽어 머리 줄·[지금 다 받기]만 고쳐요. 다 받으면(또는 다시 그리면) 멈춰요. */
  function pollHead(head, fetchBtn, g) {
    pollTimer = setTimeout(async () => {
      if (g !== gen || !head.isConnected) return;
      const before = checks;
      let st = null;
      try {
        st = await api('GET', '/forms/status');
      } catch {
        st = null;
      }
      if (g !== gen || !head.isConnected) return;
      // 기다리는 사이 장 확인을 저장했으면 그 앞에 센 확인 수일 수 있어요: 이 답은 버리고 다음 차례에 다시 읽어요.
      if (checks !== before) st = null;
      if (st) {
        status = st;
        head.textContent = statusHead(st);
        fetchBtn.disabled = !st.kit;
      }
      if (!st || (st.bg && st.bg.fetching)) pollHead(head, fetchBtn, g);
    }, POLL_MS);
  }

  /** 왼쪽 목록: 통신사 → 서식 → 장(상태). */
  function drawList(list, redraw) {
    clear(list);
    let car = null;
    for (const key of docOrder(K.kit)) {
      const doc = K.kit.docs[key];
      if (doc.car !== car) {
        car = doc.car;
        list.append(h('h3', { class: 'fv-car' }, CAR_NAME[car] || car));
      }
      const pages = doc.p.map((_, i) => {
        const row = checks[key + '/' + i];
        const state = row ? row.state : 'todo';
        const on = !!open && open.doc === key && open.page === i;
        return h('button', {
          type: 'button', class: `chip fv-pg ${state}${on ? ' on' : ''}`, 'data-doc': key, 'data-page': String(i),
          'aria-pressed': on ? 'true' : 'false',
          on: { click: () => turnTo(key, i, list, redraw) },
        }, `${i + 1}장 · ${STATE_TEXT[state] || STATE_TEXT.todo}`);
      });
      list.append(h('div', { class: 'fv-doc', 'data-doc': key },
        h('p', { class: 'fv-doc-name' }, doc.n, h('span', { class: 'sub' }, ` ${key}`)), h('div', { class: 'row fv-pgs' }, pages)));
    }
  }

  /** 장 단추: 연 장에 저장하지 않은 것이 있으면 버리고 갈지 먼저 물어요. 견주려고 다른 장을 보고 오면 옮긴 양과 메모가 말없이 사라졌어요(점검
   *  SEAMPC-8). 보내는 중이면 보낸 값과 견줘요: [맞음]을 누르고 바로 다음 장으로 갈 때는 묻지 않아요. 같은 장을 다시 누를 때도 묻지 않아요. */
  async function turnTo(key, i, list, redraw) {
    const from = open;
    if (from && (from.doc !== key || from.page !== i) && edited(from, sending.has(from) ? from.sent : from.saved)
      && !(await askYes(`${K.kit.docs[from.doc].n} ${from.page + 1}장에 저장하지 않은 옮긴 양이나 메모가 있어요. 버리고 다른 장을 볼까요?`))) return;
    // 묻는 사이 마디가 다시 그려졌으면 그대로 둬요: 보이는 칸과 고른 장이 달라지면 적던 메모가 다른 장에 저장돼요.
    if (list.isConnected) pick(key, i, redraw);
  }

  function pick(key, i, redraw) {
    const row = checks[key + '/' + i];
    const saved = { dx: row ? row.dx || 0 : 0, dy: row ? row.dy || 0 : 0, memo: row ? String(row.memo || '') : '' };
    // base는 이 값이 온 줄이에요. 저장하기 전에 다시 읽은 줄과 견줘요(점검 RACE-4).
    open = [...sending].find(o => o.doc === key && o.page === i)
      || { doc: key, page: i, dx: saved.dx, dy: saved.dy, saved, memo: saved.memo, base: row };
    redraw();
  }

  /** 연 장에서 옮기거나 적고 아직 저장하지 않았는지(was는 견줄 값이에요). */
  function edited(o, was = o.saved) {
    return o.dx !== was.dx || o.dy !== was.dy || o.memo.trim() !== was.memo.trim();
  }

  /** 저장되지 않았다는 알림 글에 남기는 적던 것(' · 적던 것: 메모 · 옮긴 양'). 저장된 값(was) 그대로면 ''예요. */
  function typedText(o, was) {
    return edited(o, was) ? ` · 적던 것: ${[o.memo.trim(), shiftText(o.dx, o.dy)].filter(Boolean).join(' · ')}` : '';
  }

  /** 한 장만 그려요(시험 값 + 지금 옮긴 양). → 그린 장 수 */
  function drawOne(root) {
    const doc = K.kit.docs[open.doc];
    const one = { ...K.kit, docs: { [open.doc]: { ...doc, p: [doc.p[open.page]] } } };
    const form = testForm(K.kit, open.doc);
    // 카드 줄은 진짜 인쇄에서도 첫 장에만 찍혀요: 2장부터는 한 장만 그려도 넣지 않아요.
    if (open.page > 0) form.card_info = '';
    return drawPages(root, one, [open.doc], form, {
      bgs: K.bgs, checks: { [open.doc + '/0']: { dx: open.dx, dy: open.dy } },
    }).pages;
  }

  /** 오른쪽: 고른 장의 미리 보기 · 옮기기 · 시험 인쇄 · 맞음 · 고칠 것. */
  function drawEdit(edit, msg, redraw, redrawLists) {
    clear(edit);
    showShift = () => {};
    if (!open) {
      edit.append(h('p', { class: 'muted' }, FV_MSG.PICK));
      return;
    }
    const doc = K.kit.docs[open.doc];
    const prev = h('div', { class: 'fv-prev' });
    const shift = h('p', { class: 'fv-shift', role: 'status' });
    showShift = () => {
      const moved = open.dx !== open.saved.dx || open.dy !== open.saved.dy;
      shift.textContent = shiftText(open.dx, open.dy) + (moved ? ` · ${FV_MSG.UNSAVED}` : '');
    };
    const paint = () => {
      if (!drawOne(prev)) {
        clear(prev);
        prev.append(h('p', { class: 'muted' }, FV_MSG.NO_DRAW));
      }
      showShift();
    };
    const move = (dir, big) => {
      const n = nudge(open, dir, big);
      open.dx = n.dx;
      open.dy = n.dy;
      paint();
    };
    const arrow = (dir, text, label) => h('button', {
      type: 'button', class: 'fv-move', 'aria-label': label, on: { click: (ev) => move(dir, ev.shiftKey) },
    }, text);
    const memo = h('input', { id: 'fv-memo', name: 'fv-memo', type: 'text', maxlength: 200, value: open.memo, placeholder: '고칠 것 메모' });
    memo.addEventListener('input', () => {
      open.memo = memo.value;
    });
    const save = async (state) => {
      const fp = K.fps && K.fps[open.doc] ? K.fps[open.doc][open.page] : '';
      // 보내는 사이 다른 장을 눌러도 보낸 장에만 적어요.
      const at = open;
      const sent = { dx: at.dx, dy: at.dy, memo: String(memo.value || '').slice(0, 200) };
      at.sent = sent;
      // 앞에 누른 저장이 끝난 뒤에 해요.
      const before = saving;
      let done;
      const turn = new Promise(ok => { done = ok; });
      saving = turn;
      sending.add(at);
      await before;
      const key = at.doc + '/' + at.page;
      missed.delete(key);
      const note = (text) => [text, ...missed.values()].join(' · ');
      try {
        // 이 장을 연 뒤 다른 사람이 저장했으면 보내지 않고 그 값을 보여 줘요. 그대로 보내면 그 사람의 옮긴 양과 메모가 말없이 지워졌어요
        // (점검 RACE-4). 내가 적던 것은 다시 적을 수 있게 알림 글에 남겨요.
        const now = await loadChecks();
        const theirs = now[at.doc + '/' + at.page];
        if (theirs && !sameJson(theirs, at.base)) {
          const why = `${doc.n} ${at.page + 1}장: 그 사이 ${theirs.by}님이 이 장을 저장했어요. 새 값을 보고 다시 눌러 주세요${typedText(at, at.saved)}`;
          checks = now;
          sending.delete(at);
          if (open === at) pick(at.doc, at.page, redraw);
          msg.textContent = note(why);
          missed.set(key, why);
          await sec.reload();
          notSaved();
          return;
        }
        const row = await api('PUT', `/forms/checks/${encodeURIComponent(at.doc)}/${at.page}`, { fp, state, ...sent });
        const said = `${doc.n} ${at.page + 1}장: ${STATE_TEXT[state]}(으)로 저장했어요`;
        msg.tell(note(said), said);
        at.saved = sent;
        at.base = row;
        if (edit.isConnected) {
          // 마디를 통째로 다시 그리지 않아요: 답을 기다리는 사이 다음 장의 메모나 매장 전화를 치던 커서가 사라져서 그 뒤에 친 글이 없어졌어요
          // (점검 SEAMPC-7). 다른 사람이 확인한 장은 저장하기 전에 다시 읽은 줄로 같이 보여요.
          checks = { ...now, [at.doc + '/' + at.page]: row };
          redrawLists();
          if (open === at) showShift();
        } else {
          // 그사이 마디를 다시 그렸거나 그리는 중이에요. 저장하기 전에 읽은 옛 줄이 남지 않게 처음부터 다시 그려요.
          checks[at.doc + '/' + at.page] = row;
          await sec.reload();
        }
      } catch (e) {
        const why = e && e.code === 'forms_stale' ? FV_MSG.STALE : (e && e.message) || FV_MSG.STALE;
        // 실패한 값은 보낸 값이 아니에요: 뒤에 누른 장이 아직 가는 중이어도 이 장을 떠날 때 물어요(점검 SEAMPC-8).
        if (at.sent === sent) at.sent = at.saved;
        // 그사이 다른 장이나 다른 메뉴로 갔으면 이 장의 칸은 화면에 없어요. 어느 장의 무엇이 저장되지 않았는지 적어서 다시 할 수 있게 해요.
        const full = `${doc.n} ${at.page + 1}장: ${why}${typedText(sent, at.saved)}`;
        msg.textContent = note(open === at && msg.isConnected ? why : full);
        missed.set(key, full);
        notSaved();
      } finally {
        // 뒤에 기다리는 저장이 있으면 아직 비우지 않아요.
        if (saving === turn) {
          sending.clear();
          missed.clear();
        }
        done();
      }
    };
    const testPrint = async () => {
      // 바탕 그림을 기다리는 사이 로그아웃으로 [자료] 마디가 치워졌으면 로그인 화면 위에서 인쇄하지 않아요(4차 점검 B8-floor-1).
      const alive = () => msg.isConnected;
      const layer = printLayer();
      if (!drawOne(layer)) {
        clear(layer);
        msg.tell(FV_MSG.NO_DRAW);
        return;
      }
      if ((await printNow(layer, (n) => askYes(missingBgText(n)), undefined, alive)) !== 'printed') clear(layer);
    };
    const box = h('div', { class: 'fv-prevbox' }, prev);
    edit.append(
      h('h3', { class: 'fv-title' }, `${doc.n} · ${open.page + 1}장`),
      box,
      shift,
      h('div', { class: 'row fv-moves' },
        arrow('up', '↑', '위로'), arrow('down', '↓', '아래로'), arrow('left', '←', '왼쪽으로'), arrow('right', '→', '오른쪽으로'),
        h('span', { class: 'sub' }, '한 번에 1px, Shift는 5px')),
      h('div', { class: 'row fv-acts' },
        h('button', { type: 'button', on: { click: testPrint } }, '이 장 시험 인쇄'),
        h('button', { type: 'button', class: 'primary', on: { click: once(() => save('ok')) } }, '맞음')),
      h('div', { class: 'row fv-fix' },
        h('label', { for: 'fv-memo', class: 'inline' }, '메모'), memo,
        h('button', { type: 'button', on: { click: once(() => save('fix')) } }, '고칠 것')));
    // 화살표 키: 미리 보기에 초점이 있을 때(Shift = 5px).
    box.tabIndex = 0;
    box.setAttribute('aria-label', '미리 보기 · 화살표 키로 옮겨요');
    box.addEventListener('keydown', (ev) => {
      const dir = KEYS[ev.key];
      if (!dir) return;
      ev.preventDefault();
      move(dir, ev.shiftKey);
    });
    paint();
  }

  /** '고칠 것' 목록과 [글로 복사]. */
  function drawFixes(box, msg) {
    clear(box);
    const order = docOrder(K.kit);
    const rows = Object.values(checks).filter((r) => r && r.state === 'fix')
      .sort((a, b) => order.indexOf(a.doc) - order.indexOf(b.doc) || a.page - b.page);
    box.append(h('h3', {}, `고칠 것 (${rows.length})`));
    if (!rows.length) {
      box.append(h('p', { class: 'muted' }, '고칠 것으로 적은 장이 없어요'));
      return;
    }
    box.append(h('ul', { class: 'fv-fixlist' }, rows.map((r) => {
      const name = K.kit.docs[r.doc] ? K.kit.docs[r.doc].n : r.doc;
      return h('li', { 'data-doc': r.doc }, `${name} ${r.page + 1}장 · ${String(r.memo || '').trim() || '(메모 없음)'} · ${shiftText(r.dx, r.dy)}`);
    })));
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(rows.map(fixLine).join('\n'));
        msg.tell('고칠 것 목록을 복사했어요');
      } catch {
        msg.tell('복사하지 못했어요. 목록을 직접 골라 복사해 주세요');
      }
    };
    box.append(h('div', { class: 'row' }, h('button', { type: 'button', on: { click: copy } }, '글로 복사')));
  }

  /** [위치표 파일 넣기](관리자): 화면 검사 → 묻기 → `PUT forms/kit`. */
  function kitButton(msg) {
    const file = h('input', { id: 'fv-kit-file', type: 'file', 'aria-label': '위치표 파일' });
    file.accept = '.json,application/json';
    file.hidden = true;
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      let text = '';
      try {
        text = await f.text();
      } catch {
        msg.tell('파일을 읽지 못했어요');
        return;
      } finally {
        file.value = '';
      }
      const got = kitFromText(text);
      if (got.error) {
        msg.tell(got.error);
        return;
      }
      if (!(await askYes(`판 ${got.kit.v} · 서식 ${Object.keys(got.kit.docs).length}개로 바꿀까요?`))) return;
      try {
        const r = await api('PUT', '/forms/kit', got.text, { raw: true });
        open = null;
        msg.tell(`위치표 판 ${r.v}을 넣었어요(서식 ${r.docs} · 장 ${r.pages})`);
      } catch (e) {
        msg.tell(e.message);
        return;
      }
      sec.reload();
    });
    return h('span', { class: 'row' },
      h('button', { type: 'button', class: 'primary', on: { click: () => file.click() } }, '위치표 파일 넣기'), file);
  }

  /**
   * "안내장 문구" 상자(판매 ③-2 설계 5-6): 상태 줄 · [안내장 문구 파일 넣기](관리자) · 미리 보기(통신사 · 카드 · 할인을
   * 골라 지어낸 상담 값으로) · [이 장들 시험 인쇄].
   */
  function noticeBox(st, msg) {
    const box = h('section', { class: 'fv-notice', 'aria-label': '안내장 문구' },
      h('h3', {}, '안내장 문구 (견적서·안내장)'),
      h('p', { class: 'fv-nhead' }, noticeHead(st.notice)));
    if (admin) box.append(h('div', { class: 'row fv-tools' }, noticeButton(msg)));
    if (!st.notice) return box;
    const sel = (id, label, opts) => {
      const s = h('select', { id, name: id }, opts.map(([v, t]) => h('option', { value: v }, t)));
      return h('label', { class: 'fp-opt', for: id }, label, s);
    };
    const car = sel('fv-ncar', '통신사', [['SKT', 'SKT'], ['KT', 'KT'], ['LGUPLUS', 'LG U+']]);
    const card = sel('fv-ncard', '카드', [['없음', '없음'], ['DC카드', 'DC카드'], ['제휴카드', '제휴카드']]);
    const dc = sel('fv-ndc', '할인', [['공시', '공시지원금'], ['선약', '선택약정']]);
    const usim = sel('fv-nusim', '유심', [['새것', '새 유심'], ['eSIM', 'eSIM'], ['기존', '기존 유심']]);
    const prev = h('div', { class: 'fv-prev fv-nprev' });
    const over = h('p', { class: 'note fv-nover', role: 'status' });
    let model = null;
    let nk = null;
    const build = async () => {
      nk = await loadNotice();
      if (!nk) throw { message: FV_MSG.NO_NOTICE };
      if (!sales.D) await loadSales();
      const sample = sales.D ? noticeSample(sales.D, { car: val('fv-ncar'), card: val('fv-ncard'), dc: val('fv-ndc'), usim: val('fv-nusim') }) : null;
      if (!sample) throw { message: FV_MSG.NO_SAMPLE };
      const nin = { ...sample, today: kstDate(), store: SAMPLE_STORE };
      return noticeModel(nin, nk.kit, noticeShow(nin));
    };
    const val = (id) => box.querySelector('#' + id).value;
    const show = async () => {
      try {
        model = await build();
      } catch (e) {
        model = null;
        clear(prev);
        over.textContent = (e && e.message) || FV_MSG.NO_SAMPLE;
        return;
      }
      clear(prev);
      let pages = 0;
      const r = guardNotice(prev, (root) => {
        const d = drawNotice(root, model);
        pages = d.pages;
        return d.over;
      });
      if (r.failed) {
        model = null;
        over.textContent = EP_MSG.DRAW_FAIL;
        return;
      }
      over.textContent = r.over.length ? `넘친 장: ${r.over.join(' · ')}` : `${pages}장 · 넘친 장 없음`;
    };
    // 시험 인쇄는 누를 때 고른 값으로 다시 만들고(미리 보기 뒤에 바꾼 값도), 인쇄가 끝날 때까지 다시 누를 수 없어요.
    let printing = false;
    const tpBtn = h('button', { type: 'button', on: { click: () => testPrint() } }, '이 장들 시험 인쇄');
    const pvBtn = h('button', { type: 'button', on: { click: () => (printing ? null : show()) } }, '미리 보기');
    const testPrint = async () => {
      if (printing) return;
      // 견본을 만들거나 그림을 기다리는 사이 로그아웃으로 [자료] 마디가 치워졌으면 묻거나 인쇄하지 않아요(4차 점검 B8-floor-1).
      const alive = () => msg.isConnected;
      printing = true;
      tpBtn.disabled = true;
      pvBtn.disabled = true;
      try {
        await show();
        if (!model || !alive()) return;
        const layer = printLayer();
        clear(layer);
        const r = guardNotice(layer, (root) => drawNotice(root, model).over);
        if (r.failed) {
          over.textContent = EP_MSG.DRAW_FAIL;
          return;
        }
        if (r.over.length && !(await askYes(overText(r.over)))) {
          clear(layer);
          return;
        }
        if ((await printNow(layer, (n) => askYes(missingBgText(n)), undefined, alive)) !== 'printed') clear(layer);
      } finally {
        printing = false;
        tpBtn.disabled = false;
        pvBtn.disabled = false;
      }
    };
    box.append(
      h('div', { class: 'fp-opts' }, car, card, dc, usim,
        pvBtn,
        tpBtn),
      over,
      h('div', { class: 'fv-prevbox' }, prev));
    return box;
  }

  /** [안내장 문구 파일 넣기](관리자): 화면 검사 → 묻기 → `PUT notice/kit`. */
  function noticeButton(msg) {
    const file = h('input', { id: 'fv-notice-file', type: 'file', 'aria-label': '안내장 문구 파일' });
    file.accept = '.json,application/json';
    file.hidden = true;
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      let text = '';
      try {
        text = await f.text();
      } catch {
        msg.textContent = '파일을 읽지 못했어요';
        notSaved();
        return;
      } finally {
        file.value = '';
      }
      const got = noticeFromText(text);
      if (got.error) {
        msg.textContent = got.error;
        notSaved();
        return;
      }
      if (!(await askYes(`안내장 문구 ${got.kit.v} · 항목 ${Object.keys(got.kit.vals).length}개로 바꿀까요?`))) return;
      try {
        const r = await api('PUT', '/notice/kit', got.text, { raw: true });
        forgetNotice();
        msg.textContent = `안내장 문구 ${r.v}을 넣었어요(항목 ${r.keys})`;
        toast(msg.textContent);
      } catch (e) {
        msg.textContent = e.message + (e.field ? ` (${e.field})` : '');
        notSaved();
        return;
      }
      sec.reload();
    });
    return h('span', { class: 'row' },
      h('button', { type: 'button', class: 'primary', on: { click: () => file.click() } }, '안내장 문구 파일 넣기'), file);
  }

  /** 설정(관리자): 매장 서식지 매장명·전화, 대리점 서식지 이름. */
  async function confBox(msg) {
    const conf = await api('GET', '/forms/conf');
    const fmt = K ? String(K.kit.store_fmt || '{매장}') : '{매장}';
    confSaved.clear();
    confCells.clear();
    /** 칸 하나: 저장된 글(text)을 적어 두고, 저장하지 않은 글(drafts)이 있으면 그것을 보여요. */
    const input = (key, text, attrs) => {
      confSaved.set(key, text);
      const el = h('input', { type: 'text', value: drafts.has(key) ? drafts.get(key) : text, ...attrs });
      el.addEventListener('input', () => {
        el.removeAttribute('aria-invalid');
        if (el.value.trim() === confSaved.get(key)) drafts.delete(key);
        else drafts.set(key, el.value);
      });
      confCells.set(key, el);
      return el;
    };
    const stores = (conf.stores || []).map((s) => ({
      s,
      name: input(`name ${s.place_id}`, s.form_name || '', { class: 'fv-sname', maxlength: 40, placeholder: fmt.replace('{매장}', s.name), 'aria-label': `${s.name} 서식지 매장명`, 'data-place': String(s.place_id) }),
      phone: input(`phone ${s.place_id}`, s.phone || '', { class: 'fv-sphone', maxlength: 20, inputmode: 'tel', 'aria-label': `${s.name} 매장 전화`, 'data-place': String(s.place_id) }),
    }));
    const ags = [];
    for (const [car, list] of Object.entries(conf.agencies || {})) {
      for (const a of list || []) {
        ags.push({ car, a, form: input(`form ${car} ${a.name}`, a.form || '', { class: 'fv-aform', maxlength: 40, 'aria-label': `${car} ${a.name} 서식지 이름`, 'data-car': car, 'data-name': a.name }) });
      }
    }
    // 그사이 꺼진 매장 · 대리점에 적던 글은 넣을 칸이 없어요.
    for (const key of drafts.keys()) if (!confSaved.has(key)) drafts.delete(key);
    /** 서버가 틀렸다고 알려 준 자리(보낸 줄 번호로 'stores.0.phone' · 'agencies.SK.0.form')의 칸. 그사이 꺼진 매장 · 대리점('place_id' · 'name')이면
     *  그 줄에서 보낸 칸이에요. 모르는 자리면 없어요. */
    const wrongCell = (field, body) => {
      const [kind, a, b, c] = String(field || '').split('.');
      const store = kind === 'stores' && body.stores[a];
      if (store) return confCells.get(`${b === 'phone' || !('form_name' in store) ? 'phone' : 'name'} ${store.place_id}`);
      const agency = kind === 'agencies' && c && (body.agencies[a] || [])[b];
      return agency ? confCells.get(`form ${a} ${agency.name}`) : null;
    };
    /** 앞 답이 틀렸다고 한 칸의 표시를 지워요. */
    const unmark = () => sec.el.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
    const save = async () => {
      // 바꾼 칸만 보내요: 이 화면을 연 뒤 다른 PC가 저장한 칸을 옛 값으로 되돌리지 않아요(점검 SRVSALES-9).
      const sent = new Map([...drafts].map(([key, text]) => [key, text.trim()]));
      const put = (row, field, key) => (sent.has(key) ? { ...row, [field]: sent.get(key) } : row);
      const agencies = {};
      for (const g of ags) {
        const key = `form ${g.car} ${g.a.name}`;
        if (sent.has(key)) (agencies[g.car] = agencies[g.car] || []).push({ name: g.a.name, form: sent.get(key) });
      }
      const body = {
        stores: stores.map(({ s }) => put(put({ place_id: s.place_id }, 'form_name', `name ${s.place_id}`), 'phone', `phone ${s.place_id}`))
          .filter((row) => Object.keys(row).length > 1),
        agencies,
      };
      try {
        await api('PUT', '/forms/conf', body);
      } catch (e) {
        unmark();
        msg.textContent = e.message + (e.field ? ` (${e.field})` : '');
        notSaved(wrongCell(e.field, body));
        return;
      }
      unmark();
      msg.textContent = '서식지 설정을 저장했어요';
      toast(msg.textContent);
      for (const [key, text] of sent) {
        confSaved.set(key, text);
        if (drafts.has(key) && drafts.get(key).trim() === text) drafts.delete(key);
      }
    };
    return h('div', { class: 'fv-conf' },
      h('h3', {}, '서식지 설정(관리자)'),
      h('p', { class: 'sub' }, '서식지 매장명이 비면 위치표의 모양(흐린 글)으로 찍어요. 매장 전화는 판매자 연락처 칸에 찍혀요.'),
      h('div', { class: 'scroll' }, h('table', { class: 'fv-stores' },
        h('thead', {}, h('tr', {}, h('th', {}, '매장'), h('th', {}, '서식지 매장명'), h('th', {}, '매장 전화'))),
        h('tbody', {}, stores.map((x) => h('tr', {}, h('th', {}, x.s.name), h('td', {}, x.name), h('td', {}, x.phone)))))),
      ags.length
        ? h('div', { class: 'scroll' }, h('table', { class: 'fv-agencies' },
          h('thead', {}, h('tr', {}, h('th', {}, '통신사'), h('th', {}, '대리점'), h('th', {}, '서식지 이름'))),
          h('tbody', {}, ags.map((g) => h('tr', {}, h('td', {}, g.car), h('td', {}, g.a.name), h('td', {}, g.form))))))
        : h('p', { class: 'muted' }, '켜진 대리점이 없어요(장부 이름표에서 켜요)'),
      h('div', { class: 'buttons' }, h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장')));
  }

  /** 서식지 설정과 고른 장(옮긴 양 · 메모)에서 고치고 아직 저장하지 않은 칸 수(떠날 때 물어요, 점검 PCADMIN-4). */
  sec.unsaved = () => drafts.size + (open && edited(open) ? 1 : 0);
  return sec;
}
