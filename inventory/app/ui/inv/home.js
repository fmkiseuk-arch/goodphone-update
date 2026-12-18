// 첫 화면(화면 U4, 설계 5-6): 근무 줄 · 업데이트 알림 · 할 일 띠(받을 이동 n건 · 보내기 대기 n건, 고칠 것이 있으면 ⚠)
// · 하던 일(재고조사·처리·입고 초안, 줄마다 [이어 하기]) · [찍어서 처리] · 2열 타일 · 작은 줄(설정 · 최근 입고).
// 0단계 단추([그냥 찍기])는 [설정]의 '시험' 칸에 있어요. 글은 app-extra.js 규칙으로 만들어요.
import { homeDoing, homeTodo } from './app-extra.js';
import { $, fill, h } from './dom.js';

let app = null;

/** 보내기 대기 건수(보내는 중 + 고칠 것 있음). */
export function waitingCount(status) {
  const o = (status && status.outbox) || {};
  return (o.sending || 0) + (o.needs_fix || 0);
}

/** 하던 일 이어 하기: 조사는 그 초안, 처리는 남은 초안(새로 찍지 않아요), 입고는 남은 초안. */
function resume(key) {
  if (key === 'stocktake') app.stocktake();
  else if (key === 'act') app.actResume();
  else app.intake();
}

export function renderHome(status) {
  if (!status) return;
  $('home-work').textContent = status.work_line || '';
  $('home-update').hidden = !status.update_needed;
  const todo = homeTodo(status);
  $('btn-home-moves').textContent = todo.moves;
  $('btn-outbox').textContent = todo.outbox;
  // 받을 이동 타일의 숫자 표시: 0이거나 모르면 숨겨요(.badge:empty).
  $('home-moves-badge').textContent = status.incoming ? String(status.incoming) : '';
  // [내 접수]는 사람으로 로그인한 폰만(공용 폰은 사람이 없어 접수도 없어요).
  $('btn-myslips').hidden = !(status.me && status.me.person);
  const rows = homeDoing(status.doing);
  const box = $('home-doing');
  fill(
    box,
    h('span', { class: 'doing-k' }, '하던 일'),
    rows.map((r) => h('div', { class: 'doing-row', 'data-key': r.key }, h('span', { class: 'doing-t' }, r.text), h('button', { onclick: () => resume(r.key) }, '이어 하기'))),
  );
  box.hidden = rows.length === 0;
}

export function initHome(a) {
  app = a;
  $('btn-intake').addEventListener('click', () => app.intake());
  $('btn-act').addEventListener('click', () => app.act());
  $('btn-moves').addEventListener('click', () => app.moves());
  $('btn-home-moves').addEventListener('click', () => app.moves());
  $('btn-stocktake').addEventListener('click', () => app.stocktake());
  $('btn-stock').addEventListener('click', () => app.stock());
  $('btn-lookup').addEventListener('click', () => app.lookup());
  $('btn-myslips').addEventListener('click', () => app.mySlips());
  $('btn-recent').addEventListener('click', () => app.recent());
  $('btn-outbox').addEventListener('click', () => app.outbox());
  $('btn-stage0').addEventListener('click', () => app.toStage0());
  $('btn-settings').addEventListener('click', () => app.settings());
}
