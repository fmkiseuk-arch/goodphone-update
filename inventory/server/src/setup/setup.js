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

/** 글 칸 하나를 보이며 글을 넣어요(빈 글이면 숨겨요). */
function say(id, text, bad) {
  const el = $(id);
  el.textContent = text;
  el.hidden = text === "";
  el.classList.toggle("bad", Boolean(bad));
}

function show(id, on) {
  $(id).hidden = !on;
}

/** 한국 시각 글(`YYYY. M. D. HH:MM`). */
function kst(ms) {
  if (typeof ms !== "number") return "";
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(ms));
}

/** 한국 시각 `M월 D일 H시 m분`. */
function kstWords(ms) {
  if (typeof ms !== "number") return "";
  const parts = {};
  const format = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  });
  for (const p of format.formatToParts(new Date(ms))) parts[p.type] = p.value;
  return `${parts.month}월 ${parts.day}일 ${Number(parts.hour)}시 ${Number(parts.minute)}분`;
}

/** 버튼을 잠깐 막고 일을 해요. */
async function busyWhile(button, work) {
  button.disabled = true;
  try {
    await work();
  } finally {
    button.disabled = false;
  }
}

function workPin() {
  return $("work-pin").value;
}

let restoreTimer = null;
let moveTimer = null;

const DOOR_WORDS = {
  ok: "연결됐어요",
  bad_key: "연결 키가 달라요",
  not_active: "이 PC는 아직 재고 서버가 아니에요",
  old_deploy: "출퇴근 배포가 오래됐어요",
  access_setting: "출퇴근 접근 설정을 봐 주세요",
  quota: "출퇴근 사용량이 넘쳤어요",
  unreachable: "출퇴근에 닿지 않아요",
};

async function refresh() {
  const r = await api("GET", "/setup/api/state");
  if (r.status !== 200 || !r.data) {
    say("state-text", errorText(r, "서버 상태를 읽지 못했어요. 잠시 뒤 다시 열어 주세요."), true);
    return;
  }
  render(r.data);
}

function render(s) {
  const version = typeof s.server_version === "string" ? s.server_version : "";
  say("state-text", s.setup_done
    ? `설치를 마쳤어요(서버 ${version}).`
    : `아직 설치 중이에요(서버 ${version}).`);
  show("login-box", s.need_login);
  const inside = !s.need_login;
  const setupDone = Boolean(s.setup_done);
  const button = inside ? s.claim_button : null;

  if (inside && s.door) {
    const word = DOOR_WORDS[s.door.state] || String(s.door.state);
    say("door-text", s.door_set ? `출퇴근: ${word}` : "출퇴근: 아직 연결 정보가 없어요");
  } else {
    say("door-text", "");
  }
  if (inside && s.last_full) {
    const result = s.last_full.ok === true ? "성공" : s.last_full.ok === false ? "실패" : "하는 중";
    say("full-text", `마지막 전체 백업: ${kst(s.last_full.at)} ${result}`);
  } else {
    say("full-text", "");
  }

  show("connect-box", inside && !setupDone);
  show("claim-box", Boolean(button));
  if (button === "new") {
    $("claim-button").textContent = "새로 시작";
    $("claim-help").textContent = "아직 재고 자료가 없어요. 새 재고 서버로 시작해요.";
  } else if (button === "this_pc") {
    $("claim-button").textContent = "이 PC를 재고 서버로";
    $("claim-help").textContent = "이 PC의 재고 자료로 다시 재고 서버가 돼요.";
  }
  const restoreOn = Boolean(button) || (inside && setupDone);
  show("restore-box", restoreOn);
  show("pin-box", restoreOn);
  show("public-box", inside && !setupDone);
  show("checks-box", inside && !setupDone);
  show("finish-box", inside && !setupDone);
  show("ops-box", inside && setupDone);

  if (inside && typeof s.public_url === "string" && $("public-input").value === "") {
    $("public-input").value = s.public_url;
  }
  if (inside && !setupDone) loadChecks();
  if (inside && setupDone && $("status-rows").childElementCount === 0) loadStatus();
  if (s.restore) renderRestore(s.restore);
  renderMoving(inside && setupDone ? s : null);
}

