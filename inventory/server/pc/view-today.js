// [오늘] 첫 화면(화면 U1, 설계 5-2): 남은 일을 카드로 보여요. 카드를 누르면 그 화면으로 가요.
// 역할마다 부를 주소를 같이 부르고, 못 읽은 주소의 카드만 '읽지 못했어요'예요(다른 카드는 그대로).
import { api } from './api.js';
import { h } from './dom.js';
import { todayCards } from './logic.js';

// [오늘] 카드의 열쇠 → 주소. 관리자만 부르는 것은 ADMIN_ONLY에 있어요(서버 문지기가 관리자만 받아요).
const PATHS = {
  pending: '/batches?state=pending',
  cost: '/cost-wait',
  checks: '/checks',
  moves: '/moves?state=open',
  runs: '/sales/runs',
  devices: '/devices',
  status: '/status',
  aliases: '/place-aliases',
  stocktakes: '/stocktakes',
  places: '/places',
};
const ADMIN_ONLY = new Set(['devices', 'status', 'aliases', 'stocktakes', 'places']);

/** [오늘] 탭(VIEWS.today). */
export async function renderToday(root, ctx) {
  const admin = ctx.session.role === 'admin';
  const keys = Object.keys(PATHS).filter(k => admin || !ADMIN_ONLY.has(k));
  const answers = await Promise.allSettled(keys.map(k => api('GET', PATHS[k])));
  const input = {};
  keys.forEach((k, i) => {
    const a = answers[i];
    input[k] = a.status === 'fulfilled' && a.value ? a.value : null;
  });
  const { cards, allClear } = todayCards(input, ctx.session.role, Date.now());
  // root.append(null)은 'null' 글을 넣어서, 다 끝난 날의 줄은 있을 때만 붙여요.
  if (allClear) root.append(h('p', { class: 'notice ok' }, '오늘 남은 일이 없어요'));
  root.append(
    h('div', { class: 'today' }, cards.map(c => h('a', {
      href: c.go,
      class: `card today-card lv-${c.level}${c.failed ? ' failed' : ''}`,
      'data-card': c.id,
    },
    h('span', { class: 'today-title' }, c.title),
    h('span', { class: 'today-value' }, c.value),
    c.sub ? h('span', { class: 'today-sub' }, c.sub) : null))),
  );
}
