// 판매 ② [내 접수](직원)·[접수](개통실·관리자) 탭(설계 5-4·5-5). 목록·상세는 계획 C Task 4에서 채워요.
import { h } from './dom.js';

/** [내 접수]: 직원이 낸 접수와 장부 상태. */
export async function renderMySlips(root) {
  root.append(h('p', { class: 'muted' }, '준비 중이에요'));
}

/** [접수]: 개통실·관리자가 매장별 접수와 장부 상태를 봐요. */
export async function renderSlips(root) {
  root.append(h('p', { class: 'muted' }, '준비 중이에요'));
}
