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
let fullTimer = null;
// 마지막으로 읽은 상태(`GET /setup/api/state`). [되살리기 시작]이 설치를 마친 서버인지 볼 때 써요.
let lastState = null;
// 마지막으로 받은 백업 목록(판 번호 묶음과 지금 판 번호). 어느 때의 백업으로 바뀌는지 말할 때 써요.
let restoreGroups = [];
let restoreCurrent = null;
// 이 화면이 되살리기가 도는 것(받는 중 · 다시 켜는 중)을 봤는지.
let restoreSeen = false;
// 되살리기를 처음 본 때의 '되살린 때'(상태의 `restored_at`). 다시 켜진 뒤 이 값이 달라졌어야 정말 되살아난 것이에요.
let restoreBefore = null;
// 다시 켜진 서버가 로그인을 기다려서, 되살렸는지 아직 말하지 못했는지(설치를 마친 서버).
let restoreUnsaid = false;
// 되살리는 동안 본 '못 받은 사진 묶음' 수(다시 켜진 뒤에도 말하려고 기억해요).
let restoreSkipped = 0;
// 상태의 restore_failed(서버가 다시 켜질 때까지 남아요)를 이 화면에서 이미 말했는지. 다시 그릴 때마다 쓰면 그 뒤의
// 되살리기 글을 덮어서 한 번만 말해요(점검 MFLOWOPS-8).
let swapFailedShown = false;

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
  lastState = s;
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

  // 설치를 마친 뒤에도 ①은 보여요(출퇴근 연결 키를 바꾸면 새 한 줄을 넣을 곳이 여기뿐이에요).
  show("connect-box", inside);
  show("connect-after", inside && setupDone);
  show("claim-box", Boolean(button));
  if (button === "new") {
    $("claim-button").textContent = "새로 시작";
    $("claim-help").textContent = "아직 재고 자료가 없어요. 새 재고 서버로 시작해요.";
  } else if (button === "this_pc") {
    $("claim-button").textContent = "이 PC를 재고 서버로";
    $("claim-help").textContent = "이 PC의 재고 자료로 다시 재고 서버가 돼요.";
  }
  // ②의 단추가 다시 나오면(되살린 뒤) 예전 '됐어요' 글은 지워요. 안 된 까닭은 그대로 둬요.
  if (button && $("claim-result").textContent === CLAIMED) say("claim-result", "");
  // 늦던 마무리를 서버가 뒤에서 마치면 단추가 없어져요. 그때 '한 번 더 눌러요'를 남기지 않아요.
  if (inside && !button && $("claim-result").textContent === CLAIM_LATE) say("claim-result", CLAIMED);
  // [새로 시작]을 먼저 누른 새 PC도 [끝내기] 전에 되살릴 수 있게, ①이 된 뒤에는 계속 보여요(설치 전 점검 OPSSAFE-3). 한 줄을
  // 안 넣은 새 서버도 연결 상태는 `ok`라 `door_set`도 봐요. 되살리는 글이 이 칸 안에 있어서, 그동안은 출퇴근이 끊겨도 둬요.
  const connected = Boolean(s.door_set && s.door && s.door.state === "ok");
  const restoring = restoreUnsaid || Boolean(s.restore && s.restore.state !== "idle");
  const restoreOn = Boolean(button) || (inside && (setupDone || connected || restoring));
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
  // 바꿔 넣은 자료가 열리지 않아 예전 자료로 켠 서버(설치를 마친 서버는 다시 로그인한 뒤에야 알아요).
  if (inside && s.restore_failed && !swapFailedShown && (!s.restore || s.restore.state === "idle")) {
    swapFailedShown = true;
    say("restore-result", RESTORE_SWAP_FAILED, true);
  }
  // 다시 켜진 뒤 로그인을 기다리던 되살리기: 이제 새 상태가 보이니 되살렸는지 말해요.
  if (inside && restoreUnsaid) sayRestoreDone(s);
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
  // 서버가 접수 열쇠를 먼저 맡기느라 답이 30초까지 늦을 수 있어요(BRIDGE-1).
  say("ops-result", "옮길 준비를 하는 중이에요…");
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

