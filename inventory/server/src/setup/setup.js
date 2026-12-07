// 설치 화면(47181). 글은 모두 textContent로만 그려요. 바깥 주소는 부르지 않아요.

const $ = (id) => document.getElementById(id);

/** 같은 출처의 API를 불러요 → { status, data }. */
async function api(method, path, body) {
  const init = { method, credentials: "same-origin", headers: {} };
  if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch (_) {
    return { status: 0, data: null };
  }
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    data = null;
  }
  return { status: res.status, data };
}

/** 실패 답의 글(없으면 기본 글). */
function errorText(r, fallback) {
  const message = r.data && r.data.error && r.data.error.message;
  return typeof message === "string" && message !== "" ? message : fallback;
}

async function refresh() {
  const r = await api("GET", "/setup/api/state");
  const stateText = $("state-text");
  if (r.status !== 200 || !r.data) {
    stateText.textContent = errorText(r, "서버 상태를 읽지 못했어요. 잠시 뒤 다시 열어 주세요.");
    $("login-box").hidden = true;
    return;
  }
  const s = r.data;
  const version = typeof s.server_version === "string" ? s.server_version : "";
  stateText.textContent = s.setup_done
    ? `설치를 마쳤어요(서버 ${version}).`
    : `아직 설치 중이에요(서버 ${version}).`;
  $("login-box").hidden = !s.need_login;
}

async function login(event) {
  event.preventDefault();
  const pinInput = $("admin-pin");
  const button = $("login-button");
  const error = $("login-error");
  error.hidden = true;
  button.disabled = true;
  const r = await api("POST", "/setup/api/login", { admin_pin: pinInput.value });
  button.disabled = false;
  pinInput.value = "";
  if (r.status === 200) {
    await refresh();
    return;
  }
  error.textContent = errorText(r, "로그인하지 못했어요.");
  error.hidden = false;
}

$("login-form").addEventListener("submit", login);
refresh();
