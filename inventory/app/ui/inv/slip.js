// 판매 ② [상담] 아래 접수 칸(계획 D, 약속 6-2). 서버 부르기는 Rust 명령(inv_slip_*)으로만 해요: 접수는 보내기
// 대기열에 넣지 않고, 손님 값은 이 화면의 메모리에만 있어요.
import { call } from './api.js';

/** 접수 명령 다섯(실패는 {code, message, field·no·at·store}). */
export const slipApi = {
  post: (body) => call('inv_slip_post', { body }),
  mine: () => call('inv_slip_mine'),
  get: (no) => call('inv_slip_get', { no }),
  serial: (n) => call('inv_slip_serial', { n }),
  lists: () => call('inv_slip_lists'),
};
