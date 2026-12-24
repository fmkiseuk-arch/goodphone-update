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

/**
 * 찍다가 앱이 꺼진 일을 이어 받을 때(pending_result에 resume) 폰이 찍던 목록을 꺼내지 못했으면(7일 넘음·못 읽음) 화면에 알릴 글.
 * 꺼냈거나 남은 것이 없었으면 null이에요(2차 점검 SCAN-3). 찍기 결과만 봐요: unreadable은 사진에서 읽기 결과까지 센 수라서
 * 그쪽의 깨진 파일 때문에 "다시 찍어 주세요"가 뜨지 않게 live_unreadable을 봐요.
 */
export function lostScan(pending) {
  if (!pending || pending.live || !(pending.stale > 0 || pending.live_unreadable > 0)) return null;
  return '앞에서 찍던 목록을 불러오지 못했어요. 다시 찍어 주세요';
}

/** 보내기 펌프가 무엇이든 바꾸면(inv://changed) 새 상태로 불러요. */
export function onChanged(cb) {
  return tauri.event.listen('inv://changed', (e) => cb(e.payload));
}