/** 옮기는 중이면 [옮기기 취소]와 마지막 백업 한 줄을 보이고, 3초마다 상태를 다시 물어요. */
function renderMoving(s) {
  const since = s && typeof s.moving_since === "number" ? s.moving_since : null;
  show("move-button", s !== null && since === null);
  show("move-cancel-button", since !== null);
  if (since === null) {
    say("move-text", "");
    if (moveTimer !== null) {
      clearInterval(moveTimer);
      moveTimer = null;
    }
    return;
  }
  const full = s.last_full;
  if (!full || typeof full.at !== "number" || full.at < since || full.ok === null) {
    say("move-text", "마지막 백업을 만드는 중이에요");
  } else if (full.ok === true) {
    say("move-text", `마지막 백업: ${kstWords(full.at)} 됨. 이제 새 PC에서 되살려요`);
  } else {
    say("move-text", "마지막 백업이 안 됐어요. 인터넷을 확인하고 [옮기기 취소] 뒤 다시 눌러요", true);
  }
  if (moveTimer === null) moveTimer = setInterval(refresh, 3000);
}

async function startMoving() {
  const sure = window.confirm(
    "옮기는 중에는 입고·확인이 멈춰요. 새 PC에서 되살린 뒤 이 PC의 서버와 연결 프로그램을 지워요. 옮길까요?",
  );
  if (!sure) return;
  const r = await api("POST", "/setup/api/move", { on: true });
  if (r.status !== 200) {
    say("ops-result", errorText(r, "옮기기를 시작하지 못했어요."), true);
    return;
  }
  say("ops-result", "");
  await refresh();
}

async function stopMoving() {
  const r = await api("POST", "/setup/api/move", { on: false });
  if (r.status !== 200) {
    say("ops-result", errorText(r, "옮기기를 취소하지 못했어요."), true);
    return;
  }
  say("ops-result", "옮기기를 취소했어요. 입고·확인을 다시 받아요.");
  await refresh();
}

const CONNECT_WORDS = {
  ok: "연결됐어요. 이 PC가 재고 서버예요.",
  not_active: "연결 정보가 맞아요. 아직 이 PC는 재고 서버가 아니에요. ②로 가요.",
  bad_key: "연결 키가 달라요. 출퇴근 사장님 화면 [설정] → [연결 정보 보기]로 한 줄을 다시 받아 붙여 넣어요.",
};

async function connect() {
  const r = await api("POST", "/setup/api/connect", { line: $("line-input").value });
  if (r.status !== 200 || !r.data) {
    say("connect-result", errorText(r, "연결 정보 한 줄을 그대로 붙여 넣어 주세요."), true);
    return;
  }
  const result = r.data.result;
  if (result === "down") {
    say("connect-result", `출퇴근에 닿지 않아요(${r.data.door_state}).`, true);
  } else {
    say("connect-result", CONNECT_WORDS[result] || String(result), result === "bad_key");
  }
  if (result === "ok" || result === "not_active") $("line-input").value = "";
  await refresh();
}

async function claim() {
  const r = await api("POST", "/setup/api/claim", { admin_pin: workPin() });
  if (r.status !== 200) {
    say("claim-result", errorText(r, "재고 서버가 되지 못했어요."), true);
    return;
  }
  $("work-pin").value = "";
  say("claim-result", "이 PC가 재고 서버가 됐어요.");
  await refresh();
}