/** [연결 확인]이 닿지 않았을 때의 글: 까닭을 말로 하고, 코드는 괄호 안에 남겨요(개발자가 봐요). */
function downText(state) {
  const known = state !== "ok" && state !== "not_active" ? DOOR_WORDS[state] : undefined;
  return `${known || DOOR_WORDS.unreachable}(${state}).`;
}

async function connect() {
  const r = await api("POST", "/setup/api/connect", { line: $("line-input").value });
  if (r.status !== 200 || !r.data) {
    say("connect-result", errorText(r, "연결 정보 한 줄을 그대로 붙여 넣어 주세요."), true);
    return;
  }
  const result = r.data.result;
  // 설치를 마치고 연결이 되는 서버에서 새 한 줄이 안 되면 서버는 그 한 줄을 넣지 않아요(점검 MFLOWOPS-1).
  const kept = r.data.kept_old === true;
  const before = kept ? "새 한 줄로는 안 돼서 예전 연결을 그대로 뒀어요. " : "";
  if (kept && result === "down" && r.data.checked === false) {
    // 닿지 않거나 사용량이 넘쳐 그 한 줄을 해 보지 못했어요(틀렸다고 확인한 것이 아니에요. 3차 점검 A5-setup-2).
    // 오래된 배포 · 접근 설정은 그 한 줄의 배포가 답한 것이라 아래 '새 한 줄로는 안 돼서'예요. 사용량 넘침은 하루쯤
    // 지나야 풀려서 '잠시 뒤'라고 하지 않아요(4차 점검 B5-setup-3, 안내서 문제 해결 표의 사용량 줄과 같은 말).
    const retry = r.data.door_state === "quota"
      ? "구글 사용량은 하루쯤 지나면 풀려요. 그때 [연결 확인]을 다시 눌러요."
      : "잠시 뒤 [연결 확인]을 다시 눌러요.";
    say("connect-result", `새 한 줄을 확인하지 못했어요: ${downText(r.data.door_state)} 예전 연결을 그대로 뒀어요. ${retry}`, true);
  } else if (result === "down") {
    say("connect-result", before + downText(r.data.door_state), true);
  } else if (kept && result === "not_active") {
    say("connect-result", `${before}그 한 줄은 이 PC가 재고 서버가 아닌 출퇴근의 것이에요. 쓰는 출퇴근의 [연결 정보 보기]에서 한 줄을 다시 받아요.`, true);
  } else {
    say("connect-result", before + (CONNECT_WORDS[result] || String(result)), result === "bad_key" || kept);
  }
  if (!kept && (result === "ok" || result === "not_active")) $("line-input").value = "";
  await refresh();
}

// ②가 된 글. ② 칸은 되면 숨어서, 이 글은 그 칸 밖에 있어요.
const CLAIMED = "이 PC가 재고 서버가 됐어요.";
// 출퇴근에는 이 PC로 적혔는데 바로 뒤의 연결 확인이 늦거나 안 돼서 서버가 아직 '재고 서버 아님'인 때의 글. ②의 단추가 그대로
// 남고, 다시 누르면 이어서 마쳐요(검토 OPSSAFE-3).
const CLAIM_LATE = "출퇴근에는 이 PC로 적었는데 아직 마무리가 안 됐어요. 잠시 뒤 관리자 비밀번호를 다시 넣고 ②의 단추를 한 번 더 눌러요.";

async function claim() {
  const r = await api("POST", "/setup/api/claim", { admin_pin: workPin() });
  if (r.status !== 200) {
    say("claim-result", errorText(r, "재고 서버가 되지 못했어요."), true);
    return;
  }
  $("work-pin").value = "";
  const late = Boolean(r.data) && r.data.mode === "not_active";
  say("claim-result", late ? CLAIM_LATE : CLAIMED, late);
  await refresh();
}

/** 전체 백업의 크기 글(빈 서버의 백업은 눈에 띄게 작아요). 모르면 빈 글. */
function sizeText(bytes) {
  if (typeof bytes !== "number") return "";
  const kb = bytes / 1024;
  return kb < 1024 ? ` · ${Math.ceil(kb)}KB` : ` · ${(kb / 1024).toFixed(1)}MB`;
}

