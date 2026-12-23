// 묶음 보기: 머리(거래처·받은 방식·송장·결제·비고·위치) · 늘 위에 붙는 작업 줄([확인]·[반려]·[다음 묶음]·요약·막힘) ·
// 모델별 입고가 · 폰 표 · [번호 복사]·[표 복사]·통신사 한꺼번에·폰클 넣음 · 기록.
// 칸을 바꾸면 그 칸만 서버에 보내고 답으로 다시 그려요. 폰 한 대의 답은 그 줄만 제자리에서 고치고, 묶음을 통째로 다시
// 그릴 때도 커서가 있는 글 칸은 떼지 않고 둘레만 바꿔서, 사람이 쓰고 있는 칸의 커서와 글은 그대로예요. 서버가 준 글은
// 모두 h(=textContent)나 value로만 넣어요.
import { api } from './api.js';
import { h, clear, askText, askYes, toast } from './dom.js';
import {
  fmtKst, fmtWon, parseMoney, copyNumbers, confirmState, countText, markText, flagText, receiveMethodText,
  unitStateText, modelText, carrierText, eventLine, confirmDoneText, undoConfirmText, costText, costAskText, usualCarrierText,
  GUESSED_CARRIER,
} from './logic.js';
import { landOn, openNaming } from './view-naming.js';
import {
  batchSummary, summaryText, costHint, bulkCarrier, REASONS, modelGroups, lastCostOf, lastText, copyTable, nextPending,
  pkText, pkAgainText, staleAutoCost, unitEditable, unitNameable, modelUnits, pkListPick, costDoneText, modelNotes, readText,
  nameNextText, readCosts, leftAsk, costAsks, costPutText, keptText,
} from './intake-extra.js';
import { readStock } from './paste-read.js';
import { unitActionBar } from './unit-actions.js';
import { downloadPkFile } from './view-pkimport.js';

const BATCH_STATE_TEXT = { pending: '확인 대기', confirmed: '확인', rejected: '반려' };
const BRAND_TEXT = { samsung: '삼성', apple: '애플' };
const SHA256 = /^[0-9a-f]{64}$/;
/** 모델 칸의 작은 글(modelNotes)의 모양. 붙인 글이 있는 표만 비고 칸을 줄여요(style.css). */
const NOTE_CLASS = { '': 'muted', said: 'muted unit-paste', differs: 'unit-paste differs', key: 'differs' };

/** 통신사 칸 밑의 노란 글: 서버가 평소와 다르거나 짐작으로 넣은 것이라고 한 폰만이에요. */
function usualNote(u) {
  const text = u.carrier_usual ? usualCarrierText(u.carrier_usual, u.carrier_usual_by, u.carrier_usual_how) : u.carrier_guess ? GUESSED_CARRIER : '';
  return h('div', { class: 'unit-usual' }, text ? h('span', { class: 'it-note warn' }, text) : null);
}

/** 머리의 표시 줄(표시가 없으면 숨어 있어요). */
function marksLine(v) {
  const marks = [markText(v.marks), flagText(v.flags)].filter(Boolean).join(' · ');
  const p = h('p', { class: 'marks' }, `표시: ${marks}`);
  p.hidden = !marks;
  return p;
}

/** 고르기 칸: options = [[값, 글], …]. 값은 글로 넣고 current를 골라 둬요. */
function selectBox(id, options, current, onChange, disabled) {
  const sel = h('select', { id, disabled: Boolean(disabled) },
    options.map(([value, text]) => h('option', { value }, text)));
  sel.value = current;
  if (onChange) sel.addEventListener('change', () => onChange(sel.value, sel));
  return sel;
}

/** 큰 사진을 대화 상자로 보여 줘요. */
function showPhoto(sha) {
  const dlg = h('dialog', { class: 'photo' });
  const close = () => {
    if (dlg.open) dlg.close();
    dlg.remove();
  };
  const img = h('img', { src: `/pc/photos/${sha}`, alt: '라벨 사진', class: 'photo-big' });
  img.addEventListener('error', () => img.replaceWith(h('p', { class: 'empty' }, '미리 보기 없음')));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.append(img, h('div', { class: 'buttons' }, h('button', { type: 'button', on: { click: close } }, '닫기')));
  document.body.appendChild(dlg);
  dlg.showModal();
}

/** 한 창에 보일 못 읽은 줄의 수. */
const LINES_SHOWN = 8;

/** 붙인 입고가를 하나도 안 넣었을 때 까닭과 그 줄들을 창으로 보여요. 돈이라서 곧 사라지는 알림으로는 모자라요. more: [입고하기]가 넣을 수 있는 글이에요. */
function showNotPut({ stop, lines }, more) {
  const dlg = h('dialog', { class: 'ask' });
  const close = () => {
    if (dlg.open) dlg.close();
    dlg.remove();
  };
  dlg.addEventListener('close', () => dlg.remove());
  const rest = lines.length - LINES_SHOWN;
  dlg.append(
    h('p', { class: 'ask-title' }, '입고가를 하나도 넣지 않았어요'),
    h('p', {}, stop),
    h('ul', { class: 'blocked' }, [...lines.slice(0, LINES_SHOWN), ...(rest > 0 ? [`그 밖에 ${rest}줄`] : [])].map(t => h('li', {}, t))),
    ...(more ? [h('p', { class: 'muted' }, '[입고하기]에 붙이면 모델 이름까지 같이 넣을 수 있어요')] : []),
    h('div', { class: 'buttons' }, h('button', { type: 'button', on: { click: close } }, '닫기')));
  document.body.appendChild(dlg);
  dlg.showModal();
}

/** 글 칸에서 물어요. 그 칸에서 누른 Enter가 두 번 눌려도 대답한 것이 아니에요([이름 붙이기]의 물음과 같아요). 커서는 [아니요]에 있어요. */
function askSlow(question) {
  const answer = askYes(question);
  landOn([...document.body.querySelectorAll('dialog.ask button')].at(-2));
  return answer;
}

/** 시트는 앞의 0을 지워요: 복사한 글에 그런 번호가 있으면 붙이기 전에 말해요. */
export const zeroNote = text => (/^0\d*(?:\t|$)/m.test(text) ? ". 0으로 시작하는 번호가 있어요: 시트 칸을 '일반 텍스트'로 바꾸고 붙여야 0이 안 빠져요" : '');

/**
 * 글을 클립보드에 넣고 `done(n)`을 알려요(n = 줄 수). 안 되면 area에 고를 수 있는 글 칸을 보여요.
 * what은 '번호'·'표' 같은 글이에요. 번호 찾기도 써요.
 */
export async function copyOut(text, area, what, done) {
  const n = text === '' ? 0 : text.split('\n').length;
  clear(area);
  try {
    await navigator.clipboard.writeText(text);
    toast(done(n));
  } catch {
    const ta = h('textarea', { rows: Math.min(10, Math.max(2, n)), class: 'copy', value: text });
    ta.readOnly = true;
    area.append(h('p', { class: 'error' }, `복사가 안 됐어요. 아래 ${what}를 직접 골라 주세요`), ta);
    ta.select();
  }
}

/** 폰의 사진들: 받음은 작은 미리 보기(누르면 큰 사진), 기다림·없어짐은 글. 번호 찾기도 써요. */
export function photoCell(photos) {
  const label = (photos || []).filter(p => p.kind === 'label');
  const list = label.length ? label : (photos || []);
  return list.map(p => {
    if (p.status === 'stored' && SHA256.test(p.sha256)) {
      const img = h('img', { src: `/pc/photos/${p.sha256}/thumb`, alt: '라벨 사진', class: 'thumb' });
      img.addEventListener('error', () => img.replaceWith(h('span', { class: 'muted' }, '미리 보기 없음')));
      img.addEventListener('click', () => showPhoto(p.sha256));
      return img;
    }
    if (p.status === 'waiting') return h('span', { class: 'muted' }, '사진 기다리는 중');
    return h('span', { class: 'muted' }, '사진 없음');
  });
}

