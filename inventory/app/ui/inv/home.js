// 첫 화면: 근무 줄, 업데이트 알림, [입고] [찍어서 처리] [받을 이동 n건] [재고조사] [모델 찾기] [상담] [번호 찾기] [우리 매장 최근 입고], 보내기 대기 n건(고칠 것이 있으면 ⚠),
// [그냥 찍기(0단계 시험)], [설정].
import { $ } from './dom.js';

/** 보내기 대기 건수(보내는 중 + 고칠 것 있음). */
export function waitingCount(status) {
  const o = (status && status.outbox) || {};
  return (o.sending || 0) + (o.needs_fix || 0);
}

export function renderHome(status) {
  if (!status) return;
  $('home-work').textContent = status.work_line || '';
  $('home-update').hidden = !status.update_needed;
  const o = status.outbox || {};
  $('btn-outbox').textContent = `보내기 대기 ${waitingCount(status)}건${o.needs_fix ? ' ⚠' : ''}`;
  // 받을 이동 수: 60초 돌이·받을 이동 화면이 고쳐요. 0이거나 모르면 수를 빼요.
  $('btn-moves').textContent = status.incoming ? `받을 이동 ${status.incoming}건` : '받을 이동';
}

export function initHome(app) {
  $('btn-intake').addEventListener('click', () => app.intake());
  $('btn-act').addEventListener('click', () => app.act());
  $('btn-moves').addEventListener('click', () => app.moves());
  $('btn-stocktake').addEventListener('click', () => app.stocktake());
  $('btn-stock').addEventListener('click', () => app.stock());
  $('btn-lookup').addEventListener('click', () => app.lookup());
  $('btn-recent').addEventListener('click', () => app.recent());
  $('btn-outbox').addEventListener('click', () => app.outbox());
  $('btn-stage0').addEventListener('click', () => app.toStage0());
  $('btn-settings').addEventListener('click', () => app.settings());
}