// 백업이 쌓일수록 목록을 받는 데 오래 걸려요(서버는 2분까지 기다려요, 검토 GASREAL-2). [되살리기 시작]도 목록부터 다시 받아요.
const LIST_WAIT = "백업 목록을 받는 중이에요. 2분까지 걸릴 수 있어요.";

/** 판 번호 한 묶음의 글(목록과 [빈 백업일 수 있어요]가 같은 글을 써요). */
function groupText(group) {
  const full = newestFull(group);
  return `${String(group.epoch).slice(0, 8)}… ${full ? kst(full.created_at) + sizeText(full.total_size) : "전체 백업 없음"}`;
}

async function restoreList() {
  say("restore-result", LIST_WAIT);
  const r = await api("POST", "/setup/api/restore/list", { admin_pin: workPin() });
  if (r.status !== 200 || !r.data) {
    say("restore-result", errorText(r, "백업 목록을 받지 못했어요."), true);
    return;
  }
  const epochs = Array.isArray(r.data.epochs) ? r.data.epochs : [];
  restoreGroups = epochs;
  restoreCurrent = r.data.current_epoch;
  const select = $("restore-epoch");
  select.replaceChildren();
  for (const group of epochs) {
    const option = document.createElement("option");
    option.value = String(group.epoch);
    const current = group.epoch === r.data.current_epoch ? " (지금)" : "";
    option.textContent = groupText(group) + current;
    option.selected = group.epoch === r.data.current_epoch;
    select.append(option);
  }
  const list = $("restore-fulls");
  list.replaceChildren();
  for (const group of epochs) {
    for (const full of Array.isArray(group.fulls) ? group.fulls : []) {
      const item = document.createElement("li");
      item.textContent = `${String(group.epoch).slice(0, 8)}… 전체 ${kst(full.created_at)}${sizeText(full.total_size)}`;
      list.append(item);
    }
  }
  say("restore-tiny", tinyText(select.value), true);
  show("restore-pick", epochs.length > 0);
  say("restore-result", epochs.length > 0 ? "" : "드라이브에 백업이 없어요.", epochs.length === 0);
}

/** 그 판 번호의 가장 새 전체(없으면 null): 바뀜 번호(chg_max)가 가장 큰 것, 같거나 맨 앞의 번호를 모르면 맨 앞(이름이
 *  가장 뒤). 이름은 그때의 시계로 지어서 앞날일 수 있어요. 서버(restore.rs의 newest_full)와 같아요. */
function newestFull(group) {
  const fulls = group && Array.isArray(group.fulls) ? group.fulls : [];
  let best = fulls[0] || null;
  for (const full of fulls) {
    if (above(full.chg_max, best.chg_max)) best = full;
  }
  return best;
}

/** 두 바뀜 번호를 다 알고 앞의 것이 더 큰지. */
function above(a, b) {
  return typeof a === "number" && typeof b === "number" && a > b;
}

/** 그 판 번호의 바뀐 줄을 그 전체에 더하는지. 서버(restore.rs의 delta_usable)와 같아요: 바탕이 그 전체이거나, 바탕이 다른
 *  전체여도(그 전체보다 새것만 아니면) 바뀐 줄이 그 전체보다 새것일 때. */
function deltaUsable(group, full) {
  const delta = group.delta;
  if (!delta) return false;
  if (delta.base_backup_id === full.backup_id) return true;
  const base = group.fulls.find((f) => f.backup_id === delta.base_backup_id);
  return above(delta.chg_max, full.chg_max) && !(base && above(base.chg_max, full.chg_max));
}

/** 고른 판 번호의 묶음. 안 골랐으면 지금 판 번호(없으면 맨 앞). */
function pickedGroup(epoch) {
  return epoch === ""
    ? restoreGroups.find((g) => g.epoch === restoreCurrent) || restoreGroups[0]
    : restoreGroups.find((g) => String(g.epoch) === epoch);
}

/** 고른 백업보다 세 배 넘게 큰 백업이 따로 있으면 하는 말. [새로 시작]을 잘못 누른 PC의 빈 백업이 먼저 골라져 있을 수 있어요
 *  (설치 전 점검 OPSSAFE-3). 크기를 모르면 말하지 않아요. */