async function restoreList() {
  const r = await api("POST", "/setup/api/restore/list", { admin_pin: workPin() });
  if (r.status !== 200 || !r.data) {
    say("restore-result", errorText(r, "백업 목록을 받지 못했어요."), true);
    return;
  }
  const epochs = Array.isArray(r.data.epochs) ? r.data.epochs : [];
  const select = $("restore-epoch");
  select.replaceChildren();
  for (const group of epochs) {
    const option = document.createElement("option");
    option.value = String(group.epoch);
    const fulls = Array.isArray(group.fulls) ? group.fulls : [];
    const newest = fulls.length > 0 ? kst(fulls[0].created_at) : "전체 백업 없음";
    const current = group.epoch === r.data.current_epoch ? " (지금)" : "";
    option.textContent = `${String(group.epoch).slice(0, 8)}… ${newest}${current}`;
    option.selected = group.epoch === r.data.current_epoch;
    select.append(option);
  }
  const list = $("restore-fulls");
  list.replaceChildren();
  for (const group of epochs) {
    for (const full of Array.isArray(group.fulls) ? group.fulls : []) {
      const item = document.createElement("li");
      item.textContent = `${String(group.epoch).slice(0, 8)}… 전체 ${kst(full.created_at)}`;
      list.append(item);
    }
  }
  show("restore-pick", epochs.length > 0);
  say("restore-result", epochs.length > 0 ? "" : "드라이브에 백업이 없어요.", epochs.length === 0);
}

async function restoreStart() {
  const r = await api("POST", "/setup/api/restore/start", {
    admin_pin: workPin(),
    epoch: $("restore-epoch").value || null,
  });
  if (r.status !== 200) {
    say("restore-result", errorText(r, "되살리기를 시작하지 못했어요."), true);
    return;
  }
  $("work-pin").value = "";
  say("restore-result", "받는 중이에요…");
  watchRestore();
}

function renderRestore(p) {
  if (p.state === "running") {
    say("restore-result", `받는 중이에요(${p.done}/${p.total})`);
    watchRestore();
  } else if (p.state === "staged") {
    say("restore-result", "다시 켜는 중이에요");
    watchRestore();
  } else if (p.state === "failed") {
    say("restore-result", `되살리지 못했어요(${p.error || "알 수 없음"}).`, true);
  }
}

/** 되살리는 동안 3초마다 진행을, 다시 켜는 동안은 상태를 다시 물어요. */
function watchRestore() {
  if (restoreTimer !== null) return;
  restoreTimer = setInterval(async () => {
    const r = await api("GET", "/setup/api/restore/progress");
    if (r.status === 200 && r.data) {
      if (r.data.state !== "running" && r.data.state !== "staged") {
        clearInterval(restoreTimer);
        restoreTimer = null;
      }
      renderRestore(r.data);
      return;
    }
    // 다시 켜는 중에는 답이 없어요. 켜지면 처음부터 다시 그려요.
    say("restore-result", "다시 켜는 중이에요");
    const s = await api("GET", "/setup/api/state");
    if (s.status === 200 && s.data) {
      clearInterval(restoreTimer);
      restoreTimer = null;
      say("restore-result", "되살렸어요. 다시 켰어요.");
      render(s.data);
    }
  }, 3000);
}

async function savePublic() {
  const r = await api("POST", "/setup/api/public-url", { url: $("public-input").value.trim() });
  if (r.status !== 200) {
    say("public-result", errorText(r, "공개 주소 꼴이 맞지 않아요(inv로 시작하는 주소)."), true);
    return;
  }
  say("public-result", "저장했어요.");
  await refresh();
}

async function probe() {
  say("public-result", "밖에서 열어 보는 중이에요…");
  const r = await api("POST", "/setup/api/probe", {});
  if (r.status !== 200 || !r.data) {
    say("public-result", errorText(r, "확인하지 못했어요."), true);
    return;
  }
  const v = r.data;
  if (v.reachable && v.ours) {
    say("public-result", `밖에서 열려요(${v.ms}ms)`);
  } else if (v.reachable) {
    say("public-result", "다른 PC가 답해요", true);
  } else {
    const why = v.reason !== undefined ? v.reason : v.http;
    say("public-result", `밖에서 안 열려요(${why})`, true);
  }
}

