// 1단계 화면이 Rust(inv_* 명령)와 스캐너 플러그인을 부르는 곳.
// 실패는 늘 {code, message, …} 모양으로 던져요(Rust의 Shown 모양 그대로, 플러그인 글은 message로 감싸요).

const tauri = window.__TAURI__;

/** 실패 값을 {code, message} 모양으로 맞춰요. */
export function shownOf(e) {
  if (e && typeof e === 'object' && typeof e.message === 'string') return { ...e, code: e.code || 'error', message: e.message };
  return { code: 'error', message: String(e) };
}

/** Rust 명령 하나. 실패면 {code, message}를 던져요. */
export async function call(name, args) {
  try {
    return await tauri.core.invoke(name, args || {});
  } catch (e) {
    throw shownOf(e);
  }
}

/** 스캐너 플러그인 명령(scan_live·scan_photo·pending_result·share 등). */
export function scanner(cmd, args) {
  return call(`plugin:boxscan|${cmd}`, args);
}

/** 보내기 펌프가 무엇이든 바꾸면(inv://changed) 새 상태로 불러요. */
export function onChanged(cb) {
  return tauri.event.listen('inv://changed', (e) => cb(e.payload));
}