function tinyText(epoch) {
  const size = (group) => {
    const full = newestFull(group);
    return full && typeof full.total_size === "number" ? full.total_size : 0;
  };
  const mine = pickedGroup(epoch);
  const big = restoreGroups.reduce((a, b) => (size(b) > size(a) ? b : a), mine);
  if (!size(mine) || size(big) <= size(mine) * 3) return "";
  const kb = sizeText(size(mine)).replace(" · ", "");
  return `고른 백업은 아주 작아요(${kb}). 빈 서버의 백업일 수 있어요. 고장 나기 전의 자료로 돌아가려면 '판 번호' 칸에서 이것을 골라요: ${groupText(big)}.`;
}

/** 고른 판 번호로 되살리면 어느 때의 백업이 되는지(ms). 서버가 고르는 법과 같아요: 그 판 번호의 가장 새 전체,
 *  그 위에 더할 바뀐 줄이 있으면 그것. 판 번호를 안 골랐으면 지금 판 번호(없으면 맨 앞). 모르면 null. */
function restorePointAt(epoch) {
  const group = pickedGroup(epoch);
  const full = newestFull(group);
  if (!full) return null;
  const at = deltaUsable(group, full) ? group.delta.created_at : full.created_at;
  return typeof at === "number" ? at : null;
}

async function restoreStart() {
  const epoch = $("restore-epoch").value;
  // 설치를 마친 서버와 ②를 이미 누른 서버는 지금 자료가 바뀌니까 먼저 물어요(②를 누르기 전의 PC는 바뀔 자료가 없어서 묻지
  // 않아요).
  if (lastState && (lastState.setup_done || !lastState.claim_button)) {
    const at = restorePointAt(epoch);
    const point = at === null ? "고른" : kstWords(at);
    const tiny = tinyText(epoch);
    const sure = window.confirm(
      `${tiny && `${tiny} `}이 PC의 지금 자료를 ${point} 백업으로 바꿔요. 그 뒤 PC에서 한 확인·값 넣기는 사라지고 모두 다시 로그인해요. 바꿀까요?`,
    );
    if (!sure) return;
  }
  say("restore-result", LIST_WAIT);
  const r = await api("POST", "/setup/api/restore/start", {
    admin_pin: workPin(),
    epoch: epoch || null,
  });
  if (r.status !== 200) {
    say("restore-result", errorText(r, "되살리기를 시작하지 못했어요."), true);
    return;
  }
  $("work-pin").value = "";
  restoreBegan();
  restoreSkipped = 0;
  say("restore-result", "받는 중이에요…");
  watchRestore();
}

/** 되살리기가 도는 것을 처음 본 때: 그때의 '되살린 때'를 적어 둬요(끝난 뒤 달라졌는지 봐요). */
function restoreBegan() {
  if (!restoreSeen) restoreBefore = lastState ? lastState.restored_at : null;
  restoreSeen = true;
  restoreUnsaid = false;
}

const RESTORE_SWAP_FAILED = "되살린 자료가 열리지 않아 예전 자료로 켰어요. 이 화면을 개발자에게 보내요.";
// 받는 도중에 서버가 다른 까닭으로 다시 켜지면 맞춰 둔 것이 없어서 아무것도 바뀌지 않아요.
const RESTORE_CUT = "되살리지 못했어요. 서버가 도중에 다시 켜져서 바뀐 것이 없어요. 관리자 비밀번호를 다시 넣고 [되살리기 시작]을 다시 눌러요.";

/** 되살리기 실패 코드 → 다음에 할 일. 코드는 괄호 안에 남겨요(개발자가 봐요). */
function restoreErrorText(code) {
  const c = typeof code === "string" && code !== "" ? code : "알 수 없음";
  if (c === "schema_newer") {
    return `이 백업은 더 새 판이 만든 것이에요. 드라이브 [재고 서버 업데이트]의 가장 새 zip으로 설치.cmd 메뉴 1을 한 뒤 다시 되살려요(${c}).`;
  }
  if (c.startsWith("door:")) {
    return `출퇴근에 닿지 않았어요. 잠시 뒤 [되살리기 시작]을 다시 눌러요(${c}).`;
  }
  if (["bad_hash", "bad_gzip", "parts_missing", "bad_manifest"].includes(c)) {
    return `받은 백업이 온전하지 않아요. 다시 눌러요. 또 그러면 이 화면을 개발자에게 보내요(${c}).`;
  }
  return `되살리지 못했어요(${c}).`;
}

