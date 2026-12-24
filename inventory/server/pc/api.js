// PC API 부르기: '/pc/api' + path. 2xx면 JSON(파일 답은 apiFile), 아니면 {status, code, message, …error 칸}을 던져요.
import { shouldLogout } from './logic.js';

const NETWORK = { status: 0, code: 'network', message: '서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요' };

/** opts.keepScreen: 401이어도 로그인 화면으로 돌리지 않아요(로그인 화면 자신의 요청).
 *  opts.raw: body가 이미 JSON 글이에요(위치표 파일처럼 받은 글 그대로 보내요).
 *  opts.timeoutMs: 이만큼 기다려도 답이 다 오지 않으면 그만두고 '닿지 않음'이에요(로그아웃). */
export async function api(method, path, body, opts = {}) {
  const init = { method, credentials: 'same-origin', cache: 'no-store', headers: {} };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = opts.raw ? String(body) : JSON.stringify(body);
  }
  let timer = null;
  if (opts.timeoutMs) {
    const ctl = new AbortController();
    init.signal = ctl.signal;
    timer = setTimeout(() => ctl.abort(), opts.timeoutMs);
  }
  let res;
  let data = null;
  try {
    try {
      res = await fetch('/pc/api' + path, init);
    } catch {
      throw { ...NETWORK };
    }
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
  if (res.ok) {
    if (data === null) throw { ...NETWORK, status: res.status };
    return data;
  }
  throw failure(res.status, data, opts);
}

/** 2xx가 아닌 답의 오류 값. 401 `unauthorized`면 로그인 화면으로 돌려요(opts.keepScreen이 아니면). */
function failure(status, data, opts) {
  const error = data && typeof data.error === 'object' && data.error !== null ? data.error : {};
  const err = {
    code: 'unknown',
    message: `서버가 답하지 못했어요(${status}). 잠깐 뒤 다시 해 주세요`,
    ...error,
    status,
  };
  if (shouldLogout(status, err.code, opts)) {
    window.dispatchEvent(new Event('gp-logout'));
  }
  return err;
}

/** 파일 답(대량입고 파일): 2xx면 {blob, headers}, 아니면 api()와 같은 오류 값을 던져요. 몸은 JSON이에요. */
export async function apiFile(method, path, body) {
  const init = { method, credentials: 'same-origin', cache: 'no-store', headers: {} };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch('/pc/api' + path, init);
  } catch {
    throw { ...NETWORK };
  }
  if (res.ok) {
    try {
      return { blob: await res.blob(), headers: res.headers };
    } catch {
      throw { ...NETWORK, status: res.status };
    }
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  throw failure(res.status, data, {});
}
