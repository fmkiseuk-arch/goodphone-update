// PC API 부르기: '/pc/api' + path. 2xx면 JSON, 아니면 {status, code, message, …error 칸}을 던져요.
import { shouldLogout } from './logic.js';

const NETWORK = { status: 0, code: 'network', message: '서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요' };

/** opts.keepScreen: 401이어도 로그인 화면으로 돌리지 않아요(로그인 화면 자신의 요청).
 *  opts.raw: body가 이미 JSON 글이에요(위치표 파일처럼 받은 글 그대로 보내요). */
export async function api(method, path, body, opts = {}) {
  const init = { method, credentials: 'same-origin', cache: 'no-store', headers: {} };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = opts.raw ? String(body) : JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch('/pc/api' + path, init);
  } catch {
    throw { ...NETWORK };
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (res.ok) {
    if (data === null) throw { ...NETWORK, status: res.status };
    return data;
  }
  const error = data && typeof data.error === 'object' && data.error !== null ? data.error : {};
  const err = {
    code: 'unknown',
    message: `서버가 답하지 못했어요(${res.status}). 잠깐 뒤 다시 해 주세요`,
    ...error,
    status: res.status,
  };
  if (shouldLogout(res.status, err.code, opts)) {
    window.dispatchEvent(new Event('gp-logout'));
  }
  throw err;
}