/** 묶음 보기 화면(VIEWS.batch). */
export async function renderBatch(root, ctx) {
  const id = ctx.batchId;
  const path = `/batches/${encodeURIComponent(id)}`;
  let lists;
  let suppliers;
  let view;
  try {
    [view, lists, suppliers] = await Promise.all([
      api('GET', path), api('GET', '/lists'), api('GET', '/suppliers'),
    ]);
  } catch (e) {
    if (e.status === 404) {
      root.append(
        h('p', { class: 'empty' }, '묶음을 찾지 못했어요'),
        h('button', { type: 'button', on: { click: () => ctx.go('#pending') } }, '목록으로'),
      );
      return;
    }
    throw e;
  }
  suppliers = suppliers.suppliers || [];

  // 사람이 글을 친 칸들. 커서만 두고 아직 안 친 칸은 다시 그릴 때 서버 값으로 맞춰도 돼요(draw).
  const typed = new WeakSet();
  let typing = null; // 글을 치고 아직 다 적었다고 안 한(change가 없는) 칸
  root.addEventListener('input', ev => {
    typed.add(ev.target);
    typing = ev.target;
  });
  // 저장이 안 된 글 칸들. 그 칸에 같은 글을 다시 치면 브라우저는 바뀐 것이 없다고 봐서 알리지 않아요(change가 없어요). 그러면 칸을 떠날 때
  // 대신 알려서 다시 보내요(설치 전 점검 SEAMPC-1).
  const unsaved = new WeakSet();
  root.addEventListener('change', ev => {
    unsaved.delete(ev.target);
    typing = null;
  });
  root.addEventListener('focusout', ev => {
    if (unsaved.delete(ev.target)) ev.target.dispatchEvent(new Event('change', { bubbles: true }));
  });

  /** 이 화면에서 지금 커서가 있는 글 칸, 없으면 null. */
  function focusBox() {
    const el = document.activeElement;
    return el && el.tagName === 'INPUT' && el.type === 'text' && root.contains(el) ? el : null;
  }

  /** 그 칸이 있던 자리의 지금 칸. 창이 떠 있는 사이 표를 다시 그렸으면 새것이고 서버의 값이 적혀 있어요. */
  const onScreen = el => el && root.querySelector(`#${el.id}`);

  /**
   * 요청을 보낼 때의 글 칸과 그 글, 없으면 null. draw의 sent예요. 커서가 있는 칸이고(맨 아랫줄에서 Enter로 보내면 남아요), 칸을 떠나며
   * 보냈으면 그 칸(from)이에요: 그때는 커서가 이미 빠져 있고, 답이 오기 전에 그 칸으로 돌아올 수 있어요.
   */
  function sentBox(from = null) {
    const el = focusBox() ?? from;
    return el && { el, text: el.value };
  }

  let saves = 0; // 폰 한 대의 저장 답이 온 수.
  /**
   * 묶음을 다시 읽어요. 읽는 사이 폰의 저장 답이 왔으면 한 번 더 읽어요: 앞의 답은 저장하기 전의 묶음일 수 있어서, 그대로 그리면 방금 저장한
   * 입고가가 화면에서 사라져요.
   */
  async function readAgain() {
    for (;;) {
      const before = saves;
      const v = await api('GET', path);
      if (saves === before) return v;
    }
  }

  /**
   * 묶음을 다시 읽어 그려요. 다시 읽기도 끊기면 마지막으로 아는 서버 값으로 그려요: 화면을 그대로 두면 안 들어간 값이 저장된 것처럼 남고,
   * 같은 글을 다시 쳐도 브라우저가 바뀐 것이 없다고 봐서 보내지 않아요(설치 전 점검 SEAMPC-1).
   */
  async function reload(sent) {
    try {
      draw(await readAgain(), sent);
    } catch (e) {
      toast(e.message);
      draw(view, sent);
    }
  }

  // 서버로 가고 있는 저장들과, 실패한 수. [확인]은 이것들이 다 끝난 뒤에 보내고 그사이 하나라도 실패했으면 안 보내요: 입고가를 치자마자 누르면
  // 저장보다 먼저 닿거나 저장만 실패해서, 빈 입고가에 출고가가 들어갈 수 있어요.
  const saving = new Set();
  let failedSaves = 0;
  let confirming = false; // [확인]을 눌러서 기다리는 중이에요.
  const SAVING_TEXT = '저장을 기다리는 중…';
  function track(job) {
    const done = () => saving.delete(job);
    saving.add(job);
    job.then(done, done);
    return job;
  }

  /** 바꾸는 요청 하나: 성공하면 답(또는 다시 읽은 묶음)으로 그리고, 실패하면 글을 띄우고 다시 그려요. from은 고친 글 칸이에요(있으면). */
  const change = (...given) => track(sendChange(...given));
  async function sendChange(method, p, body, after, from) {
    const sent = sentBox(from);
    const before = saves;
    try {
      const r = await api(method, p, body);
      if (after) after(r);
      if (r && Array.isArray(r.units) && r.batch_id === view.batch_id && saves === before) draw(r, sent);
      else await reload(sent);
    } catch (e) {
      failedSaves += 1;
      toast(e.message);
      if (from) unsaved.add(from);
      await reload(sent);
    }
  }

  const patchBatch = (body, from) => change('PATCH', path, body, r => {
    if (r.cost_cleared > 0) toast(`저절로 들어간 입고가 ${r.cost_cleared}대를 지웠어요`);
    if (r.names_moved > 0) toast(`거래처를 따라 모델 이름이 ${r.names_moved}대 바뀌었어요. 한 번 봐 주세요`);
    if (r.names_cleared > 0) toast(`이 거래처의 이름을 몰라서 ${r.names_cleared}대의 모델 이름을 비웠어요. [이름 붙이기]로 골라 주세요`);
    if (r.names_kept > 0) toast(`이미 정한 모델 이름 ${r.names_kept}대는 그대로 뒀어요. 이 거래처의 이름과 다르면 [이름 바꾸기]로 고쳐 주세요`);
  }, from);
  const admin = ctx.session.role === 'admin';

  /** 이 묶음 거래처의 줄(`/suppliers`), 없으면 null. 입고가 안내와 통신사 처음 값에 써요. */
  const supplierOf = v => (v.supplier ? suppliers.find(x => x.supplier_id === v.supplier.supplier_id) || null : null);
  const ruleOf = v => (supplierOf(v) || {}).cost_rule ?? null;

  /** 위치 번호 → 이름(쓰는 위치 목록에 없으면 ''). */
  const placeName = id => ((lists.places || []).find(p => p.place_id === id) || {}).name ?? '';

  // 지금 그린 작업 줄·모델별 입고가·기록 목록(폰 한 대의 답 뒤에 그 셋만 다시 그려요).
  let barEl = null;
  let costsEl = null;
  let eventsEl = null;
  let asideGen = 0;
  // [다음 묶음]: 그릴 때마다 확인 대기 목록을 읽어 정해요. focusNext는 [확인] 뒤 그 단추에 초점을 줄지예요.
  let nextId = null;
  let nextGen = 0;
  let focusNext = false;
  // 모델별 입고가 상자에 적어 둔 값(모델 번호 → 글). 상자를 다시 그려도 남고, [넣기]가 되면 지워요(점검).
  const typedCosts = new Map();
  /** 적어 둔 값의 열쇠: 그 폰의 모델이에요. 이름이 없는 폰은 저마다 따로예요(followCosts가 맡겨요). */
  const costKey = u => (u.model ? u.model.model_id : `u${u.unit_id}`);
  /** 적고 [넣기]를 안 한 모델별 입고가의 무리들. 빈 폰이 없는 모델의 값은 넣을 데가 없어서 빼요. */
  const leftCosts = () => modelGroups(view.units.map(u => (u.model ? u : { ...u, model: { model_id: costKey(u) } })))
    .filter(g => g.empty.length && (typedCosts.get(g.model.model_id) ?? '').trim());
  // 그 값이 있으면 메뉴로 떠나기 전에도 물어요. [확인]에서 그대로 두기로 한 값(agreed)은 다음 묶음으로 갈 때 또 묻지 않아요(설치 전 점검 SEAMPC-9).
  let agreed = new Map();
  const typedLeft = () => leftCosts().filter(g => typedCosts.get(g.model.model_id) !== agreed.get(g.model.model_id)).length;
  // [통신사 한꺼번에]에서 고른 통신사(안 골랐으면 null)와 '모름만'을 끈 것. 다시 그려도 남고, 넣으면 처음 값으로 돌아가요(점검 LEFT-3).
  let bulkPick = null;
  let bulkAll = false;
  // 입고가 칸에 붙인 시트: 넣거나 되돌리는 중인지, 아직 안 보낸 수(떠나기 전에 물어요), 작업 줄에 남기는 결과. 결과의 bad는 멈췄다는 뜻이고 put은
  // 바꾼 것들 {u: 바꾸기 전의 폰, cost: 넣은 값, state: 그때 폰의 상태}, on은 멈춘 시트를 이어 붙이면 put에 이어질 것들(답을 못 받은 것도), at은
  // 붙인 칸의 폰, state는 그때 묶음의 상태예요.
  let putting = false;
  let toPut = 0;
  let costNote = null;
  // 나가기 전에 묻는 수: 붙인 입고가 가운데 아직 안 보낸 것과, 적고 [넣기]를 안 한 모델별 입고가.
  if (ctx.setLeave) ctx.setLeave(() => toPut + typedLeft());

  /**
   * 폰의 이름이 바뀌면(거래처를 바로잡거나 이름을 붙여서) 적고 안 넣은 모델별 입고가도 그 폰을 따라가요: 앞 모델에 두면 말없이 사라지고 [확인]도 묻지
   * 않아요. 이름이 비면 이름이 붙을 때까지 그 폰에 맡겨요. 거래처는 그대로인데 몇 대만 바뀐 것이면 다른 폰일 수 있어서 앞 모델에만 둬요.
   */
  function followCosts(v) {
    const was = new Map(view.units.map(u => [u.unit_id, costKey(u)]));
    const left = new Set(v.units.filter(u => u.state !== 'rejected').map(costKey));
    const same = v.supplier?.supplier_id === view.supplier?.supplier_id;
    const gone = [];
    for (const u of v.units) {
      const [from, to] = [was.get(u.unit_id), costKey(u)];
      if (from === to || !typedCosts.has(from) || (same && left.has(from))) continue;
      if (!(typedCosts.get(to) ?? '').trim()) typedCosts.set(to, typedCosts.get(from));
      if (!left.has(from)) gone.push(from);
    }
    for (const key of gone) typedCosts.delete(key);
  }

  /** 폰 한 대의 답: 그 줄만 제자리에서 고쳐요. 커서가 있는 칸은 두어서 쓰던 글과 커서가 그대로예요. 줄이 없으면 false. */
  function putUnit(r) {
    const i = view.units.findIndex(x => x.unit_id === r.unit_id);
    const tr = root.querySelector(`tr[data-unit="${r.unit_id}"]`);
    if (i < 0 || !tr) return false;
    view.units[i] = r;
    const fresh = [...unitRow(r).children];
    const focused = document.activeElement;
    [...tr.children].forEach((td, k) => {
      if (fresh[k] && !td.contains(focused)) td.replaceWith(fresh[k]);
    });
    tr.querySelector('.unit-usual').replaceWith(usualNote(r)); // 통신사를 고르면 그 칸에 커서가 남아 있어요
    return true;
  }

  /**
   * [확인] 막힘·요약과 표시·기록은 묶음이 정해요: 묶음을 다시 읽어 표 밖의 그것들과, 표에서는 모델 칸의 노란 글(redrawModels)만 그려요(커서가 있는
   * 마디는 두어요).
   */
  async function refreshAside() {
    const gen = ++asideGen;
    let v;
    try {
      v = await api('GET', path);
    } catch {
      return; // 다음에 다시 그릴 때 맞아요.
    }
    if (gen !== asideGen || !root.isConnected || v.batch_id !== view.batch_id) return;
    view.confirm_blockers = v.confirm_blockers;
    view.events = v.events;
    view.last_costs = v.last_costs;
    view.marks = v.marks;
    root.querySelector('.marks').replaceWith(marksLine(view));
    redrawModels(v);
    if (!barEl.contains(document.activeElement)) redrawBar();
    if (!costsEl.contains(document.activeElement)) {
      const next = drawModelCosts(view);
      costsEl.replaceWith(next);
      costsEl = next;
    }
    const next = drawEvents(view);
    eventsEl.replaceWith(next);
    eventsEl = next;
  }

  /**
   * 글 · 바코드와 다른 모델이라는 노란 글도 위의 표시 줄처럼 새로 읽은 묶음 v를 따라요. 달라진 폰의 모델 칸만 바꿔서, 다른 칸은 치던 글과 커서까지
   * 그대로예요. 옆 사람이 그 폰의 이름을 바꿨으면 출고가 안내도 달라져서 그 줄을 모두 바꿔요(putUnit): 노란 글만 없어지고 옛 모델이 남으면 그 모델이
   * 맞는 것처럼 보여요.
   */
  function redrawModels(v) {
    const said = (from, u) => ['text_differs', 'key_differs'].map(k => (from[k] || []).includes(u.unit_id)).join();
    const changed = v.units.filter(u => said(view, u) !== said(v, u));
    view.text_differs = v.text_differs;
    view.key_differs = v.key_differs;
    for (const u of changed) {
      const now = view.units.find(x => x.unit_id === u.unit_id);
      const tr = root.querySelector(`tr[data-unit="${u.unit_id}"]`);
      if (!now || !tr) continue;
      const here = tr.children[2].contains(document.activeElement);
      tr.children[2].replaceWith(unitRow(now).children[2]);
      if (now.model?.model_id !== u.model?.model_id) putUnit(u);
      if (here) tr.children[2].querySelector('button')?.focus();
    }
  }

  function redrawBar() {
    const next = drawBar(view);
    barEl.replaceWith(next);
    barEl = next;
  }

  /** 넣은 입고가가 서버에 그대로 있는지(지금 읽어 둔 묶음에서). 옆 사람이 고치거나 확인했으면 아니에요. */
  const landed = p => view.units.some(u => u.unit_id === p.u.unit_id && u.cost === p.cost && u.state === p.state);

  /**
   * 입고가를 한 대씩 차례로 보내요(칸을 고칠 때와 같은 주소). list는 {u, was: 지금 있을 값, cost: 넣을 값, state: 지금 상태}들이에요. 이 화면에서
   * 고친 칸(치는 중이어도) · 뺀 폰 · 그사이 옆 사람이 고치거나 확인한 폰(서버가 was와 견줘요)은 두고 가요. 실패하거나 이 화면을 떠나면 멈춰요
   * → {done: 바꾼 것들, kept: 둔 수, failed: 멈춘 까닭, stuck: 저장됐는지 모르는 것, reread: 묶음을 다시 읽었는지}.
   */
  async function putCosts(list, sent) {
    const r = { done: [], kept: 0, failed: '', stuck: null, reread: false };
    toPut = list.length;
    for (const p of list) {
      if (root.isConnected === false) {
        r.failed = '다른 화면으로 갔어요';
        break;
      }
      const now = view.units.find(x => x.unit_id === p.u.unit_id);
      const box = root.querySelector(`#u${p.u.unit_id}-cost`);
      const shown = box ? parseMoney(box.value) : now?.cost;
      if (!now || !unitEditable(now) || ![p.was, p.cost].includes(shown)) {
        r.kept += 1;
      } else {
        try {
          laneOf(p.u.unit_id).mine.push(p.cost);
          const put = await api('PATCH', `/units/${p.u.unit_id}`, { cost: p.cost, was: { cost: p.was, state: p.state } });
          saves += 1;
          putUnit(put);
          r.done.push(p);
        } catch (e) {
          if (!['changed', 'bad_state', 'not_found'].includes(e.code)) {
            r.failed = e.message;
            r.stuck = p;
            break;
          }
          r.kept += 1;
        }
      }
      toPut -= 1;
    }
    toPut = 0;
    if (r.stuck && root.isConnected !== false) {
      // 저장은 됐는데 답만 끊겼을 수 있어요. 빼고 세면 [되돌리기]를 눌러도 그 폰의 입고가가 남아요.
      await reload(sent);
      r.reread = true;
      if (landed(r.stuck)) {
        r.done.push(r.stuck);
        r.stuck = null;
        if (r.done.length + r.kept === list.length) r.failed = '';
      }
    }
    return r;
  }

  /** 입고가 칸(box)에 붙인 시트의 글: 넣은 뒤 몇 대에 넣었는지와 [되돌리기]를 작업 줄에 남겨요. u는 그 칸의 폰이에요. */
  async function pasteCosts(text, u, box) {
    if (putting) {
      toast('앞에 붙인 입고가를 넣는 중이에요. 잠깐 뒤에 다시 붙여 주세요');
      return;
    }
    const sent = { el: box, text: box.value };
    putting = true; // 넣는 사이에 [확인]하면 아직 빈 칸이 출고가로 채워질 수 있어서 막아요.
    redrawBar();
    const { note, reread } = await putSheet(text, u, sent);
    putting = false;
    if (note) costNote = note;
    redrawBar();
    if (note && root.isConnected === false) toast(note.text); // 그사이 다른 화면으로 갔으면 작업 줄이 안 보여요.
    else if (note && !reread) await reload(sent);
  }

  /**
   * 붙인 시트를 넣어요: 옆 사람이 그사이 넣은 입고가를 말없이 덮지 않게, 묶음을 다시 읽어 지금 값으로 맞추고 물어요 → {note: costNote가 될 것,
   * 아무것도 안 넣었으면 null, reread}.
   */
  async function putSheet(text, u, sent) {
    // 하나도 안 바꿨으면 앞 시트의 [되돌리기]를 그대로 둬요: 같은 시트를 또 붙였다고 없어지면 틀린 입고가를 한 대씩 지워야 해요.
    const last = costNote || { put: [], on: [] };
    const noteOf = (text, bad, put, on) => ({
      text, bad, on, state: view.state, ...(put.length ? { put, at: u.unit_id } : { put: last.put.filter(landed), at: last.at }),
    });
    const not = why => ({ note: noteOf(`입고가를 넣지 못했어요: ${why}`, true, [], last.on), reread: true });
    try {
      draw(await readAgain(), sent);
    } catch (e) {
      return not(e.message);
    }
    if (root.isConnected === false) return not('다른 화면으로 갔어요');
    const read = readCosts(text, view.units, view.units.findIndex(x => x.unit_id === u.unit_id));
    if (!read) return not('그사이 이 폰이 빠졌어요. 다른 칸에 다시 붙여 주세요');
    if (read.stop) {
      showNotPut(read, read.shape && view.state === 'pending' && readStock(text).rows.some(r => r.name));
      return { note: null };
    }
    for (const ask of [leftAsk(read), ...costAsks(read.puts)]) {
      if (ask && !(await askYes(ask))) {
        toast('입고가를 넣지 않았어요');
        return { note: null };
      }
    }
    const before = last.on.filter(landed); // 멈춘 것에 이어서 붙였으면 [되돌리기]는 앞에 넣은 것까지예요.
    const list = read.puts.filter(p => p.u.cost !== p.cost).map(p => ({ ...p, was: p.u.cost, state: p.u.state }));
    const { done, kept, failed, stuck, reread } = await putCosts(list, sent);
    const n = done.length;
    const same = (a, b) => a.u.unit_id === b.u.unit_id;
    const put = [
      ...before.filter(p => !done.some(d => same(d, p))),
      ...done.map(d => ({ ...d, u: (before.find(p => same(d, p)) || d).u })),
    ];
    const puts = [...read.puts, ...before.filter(p => !read.puts.some(x => same(x, p)))];
    let said = costPutText(put.length, { ...read, puts, kept });
    if (failed) {
      said = n ? `${list.length}대 가운데 ${n}대(${done[n - 1].u.number}까지)에 넣고 멈췄어요: ${failed}. 다시 붙여 넣으면 이어서 넣어요`
        : `입고가를 넣지 못했어요: ${failed}`;
    }
    return { note: noteOf(said, Boolean(failed), put, failed ? [...put, ...(stuck ? [stuck] : [])] : []), reread };
  }

  /** 표보다 위에 있는 모델별 입고가 칸(box)에 붙인 글: 시트면 폰 표의 칸에 붙인 것처럼 번호마다 나눠 넣어요. 값 하나는 브라우저가 이 칸에 넣어요. */
  function pasteOnModel(ev, box) {
    const text = ev.clipboardData?.getData('text/plain') ?? '';
    const at = view.units.findIndex(unitEditable);
    if (!readCosts(text, view.units, at)) return;
    ev.preventDefault();
    const said = text.replace(/\s/g, ' ').toUpperCase();
    // 시트는 번호 앞의 0을 지워요.
    if (view.units.some(u => said.includes(u.number.replace(/^0+/, '')))) pasteCosts(text, view.units[at], box);
    else toast('번호가 없어서 어느 폰의 입고가인지 알 수 없어요. 금액만 있으면 아래 표의 첫 폰 입고가 칸에 붙여 주세요');
  }

  /** 방금 붙여 넣은 입고가를 넣기 전으로 돌려요. 그 뒤에 누가 고치거나 확인한 폰은 두어요. */
  async function takeBackCosts() {
    const note = costNote;
    if (!note) return; // [확인]한 뒤 다시 읽기가 끊겨서 단추만 남아 있어요.
    putting = true;
    redrawBar();
    const { done, kept, failed, reread } = await putCosts(note.put.map(p => ({ ...p, was: p.cost, cost: p.u.cost })));
    const n = done.length;
    putting = false;
    costNote = failed ? { ...note, put: note.put.slice(n + kept) } : null;
    redrawBar();
    toast(failed ? `${note.put.length}대 가운데 ${n}대를 되돌리고 멈췄어요: ${failed}`
      : [n ? `${n}대의 입고가를 되돌렸어요` : '되돌릴 입고가가 없어요', keptText(kept)].filter(Boolean).join(' · '));
    if (!reread) await reload();
    if (focusBox()) return;
    // 누른 단추가 없어졌어요. 다 되돌렸으면 다시 붙이기 쉽게 붙였던 칸으로, 멈췄으면 다시 누를 [되돌리기]로 가요.
    const again = barEl.querySelector('.cost-note button');
    const box = root.querySelector(`#u${note.at}-cost`);
    if (again) landOn(again);
    else if (box) {
      box.focus();
      box.select();
    } else landNext();
  }

  // 폰마다 {last: 마지막으로 보낸 것의 답(앞의 답이 와야 다음 것이 가요), waits: 아직 답이 안 온 것들, mine: 이 화면이 넣은 입고가들(sendCost)}.
  const lanes = new Map();
  const laneOf = id => lanes.get(id) ?? lanes.set(id, { last: Promise.resolve(), waits: [], mine: [] }).get(id);
  /** 이 폰의 그 칸에 마지막으로 보낸 값, 답을 기다리는 것이 없으면 화면이 아는 값. 저장하는 사이 처음 값으로 되돌린 것도 보내려고 이것과 견줘요. */
  const lastOf = (u, key) => {
    const { waits = [] } = lanes.get(u.unit_id) || {};
    return (waits.filter(body => key in body).pop() || view.units.find(x => x.unit_id === u.unit_id) || u)[key];
  };

  /** 폰 한 대 고치기: 답으로 그 줄만 고치고, 실패하면 글을 띄우고 묶음을 다시 그려요. 입고가면 seen(치기 전에 그 칸에 보이던 값)도 줘요. */
  function patchUnit(u, body, from, seen) {
    const lane = laneOf(u.unit_id);
    lane.waits.push(body);
    const sent = sentBox(from);
    const answer = lane.last.then(() => ('cost' in body ? sendCost(u, body.cost, seen, lane, sent) : api('PATCH', `/units/${u.unit_id}`, body)));
    const done = () => lane.waits.splice(lane.waits.indexOf(body), 1);
    lane.last = answer.then(done, done);
    track(unitSaved(u, answer, from, sent));
  }

  /** 지금 물음 창을 띄워도 되는지: 치는 도중이면 커서를 뺏긴 칸의 치다 만 글이 저장되고, 창 위에 또 띄우면 앞의 창을 누르던 것이 대답이 돼요. */
  const mayAsk = () => !(typed.has(typing) && typing === document.activeElement)
    && ![...document.body.querySelectorAll('dialog')].some(dlg => dlg.open);

  /**
   * 입고가 하나를 보내요 → 고친 폰, 표를 다시 그려야 하면 null. 화면에 보이던 값과 상태(was)를 같이 보내서, 그사이 옆 사람이 넣은 입고가를
   * 말없이 덮지 않아요(셋째 점검 PASTEOFFICE-9): 서버의 값이 다르면 다시 읽고, 사람이 못 본 값이면 그 값을 보여 주고 물어요. 본 값(seen)이나
   * 이 화면이 앞서 보낸 값(mine)이면 묻지 않아요. was는 줄을 설 때가 아니라 떠날 때의 값이에요: 같은 칸을 이어서 두 번 고쳐도 부딪치지 않아요.
   */
  async function sendCost(u, cost, seen, lane, sent) {
    lane.mine.push(cost);
    const known = n => n === seen || lane.mine.includes(n);
    const now = () => view.units.find(x => x.unit_id === u.unit_id) || u;
    const won = n => (n === null ? '빈칸' : fmtWon(n));
    let was = now();
    if (!known(was.cost)) was = { ...was, cost: seen }; // 치는 사이 표를 다시 그려서 화면만 아는 값이에요.
    for (let tries = 0; ; tries += 1) {
      try {
        const r = await api('PATCH', `/units/${u.unit_id}`, { cost, was: { cost: was.cost, state: was.state } });
        lane.mine = [cost]; // 앞에 보낸 값이 또 보이면 옆 사람이 되돌려 놓은 거예요.
        return tries ? null : r;
      } catch (e) {
        if (e.code !== 'changed') {
          lane.mine.push(was.cost); // 저장되지 않았으면 아는 값이 그대로 있어요. 같은 칸을 이어서 고쳐도 그 값을 묻지 않아요.
          throw e;
        }
        const lost = { ...e, message: `${u.number}의 입고가를 넣지 못했어요: ${e.message}` };
        if (tries === 3) throw lost;
        draw(await readAgain(), sent);
        for (was = now(); !known(was.cost); was = now()) {
          if (root.isConnected === false) throw lost; // 다른 화면으로 갔으면 묻지 않고 두어요.
          if (lastOf(u, 'cost') !== cost) return was; // 그사이 또 고쳤어요. 그 값을 보낼 때 물어요.
          if (!mayAsk()) {
            await new Promise(done => setTimeout(done, 300));
            continue;
          }
          const at = focusBox();
          const caret = [at?.selectionStart, at?.selectionEnd];
          const yes = await askSlow(`${u.number}의 입고가가 그사이 ${won(was.cost)}으로 바뀌었어요. ${won(cost)}으로 바꿀까요?`);
          // 마우스로 대답하면 브라우저가 초점만 돌려줘서, 글 넣을 자리도 돌려놔야 이어서 친 글이 들어가요.
          const box = onScreen(at);
          box?.focus();
          box?.setSelectionRange(...caret);
          if (!yes) {
            failedSaves += 1; // 대답을 기다리던 [확인]도 멈춰요.
            return null;
          }
          seen = was.cost;
        }
      }
    }
  }

  async function unitSaved(u, answer, from, sent) {
    let r;
    try {
      r = await answer;
      saves += 1;
    } catch (e) {
      failedSaves += 1;
      toast(e.message);
      if (from) unsaved.add(from);
      await reload(sent);
      return;
    }
    if (r && r.unit_id === u.unit_id && putUnit(r)) await refreshAside();
    else await reload();
  }

  /**
   * 이름을 붙인 뒤: 묶음을 다시 읽어요. 새로 만들며 넣은 출고가는 붙은 모델에 출고가가 없을 때만 넣고(모델명마다 하나),
   * 이미 다른 값이면 모델 표에서 고치라고 알려요. 할 말은 모아서 끝에 한 알림으로 띄워요: 4초 안에 알림이
   * 여럿 뜨면 다 읽기 어려워요(설치 전 점검 SRVSLIP-X2).
   */
  async function named(u, price) {
    const before = view;
    const had = new Map(before.units.map(x => [x.unit_id, x.model?.model_id]));
    await reload();
    ctx.refreshTitle();
    // 다시 읽지 못했으면(까닭은 reload가 알렸어요) 화면에는 바꾸기 전 모델이 남아 있어요. 새 모델 출고가를 그 모델에 넣지 않게 멈춰요.
    if (view === before) {
      if (price !== null && price !== undefined) failedSaves += 1; // 보내지도 못한 출고가라 [확인]도 멈춰요
      return;
    }
    const now = () => view.units.find(x => x.unit_id === u.unit_id) || null;
    const m = (now() || {}).model;
    const says = [];
    if (price !== null && price !== undefined && m) {
      if (m.release_price === null || m.release_price === undefined) {
        try {
          await api('PATCH', `/model-names/${m.model_name_id}`, { release_price: price });
          says.push(`출고가 ${fmtWon(price)}을 넣었어요`);
        } catch (e) {
          failedSaves += 1;
          says.push(`출고가 ${fmtWon(price)}을 못 넣었어요: ${e.message}`);
        }
        await reload();
      } else if (m.release_price !== price) {
        says.push(`이 모델은 출고가가 이미 ${fmtWon(m.release_price)}이에요. 모델 표에서 고쳐 주세요`);
      }
    }
    // 이름을 바꿔도 저절로 들어간 입고가는 그대로예요. 새 모델 출고가와 다르면 알려요(점검). 같은 글 · 바코드의 폰은 한 번에 바뀌어서, 누른 폰만이
    // 아니라 이번에 모델이 바뀐 폰을 다 봐요.
    const stale = view.units.filter(x => x.model?.model_id !== had.get(x.unit_id)).map(staleAutoCost).filter(Boolean);
    if (stale.length > 1) says.push(`${stale.length}대의 입고가는 바꾸기 전 모델 출고가로 저절로 들어간 값이에요. 맞는지 봐 주세요`);
    else says.push(...stale);
    if (says.length) toast(says.join(' · '));
    landNext();
  }

  /** Enter로 이어 갈 단추로 가요: 이름 붙일 글이 남았으면 그 창을 여는 단추, 다 붙였으면 [확인]. 막혀 있거나 그사이 치고 있는 칸이 있으면 두어요. */
  function landNext() {
    const next = barEl.querySelector('.name-next') || barEl.querySelector('button.primary');
    if (!next.disabled && !focusBox()) landOn(next);
  }

  /** 관리자 되돌리기: 까닭을 묻고 보내요. 번호가 다른 곳에 살아 있으면(409 number_alive) 단추 아래에 보여 줘요. */
  async function undo(p, area) {
    const reason = await askText('되돌리는 까닭');
    if (reason === null) return;
    clear(area);
    try {
      const r = await api('POST', p, { reason });
      if (p.endsWith('/undo-confirm')) toast(undoConfirmText(r));
      if (r && Array.isArray(r.units) && r.batch_id === view.batch_id) draw(r);
      else await reload();
      ctx.refreshTitle();
    } catch (e) {
      if (e.code === 'number_alive') {
        area.append(
          h('p', { class: 'error' }, e.message),
          h('ul', { class: 'blocked' }, (e.units || []).map(u => h('li', {}, `${u.number}: ${u.message}`))));
      } else {
        toast(e.message);
        await reload();
      }
    }
  }

  function drawHead(v) {
    const editable = v.state !== 'rejected';
    // 거래처: 쓰는 거래처 + 지금 거래처, 없으면 맨 위에 '거래처를 골라 주세요'.
    const opts = suppliers.filter(s => s.active || (v.supplier && s.supplier_id === v.supplier.supplier_id))
      .map(s => [String(s.supplier_id), s.name]);
    if (v.supplier && !opts.some(([value]) => value === String(v.supplier.supplier_id))) {
      opts.push([String(v.supplier.supplier_id), v.supplier.name]);
    }
    if (!v.supplier) opts.unshift(['', '거래처를 골라 주세요']);
    const supplierSel = selectBox('b-supplier', opts, v.supplier ? String(v.supplier.supplier_id) : '', async (value, sel) => {
      if (!value) return;
      // '입고가 나중에' 거래처로 바꾸면 서버가 저절로 들어간 입고가를 모두 지워요. 그때만 몇 대인지 말하고 먼저 물어요(점검 NEWEYE-5).
      const wait = (suppliers.find(s => s.supplier_id === Number(value)) || {}).cost_rule === 'cost_wait';
      const gone = wait ? view.units.filter(u => u.cost_auto && u.cost !== null).length : 0;
      if (gone && !(await askYes(`저절로 들어간 입고가 ${gone}대가 지워져요. 거래처를 바꿀까요?`))) {
        sel.value = v.supplier ? String(v.supplier.supplier_id) : '';
        return;
      }
      patchBatch({ supplier_id: Number(value) });
    }, !editable);

    const receive = (lists.receive_methods || []).map(m => [m, receiveMethodText(m)]);
    if (!receive.some(([m]) => m === v.receive_method)) receive.push([v.receive_method, receiveMethodText(v.receive_method)]);
    const receiveSel = selectBox('b-receive', receive, v.receive_method,
      value => patchBatch({ receive_method: value }), !editable);

    const tracking = h('input', {
      id: 'b-tracking', type: 'text', maxlength: 40, autocomplete: 'off', value: v.tracking_no ?? '', disabled: !editable,
    });
    tracking.addEventListener('change', () => patchBatch({ tracking_no: tracking.value.trim() || null }, tracking));

    const pay = (lists.payment_methods || []).map(m => [m, m]);
    if (v.payment_own && v.payment !== null && !pay.some(([m]) => m === v.payment)) pay.push([v.payment, v.payment]);
    pay.unshift(['', v.payment_own || v.payment === null ? '거래처 기본으로' : `거래처 기본으로 (${v.payment})`]);
    const paySel = selectBox('b-payment', pay, v.payment_own ? v.payment : '',
      value => patchBatch({ payment: value || null }), !editable);

    const note = h('input', {
      id: 'b-note', type: 'text', maxlength: 200, autocomplete: 'off', value: v.note ?? '', disabled: !editable,
    });
    note.addEventListener('change', () => patchBatch({ note: note.value.trim() || null }, note));

    let place;
    if (v.state === 'pending') {
      const places = (lists.places || []).map(p => [String(p.place_id), p.name]);
      if (!places.some(([value]) => value === String(v.place.place_id))) {
        places.push([String(v.place.place_id), v.place.name]);
      }
      place = selectBox('b-place', places, String(v.place.place_id), async (value, sel) => {
        const reason = await askText('위치를 바꾸는 까닭', { choices: REASONS.place });
        if (reason === null) {
          sel.value = String(v.place.place_id);
          return;
        }
        patchBatch({ place_id: Number(value), reason });
      });
    } else {
      place = h('span', { id: 'b-place' }, v.place.name);
    }

    return h('div', { class: 'batch-head' },
      h('h2', {}, `묶음 · ${BATCH_STATE_TEXT[v.state] || v.state}`),
      h('p', { class: 'batch-meta' },
        `${v.registered_by} · ${fmtKst(v.registered_at)} 등록 · 입고일 ${v.in_date} · ${countText(v)}`),
      marksLine(v),
      v.supplier === null && v.supplier_name ? h('p', { class: 'muted' }, `매장이 적은 거래처: ${v.supplier_name} (목록에 없음)`) : null,
      h('div', { class: 'fields' },
        h('div', {}, h('label', { for: 'b-supplier' }, '거래처'), supplierSel),
        h('div', {}, h('label', { for: 'b-receive' }, '받은 방식'), receiveSel),
        h('div', {}, h('label', { for: 'b-tracking' }, '송장'), tracking),
        h('div', {}, h('label', { for: 'b-payment' }, '결제'), paySel),
        h('div', {}, h('label', { for: 'b-place' }, '위치'), place),
        h('div', { class: 'wide' }, h('label', { for: 'b-note' }, '묶음 비고'), note)),
      v.place_reason ? h('p', { class: 'muted' }, `위치를 고른 까닭: ${v.place_reason}`) : null,
    );
  }

  /** 입고가 칸에 친 값 n(친 글은 said)을 넣기 전에 물을 글, 아니면 ''. 시트 · 모델별 입고가와 같은 말이고, 이미 적힌 값을 고치는 것은 안 물어요. */
  function oddText(u, n, said) {
    if (n === null) return '';
    if (/^\d{7}$/.test(said) && n % 10) return costAsks([{ u: { ...u, cost: null }, cost: n, said }])[0]; // 번호 칸을 복사한 것
    return costAskText(1, n, (u.model || {}).release_price);
  }

  let goingTo = null; // Enter·↓·↑로 가는 입고가 칸. 떠나는 칸을 고쳤으면 가는 도중에 change가 나요.
  /**
   * 잘못 친 것 같은 입고가(95만을 95로)는 넣기 전에 물어요(셋째 점검 PASTEOFFICE-3). 창이 커서를 가져가서, '예'면 가려던 칸으로 보내 주고
   * (이 칸에 남으면 다음 폰의 입고가를 여기에 적어요) '아니요'면 앞의 값으로 되돌린 이 칸에 둬요. need는 이 칸의 '채울 칸' 표시, seen은 치기 전에
   * 보이던 값이에요.
   */
  async function askCost(u, n, question, cost, need, seen) {
    const next = goingTo;
    unsaved.delete(cost); // 창이 커서를 가져갈 때 같은 칸을 또 묻지 않게.
    const yes = await askSlow(question);
    const box = onScreen(cost);
    if (yes) {
      if (box) box.value = String(n);
      patchUnit(u, { cost: n }, box ?? cost, seen);
    } else {
      failedSaves += 1; // 대답을 기다리던 [확인]도 멈춰요.
      if (box === cost) {
        const was = lastOf(u, 'cost');
        cost.value = was === null ? '' : String(was);
        typed.delete(cost);
        need();
      }
    }
    const to = yes ? onScreen(next) : box;
    to?.focus();
    to?.select();
  }

  /** 입고가 칸 키보드: Enter·↓는 다음 줄, ↑는 윗줄 칸으로 가요(끝에서는 그대로). */
  function moveCost(ev) {
    const step = ev.key === 'Enter' || ev.key === 'ArrowDown' ? 1 : ev.key === 'ArrowUp' ? -1 : 0;
    if (!step || ev.isComposing) return;
    const all = [...root.querySelectorAll('table.units input.money')];
    const next = all[all.indexOf(ev.currentTarget) + step];
    if (!next) return;
    ev.preventDefault();
    goingTo = next;
    next.focus();
    goingTo = null;
    next.select();
  }

  function unitRow(u) {
    const live = u.state === 'pending' || u.state === 'stock';
    // 입고가·통신사·비고는 반려 말고 어느 상태든 고치고(이동중·고객분출·판매도), 이름은 확인 전·재고와 확인 전에
    // 팔린 폰에 붙여요(그 폰도 [확인]이 이름을 봐요). 불량 표시와 [빼기]는 그대로 살아 있는 폰만이에요(점검 STOCK-1·4).
    const editable = unitEditable(u);
    const nameable = unitNameable(u);
    const idp = `u${u.unit_id}`;
    // 이 줄의 가장 새 값(커서가 있어 남겨 둔 칸도 바뀐 값과 견줘요).
    const cur = () => view.units.find(x => x.unit_id === u.unit_id) || u;
    const numberCell = h('td', {},
      h('div', { class: 'number' }, u.number),
      h('div', { class: 'muted' }, BRAND_TEXT[u.brand] || u.brand),
      u.state !== 'pending' ? h('div', { class: 'state' }, unitStateText(u, placeName(u.place_id))) : null,
      u.removed_reason ? h('div', { class: 'muted' }, `까닭: ${u.removed_reason}`) : null);

    const modelCell = h('td', {},
      h('div', {}, modelText(u.model)),
      modelNotes(u, (view.text_differs || []).includes(u.unit_id), (view.key_differs || []).includes(u.unit_id))
        .map(({ text, kind }) => h('div', { class: `unit-said ${NOTE_CLASS[kind]}`, title: text }, text)),
      nameable ? h('button', {
        type: 'button',
        on: { click: () => openNaming(u, ({ price }) => track(named(u, price)), { rename: Boolean(u.model) }) },
      }, u.model ? '이름 바꾸기' : '이름 붙이기') : null);

    let carrierCell;
    if (editable) {
      const carriers = (lists.carriers || []).map(c => [c, c]);
      if (!carriers.some(([c]) => c === u.carrier)) carriers.unshift([u.carrier, carrierText(u.carrier)]);
      carrierCell = selectBox(`${idp}-carrier`, carriers, u.carrier, value => {
        if (value !== lastOf(u, 'carrier')) patchUnit(u, { carrier: value });
      });
    } else {
      carrierCell = carrierText(u.carrier);
    }

    let defectCell;
    if (live) {
      const box = h('input', { id: `${idp}-defect`, type: 'checkbox', checked: u.defect });
      box.addEventListener('change', () => patchUnit(u, { defect: box.checked }));
      defectCell = h('label', { for: `${idp}-defect`, class: 'inline' }, box, ' 불량');
    } else {
      defectCell = u.defect ? '불량' : '정상';
    }

    let costCell;
    if (editable) {
      const hint = costHint(u, ruleOf(view));
      const cost = h('input', {
        id: `${idp}-cost`, type: 'text', inputmode: 'numeric', autocomplete: 'off', class: 'money',
        value: u.cost === null ? '' : String(u.cost), placeholder: hint,
      });
      // 안내 없는 빈 칸은 '채울 칸' 표시예요(안내는 draw가 칸을 둔 채 바꾸기도 해서 칸에 있는 것을 봐요).
      const need = () => cost.classList.toggle('need', cost.value.trim() === '' && !cost.placeholder);
      need();
      let seen = u.cost; // 치기 전에 이 칸에 보이던 입고가. 다 적은 뒤 같은 칸을 이어서 고치면(맨 아랫줄의 Enter) 그때 보이는 값이에요.
      cost.addEventListener('beforeinput', () => { if (!typed.has(cost) || typing !== cost) seen = parseMoney(cost.value); });
      cost.addEventListener('input', need);
      cost.addEventListener('keydown', moveCost);
      cost.addEventListener('change', () => {
        const n = parseMoney(cost.value);
        const now = cur();
        if (Number.isNaN(n)) {
          toast('입고가는 숫자로 넣어 주세요');
          cost.value = now.cost === null ? '' : String(now.cost);
          return;
        }
        if (n === lastOf(u, 'cost')) return;
        const odd = oddText(now, n, cost.value.trim());
        if (odd) track(askCost(u, n, odd, cost, need, seen));
        else patchUnit(u, { cost: n }, cost, seen);
      });
      // 시트의 여러 줄은 폰마다 나눠 넣어요. 값 하나는 브라우저가 지금처럼 이 칸에 넣어요.
      cost.addEventListener('paste', ev => {
        const text = ev.clipboardData?.getData('text/plain') ?? '';
        if (!readCosts(text, view.units, view.units.findIndex(x => x.unit_id === u.unit_id))) return;
        ev.preventDefault();
        const was = cur().cost; // 치다 만 글이 남으면, 묻는 창이 커서를 가져갈 때 그 숫자가 저장돼요.
        cost.value = was === null ? '' : String(was);
        need();
        pasteCosts(text, u, cost);
      });
      costCell = [cost, u.cost_auto ? h('div', { class: 'muted' }, '저절로') : null];
    } else {
      // 반려된 폰만 여기로 와요. 글은 번호 찾기와 같게 해요.
      costCell = costText(u);
    }

    let noteCell;
    if (editable) {
      const note = h('input', {
        id: `${idp}-note`, type: 'text', maxlength: 200, autocomplete: 'off', value: u.note ?? '',
      });
      note.addEventListener('change', () => patchUnit(u, { note: note.value.trim() || null }, note));
      noteCell = note;
    } else {
      noteCell = u.note ?? '';
    }

    const read = readText(u);
    const manualCell = read === '손입력'
      ? [h('div', {}, read), u.original_number ? h('div', { class: 'muted' }, `처음 읽힘: ${u.original_number}`) : null]
      : h('div', { class: 'muted' }, read);

    const removeBtn = u.state === 'pending' ? h('button', {
      type: 'button',
      on: {
        click: async () => {
          const reason = await askText('빼는 까닭', { choices: REASONS.remove });
          if (reason === null) return;
          await change('POST', `/units/${u.unit_id}/remove`, { reason });
          ctx.refreshTitle();
        },
      },
    }, '빼기') : null;

    const undoArea = h('div', { class: 'undo-area' });
    const undoBtn = admin && u.state === 'rejected' ? h('button', {
      type: 'button', on: { click: () => undo(`/units/${u.unit_id}/undo-reject`, undoArea) },
    }, '빼기 취소') : null;

    return h('tr', { 'data-unit': u.unit_id },
      numberCell,
      h('td', { class: 'photos' }, photoCell(u.photos)),
      modelCell,
      h('td', {}, carrierCell, usualNote(u)),
      h('td', {}, defectCell),
      h('td', {}, costCell),
      h('td', {}, noteCell),
      h('td', {}, manualCell),
      h('td', {}, removeBtn, undoBtn, undoArea,
        // 한 대 버튼. 확인 대기·재고의 불량은 위 칸의 표시로 바꿔요. 반품 거래처의 처음 값은 이 묶음의 거래처예요.
        // 누른 뒤엔 묶음을 다시 그려요: 누른 버튼에 커서가 남아 putUnit이 이 칸을 건너뛰면 옛 버튼이 남고,
        // 판매됨·예전에 나감 같은 머리 표시도 바뀔 수 있어서요.
        unitActionBar(u, ctx, {
          skip: live ? ['defect'] : [],
          supplierId: view.supplier ? view.supplier.supplier_id : null,
          onDone: async () => {
            await reload();
            ctx.refreshTitle();
          },
        })));
  }

  /** 이름을 붙일 글이 남았으면 그 첫 창을 여는 단추(같은 글의 폰은 한 번에 붙어요), 없으면 null. */
  function nameNextButton(v) {
    const [ids] = v.to_name || [];
    const u = ids && v.units.find(x => x.unit_id === ids[0]);
    return u ? h('button', {
      type: 'button', class: 'name-next', on: { click: () => openNaming(u, ({ price }) => track(named(u, price))) },
    }, nameNextText(u, ids.length)) : null;
  }

  /** [다음 묶음] 단추(정한 묶음이 없으면 null). */
  function nextButton() {
    if (nextId === null) return null;
    const id = nextId;
    return h('button', {
      type: 'button', class: 'next-batch', on: { click: () => ctx.go(`#batch/${encodeURIComponent(id)}`) },
    }, '다음 묶음');
  }

  /** 확인 대기 목록을 읽어 [다음 묶음]을 정하고 작업 줄의 자리에 넣어요(그리기를 막지 않아요). */
  async function loadNext() {
    const gen = ++nextGen;
    let rows;
    try {
      rows = (await api('GET', '/batches?state=pending')).batches;
    } catch {
      return; // 다음에 그릴 때 다시 읽어요.
    }
    if (gen !== nextGen || !root.isConnected) return;
    nextId = nextPending(rows, view.batch_id, view.registered_at);
    const slot = barEl.querySelector('.next-slot');
    clear(slot);
    const btn = nextButton();
    if (btn) slot.append(btn);
    // 그사이 글 칸을 치고 있으면 커서를 빼앗지 않아요(빼앗으면 치다 만 글이 저장돼요).
    if (focusNext && btn && !focusBox()) landOn(btn);
    focusNext = false;
  }

  /** 늘 위에 붙는 작업 줄: [확인]·[반려]·[다음 묶음] · 요약(모델·통신사·입고가) · [확인]을 막는 것. */
  function drawBar(v) {
    const state = confirmState(v);
    const confirmBtn = h('button', {
      type: 'button', class: 'primary', disabled: !state.enabled || putting || confirming,
      on: {
        click: async () => {
          confirming = true;
          const failed = failedSaves;
          confirmBtn.disabled = true;
          if (saving.size) confirmBtn.textContent = SAVING_TEXT;
          while (saving.size) await Promise.all(saving);
          // 기다리는 사이 작업 줄을 다시 그렸을 수 있어서, 지금 화면에 있는 단추를 되살려요.
          const stop = () => {
            confirming = false;
            const btn = barEl.querySelector('button.primary');
            btn.disabled = !confirmState(view).enabled || putting;
            btn.textContent = '확인';
          };
          if (failedSaves !== failed) {
            toast('방금 고친 것이 저장되지 않아서 확인하지 않았어요. 고친 칸을 보고 다시 눌러 주세요');
            stop();
            return;
          }
          // 적고 [넣기]를 안 한 값은 [확인]이 쓰지 않아요. 모르고 확인하면 출고가가 들어가서 먼저 물어요(최종 점검 PCSTOCK-2).
          if (leftCosts().length && !(await askYes('모델별 입고가에 적은 값을 아직 안 넣었어요. 그대로 확인할까요?'))) {
            stop();
            return;
          }
          const asked = new Map(typedCosts);
          try {
            const r = await api('POST', `${path}/confirm`, {});
            agreed = asked;
            toast(confirmDoneText(r));
            focusNext = true;
            costNote = null;
          } catch (e) {
            toast(e.message);
          }
          confirming = false;
          await reload();
          ctx.refreshTitle();
        },
      },
    }, confirming && saving.size ? SAVING_TEXT : '확인');
    const hasPending = v.units.some(u => u.state === 'pending');
    const rejectBtn = hasPending ? h('button', {
      type: 'button',
      on: {
        click: async () => {
          const reason = await askText('반려하는 까닭', { choices: REASONS.reject });
          if (reason === null) return;
          await change('POST', `${path}/reject`, { reason });
          ctx.refreshTitle();
        },
      },
    }, '반려') : null;
    // 다 확인한 묶음: 요약은 이동중 · 판매 폰까지 들어온 폰 모두라 모델별 입고가 · [최근 확인]의 합계와 같고, 빨간 막힘 글 대신
    // 한 줄만 보여요(최종 점검 HANDOFFICE-11). 확인 전에 팔린 폰이 남아 있으면 아직 확인할 것이 있는 묶음이에요.
    const finished = v.state === 'confirmed' && (v.confirm_blockers || []).includes('not_pending');
    const counted = finished ? v.units.filter(u => u.state !== 'rejected').map(u => ({ ...u, state: 'stock' })) : v.units;
    const sum = summaryText(batchSummary(counted, ruleOf(v)));
    // 다시 확인했다는 폰클 줄은 폰 표 아래라 화면 밖이에요. 늘 보이는 이 줄에서도 알려요(최종 점검 SRVOFFICE-2).
    const again = finished && pkAgainText(v);
    return h('div', { class: 'batch-bar' },
      h('div', { class: 'row' }, confirmBtn, rejectBtn, nameNextButton(v), h('span', { class: 'next-slot' }, nextButton())),
      h('p', { class: 'bar-sum' },
        sum.models ? h('span', { class: 'bar-models' }, sum.models) : null,
        sum.carriers ? h('span', { class: 'bar-carriers' }, sum.carriers) : null,
        h('span', { class: 'bar-cost' }, sum.cost)),
      putting ? h('p', { class: 'muted bar-done' }, '입고가를 고치는 중이에요. 잠깐만 기다려 주세요') : null,
      costNote ? h('p', { class: `notice ${costNote.bad ? 'bad' : 'ok'} cost-note` }, costNote.text,
        costNote.put.length ? h('button', { type: 'button', disabled: putting, on: { click: takeBackCosts } }, '되돌리기') : null) : null,
      again ? h('p', { class: 'notice bar-done' }, '폰클에 넣은 뒤에 다시 확인한 묶음이에요. 아래 폰클 줄을 봐 주세요')
        : finished ? h('p', { class: 'muted bar-done' }, '이미 확인한 묶음이에요')
        : state.reasons.length ? h('ul', { class: 'blocked' }, state.reasons.map(r => h('li', {}, r))) : null);
  }

  /**
   * 모델별 입고가: 모델 붙은 반려 아닌 폰(판매·이동된 폰도)을 모델마다 한 줄로 보여 주고, 그 모델의 빈 칸에만 한 번에 넣어요.
   * [출고가로]·지난번 [같게]는 칸만 채워요. 반려 묶음이나 무리가 없으면 빈 상자(숨김)예요. 이름이 비어서 칸이 없는 값(followCosts)은 말로 남겨요.
   */
  function drawModelCosts(v) {
    const groups = v.state === 'rejected' ? [] : modelGroups(v.units);
    const held = leftCosts().filter(g => !g.model.model_name).map(g => typedCosts.get(g.model.model_id));
    if (!groups.length && !held.length) return h('section', { class: 'model-costs' });
    const area = h('div', { class: 'copy-area' });
    const rows = groups.map((g, i) => {
      const key = g.model.model_id;
      // 커서가 있던 칸은 다시 그려도 그 칸이 그대로 남아서(draw), 단추는 누를 때 화면에 있는 이 모델의 칸을 써요.
      const box = () => root.querySelector(`input[data-model="${key}"]`);
      const mc = h('input', {
        id: `mc-${i}`, type: 'text', inputmode: 'numeric', autocomplete: 'off', class: 'money', 'data-model': key,
        'aria-label': `${modelText(g.model)} 입고가`, value: typedCosts.get(key) ?? '',
        on: {
          input: () => typedCosts.set(key, mc.value),
          // [원가 대기]처럼 Enter가 [넣기]예요. 이 칸은 다시 그려도 남아서 지금 옆에 있는 단추를 눌러요(최종 점검 PCSTOCK-2).
          keydown: ev => {
            if (ev.key !== 'Enter' || ev.isComposing) return;
            ev.preventDefault();
            mc.parentNode.querySelector('.mc-apply').click();
          },
          paste: ev => pasteOnModel(ev, mc),
        },
      });
      const fill = n => {
        const input = box();
        input.value = String(n);
        typedCosts.set(key, input.value);
        input.focus();
      };
      const price = g.model.release_price;
      const last = lastCostOf(v.last_costs, g.model);
      const applyBtn = h('button', {
        type: 'button', class: 'mc-apply',
        on: {
          click: async () => {
            if (!g.empty.length) {
              toast('빈 입고가가 없어요');
              return;
            }
            const input = box();
            const cost = parseMoney(input.value);
            if (cost === null || Number.isNaN(cost)) {
              toast('입고가는 숫자로 넣어 주세요');
              input.focus();
              return;
            }
            applyBtn.disabled = true;
            // 0원 · 출고가와 너무 다른 값은 빈 칸 모두에 넣기 전에 물어요(점검 SRVREST-4, [원가 대기]와 같아요).
            const ask = costAskText(g.empty.length, cost, price);
            if (ask && !(await askYes(ask))) {
              applyBtn.disabled = false;
              input.focus();
              return;
            }
            const sent = { el: input, text: input.value };
            await track((async () => {
              try {
                for (const id of g.empty) laneOf(id).mine.push(cost);
                const r = await api('POST', '/cost-wait/apply', { unit_ids: g.empty, cost, model_id: key });
                if (typedCosts.get(key) === sent.text) typedCosts.delete(key); // 답을 기다리는 사이 새로 친 값은 둬요.
                toast(costDoneText(r, '바뀐 모델 줄에서 넣어 주세요'));
              } catch (e) {
                failedSaves += 1;
                toast(e.message);
              }
              await reload(sent);
            })());
            const next = root.querySelector(`#mc-${i + 1}`);
            // 그사이 다른 칸을 치고 있거나 이 모델에 안 넣은 값(다시 친 값 · 못 넣은 값)이 있으면 커서를 빼앗지 않아요.
            const at = focusBox();
            if (next && !typedCosts.has(key) && (!at || at === input)) next.focus();
          },
        },
      }, '넣기');
      const numbersBtn = h('button', {
        type: 'button',
        on: {
          // 그 모델의 판매·이동된 폰까지 지금 묶음에서 다시 골라요(점검 STOCK-2).
          click: () => copyOut(copyNumbers(modelUnits(view.units, g.model)), area, '번호',
            n => `번호 ${n}개를 복사했어요`),
        },
      }, '번호 복사');
      return h('div', { class: 'mc-row' },
        h('span', { class: 'mc-name' }, `${modelText(g.model)} · ${g.units.length}대 · 빈 ${g.empty.length}`),
        mc,
        price !== null && price !== undefined
          ? h('button', { type: 'button', on: { click: () => fill(price) } }, '출고가로') : null,
        last ? h('span', { class: 'mc-last' }, lastText(last)) : null,
        last ? h('button', { type: 'button', on: { click: () => fill(last.cost) } }, '같게') : null,
        applyBtn,
        numbersBtn);
    });
    const won = text => (parseMoney(text) >= 0 ? fmtWon(parseMoney(text)) : text);
    return h('section', { class: 'model-costs' }, h('h3', {}, '모델별 입고가'), rows,
      held.length ? h('p', { class: 'muted' },
        `이름이 없는 폰 ${held.length}대에 적어 둔 입고가는 이름을 붙이면 그 모델의 칸에 적어요: ${[...new Set(held.map(won))].join(' · ')}`) : null,
      area);
  }

  /**
   * 폰클 줄(확인한 묶음만): 안 넣었으면 [폰클에 넣었어요], 넣었으면 누가·언제와 [표시 지우기]. 옆에 늘 [대량입고 파일].
   * 시험 묶음은 폰클에 올리지 않아서 넣는 단추 없이 알림 줄만 둬요(목록·서버와 같게, 점검 MFLOWSTOCK-7). 예전에 찍힌
   * 넣음 표시가 있으면 그 옆에 [표시 지우기]만 둬요.
   */
  function drawPk(v) {
    if (v.state !== 'confirmed') return null;
    const text = pkText(v);
    const clearBtn = () => h('button', {
      type: 'button',
      on: {
        click: async () => {
          if (!(await askYes('폰클 넣음 표시를 지울까요?'))) return;
          await change('POST', `${path}/pk-done`, { done: false });
        },
      },
    }, '표시 지우기');
    if (!pkListPick([v]).ids.length) {
      const note = '시험 묶음은 폰클에 넣지 않아요';
      if (!text) return h('p', { class: 'muted pk-row' }, note);
      return h('div', { class: 'row pk-row' },
        h('span', { class: 'muted' }, note), h('span', { class: 'pk-done' }, text), clearBtn());
    }
    const fileBtn = h('button', { type: 'button', class: 'pk-file' }, '대량입고 파일');
    fileBtn.addEventListener('click', async () => {
      fileBtn.disabled = true;
      try {
        await downloadPkFile([id]);
      } catch (e) {
        toast(e.message);
      } finally {
        fileBtn.disabled = false;
      }
    });
    if (!text) {
      return h('div', { class: 'row pk-row' }, h('button', {
        type: 'button', on: { click: () => change('POST', `${path}/pk-done`, { done: true }) },
      }, '폰클에 넣었어요'), fileBtn);
    }
    const again = pkAgainText(v);
    return [h('div', { class: 'row pk-row' }, h('span', { class: 'pk-done' }, text), fileBtn, clearBtn()),
      again ? h('p', { class: 'notice pk-again' }, again) : null];
  }

  /** 표 아래 단추 줄: [번호 복사]·[표 복사]·[목록으로] · 통신사 한꺼번에 · 폰클 줄 · 관리자 되돌리기. 누를 때의 묶음(view)을 써요. */
  function drawActions(v) {
    const copyArea = h('div', { class: 'copy-area' });
    const copyBtn = h('button', {
      type: 'button',
      on: { click: () => copyOut(copyNumbers(view.units), copyArea, '번호', n => `번호 ${n}개를 복사했어요`) },
    }, '번호 복사');
    const tableBtn = h('button', {
      type: 'button',
      on: { click: () => copyOut(copyTable(view.units), copyArea, '표', n => `표 ${n}줄을 복사했어요`) },
    }, '표 복사');

    // 통신사 한꺼번에: 확인 전·재고 폰이나 확인 전에 팔린 폰이 있을 때(서버가 바꾸는 폰과 같아요).
    const fixable = v.units.some(unitNameable);
    let bulk = null;
    if (fixable && (lists.carriers || []).length) {
      const sel = selectBox('b-bulk-carrier', lists.carriers.map(c => [c, c]),
        bulkPick ?? bulkCarrier(supplierOf(v), lists.carriers, v.units), value => { bulkPick = value; });
      const only = h('input', {
        id: 'b-bulk-only', type: 'checkbox', checked: !bulkAll, on: { change: () => { bulkAll = !only.checked; } },
      });
      bulk = h('div', { class: 'bulk' },
        h('label', { for: 'b-bulk-carrier', class: 'inline' }, '통신사 한꺼번에'), sel,
        h('label', { for: 'b-bulk-only', class: 'inline' }, only, ' 모름만'),
        h('button', {
          type: 'button',
          on: {
            click: () => {
              const sent = { carrier: sel.value, only_unknown: only.checked };
              return change('POST', `${path}/carrier`, sent, r => {
                // 답을 기다리는 사이 새로 고른 것은 둬요.
                if (bulkPick === sent.carrier) bulkPick = null;
                if (bulkAll !== sent.only_unknown) bulkAll = false;
                toast(`${r.updated}대에 넣었어요`);
              });
            },
          },
        }, '통신사 넣기'));
    }

    let adminRow = null;
    if (admin) {
      const area = h('div', { class: 'undo-area' });
      const buttons = [];
      if (v.units.some(u => u.state === 'stock')) {
        buttons.push(h('button', {
          type: 'button', on: { click: () => undo(`${path}/undo-confirm`, area) },
        }, '확인 취소'));
      }
      if (v.state === 'rejected') {
        buttons.push(h('button', {
          type: 'button', on: { click: () => undo(`${path}/undo-reject`, area) },
        }, '반려 취소'));
      }
      if (buttons.length) adminRow = h('div', { class: 'admin-undo' }, h('div', { class: 'row' }, buttons), area);
    }

    const back = v.state === 'pending' ? '#pending' : `#${v.state}`;
    return h('div', { class: 'batch-actions' },
      h('div', { class: 'row' }, copyBtn, tableBtn,
        h('button', { type: 'button', on: { click: () => ctx.go(back) } }, '목록으로')),
      copyArea,
      bulk,
      drawPk(v),
      adminRow);
  }

  function drawEvents(v) {
    return v.events.length
      ? h('ul', { class: 'events' }, v.events.map(ev => h('li', {}, eventLine(ev))))
      : h('p', { class: 'empty' }, '기록이 없어요');
  }

  /** 화면의 box는 떼지 않고 그 둘레(윗마디들의 형제까지 모두)를 새로 그린 next의 것으로 바꿔요. same은 next 안의 같은 칸이에요. */
  function swapAround(box, same, next) {
    for (let a = box, b = same; a !== root && b !== next; a = a.parentNode, b = b.parentNode) {
      while (a.previousSibling) a.previousSibling.remove();
      while (a.nextSibling) a.nextSibling.remove();
      while (b.previousSibling) a.parentNode.prepend(b.previousSibling);
      while (b.nextSibling) a.parentNode.append(b.nextSibling);
    }
  }

  /**
   * 묶음을 모두 그려요. 글 칸에 커서가 있으면 그 칸은 화면에서 떼지 않고 둘레만 바꿔요: 떼면 브라우저가 치다 만 글을
   * '다 적었다'고 알려서 잘린 입고가가 저장되고, 나머지 글자는 사라졌어요(최종 점검 HANDOFFICE-1 · PCSTOCK-1).
   * sent는 이 답을 부른 칸과 그때의 글이에요(sentBox): 그 뒤로 더 치지 않았으면 그 칸도 서버 값으로 맞춰요.
   */
  function draw(v, sent) {
    if (costNote && costNote.state !== v.state) costNote = null; // 그사이 확인했으면 되돌릴 수 없어요.
    followCosts(v);
    view = v;
    asideGen += 1; // 늦게 온 표 밖 그리기는 버려요.
    const table = h('table', { class: 'units' },
      h('thead', {}, h('tr', {},
        ['번호', '라벨 사진', '모델', '통신사', '상태', '입고가', '비고', '손입력', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, v.units.map(unitRow)));
    // 넓은 표는 제 상자 안에서만 옆으로 넘겨요(390px 폰에서 페이지가 밀리지 않게).
    const next = h('div', {}, drawHead(v), drawBar(v), drawModelCosts(v), h('div', { class: 'scroll' }, table),
      drawActions(v), h('h2', {}, '기록'), drawEvents(v));
    // 모델별 입고가의 차례(mc-n)는 무리가 늘면 바뀌어서, 그 칸은 모델로 찾아요.
    const box = focusBox();
    const same = box && next.querySelector(box.dataset.model ? `input[data-model="${box.dataset.model}"]` : `#${box.id}`);
    if (same) {
      swapAround(box, same, next);
      box.id = same.id;
      box.placeholder = same.placeholder;
      if (!typed.has(box) || (sent && sent.el === box && sent.text === box.value)) {
        typed.delete(box);
        unsaved.delete(box);
        box.className = same.className;
        // 앞뒤 빈칸만 다르면(떼고 저장해요) 그대로 둬요: 골라 두면 이어 친 글이 저장된 앞 글을 지워요.
        if (box.value.trim() !== same.value.trim()) {
          box.value = same.value;
          box.select(); // 이어서 치면 이 값 뒤에 붙지 않고 새 값이 돼요.
        }
      }
    } else {
      unsaved.delete(box); // 치던 칸이 없어졌으면(다른 PC가 반려했어요) 떼면서 거절된 값을 또 보내지 않아요.
      clear(root);
      root.append(...next.children);
    }
    [, barEl, costsEl, , , , eventsEl] = root.children;
    loadNext();
  }

  draw(view);
  // 묶음을 열거나 [다음 묶음]으로 왔으면 커서가 아무 데도 없어요. 다른 칸(화면 위의 번호 찾기)을 치고 있으면 두어요.
  if ([null, document.body].includes(document.activeElement)) landNext();
}
