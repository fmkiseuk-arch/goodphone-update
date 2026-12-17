// 서버 상태(관리자): 맨 위에 가장 급한 것 한 줄(statusSummary), statusRows 표, [지금 업데이트].
import { api } from './api.js';
import { h, clear, askYes, toast } from './dom.js';
import { statusRows, statusSummary } from './logic.js';

/** 서버 상태 화면(VIEWS.status). */
export async function renderStatus(root, ctx) {
  const s = await api('GET', '/status');
  const redraw = async () => {
    clear(root);
    try {
      await renderStatus(root, ctx);
    } catch (e) {
      root.append(h('p', { class: 'error' }, e.message));
    }
  };
  const update = h('button', {
    type: 'button', class: 'primary', disabled: !s.can_update_now,
    on: {
      click: async () => {
        if (!(await askYes('지금 업데이트할까요? 서버가 잠깐 멈춰요'))) return;
        try {
          await api('POST', '/update-now', {});
          toast('업데이트를 시작했어요');
        } catch (e) {
          toast(e.message);
        }
        await redraw();
      },
    },
  }, '지금 업데이트');
  const sum = statusSummary(s);
  root.append(
    h('p', { class: `notice ${sum.level} status-sum` }, sum.text),
    h('table', { class: 'facts' }, h('tbody', {},
      statusRows(s).map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v))))),
    h('div', { class: 'row' }, update,
      h('button', { type: 'button', on: { click: redraw } }, '새로 고침')));
}