/** 못 받은 사진 묶음이 있으면 덧붙이는 글. */
function skippedText() {
  return restoreSkipped > 0
    ? ` 사진 묶음 ${restoreSkipped}개는 못 받았어요. 폰에 남아 있는 사진은 다시 올라와요.`
    : "";
}

/** 다시 켜진 서버의 들어와 있는 상태(`s`)를 보고 되살렸는지 말해요. '되살린 때'가 그대로면 되살아나지 않은 것이에요. */
function sayRestoreDone(s) {
  restoreUnsaid = false;
  if (s.restore_failed) {
    say("restore-result", RESTORE_SWAP_FAILED, true);
  } else if (typeof s.restored_at !== "number" || s.restored_at === restoreBefore) {
    say("restore-result", RESTORE_CUT, true);
  } else {
    let text = "되살렸어요. 다시 켰어요.";
    if (s.claim_button) {
      const press = s.claim_button === "new" ? "[새로 시작]을" : "[이 PC를 재고 서버로]를";
      text += ` 관리자 비밀번호를 다시 넣고 ②의 ${press} 눌러요.`;
    }
    say("restore-result", text + skippedText());
  }
  restoreSkipped = 0;
}

function renderRestore(p) {
  if (p.state === "running" || p.state === "staged") {
    restoreBegan();
    if (typeof p.photos_skipped === "number") restoreSkipped = p.photos_skipped;
  }
  if (p.state === "running") {
    say("restore-result", `받는 중이에요(${p.done}/${p.total})${skippedText()}`);
    watchRestore();
  } else if (p.state === "staged") {
    say("restore-result", "다시 켜는 중이에요");
    watchRestore();
  } else if (p.state === "failed") {
    restoreSeen = false;
    restoreUnsaid = false;
    say("restore-result", restoreErrorText(p.error), true);
  }
}

/** 다시 켜진 서버의 새 상태(`s`. 못 읽었으면 null)로 화면을 다시 그리고(②의 단추가 바뀌어요) 끝난 글을 써요.
 *  서버가 다시 켜진 것만으로는 되살렸다고 하지 않아요. 설치를 마친 서버는 로그인한 뒤에야 상태가 보여서, 그때
 *  `render`가 말해요. */
function restoreDone(s) {
  restoreSeen = false;
  if (!s) {
    say("restore-result", "서버가 다시 켜졌어요. F5를 눌러 화면을 새로 고쳐요.");
    return;
  }
  restoreUnsaid = true;
  render(s);
  if (restoreUnsaid) {
    say("restore-result", "서버가 다시 켜졌어요. 관리자 비밀번호로 로그인하면 되살렸는지 알려 줘요.");
  }
}