async function loadChecks() {
  const r = await api("GET", "/setup/api/checks");
  if (r.status !== 200 || !r.data) return;
  const v = r.data;
  const list = $("checks-list");
  list.replaceChildren();
  const add = (text) => {
    const item = document.createElement("li");
    item.textContent = text;
    list.append(item);
  };
  const offices = Array.isArray(v.office_names) ? v.office_names : [];
  add(`개통실 이름: ${offices.length}개`);
  const unmapped = Array.isArray(v.unmapped) ? v.unmapped : [];
  add(unmapped.length === 0
    ? "짝 없는 매장 이름: 없어요"
    : `짝 없는 매장 이름: ${unmapped.join(", ")}`);
  add(`승인을 기다리는 PC 브라우저: ${Number(v.pending_browsers) || 0}개`);
  const link = $("checks-link");
  if (typeof v.pc_url === "string" && v.pc_url.startsWith("https:")) {
    link.href = v.pc_url;
    link.textContent = v.pc_url;
    show("checks-pc", true);
  } else {
    show("checks-pc", false);
  }
}

async function finish() {
  const r = await api("POST", "/setup/api/finish", {});
  if (r.status !== 200 || !r.data) {
    const field = r.data && r.data.error && r.data.error.field;
    const where = { door: "①", claim: "②", public_url: "③" }[field];
    say("finish-result", where ? `${where}을 먼저 마쳐 주세요.` : errorText(r, "끝내지 못했어요."), true);
    return;
  }
  say("finish-result", r.data.backup === "running"
    ? "설치를 마쳤어요. 첫 백업을 하는 중이에요."
    : "설치를 마쳤어요. 바쁜 때라 첫 백업은 조금 뒤에 해요.");
  await refresh();
  setTimeout(refresh, 5000);
}

const STATUS_LABELS = {
  mode: "모드",
  server_version: "서버 판",
  started_at: "켠 때",
  backup: "백업",
  update: "업데이트",
  disk_free_mb: "디스크 남음(MB)",
  db_size_mb: "DB 크기(MB)",
  photos_size_mb: "사진 크기(MB)",
  clock_offset_ms: "시계 차이(ms)",
  windows: "윈도우",
  cloudflared: "연결 프로그램",
  drive: "드라이브",
  door: "출퇴근",
  can_update_now: "지금 업데이트",
  restored: "되살림",
  restarts: "다시 켜짐",
  errors: "오류",
};

async function loadStatus() {
  const r = await api("GET", "/setup/api/status");
  if (r.status !== 200 || !r.data) {
    say("ops-result", errorText(r, "서버 상태를 읽지 못했어요."), true);
    return;
  }
  const rows = $("status-rows");
  rows.replaceChildren();
  for (const [key, value] of Object.entries(r.data)) {
    if (!(key in STATUS_LABELS)) continue;
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.textContent = STATUS_LABELS[key];
    const td = document.createElement("td");
    td.textContent = key === "started_at" ? kst(value) : JSON.stringify(value);
    tr.append(th, td);
    rows.append(tr);
  }
  $("update-button").disabled = r.data.can_update_now !== true;
}

async function updateNow() {
  const r = await api("POST", "/setup/api/update-now", {});
  say("ops-result", r.status === 200
    ? "업데이트를 시작했어요."
    : errorText(r, "지금은 업데이트할 수 없어요."), r.status !== 200);
}

async function bigPart() {
  say("ops-result", "4MB 조각을 올리고 받는 중이에요…");
  const r = await api("POST", "/setup/api/big-part-check", { admin_pin: workPin() });
  if (r.status !== 200 || !r.data) {
    say("ops-result", errorText(r, "시험하지 못했어요."), true);
    return;
  }
  $("work-pin").value = "";
  if (r.data.ok) {
    say("ops-result", `4MB 조각이 오가요(올림 ${r.data.up_ms}ms, 받음 ${r.data.down_ms}ms)`);
  } else {
    say("ops-result", `안 돼요(${r.data.code})`, true);
  }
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

const clicks = {
  "connect-button": connect,
  "claim-button": claim,
  "restore-list-button": restoreList,
  "restore-start-button": restoreStart,
  "public-button": savePublic,
  "probe-button": probe,
  "finish-button": finish,
  "status-button": loadStatus,
  "update-button": updateNow,
  "big-part-button": bigPart,
  "move-button": startMoving,
  "move-cancel-button": stopMoving,
};
for (const [id, work] of Object.entries(clicks)) {
  const button = $(id);
  button.addEventListener("click", () => busyWhile(button, work));
}
$("login-form").addEventListener("submit", login);
refresh();