/** 되살리는 동안 3초마다 진행을, 다시 켜는 동안은 상태를 다시 물어요. */
function watchRestore() {
  if (restoreTimer !== null) return;
  restoreTimer = setInterval(async () => {
    const r = await api("GET", "/setup/api/restore/progress");
    if (r.status === 200 && r.data) {
      const going = r.data.state === "running" || r.data.state === "staged";
      if (!going) {
        clearInterval(restoreTimer);
        restoreTimer = null;
      }
      if (going || r.data.state === "failed" || !restoreSeen) {
        renderRestore(r.data);
        return;
      }
      // 되살리던 서버가 다시 켜져 `idle`로 답했어요(설치를 마치지 않은 PC는 세션 없이도 답해요). 새 상태로 다시 그려요.
      const s = await api("GET", "/setup/api/state");
      restoreDone(s.status === 200 && s.data ? s.data : null);
      return;
    }
    // 다시 켜는 중에는 답이 없어요. 켜지면 처음부터 다시 그려요.
    say("restore-result", "다시 켜는 중이에요");
    const s = await api("GET", "/setup/api/state");
    if (s.status === 200 && s.data) {
      clearInterval(restoreTimer);
      restoreTimer = null;
      restoreDone(s.data);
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

// 밖에서 열어 보지 못했을 때 할 일. 여기 없는 까닭은 기다리면 풀려서 '잠시 뒤'예요(사용량은 [연결 확인]과 같은 말).
const NOT_TRIED_NEXT = {
  bad_key: "①부터 다시 해 주세요",
  old_deploy: "①부터 다시 해 주세요",
  access_setting: "①부터 다시 해 주세요",
  not_active: "②부터 해 주세요",
  quota: "구글 사용량은 하루쯤 지나면 풀려요. 그때 다시 눌러 주세요",
};

/** 출퇴근이 그 주소를 밖에서 열어 보지도 못했을 때의 글(최종 점검 TEXT-6). 주소나 클라우드플레어가 틀린 것이 아니에요. */
function notTriedText(reason) {
  if (reason === "no_public_url") return "출퇴근이 아직 이 주소를 몰라요. [저장]을 다시 누르고 확인해 주세요";
  const why = reason === "not_active" ? `${DOOR_WORDS.not_active}(${reason}).` : downText(reason);
  return `밖에서 열리는지 확인하지 못했어요: ${why} ${NOT_TRIED_NEXT[reason] || "잠시 뒤 다시 눌러 주세요"}`;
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
  } else if (v.reason !== undefined) {
    say("public-result", notTriedText(v.reason), true);
  } else {
    say("public-result", `밖에서 안 열려요(${v.http || "연결 안 됨"})`, true);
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
  const before = lastState ? lastState.last_full : null;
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
  watchFirstBackup(before);
}

/** [끝내기] 전에 본 결과(`before`)가 아닌 새 전체 백업 결과(성공·실패)가 나왔는지. */
function firstBackupDone(before) {
  const full = lastState && lastState.last_full;
  if (!full || (full.ok !== true && full.ok !== false)) return false;
  return !(before && before.at === full.at && before.ok === full.ok);
}

/** [끝내기] 뒤: 첫 백업의 결과가 나올 때까지 5초마다 상태를 다시 물어요(10분까지만). 새로 고침을 누르지 않아도 돼요. */
function watchFirstBackup(before) {
  if (fullTimer !== null || firstBackupDone(before)) return;
  let left = 120;
  fullTimer = setInterval(async () => {
    left -= 1;
    await refresh();
    const done = firstBackupDone(before);
    if (!done && left > 0) return;
    clearInterval(fullTimer);
    fullTimer = null;
    // 결과는 위 상태 칸의 '마지막 전체 백업' 줄이 말해요. '하는 중이에요'는 지워요.
    if (done) say("finish-result", "");
  }, 5000);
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

const UNKNOWN = "아직 몰라요";
// PC 화면 [서버 상태](pc/logic.js)와 같은 말이에요.
const MODE_WORDS = {
  normal: "정상",
  moving: "옮기는 중(보기만 돼요)",
  not_active: "쉬는 서버",
  clock_wrong: "시계가 틀림",
};
const UPDATE_WORDS = {
  none: "아직 없음",
  staged: "새 판 받아 둠(다시 켤 때 바뀌어요)",
  installed: "새 판으로 바꿈",
  rolled_back: "새 판이 안 돼서 이전 판으로 되돌림",
  bad_signature: "서명이 맞지 않아 받지 않음",
  self_test_failed: "새 판 점검 실패",
  skipped: "윈도우가 다시 시작을 기다려서 건너뜀",
};
const SAC_WORDS = { off: "꺼짐", on: "켜짐", eval: "평가 중" };
const TUNNEL_WORDS = { running: "돌아가요", stopped: "멈춤", missing: "없음" };

/** 표에서 고른 말. 표에 없는 글은 그대로, 글이 아니면 '아직 몰라요'. */
function pick(words, key) {
  if (typeof key !== "string" || key === "") return UNKNOWN;
  return Object.prototype.hasOwnProperty.call(words, key) ? words[key] : key;
}

/** 값이 없으면 '아직 몰라요', 있으면 글로. */
function plain(value) {
  return value === null || value === undefined || value === "" ? UNKNOWN : String(value);
}

/** 백업 한 가지: `전체 2026. 12. 5. 04:00 성공`. 한 적이 없으면 '아직 없음'. */
function backupWords(name, at, ok) {
  if (typeof at !== "number") return `${name} 아직 없음`;
  const result = ok === true ? " 성공" : ok === false ? " 실패" : "";
  return `${name} ${kst(at)}${result}`;
}

/** 서버 상태 표의 한 칸을 말로 써요(`GET /setup/api/status`의 값 하나). */
function statusWords(key, value) {
  const v = value !== null && typeof value === "object" ? value : {};
  switch (key) {
    case "mode":
      return pick(MODE_WORDS, value);
    case "started_at":
      return typeof value === "number" ? kst(value) : UNKNOWN;
    case "backup":
      return [
        backupWords("전체", v.full_at, v.full_ok),
        backupWords("바뀐 것", v.delta_at, v.delta_ok),
        backupWords("사진", v.photos_at, v.photos_ok),
      ].join(" · ");
    case "update": {
      if (typeof v.last_check_at !== "number") return UNKNOWN;
      const staged = typeof v.staged_version === "string" ? ` · 받아 둔 판 ${v.staged_version}` : "";
      return `${kst(v.last_check_at)} · ${pick(UPDATE_WORDS, v.last_result)}${staged}`;
    }
    case "windows": {
      const parts = [`스마트 앱 컨트롤 ${v.smart_app_control === "unknown" ? UNKNOWN : pick(SAC_WORDS, v.smart_app_control)}`];
      if (typeof v.reboot_pending === "boolean") parts.push(`다시 시작 기다림 ${v.reboot_pending ? "예" : "아니요"}`);
      if (typeof v.active_hours_start === "number" && typeof v.active_hours_end === "number") {
        parts.push(`사용 시간 ${v.active_hours_start}~${v.active_hours_end}시`);
      }
      if (v.build !== null && v.build !== undefined) parts.push(`빌드 ${v.build}`);
      return parts.join(" · ");
    }
    case "cloudflared": {
      const service = typeof v.service === "string" && v.service !== "unknown" ? pick(TUNNEL_WORDS, v.service) : UNKNOWN;
      return typeof v.version === "string" && v.version !== "" ? `${service} · ${v.version}` : service;
    }
    case "drive": {
      const parts = [];
      if (typeof v.free_mb === "number") parts.push(`${v.free_mb}MB 남음`);
      if (typeof v.used_mb === "number") parts.push(`${v.used_mb}MB 씀`);
      return parts.length > 0 ? parts.join(" · ") : UNKNOWN;
    }
    case "door":
      return pick(DOOR_WORDS, v.state);
    case "can_update_now":
      return value === true ? "할 수 있어요" : "지금은 못 해요";
    case "restored":
      return typeof v.at === "number" ? `${kst(v.at)}에 되살림(${kst(v.backup_at)} 백업)` : "아니요";
    case "restarts": {
      if (!Array.isArray(value) || value.length === 0) return "없어요";
      const last = value[value.length - 1];
      return `${value.length}번(마지막 ${kst(last && last.started_at)})`;
    }
    case "errors": {
      if (!Array.isArray(value) || value.length === 0) return "없어요";
      return value
        .map((e) => `${plain(e && e.code)} ${Number(e && e.n) || 1}번(${kst(e && e.at)})`)
        .join(", ");
    }
    default:
      // 판 번호와 MB · ms 숫자는 그대로 보여요.
      return typeof value === "object" ? UNKNOWN : plain(value);
  }
}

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
    td.textContent = statusWords(key, value);
    tr.append(th, td);
    rows.append(tr);
  }
  $("update-button").disabled = r.data.can_update_now !== true;
}

async function updateNow() {
  // PC 화면 [서버 상태]의 [지금 업데이트]와 같은 물음 · 같은 말이에요.
  if (!window.confirm("지금 업데이트할까요? 서버가 잠깐 멈춰요")) return;
  const r = await api("POST", "/setup/api/update-now", {});
  say("ops-result", r.status === 200
    ? "1분 동안 입력이 없으면 바꿔요. 10분 안에 안 바뀌면 다시 눌러요"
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
    const word = DOOR_WORDS[r.data.code];
    say("ops-result", `안 돼요${word ? `: ${word}` : ""}(${r.data.code})`, true);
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
$("restore-epoch").addEventListener("change", () => say("restore-tiny", tinyText($("restore-epoch").value), true));
refresh();
