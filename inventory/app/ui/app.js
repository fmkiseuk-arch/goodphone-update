// 굳폰 재고(시험) 화면. 서버 없이 폰 안에서만 돌아요.
// 찍는 화면(카메라 + 아래 작은 칸)은 코틀린(boxscan 플러그인)이고, 여기는 첫 화면과 결과 화면이에요.
const { invoke } = window.__TAURI__.core;

const APP_VERSION = '0.7.5';
const $ = (id) => document.getElementById(id);

// 지금 보고 있는 결과(보고서로 보낼 것)
let current = null;
// 라벨 사진을 불러오는 차례 번호(결과 화면이 바뀌면 앞의 것은 그만둬요)
let shotRun = 0;
const SEND_HINT = '폰마다 번호가 읽힌 순간의 라벨 사진과 번호 목록을 카톡 등으로 같이 보내요.';
const SHARE_HINT = '[시험 결과 보내기]는 안 읽힌 이유를 찾을 때 쓰는 자료(보고서 파일과 사진)예요. Claude에게 보여 줄 때만 누르세요.';

/** 바코드 값에 <, & 같은 글자가 있어도 화면이 깨지지 않게 해요. */
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function seconds(ms) {
  return `${(ms / 1000).toFixed(1)}초`;
}

function showError(message) {
  const el = $('error');
  el.textContent = message;
  el.hidden = !message;
}

function showHome() {
  // 1단계 화면(ui/inv)도 모두 가려요
  for (const m of document.querySelectorAll('main')) m.hidden = m.id !== 'home';
  window.scrollTo(0, 0);
  renderBookLine(); // 결과 화면에서 이름을 붙였으면 개수가 바뀌었어요
  if (!bookInfo.loaded) ensureBook().then(renderBookLine);
  // 못 받은 결과가 더 있을 수 있으면(방금 하나를 되살려 보여 줬거나, 앞의 확인을 건너뛰었으면) 한 번 더 확인해요
  if (recheck) recover();
}

function deviceLine(device) {
  if (!device || !device.model) return '';
  return `이 폰: ${device.model} · 안드로이드 SDK ${device.sdk}`;
}

// 찍기·사진 읽기·못 받은 결과 되살리기 가운데 하나를 하는 중인지. 그동안에는 다른 것을 시작하지 않아요.
// 둘이 겹치면 엇갈려요: 찍기와 사진 읽기가 겹치면 한쪽 답이 영영 안 오고, 되살리는 도중에 새로 찍기 시작하면
// 되살린 목록이 찍는 화면 뒤에서 뜨고 지워져서 한 번도 못 보고 사라져요.
let busy = false;
// [처음으로]를 누를 때 못 받은 결과를 한 번 더 확인할지
let recheck = false;

/** 하는 중 표시를 켜고 끄면서, [찍기 시작]·[사진에서 읽기]를 같이 잠그고 풀어요. */
function setBusy(on) {
  busy = on;
  $('btn-live').disabled = on;
  $('btn-import').disabled = on;
}

/**
 * 결과를 화면에 띄웠다고 알려요. 그제야 폰에 남아 있던 결과 파일이 지워져요.
 * 띄우기 전에 알리면 안 돼요: 그 사이에 화면이 사라지면 목록을 잃어요. (알리지 못해도 잃는 것은 없어요. 다음에 앱을 켤 때 한 번 더 보여요.)
 */
function ack(token) {
  if (!token) return;
  shown.add(token);
  invoke('plugin:boxscan|ack_result', { token }).catch(() => {});
}

// 이번에 앱을 켠 동안 이미 화면에 띄운 결과(받았다고 알린 이름).
// 받았다고 알렸는데도 폰에서 지워지지 않아 같은 결과가 또 오면 다시 띄우지 않아요:
// 다시 띄우면 [처음으로]를 누를 때마다 같은 목록이 떠서 첫 화면으로 돌아가지 못해요.
const shown = new Set();

/** 못 받은 결과 가운데 아직 띄우지 않은 것만 돌려줘요. 이미 띄운 것은 받았다고 한 번 더 알려요(앞의 알림이 못 갔을 수 있어요). */
function fresh(res) {
  if (!res) return null;
  if (res.ack && shown.has(res.ack)) {
    ack(res.ack);
    return null;
  }
  return res;
}

// 저장 공간이 없어 결과 파일을 못 만들면, 찍는 화면이 확인용 자료(읽은 바코드 원문)를 빼고 번호 목록만 직접 넘겨요.
// 그러면 모델 코드를 붙이지 못해요. 까닭을 모르면 앱이 못 읽은 것처럼 보여서 알려 줘요.
const SLIM_NOTICE = '폰에 저장 공간이 없어서 모델 코드 같은 확인용 자료는 빼고 가져왔어요. 번호 목록은 그대로예요. 폰의 저장 공간을 비워 주세요.';

/** 찍는 화면의 결과를 결과 화면에 띄워요. [notice] = 맨 위에 보여 줄 알림(목록을 되살린 경우). */
async function openLiveResult(scan, notice) {
  $('device').textContent = deviceLine(scan.device);
  // 공용 규칙(러스트)으로도 한 번 더 읽어서, 폰마다 IMEI를 붙이고 놓친 번호가 없는지 봐요.
  let analysis;
  let extra = '';
  try {
    analysis = await invoke('analyze_live', { reads: scan.reads || [] });
  } catch (e) {
    // 이 분석을 못 해도 번호 목록은 보여 줘요(목록을 잃는 것보다 나아요)
    analysis = { units: [], not_phone: [] };
    extra = '모델 코드를 붙이는 분석을 하지 못했어요. 번호 목록은 그대로예요.';
  }
  current = { scan, analysis };
  showResult([notice, scan.slim ? SLIM_NOTICE : '', extra].filter(Boolean).join(' '));
  ack(scan.ack);
}

// 되살린 목록의 알림. "사라진 것은 없어요"라고 단정하지 않아요: 몇 대인지 알려 주고 직접 확인하게 해요.
// 임시 목록은 목록이 바뀔 때마다(1~2초 안에) 그리고 찍는 화면을 떠나는 순간에 적어 둔 거예요.
const CONTINUE_HINT = '이어서 찍으려면 [처음으로] → [찍기 시작]을 누르세요(새 목록으로 시작해요).';

/** 찍는 화면이 [완료] 없이 닫혔을 때(찍다가 홈으로 나갔다가 앱 아이콘으로 돌아오면 안드로이드가 닫아요) */
function closedNotice(scan) {
  const n = (scan.phones || []).length;
  return `찍는 화면이 닫혀서, 그때까지 찍은 목록 ${n}대를 가져왔어요. 마지막에 찍은 폰까지 들어 있는지 확인해 주세요. ${CONTINUE_HINT}`;
}

/** 앱이 켜질 때, 결과 화면이 받지 못했던 목록을 되살린 경우 */
function pendingNotice(scan) {
  const n = (scan.phones || []).length;
  return scan.draft
    ? `앞에서 찍다가 앱이 닫혔어요. 그때까지 적어 둔 목록 ${n}대를 불러왔어요. 마지막에 찍은 폰이 빠졌을 수 있으니 확인해 주세요. ${CONTINUE_HINT}`
    : `앞에서 찍은 목록 ${n}대가 화면에 전해지지 못해서 다시 불러왔어요.`;
}

const IMPORT_PENDING_NOTICE = '앞에서 사진에서 읽은 결과가 화면에 전해지지 못해서 다시 불러왔어요.';

// 찍는 화면이 [완료] 없이 닫혔는데, 그때까지 적어 둔 목록 파일을 읽지 못한 경우. 빈 목록만 보이면 찍은 것이 없었던 것처럼 보여요.
const UNREADABLE_NOTICE = '찍는 화면이 닫혔는데, 그때까지 적어 둔 목록을 읽지 못했어요. [처음으로]를 누르면 한 번 더 확인해요.';

async function start() {
  if (busy) return; // 두 번 눌러서 찍는 화면이 두 번 열리지 않게
  showError('');
  setBusy(true);
  try {
    // 시험 화면에서 연 찍기만 시험 줄·[화면 저장]이 있어요(일하는 찍기는 사진첩에 영상을 남기지 않아요)
    const scan = await invoke('plugin:boxscan|scan_live', { test: true });
    let notice = scan.draft ? closedNotice(scan) : '';
    if (scan.unreadable) {
      notice = UNREADABLE_NOTICE;
      recheck = true; // 잠깐 못 읽은 것이었으면 [처음으로]에서 되살아나요
    }
    await openLiveResult(scan, notice);
  } catch (e) {
    showError(String(e));
  } finally {
    setBusy(false);
  }
}

/** 사진 파일에서 읽은 결과를 결과 화면에 띄워요. 고른 사진이 없으면 첫 화면 그대로예요. */
async function openImportResult(res, notice = '') {
  const all = res.photos || [];
  if (!all.length) {
    ack(res.ack); // 고르지 않고 닫았어요(보여 줄 것이 없으니 결과 파일만 치워요)
    return;
  }
  // 열지 못한 사진(너무 크거나 사진이 아님)은 따로 세고, 읽은 사진만 분석해요.
  const photos = all.filter((p) => !p.failed);
  $('device').textContent = deviceLine(res.device);
  // 사진마다 따로 묶고(좌표가 사진마다 달라요) 같은 폰은 한 대로 합쳐요.
  let analysis;
  let extra = '';
  try {
    analysis = await invoke('analyze_photos', { photos: photos.map((p) => p.reads) });
  } catch (e) {
    analysis = { units: [], not_phone: [] };
    extra = '모델 코드를 붙이는 분석을 하지 못했어요. 번호 목록은 그대로예요.';
  }
  const scan = {
    ...res,
    mode: 'photos',
    photo_reads: photos,
    failed_photos: all.length - photos.length,
    photos: photos.map((p) => p.path).filter(Boolean),
    reads: photos.flatMap((p) => p.reads),
  };
  current = { scan, analysis };
  showResult([notice, res.slim ? SLIM_NOTICE : '', extra].filter(Boolean).join(' '));
  ack(res.ack);
}

/** 사진 파일에서 읽기(카톡으로 받은 사진을 공유했거나 사진첩에서 고름). */
async function importPhotos() {
  if (busy) return;
  showError('');
  setBusy(true);
  try {
    await openImportResult(await invoke('plugin:boxscan|import_photos'));
  } catch (e) {
    showError(String(e));
  } finally {
    setBusy(false);
  }
}

const SOURCE_TAG = { 자동: '자동으로 읽음', 사진: '사진으로 읽음', 직접: '직접 넣음', 고침: '고침', 붙임: '붙여 넣음' };

// ---- 모델·색상·용량 (0.0.13) ----
// 바코드에는 모델 이름 글자가 없어요. 폰마다 열쇠가 있어요: 갤럭시 번호 바코드 앞부분의 모델 코드(code)와,
// 찍는 화면이 같은 라벨 칸에서 표를 모아 정한 상품 바코드(gtin). 사장님이 처음 보는 열쇠에 이름을 한 번만 붙이면
// (폰 안의 이름표 models.txt) 다음부터 같은 열쇠의 박스에 이름이 나와요.
// 이름은 상품 바코드 먼저(정확한 모델·색상·용량), 없으면 모델 코드(같은 코드에 색이 둘일 수 있어서 모델·용량만)로 찾아요.

/** 코틀린 ModelBook의 짧은 글(SHORT)과 같아요. */
const MODEL_TEXT = { NEW: '처음 보는 모델', DOUBT: '모델 정하지 못함', UNKNOWN: '모델 모름' };
const NO_MODEL = '모델 이름을 적어 주세요';
const BOOK_LOCKED = '이름표 파일을 읽지 못해서 지금은 고칠 수 없어요. 앱을 완전히 껐다가 다시 켜 주세요.';
const BOOK_BAD = '이름표 파일에 못 읽는 줄이 있어서, 원본은 models.txt.bad로 옆에 두고 읽을 수 있는 줄만 남겼어요.';
const CAPACITIES = ['64GB', '128GB', '256GB', '512GB', '1TB'];

// 모델 이름표(열쇠 → {model, colour, capacity})와 그 상태. 앱이 켜질 때 읽고, 이름을 붙이거나 고칠 때마다 답으로 새로 받아요.
let book = new Map();
let bookInfo = { loaded: false, bad: false, locked: false, text: '', error: '', learned: 0 };
let bookReady = null;
// 배운 이름 수를 물은 차례(늦게 온 답이 그 뒤의 이름표 답을 덮지 않게)
let learnedAsk = 0;
// 마지막으로 넣은 이름표 글([넣은 이름으로 바꾸기]가 같은 글로 다시 넣어요)
let lastImport = '';

function applyBook(reply) {
  learnedAsk++; // 이 답이 더 새것이에요: 앞서 물은 배운 이름 수의 답은 버려요
  book = new Map((reply.entries || []).map((e) => [e.key, { model: e.model || '', colour: e.colour || '', capacity: e.capacity || '' }]));
  bookInfo = { loaded: true, bad: !!reply.bad, locked: !!reply.locked, text: reply.text || '', error: '', learned: Number(reply.learned) || 0 };
  forgetImport();
}

/**
 * 이름표가 바뀌면(지우기·이름 붙이기·고치기) [넣은 이름으로 바꾸기]를 거둬요: 예전 넣기를 그대로 다시 하면 그 뒤에 지운 이름이
 * 되살아나고 고친 이름이 되돌아가요. 바꾸려면 글을 다시 넣어요([넣기]가 그때의 이름표로 다시 세어 줘요).
 */
function forgetImport() {
  if (!lastImport) return;
  lastImport = '';
  $('btn-book-replace').hidden = true;
  $('book-msg').textContent = '';
}

/**
 * 배운 이름 수만 다시 물어요: [완료] 때 코틀린이 배운 이름표에 적어서 수가 바뀌었을 수 있어요(최종 검토 U2).
 * 이름표와 [넣은 이름으로 바꾸기]는 그대로 둬요. 이름표를 아직 못 읽었으면 그것을 읽을 때 같이 와요.
 */
function refreshLearned() {
  if (!bookInfo.loaded) return;
  const ask = ++learnedAsk;
  invoke('plugin:boxscan|models')
    .then((reply) => {
      if (ask !== learnedAsk || !bookInfo.loaded) return;
      bookInfo.learned = Number(reply.learned) || 0;
      renderBookLine();
    })
    .catch(() => {});
}

/** 이름표를 읽어요(못 읽었으면 다음에 다시 해요). 결과 화면은 이것을 기다리지 않고 먼저 떠요. */
function ensureBook() {
  if (!bookReady) {
    bookReady = invoke('plugin:boxscan|models')
      .then((reply) => {
        applyBook(reply);
        return true;
      })
      .catch((e) => {
        bookInfo.error = String(e);
        bookReady = null;
        return false;
      });
  }
  return bookReady;
}

/** 이름: 사장님이 적은 그대로 "모델 색상 용량"(빈 칸은 빼요). 코틀린 ModelName.text와 같아요. */
const nameText = (n) => [n.model, n.colour, n.capacity].filter(Boolean).join(' ');
/**
 * 모델 코드 열쇠: 이통사 박스의 "SMA175AA", 완성본부터 자가유통 박스의 짧은 모델 코드 "CTKSM"(C + 3자 + M. 코틀린 LabelTables.shortCode와 같아요).
 * 아니면 상품 바코드(13자리)나 라벨 열쇠예요.
 */
const isCode = (key) => /^(SM[A-Z0-9]{4,10}|C[A-Z0-9]{3}M)$/.test(key);
/** 라벨에 찍힌 숫자 모양: 아이폰 상품 바코드는 13자리(앞에 0)로 적어 두지만 라벨에는 0 없이 12자리로 찍혀 있어요. */
const shownKey = (key) => (/^0\d{12}$/.test(key) ? key.slice(1) : key);

/** 0.0.13 결과(찍는 화면이 열쇠를 정함)인지: doubt 칸이 true/false로 와요. 예전 결과에는 없어요. */
const keyed = (p) => typeof p.doubt === 'boolean';

/** 0.0.14 결과(라벨 글씨 칸이 있음)인지: label_doubt 칸이 true/false로 와요. 0.0.13과 예전 결과에는 없어요. */
const labelled = (p) => typeof p.label_doubt === 'boolean';

/** 고친 번호가 읽힌 번호를 바로잡은 것인지(길이가 같고 두 글자까지만 다름). 코틀린 misreadFix와 같아요. */
function misreadFix(read, typed) {
  if (!read || !typed || read.length !== typed.length) return false;
  let diff = 0;
  for (let i = 0; i < read.length; i += 1) if (read[i] !== typed[i]) diff += 1;
  return diff <= 2;
}

/**
 * 고친 번호에 읽힌 번호의 것(열쇠·근처 바코드)을 써도 되는지. 0.0.14 설계 점검 2.10: 갤럭시 번호에는 검사 글자가 있어서 잘못 읽힐 일이
 * 거의 없고 한 상자의 박스들은 끝자리만 달라서, 고친 갤럭시 번호는 한 글자만 달라도 다른 박스예요. 아이폰은 0.0.13처럼 두 글자까지 고친 것만.
 * 코틀린 KeyTracker·LabelTracker와 같아요.
 */
const fixedMisread = (p) => p.brand !== '갤럭시' && misreadFix(p.original, p.number);

/**
 * 그 폰의 분석 묶음(IMEI 등 근처에서 같이 읽힌 바코드). 번호로 찾고, 고친 번호면 읽힌 번호로 찾아요.
 * 0.0.13 결과는 잘못 읽힌 것을 고친 경우(두 글자까지, 갤럭시는 고친 번호만: 2.10)에만 읽힌 번호로 찾아요: 다른 박스 번호로 바꿨으면 읽힌 박스 것이 아니에요.
 */
function unitOf(p, byNumber) {
  const own = byNumber.get(p.number);
  if (own || !p.original) return own;
  return !keyed(p) || fixedMisread(p) ? byNumber.get(p.original) : undefined;
}

/**
 * 폰의 열쇠. 0.0.13 결과는 찍는 화면이 정한 것 그대로([이 폰은 모델 모름]을 누른 폰은 상품 바코드를 빼요),
 * 예전 결과는 0.0.12처럼 분석의 모델 코드만(상품 바코드는 가까운 번호에 붙인 짐작이라 열쇠로 쓰지 않아요).
 * 예전 결과도 고친 번호는 잘못 읽힌 것을 고친 경우에만 읽힌 번호의 코드를 써요(갤럭시는 고친 번호의 것만: 2.10): 다른 박스(다른 브랜드) 번호로 바꿨으면
 * 읽힌 박스의 모델이라 이 폰의 이름이 아니에요. (카드의 참고 줄·보내는 글의 코드는 0.0.12 그대로 읽힌 번호의 것을 보여 줘요.)
 */
function keysOf(p, ctx = current) {
  if (keyed(p)) {
    const dropped = !!(ctx && ctx.dropped && ctx.dropped.has(p.number));
    return { code: p.code || null, gtin: dropped ? null : p.gtin || null, doubt: !!p.doubt, keyed: true, dropped };
  }
  const byNumber = ctx && ctx.byNumber;
  const u = byNumber && (byNumber.get(p.number) || (fixedMisread(p) ? byNumber.get(p.original) : undefined));
  return { code: (u && u.code) || null, gtin: null, doubt: false, keyed: false, dropped: false };
}

/** 이름을 준 열쇠: 상품 바코드에 이름이 있으면 그것, 아니면 모델 코드. 없으면 null. */
function nameKeyOf(k) {
  if (k.gtin && book.has(k.gtin)) return k.gtin;
  if (k.code && book.has(k.code)) return k.code;
  return null;
}

function nameOf(k) {
  const key = nameKeyOf(k);
  return key ? nameText(book.get(key)) : '';
}

/**
 * 이름을 붙여야 할 열쇠: 정해진 상품 바코드가 이름표에 없으면 그것(모델 코드의 이름이 있으면 미리 채워요: 색상만 더하면 돼요),
 * 상품 바코드가 없으면 이름표에 없는 모델 코드. 이름을 붙일 것이 없으면 null.
 */
function needsKeyOf(k) {
  if (k.gtin) return book.has(k.gtin) ? null : k.gtin;
  if (k.code) return book.has(k.code) ? null : k.code;
  return null;
}

/** 폰 한 대의 모델 줄(코틀린 ModelBook.line의 짧은 글과 같아요). */
function modelLine(k) {
  const name = nameOf(k);
  if (name) return { text: name, state: 'NAMED' };
  if (k.code || k.gtin) return { text: MODEL_TEXT.NEW, state: 'NEW' };
  if (k.doubt) return { text: MODEL_TEXT.DOUBT, state: 'DOUBT' };
  return { text: MODEL_TEXT.UNKNOWN, state: 'UNKNOWN' };
}

// ---- 라벨 글씨 이름 (0.0.14) ----
// 찍는 화면(과 사진에서 읽기)이 번호를 읽을 때 그 라벨의 글씨(모델·색상·용량)도 읽어서, 폰마다 자기 라벨에서 정해진 이름(label)과
// 같은 열쇠(상품 바코드·모델 코드)의 다른 박스에 옮길 이름(맨 위 label_keys: 열쇠 → 이름·그 이름을 낸 번호들)을 보내요.
// 옮길 이름을 고르는 규칙은 코틀린에 하나만 있고, 여기서는 사장님이 이 결과에서 거둔 것(상품 바코드를 뺀 폰, 라벨을 버린 폰)만 거르고
// 이름표의 순서를 따라요(설계 점검 1.2: 사장님이 고친 뒤에도 같은 규칙).

/** 이름 옆의 작은 출처 글(찍는 화면과 같아요). */
const FROM = { LABEL: '라벨 글씨', SAME: '같은 모델 박스', BOOK: '이름표', CODE: '모델 코드', MATRIX: '네모 코드', PASTE: '붙인 글' };
/** 열쇠 종류의 이름(이름표 목록·고치는 창). */
const KEY_NAME = { code: '갤럭시 모델 코드', gtin: '상품 바코드', label: '라벨 열쇠' };

/** 열쇠의 종류: 갤럭시 모델 코드(SMA175AA·CTKSM), 상품 바코드(13자리), 라벨 열쇠(갤럭시 SM-A175NZAA, 아이폰 부품 번호). */
function keyType(key) {
  if (isCode(key)) return 'code';
  if (/^\d{13}$/.test(key)) return 'gtin';
  return 'label';
}

/** 사장님이 이 결과에서 거둔 폰인지(상품 바코드를 뺐거나 자기 라벨을 버림): 그 폰에서 옮긴 이름도 거둬요. */
function withdrawn(number, ctx = current) {
  return !!((ctx.dropped && ctx.dropped.has(number)) || (ctx.rejected && ctx.rejected.has(number)));
}

/** 그 폰 자신의 라벨에서 정해진 이름 {model, colour, capacity, key}(사장님이 이 결과에서 버렸으면 없어요). */
function ownLabel(p, ctx = current) {
  if (!labelled(p) || !p.label || !p.label.model) return null;
  return ctx && ctx.rejected && ctx.rejected.has(p.number) ? null : p.label;
}

/**
 * 열쇠(상품 바코드·모델 코드) 하나로 옮길 이름(label_keys). 그 이름을 낸 박스가 모두 거둬졌으면 없어요.
 * 배운 이름표에서 온 이름은 낸 박스가 없어서(sources가 비어요) 그대로예요.
 */
function copied(key, ctx = current) {
  const all = ctx && ctx.scan.label_keys;
  const entry = key && all && Object.prototype.hasOwnProperty.call(all, key) ? all[key] : null;
  if (!entry || !entry.model) return null;
  const sources = Array.isArray(entry.sources) ? entry.sources : [];
  return !sources.length || sources.some((n) => !withdrawn(n, ctx)) ? entry : null;
}

/**
 * 폰 한 대의 이름과 어디서 왔는지. 이름 찾는 순서(찍는 화면과 같아요. 코틀린 LabelNames.line):
 * ① 자기 라벨(사장님이 그 라벨 열쇠의 이름을 고쳤으면 고친 이름) → ② 이름표의 상품 바코드 → ③ 같은 상품 바코드 박스의 라벨 이름
 * → ④ 이름표의 모델 코드 → ⑤ 같은 모델 코드 박스의 라벨 이름 → ⑥ 모델 코드(0.1.0: 찍는 화면이 앱 표로 모델 코드에서 바로 낸 이름 code_name.
 * 완성본: 짧은 모델 코드는 앱 안 씨앗 이름) → ⑦ 네모 코드(완성본: 네모 코드 앞 3자의 모델 matrix_name. 모델만 알고 색·용량은 빈칸이에요) → 0.0.13 줄.
 * 같은 상품 바코드의 이름(③)은 label_doubt인 폰에는 붙이지 않아요(상품 바코드는 옆 박스 것이 붙을 수 있어요).
 * ⑤⑥⑦은 그 폰 자기 번호 바코드의 것이라 label_doubt인 폰에도 붙여요(완성본부터 ⑤도).
 * 상품 바코드가 옆 박스 것으로 드러난 폰은 찍는 화면이 gtin을 빼고 보내요(여기서는 상품 바코드가 없는 폰과 같아요).
 * 돌려줘요: text·state(modelLine과 같아요), name({model, colour, capacity}), source(출처 글. 0.0.13과 예전 결과는 없어요),
 * from(own·gtin·code·matrix), fixKey([이름 고치기]가 적을 열쇠. 자기 라벨이면 라벨 열쇠, 부품 번호를 못 읽은 아이폰과 네모 코드 이름은 null),
 * labelKey(이 이름을 정하는 라벨 열쇠: 그 이름을 고치면 이 폰도 바뀌어요), sameCode(⑤로 붙은 이름일 때만 true).
 * [ctx] = 맥락 {scan: {label_keys}, dropped, rejected}(기본은 지금 결과 화면 current. 입고 2/3은 그 목록의 맥락이에요).
 */
function nameInfo(p, ctx = current) {
  const k = keysOf(p, ctx);
  const named = (n, source, from, fixKey, labelKey = null) => ({
    text: nameText(n),
    state: 'NAMED',
    name: { model: n.model || '', colour: n.colour || '', capacity: n.capacity || '' },
    source: labelled(p) ? source : null,
    from,
    fixKey,
    labelKey,
  });
  // 라벨에서 온 이름: 사장님이 그 라벨 열쇠의 이름을 고쳐 두었으면 고친 이름(출처 "이름표")
  const fromLabel = (n, labelKey, source, from, fixKey) => {
    const fixed = labelKey ? book.get(labelKey) : null;
    return named(fixed || n, fixed ? FROM.BOOK : source, from, fixKey, labelKey || null);
  };
  const own = ownLabel(p, ctx);
  if (own) return fromLabel(own, own.key, FROM.LABEL, 'own', own.key || null);
  if (k.gtin && book.has(k.gtin)) return named(book.get(k.gtin), FROM.BOOK, 'gtin', k.gtin);
  const sure = !p.label_doubt;
  const byGtin = sure ? copied(k.gtin, ctx) : null;
  if (byGtin) return fromLabel(byGtin, byGtin.label_key, FROM.SAME, 'gtin', k.gtin);
  if (k.code && book.has(k.code)) return named(book.get(k.code), FROM.BOOK, 'code', k.code);
  const byCode = copied(k.code, ctx);
  // sameCode = ⑤로 붙은 이름(이름 붙이기 칸을 정할 때 봐요: namingNeeds)
  if (byCode) return { ...fromLabel(byCode, byCode.label_key, FROM.SAME, 'code', k.code), sameCode: true };
  // ⑥ [이름 고치기]는 그 모델 코드로 이름표에 적어요(그다음부터는 ④가 이겨요)
  if (labelled(p) && k.code && p.code_name && p.code_name.model) return named(p.code_name, FROM.CODE, 'code', k.code);
  // ⑦ 모델만 아는 이름이에요. 네모 코드 앞 3자는 열쇠가 아니라서 [이름 고치기]가 없어요(모델 코드가 있으면 이름 붙이기 칸에서 그 코드로 적어요)
  if (labelled(p) && p.matrix_name && p.matrix_name.model) return named(p.matrix_name, FROM.MATRIX, 'matrix', null);
  // [붙여넣기]로 넣은 폰: 이름은 서버가 정해서(name은 null이에요) 그때까지 붙인 글의 모델을 그대로 보여요
  const said = p.pasted && p.pasted.name_text;
  if (said) return { text: said, state: 'NAMED', name: null, source: FROM.PASTE, from: 'paste', fixKey: null, labelKey: null };
  return { ...modelLine(k), name: null, source: null, from: null, fixKey: null, labelKey: null };
}

/** 이름이 있으면 그 이름, 없으면 null(보내는 글·보고서). */
function nameOfPhone(p) {
  const info = nameInfo(p);
  return info.state === 'NAMED' ? info.text : null;
}

/** 용량 견주기: 빈칸을 빼고 대문자로(128GB = 128 gb). */
const plainCapacity = (s) => String(s || '').replace(/\s+/g, '').toUpperCase();
/** 모델 이름의 첫 숫자(갤럭시 A17 → 17, 아이폰 18 Pro → 18, 갤럭시 Z 폴드7 → 7, 아이폰 Air → 없음). */
const modelNumber = (s) => (String(s || '').match(/\d+/) || [''])[0];
/**
 * 갤럭시 모델 등급 낱말(빈칸 빼고 대문자로 봐요): 폴드8과 폴드8 울트라처럼 숫자·색·용량이 같은 모델을 가르는 말이에요(최종 검토 U4).
 * 울트라 = Ultra, 플러스 = Plus = +, 엣지 = Edge, FE.
 */
const TIER_WORDS = [['ULTRA', /ULTRA|울트라/], ['PLUS', /PLUS|플러스|\+/], ['EDGE', /EDGE|엣지/], ['FE', /FE/]];
const tierOf = (s) => {
  const t = String(s || '').replace(/\s+/g, '').toUpperCase();
  return TIER_WORDS.filter(([, re]) => re.test(t)).map(([id]) => id).join(',');
};
/** 갤럭시 라벨 열쇠(SM-A175NZAA)인지. 아이폰은 부품 번호예요. */
const galaxyLabelKey = (key) => /^SM-/.test(String(key || ''));
/** 갤럭시 모델 번호(SM-A186N → A186). 앱 표에 없는 모델은 라벨 글씨 그대로 이 모양이에요. 없으면 ''. */
const samsungModel = (s) => (String(s || '').toUpperCase().match(/SM-?([A-Z]\d{3})/) || [])[1] || '';

/**
 * 사장님이 고친 이름이 같은 라벨의 이름인지(라벨 열쇠로 적어도 되는지). 설계 점검 2.4: 적은 용량이나 모델 숫자(갤럭시는 등급 낱말도)가 라벨과 다르면
 * 라벨을 잘못 읽은 것이에요(그 라벨 열쇠로 적으면 그 열쇠의 진짜 박스들이 모두 바뀌어요).
 * 앱 표에 없는 갤럭시 모델(라벨 글씨 그대로 SM-A186N)은 그 번호가 판매 이름의 숫자(갤럭시 A18)와 달라서, 고친 이름에 SM 모델 번호를 적었을 때만 견줘요.
 */
function sameLabel(label, typed) {
  if (plainCapacity(label.capacity) !== plainCapacity(typed.capacity)) return false;
  const raw = samsungModel(label.model);
  if (raw) {
    const t = samsungModel(typed.model);
    return !t || t === raw;
  }
  if (modelNumber(label.model) !== modelNumber(typed.model)) return false;
  // 갤럭시 라벨은 등급 낱말도 같아야 해요(폴드8 ↔ 폴드8 울트라). 아이폰은 부품 번호가 그 SKU라서 Pro → Pro Max도 그 라벨의 이름 고치기예요.
  return !galaxyLabelKey(label.key) || tierOf(label.model) === tierOf(typed.model);
}

/** 모델별 대수: 많은 순, 같으면 먼저 나온 순. 이름이 없는 폰은 "모델 모름"으로 묶어요(보내는 글 끝의 모델별 대수와 같은 셈이에요). */
function modelSummary(phones) {
  const counts = [];
  for (const p of phones) {
    const name = nameOfPhone(p) || '모델 모름';
    const found = counts.find((c) => c.name === name);
    if (found) found.n += 1;
    else counts.push({ name, n: 1 });
  }
  counts.sort((a, b) => b.n - a.n); // 안정 정렬이라 같은 수는 먼저 나온 순서 그대로예요
  return counts.length ? `모델별 · ${counts.map((c) => `${c.name} ${c.n}대`).join(' · ')}` : '';
}

/** 이름표나 열쇠가 어긋났을 때 결과 화면에 보여 줄 알림. */
function bookNotice() {
  if (!bookInfo.loaded) return bookInfo.error ? `모델 이름표를 읽지 못했어요. 이름 없이 보여 줘요. (${bookInfo.error})` : '';
  return [bookInfo.locked ? BOOK_LOCKED : '', bookInfo.bad ? BOOK_BAD : ''].filter(Boolean).join(' ');
}

/**
 * 이름 칸 3개(모델·색상·용량)와 용량 단추. [colour]가 false면 색상 칸이 없어요: 모델 코드 열쇠는 그 코드에 색이 하나뿐일 때만
 * (폰의 code_one_colour) 색상을 적어요(설계 점검 1.4·2.5: 색이 둘일 수 있는 코드에 색을 적으면 다른 색 박스도 그 색이 돼요).
 */
function nameFields(colour, n) {
  return `<input class="in-model" list="dl-models" maxlength="40" placeholder="모델 (예: 갤럭시 A17)" value="${esc(n.model)}">`
    + (colour ? `<input class="in-colour" list="dl-colours" maxlength="30" placeholder="색상 (예: 그레이)" value="${esc(n.colour)}">` : '')
    + `<input class="in-capacity" maxlength="20" placeholder="용량 (예: 128GB)" value="${esc(n.capacity)}">`
    + `<div class="chips">${CAPACITIES.map((c) => `<button class="chip" data-cap="${c}">${c}</button>`).join('')}</div>`;
}

/** 폰 카드의 열쇠 줄: 0.0.13 결과는 찍는 화면이 정한 열쇠, 예전 결과는 그 번호 바코드의 모델 코드. */
function keyRows(p, unit, ctx = current) {
  const k = keysOf(p, ctx);
  const rows = [];
  if (k.keyed) {
    if (k.code) rows.push(`<div><span class="k">모델 코드</span> ${esc(k.code)}</div>`);
    if (k.gtin) rows.push(`<div><span class="k">상품 바코드</span> ${esc(shownKey(k.gtin))}</div>`);
  } else if (unit && unit.code) {
    // 모델 코드: 그 번호의 바코드 앞부분(갤럭시 "SMS942EV"). 번호 바코드 자체에서 나온 것이라 확실해요.
    rows.push(`<div><span class="k">모델 코드</span> ${esc(unit.code)}</div>`);
  }
  // 0.0.14: 자기 라벨 글씨의 열쇠(갤럭시 SM-A175NZAA, 아이폰 부품 번호). 이 열쇠의 이름을 고치면 같은 라벨 박스가 모두 바뀌어요.
  const own = ownLabel(p, ctx);
  if (own && own.key) rows.push(`<div><span class="k">라벨 열쇠</span> ${esc(own.key)}</div>`);
  return rows.join('');
}

/** 폰 카드. `fold`(입고 2/3, 화면 U4)면 기술 줄(열쇠·읽은 바코드·근처 바코드)과 사진을 접어 둬요. 0단계는 그대로예요. */
function phoneCard(p, i, unit, fold = false) {
  const rows = [];
  if (p.raw) rows.push(`<div><span class="k">읽은 바코드</span> ${esc(p.raw)}</div>`);
  if (p.original) rows.push(`<div><span class="k">원래 읽힌 번호</span> ${esc(p.original)}</div>`);
  // IMEI·상품 바코드·모델 바코드는 "가장 가까이에서 읽힌 번호"에 붙인 것이라, 박스가 붙어 있으면 옆 박스 것일 수 있어요.
  // 그래서 참고로만 작게 보여 주고, 보내는 글에는 적지 않아요(라벨 사진에 찍혀 있어요).
  // 0.0.13 결과는 찍는 화면이 같은 라벨 칸으로 정한 열쇠를 위에 보여 주니, 짐작으로 붙인 상품·모델 바코드는 빼요(헷갈리지 않게).
  const near = [];
  if (unit && unit.imeis.length) near.push(`IMEI ${unit.imeis.map(esc).join(', ')}`);
  if (!keyed(p) && unit && unit.ean) near.push(`상품 ${esc(unit.ean)}`);
  if (!keyed(p) && unit && unit.model) near.push(`모델 ${esc(unit.model)}`);
  if (near.length) rows.push(`<div class="near">근처에서 같이 읽힌 바코드(참고) · ${near.join(' · ')}</div>`);
  const problems = (unit ? unit.problems : []).map((x) => `<div class="error">${esc(x)}</div>`).join('');
  // 번호가 읽힌 순간의 라벨 사진(작게, 누르면 크게). 그림은 화면이 뜬 뒤에 하나씩 불러와요.
  const shot = p.photo
    ? `<img class="shot" alt="" data-photo="${esc(p.photo)}">`
    : '<div class="muted small">라벨 사진 없음</div>';
  // 모델 줄과 열쇠 줄은 renderModels가 채워요(이름을 붙이거나 고치면 그것만 다시 그려요)
  const tech = `<div class="keys"></div>${rows.join('')}`;
  const body = fold
    ? `${problems}<details class="tech"><summary>바코드·사진 자세히</summary>${tech}${shot}</details>`
    : `${tech}${problems}${shot}`;
  return `<article class="card" data-i="${i}"><div class="title">${i + 1}. ${esc(p.brand)} · ${esc(SOURCE_TAG[p.source] || p.source)}</div>`
    + `<div class="rep">${esc(p.number)}</div>`
    + '<div class="model-row"><span class="model"></span><span class="from" hidden></span><button class="link fix" hidden>이름 고치기</button></div>'
    + `${body}</article>`;
}

/** 이름을 고칠 곳이 있는지: 자기 라벨의 이름이거나(라벨 열쇠가 없어도 빼기는 돼요) 적을 열쇠가 있는 이름. 네모 코드 이름(⑦)은 없어요. */
const fixable = (line) => line.state === 'NAMED' && (line.from === 'own' || !!line.fixKey);

/** 폰 카드의 모델 줄·이름 옆 작은 출처(라벨 글씨·같은 모델 박스·이름표·모델 코드·네모 코드)·열쇠 줄·[이름 고치기]. */
function paintCard(card, p) {
  const ctx = ctxOf(card);
  const line = nameInfo(p, ctx);
  const el = card.querySelector('.model');
  el.textContent = line.text;
  el.className = `model ${line.state === 'NAMED' ? 'named' : 'muted'}`;
  const from = card.querySelector('.from');
  from.textContent = line.source || '';
  from.hidden = !line.source;
  card.querySelector('.fix').hidden = !fixable(line) || !!card.querySelector('.fix-form');
  card.querySelector('.keys').innerHTML = keyRows(p, unitOf(p, ctx.byNumber), ctx);
}

/**
 * 처음 보는 열쇠마다(처음 나온 폰 순서) 그 열쇠의 폰들. 0.0.14 결과는 이름이 하나도 없는 폰만 넣어요(스펙 8: 라벨 글씨·같은 모델 박스·
 * 이름표로 이름이 나온 박스는 이름을 붙이지 않아도 돼요). 다만 이름이 색 없는 모델 코드 이름뿐이고 상품 바코드가 처음 보는 것이면
 * 0.0.13처럼 상품 바코드 칸을 둬요: 라벨 글씨를 못 읽을 때(글씨 엔진을 못 쓰는 폰 등) 색을 적을 곳이에요(최종 검토 U3).
 * 옮기지 않을 박스(label_doubt: 상품 바코드가 옆 박스 것일 수 있어요)는 빼요. 다만 그 색 없는 이름이 같은 모델 코드 박스에서 옮긴 것(⑤)이면
 * 그 박스에도 칸을 둬요(후속 검토 P1): ⑤가 label_doubt 박스에 붙기 전(0.1.0-5까지)에는 이름이 없어서 칸이 있던 박스이고, 색을 적을 곳이 여기뿐이에요.
 * 상품 바코드 칸은 사진의 숫자와 같을 때만 저장하는 칸이에요([숫자가 달라요]도 있어요). 0.0.13과 예전 결과는 0.0.13 그대로예요.
 * 완성본: 네모 코드로 모델만 아는 폰(⑦)은 이름이 다 나온 것이 아니라서 넣어요(열쇠가 있으면 그 열쇠로 이름을 붙여요. 네모 코드만 읽힌 폰은 열쇠가 없어요).
 */
function namingNeeds(phones) {
  const needs = new Map();
  for (const p of phones) {
    const k = keysOf(p);
    if (labelled(p)) {
      const info = nameInfo(p);
      const colourless = info.from === 'code' && !info.name.colour && k.gtin && !book.has(k.gtin) && (!p.label_doubt || info.sameCode === true);
      if (info.state === 'NAMED' && !colourless && info.from !== 'matrix') continue;
    }
    const key = needsKeyOf(k);
    if (!key) continue;
    if (!needs.has(key)) needs.set(key, { key, phones: [] });
    needs.get(key).phones.push(p);
  }
  return [...needs.values()];
}

/** 이름 붙이기 칸 하나(열쇠 하나). 사진·대수·미리 채우기는 updateNaming이 해요. */
function namingCard(need) {
  const el = document.createElement('article');
  el.className = 'card naming';
  el.dataset.key = need.key;
  const code = isCode(need.key);
  // 모델 코드에 색이 하나뿐이면(0.0.14 결과의 code_one_colour) 색상도 적어요. 같은 코드의 폰은 모두 같은 값이에요.
  const oneColour = code && need.phones.some((p) => p.code_one_colour === true);
  const how = !code
    ? '사진의 상품 바코드 아래 숫자와 같을 때만 저장해 주세요.'
    : oneColour
      ? '갤럭시 모델 코드(번호 바코드 앞부분)예요. 이 모델 코드는 색이 하나라서 색상도 같이 적어요.'
      : '갤럭시 모델 코드(번호 바코드 앞부분)예요. 같은 코드에 색이 둘일 수 있어서 색상은 적지 않아요.';
  el.innerHTML = '<div class="title"></div><div class="photo-box"></div><div class="who muted small"></div>'
    + `<div class="key-line">열쇠 <strong>${esc(shownKey(need.key))}</strong> · ${how}</div>`
    + nameFields(!code || oneColour, { model: '', colour: '', capacity: '' })
    + `<div class="buttons"><button class="save primary">저장</button>${code ? '' : '<button class="drop">숫자가 달라요 · 이 폰은 모델 모름</button>'}</div>`
    + '<div class="msg error small"></div>';
  return el;
}

const PHOTO_MOVED = '사진의 폰이 바뀌어서 칸을 새로 채웠어요. 새 사진의 라벨을 보고 적어 주세요.';

/**
 * 이름 붙이기 칸의 대수·사진·미리 채우기. 사진은 그 열쇠의 폰 가운데 사진이 있는 첫 폰의 것(바뀔 때만 다시 불러와요).
 * 상품 바코드 칸은 그 사진의 폰의 모델 코드 이름(모델·용량)으로 미리 채워요: 색상만 더하면 돼요. 코드 이름에 색이 있어도 색은 미리 채우지 않아요
 * (설계 점검 1.4·2.5: 사진을 보고 적게 해요). 완성본: 그런 이름이 없고 그 폰의 네모 코드로 모델을 알면(matrix_name) 모델만 미리 채워요.
 * 사장님이 손대지 않은 칸은 지금 이름표로 맞춰요(코드의 이름을 고치면 따라 바뀌어요). 손댄 칸은 그대로 둬요.
 * [숫자가 달라요]로 사진의 폰이 바뀌면 적던 글도 지우고 새 폰 것으로 다시 채워요: 앞의 사진을 보고 적은 글이라서요.
 */
function updateNaming(el, need) {
  const first = need.phones.find((p) => p.photo) || need.phones[0];
  const numbers = need.phones.slice(0, 3).map((p) => p.number).join(', ');
  const more = need.phones.length > 3 ? ` 외 ${need.phones.length - 3}대` : '';
  el.querySelector('.title').textContent = `처음 보는 모델 · ${need.phones.length}대 (${numbers}${more})`;
  const moved = !!el.dataset.phone && el.dataset.phone !== first.number;
  el.dataset.phone = first.number;
  const box = el.querySelector('.photo-box');
  const photo = first.photo || '';
  if (box.dataset.for !== photo || !box.firstChild) {
    box.dataset.for = photo;
    box.innerHTML = photo ? `<img class="shot" alt="" data-photo="${esc(photo)}">` : '<div class="muted small">라벨 사진 없음</div>';
  }
  el.querySelector('.who').textContent = `${photo ? '사진의 폰' : '폰'}: ${first.brand} ${first.number}`;
  const code = isCode(need.key) ? null : keysOf(first).code;
  const named = (code && book.get(code)) || (labelled(first) && first.matrix_name && first.matrix_name.model ? { model: first.matrix_name.model, capacity: '' } : null);
  const from = named ? { model: named.model, colour: '', capacity: named.capacity } : { model: '', colour: '', capacity: '' };
  for (const [sel, value] of [['.in-model', from.model], ['.in-colour', from.colour], ['.in-capacity', from.capacity]]) {
    const input = el.querySelector(sel);
    if (!input) continue;
    if (moved) delete input.dataset.touched;
    if (!input.dataset.touched) input.value = value;
  }
  if (moved) el.querySelector('.msg').textContent = PHOTO_MOVED;
}

/** 이름 붙이기 칸들을 맞춰요: 있던 칸은 그대로 두고(적던 글과 사진이 남게) 대수만 고치고, 새 칸은 더하고, 다 된 칸은 빼요. */
function renderNaming(phones) {
  const list = $('naming-list');
  const needs = namingNeeds(phones);
  const old = new Map([...list.querySelectorAll('article.naming')].map((el) => [el.dataset.key, el]));
  for (const need of needs) {
    const el = old.get(need.key) || namingCard(need);
    old.delete(need.key);
    updateNaming(el, need);
    list.appendChild(el); // 처음 나온 폰 순서로(있던 칸은 자리만 옮겨요)
  }
  for (const el of old.values()) el.remove();
  $('naming').hidden = !needs.length;
}

/** 이름 칸에서 고를 수 있는 값(이름표에 있는 모델·색상). */
function renderLists() {
  const uniq = (pick) => [...new Set([...book.values()].map(pick).filter(Boolean))];
  $('dl-models').innerHTML = uniq((n) => n.model).map((v) => `<option value="${esc(v)}">`).join('');
  $('dl-colours').innerHTML = uniq((n) => n.colour).map((v) => `<option value="${esc(v)}">`).join('');
}

/** 이름표나 열쇠가 바뀌면 요약·카드의 모델 줄·이름 붙이기만 다시 그려요(라벨 사진은 다시 불러오지 않아요). */
function renderModels() {
  if (!current) return;
  const phones = current.scan.phones || [];
  $('sum-models').textContent = modelSummary(phones);
  for (const card of document.querySelectorAll('#units article.card[data-i]')) paintCard(card, phones[Number(card.dataset.i)]);
  renderNaming(phones);
  renderLists();
  const notice = bookNotice();
  $('model-msg').textContent = notice;
  $('model-msg').hidden = !notice;
  loadShots(); // 새로 생긴 이름 붙이기 칸의 사진만 불러와요(불러온 사진은 건너뛰어요)
}

/** 이름 칸의 글로 열쇠에 이름을 붙이거나 고쳐요. 됐으면 true. 모델이 빈칸이거나 거절되면 그 까닭을 칸 아래에 적어요. */
async function saveName(form, key) {
  const value = (sel) => ((form.querySelector(sel) || {}).value || '').trim();
  const msg = form.querySelector('.msg');
  const model = value('.in-model');
  if (!model) {
    msg.textContent = NO_MODEL;
    return false;
  }
  const btn = form.querySelector('button.save');
  btn.disabled = true;
  msg.textContent = '';
  try {
    // 모델 코드 열쇠의 칸에는 색상 칸이 없어서 빈 글이 가요(코틀린도 코드 열쇠의 색상은 버려요)
    applyBook(await invoke('plugin:boxscan|set_model', { key, model, colour: value('.in-colour'), capacity: value('.in-capacity') }));
    return true;
  } catch (e) {
    msg.textContent = String(e);
    return false;
  } finally {
    btn.disabled = false;
  }
}

// 첫 화면의 이름표 개수는 [처음으로]를 누를 때 고쳐요(showHome)
async function saveNaming(el) {
  if (await saveName(el, el.dataset.key)) renderModels();
}

/**
 * [숫자가 달라요 · 이 폰은 모델 모름]: 사진의 폰은 이 결과에서만 상품 바코드를 빼요(옆 박스 것이 붙었을 때).
 * 이름표는 바꾸지 않아요. 그 열쇠의 다른 폰이 남아 있으면 칸이 그 폰의 사진으로 바뀌어요.
 */
function dropPhone(el) {
  current.dropped.add(el.dataset.phone);
  renderModels();
}

/**
 * [이름 고치기]: 그 폰에 이름을 준 열쇠를 고쳐요. 같은 열쇠의 폰이 모두(다음에 찍는 박스도) 바뀐다고 알려요.
 * 상품 바코드의 이름이면(이름표의 것이든 같은 상품 바코드 박스에서 옮긴 것이든) [이 폰만 다른 모델이에요]도 줘요: 옆 박스의 상품 바코드가
 * 이 폰에 붙었을 때 이름표를 고치면 그 모델의 진짜 박스들이 모두 틀려지니까, 이 폰만 빼요. (모델 코드는 이 폰의 번호 바코드 것이라 확실해서 없어요.)
 * 자기 라벨의 이름(0.0.14)은 라벨 열쇠로 적어요(같은 라벨 박스 모두 바뀌어요). 단 용량이나 모델 숫자를 바꾸면 라벨을 잘못 읽은 것으로 보고
 * 0.0.13처럼 상품 바코드(없으면 모델 코드)로 적고 이 결과에서 이 박스의 라벨을 버려요(설계 점검 2.4, 저장할 때 saveFix가 갈라요).
 */
function openFix(card) {
  if (card.querySelector('.fix-form')) return;
  const ctx = ctxOf(card);
  const phones = ctx.scan.phones || [];
  const p = phones[Number(card.dataset.i)];
  const info = nameInfo(p, ctx);
  if (!fixable(info)) return;
  const form = document.createElement('div');
  form.className = 'fix-form';
  const buttons = ['<button class="save primary">저장</button>', '<button class="cancel">그만두기</button>'];
  let note;
  let fields = '';
  if (info.from === 'own') {
    form.dataset.own = '1';
    const k = keysOf(p, ctx);
    const backup = k.gtin || k.code; // 라벨을 잘못 읽었으면 적을 열쇠
    const where = backup ? `${KEY_NAME[keyType(backup)]} ${esc(shownKey(backup))}` : '';
    if (info.fixKey) {
      const n = phones.filter((q) => nameInfo(q, ctx).labelKey === info.fixKey).length;
      const what = galaxyLabelKey(info.fixKey) ? '용량이나 모델 숫자, 울트라·+·FE·엣지 같은 말을' : '용량이나 모델 숫자를';
      note = `라벨 열쇠 ${esc(info.fixKey)}의 이름이에요. 고치면 같은 라벨 박스 모두 바뀌어요(이 결과의 ${n}대, 다음에 찍는 박스도). `
        + (backup
          ? `${what} 바꾸면 라벨 글씨를 잘못 읽은 것으로 보고, ${where}로 적고 이 결과에서 이 박스의 라벨 글씨 이름은 빼요.`
          : `${what} 바꾸면 라벨 글씨를 잘못 읽은 것으로 보고 이 결과에서 이 박스의 라벨 글씨 이름만 빼요(이 박스는 이름을 적을 바코드 열쇠가 없어요).`);
    } else if (backup) {
      note = `이 박스의 라벨 글씨 이름이에요. 라벨의 부품 번호를 못 읽어서 ${where}로 적어요: 같은 열쇠의 박스가 모두 바뀌고, 이 결과에서 이 박스의 라벨 글씨 이름은 빼요.`;
    } else {
      note = '이 박스의 라벨 글씨 이름이에요. 이름을 적을 열쇠(라벨의 부품 번호·상품 바코드)가 없어서 고친 이름을 기억할 수 없어요. '
        + '라벨 글씨가 틀렸으면 [라벨 글씨 이름 빼기]를 누르세요: 이 결과에서 이 박스는 모델 모름이 돼요.';
      buttons[0] = '<button class="reject primary">라벨 글씨 이름 빼기</button>';
    }
    if (info.fixKey || backup) fields = nameFields(!!info.fixKey || keyType(backup) !== 'code' || p.code_one_colour === true, info.name);
  } else {
    const key = info.fixKey;
    form.dataset.key = key;
    const n = phones.filter((q) => {
      const other = nameInfo(q, ctx);
      return other.from !== 'own' && other.fixKey === key;
    }).length;
    const only = info.from === 'gtin';
    note = `${info.source === FROM.SAME ? '같은 모델 박스의 라벨 글씨에서 옮긴 이름이에요. ' : ''}`
      + `열쇠 ${esc(shownKey(key))}의 이름이에요. 고치면 이 결과의 같은 모델 ${n}대가 모두 바뀌고, 다음에 찍는 같은 열쇠의 박스도 바뀌어요.`
      + (only ? ' 이 폰만 다른 모델이면(옆 박스의 상품 바코드가 붙었을 때) [이 폰만 다른 모델이에요]를 누르세요: 이름표는 그대로 두고 이 결과에서 이 폰의 상품 바코드만 빼요.' : '');
    fields = nameFields(keyType(key) !== 'code' || p.code_one_colour === true, info.name);
    if (only) buttons.push('<button class="only">이 폰만 다른 모델이에요</button>');
  }
  form.innerHTML = `<div class="note small">${note}</div>${fields}<div class="buttons">${buttons.join('')}</div><div class="msg error small"></div>`;
  card.querySelector('.model-row').after(form);
  card.querySelector('.fix').hidden = true;
}

/** [이 폰만 다른 모델이에요]: 이 결과에서 이 폰만 상품 바코드를 빼요([숫자가 달라요]와 같아요. 이름표는 그대로예요). */
function dropOne(card) {
  const ctx = ctxOf(card);
  ctx.dropped.add((ctx.scan.phones || [])[Number(card.dataset.i)].number);
  const form = card.querySelector('.fix-form');
  if (form) form.remove();
  refreshCtx(ctx);
}

/**
 * 고친 이름 저장. 자기 라벨의 이름이면: 용량과 모델 숫자가 라벨과 같으면 라벨 열쇠로, 아니면(또는 부품 번호를 못 읽은 아이폰이면)
 * 상품 바코드(없으면 모델 코드)로 적고 이 결과에서 이 박스의 라벨을 버려요. 적을 열쇠가 없으면 라벨만 버려요(설계 점검 2.4).
 */
async function saveFix(card) {
  const form = card.querySelector('.fix-form');
  const ctx = ctxOf(card);
  const p = (ctx.scan.phones || [])[Number(card.dataset.i)];
  let ok;
  if (form.dataset.own) {
    const value = (sel) => ((form.querySelector(sel) || {}).value || '').trim();
    const typed = { model: value('.in-model'), colour: value('.in-colour'), capacity: value('.in-capacity') };
    if (!typed.model) {
      form.querySelector('.msg').textContent = NO_MODEL;
      return;
    }
    const k = keysOf(p, ctx);
    const backup = k.gtin || k.code;
    if (p.label.key && sameLabel(p.label, typed)) {
      ok = await saveName(form, p.label.key);
    } else if (backup) {
      ok = await saveName(form, backup);
      if (ok) ctx.rejected.add(p.number);
    } else {
      ctx.rejected.add(p.number);
      ok = true;
    }
  } else {
    ok = await saveName(form, form.dataset.key);
  }
  if (ok) {
    form.remove();
    refreshCtx(ctx);
  }
}

/** [라벨 글씨 이름 빼기]: 이름을 적을 열쇠가 없는 박스의 라벨 글씨가 틀렸을 때, 이 결과에서만 그 라벨을 버려요. */
function rejectLabel(card) {
  const ctx = ctxOf(card);
  ctx.rejected.add((ctx.scan.phones || [])[Number(card.dataset.i)].number);
  const form = card.querySelector('.fix-form');
  if (form) form.remove();
  refreshCtx(ctx);
}

function closeFix(card) {
  const form = card.querySelector('.fix-form');
  if (form) form.remove();
  paintCard(card, (ctxOf(card).scan.phones || [])[Number(card.dataset.i)]);
}

// ---- 첫 화면의 모델 이름표 ----

function renderBookLine() {
  $('book-line').textContent = bookInfo.loaded ? `모델 이름표 ${book.size}개` : bookInfo.error ? '모델 이름표를 읽지 못했어요' : '모델 이름표를 읽는 중…';
  const alert = bookInfo.loaded ? [bookInfo.locked ? BOOK_LOCKED : '', bookInfo.bad ? BOOK_BAD : ''].filter(Boolean).join(' ') : bookInfo.error;
  $('book-alert').textContent = alert;
  $('book-alert').hidden = !alert;
  // 0.0.14: 라벨에서 배운 이름(찍는 화면이 [완료]할 때 두 박스 넘게 같게 읽힌 이름을 적어 둬요). [지우기]로 모두 지울 수 있어요.
  $('learned-box').hidden = !bookInfo.loaded;
  $('learned-line').textContent = `라벨에서 배운 이름 ${bookInfo.learned || 0}개`;
  const forget = $('btn-learned-forget');
  forget.hidden = !bookInfo.learned;
  delete forget.dataset.armed;
  forget.textContent = '지우기';
  if (!$('book-list').hidden) renderBookList();
}

function renderBookList() {
  const entries = [...book.entries()];
  $('book-list').innerHTML = entries.length
    ? entries.map(([key, n]) => `<div class="entry" data-key="${esc(key)}"><div class="grow"><strong>${esc(nameText(n))}</strong>`
      + `<div class="muted small">${esc(shownKey(key))} · ${KEY_NAME[keyType(key)]}</div></div>`
      + '<button class="del">지우기</button></div>').join('')
    : '<p class="muted small">아직 이름표가 없어요. 결과 화면에서 처음 보는 모델에 이름을 붙이면 여기에 쌓여요.</p>';
}

/** [이름표 보내기]: 이름표 글을 카톡 등으로 보내고 복사도 해 둬요(다른 폰의 [이름표 넣기]에 붙여 넣으면 돼요). */
async function sendBook() {
  const msg = $('book-msg');
  if (!bookInfo.loaded && !(await ensureBook())) {
    msg.textContent = '이름표를 읽지 못해서 보낼 수 없어요.';
    return;
  }
  if (!book.size) {
    msg.textContent = '보낼 이름표가 없어요.';
    return;
  }
  try {
    await invoke('plugin:boxscan|share', { text: bookInfo.text, paths: [], title: '모델 이름표 보내기', copy: true });
    msg.textContent = `이름표 ${book.size}개를 보내요. 복사도 해 뒀어요: 다른 폰의 [이름표 넣기]에 붙여 넣으면 돼요.`;
  } catch (e) {
    msg.textContent = String(e);
  }
}

function importLine(r) {
  const parts = [`새 이름 ${r.added}개`, r.changed ? `바꾼 이름 ${r.changed}개` : '', `이미 있던 이름 ${r.same}개`, r.skipped ? `못 읽은 줄 ${r.skipped}개` : ''];
  let line = `넣었어요: ${parts.filter(Boolean).join(' · ')}.`;
  if (r.conflicts) line += ` 이미 다른 이름이 붙은 열쇠 ${r.conflicts}개는 그대로 두었어요(이 폰에서 고친 이름일 수 있어요). 넣은 이름으로 바꾸려면 [넣은 이름으로 바꾸기]를 누르세요.`;
  return line;
}

/** [이름표 넣기]: 붙여 넣은 글을 이름표에 더해요. 이미 다른 이름이 있는 열쇠는 [넣은 이름으로 바꾸기]를 눌러야 바꿔요. */
async function importBook(replace) {
  const msg = $('book-msg');
  const text = replace ? lastImport : $('book-text').value;
  if (!text.trim()) {
    msg.textContent = '넣을 이름표 글을 붙여 넣어 주세요.';
    return;
  }
  const btn = replace ? $('btn-book-replace') : $('btn-book-import-go');
  btn.disabled = true;
  try {
    const reply = await invoke('plugin:boxscan|import_models', { text, replace });
    applyBook(reply);
    lastImport = text;
    msg.textContent = importLine(reply);
    $('btn-book-replace').hidden = replace || !reply.conflicts;
    renderBookLine();
  } catch (e) {
    msg.textContent = String(e);
  } finally {
    btn.disabled = false;
  }
}

/**
 * 라벨 사진을 작게 불러와요. 하나씩 차례로(한꺼번에 부르면 오래된 폰이 버거워요), 같은 사진은 한 번만.
 * 이미 불러온 사진은 건너뛰어요(이름을 저장해서 이름 붙이기 칸이 바뀌어도 다시 안 불러요).
 */
async function loadShots() {
  const run = ++shotRun;
  const cache = new Map();
  for (const img of document.querySelectorAll('img.shot[data-photo]')) {
    if (run !== shotRun) return; // 다른 결과 화면으로 바뀌었어요
    if (img.getAttribute('src')) continue;
    const path = img.dataset.photo;
    try {
      if (!cache.has(path)) cache.set(path, (await invoke('plugin:boxscan|thumb', { path, side: 480 })).data);
      if (run !== shotRun) return;
      // 그 사이에 눌러서 크게(선명한 것으로) 바꿨으면 덮어쓰지 않아요
      if (!img.dataset.full) img.src = cache.get(path);
    } catch (e) {
      const note = document.createElement('div');
      note.className = 'muted small';
      note.textContent = '라벨 사진을 열지 못했어요';
      img.replaceWith(note);
    }
  }
}

/** 라벨 사진을 누르면 크게(선명한 것으로 다시 불러와요), 다시 누르면 작게. */
async function toggleShot(img) {
  img.classList.toggle('big');
  if (!img.classList.contains('big') || img.dataset.full || img.dataset.loading) return;
  img.dataset.loading = '1';
  try {
    img.src = (await invoke('plugin:boxscan|thumb', { path: img.dataset.photo, side: 1200 })).data;
    img.dataset.full = '1'; // 선명한 것을 받았을 때만 표시해요(실패하면 다음에 다시 해 봐요)
  } catch (e) {
    // 작은 그림이라도 그대로 보여 줘요
  } finally {
    delete img.dataset.loading;
  }
}

/**
 * 바코드만으로 모델을 알 수 있는 폰이 얼마나 되는지(다음 단계의 배분 추천·입고 요청이 "모델+용량+색상"을 알아야 해서 0단계에서 재요).
 * - 모델 코드: 그 번호의 바코드 앞부분에 들어 있는 것(갤럭시 "SMS942EV"). 확실해요.
 * - 상품 바코드: 가까이에서 같이 읽힌 것(880…, 0195951…). 옆 박스 것일 수도 있어서 참고용이에요.
 */
function identStats(phones, byNumber) {
  const brands = {};
  for (const p of phones) {
    const u = byNumber.get(p.number) || byNumber.get(p.original);
    const b = brands[p.brand] || (brands[p.brand] = { phones: 0, code: 0, ean: 0, any: 0 });
    b.phones += 1;
    if (u && u.code) b.code += 1;
    if (u && u.ean) b.ean += 1;
    if (u && (u.code || u.ean)) b.any += 1;
  }
  return brands;
}

function showResult(notice = '') {
  const { scan, analysis } = current;
  $('recovered').textContent = notice;
  $('recovered').hidden = !notice;
  const phones = scan.phones || [];
  const count = (b) => phones.filter((p) => p.brand === b).length;
  $('sum-count').textContent = `${phones.length}대 · 아이폰 ${count('아이폰')} · 갤럭시 ${count('갤럭시')}`;
  if (scan.mode === 'photos') {
    const unread = scan.photo_reads.filter((p) => !p.found).length;
    const failed = scan.failed_photos || 0;
    $('sum-time').textContent = `사진 ${scan.photo_reads.length + failed}장`
      + `${unread ? ` · 번호를 못 읽은 사진 ${unread}장` : ''}${failed ? ` · 열지 못한 사진 ${failed}장` : ''}`;
  } else {
    $('sum-time').textContent = `찍은 시간 ${seconds(scan.duration_ms)}${phones.length ? ` · 한 대에 ${seconds(scan.duration_ms / phones.length)}` : ''}`;
  }

  const byNumber = new Map(analysis.units.map((u) => [u.rep_no, u]));
  current.byNumber = byNumber;
  current.dropped = current.dropped || new Set(); // [이 폰은 모델 모름]을 누른 폰(이 결과에서만)
  current.rejected = current.rejected || new Set(); // 자기 라벨 글씨를 버린 폰(이 결과에서만, 0.0.14)
  // 바코드만으로 모델을 알 수 있는 폰의 수(0단계 확인 항목): 화면에는 모델별 대수를 보여 주고, 이것은 보고서에만 넣어요
  current.ident = identStats(phones, byNumber);
  $('units').innerHTML = phones.length
    ? phones.map((p, i) => phoneCard(p, i, unitOf(p, byNumber))).join('')
    : '<p class="muted">목록이 비어 있어요.</p>';
  $('naming-list').innerHTML = '';
  renderModels();
  // 이름표를 아직 못 읽었으면(앱이 켜지자마자 되살린 결과 등) 읽는 대로 이름을 채워요. 결과는 기다리지 않고 먼저 보여 줘요.
  if (!bookInfo.loaded) {
    const shown = current;
    ensureBook().then(() => {
      if (current === shown) renderModels();
      renderBookLine();
    });
  } else {
    refreshLearned(); // 이 결과를 [완료]할 때 배운 이름이 바뀌었을 수 있어요
  }

  // 공용 규칙이 찾았는데 목록에 없는 번호(지웠거나, 찍는 화면이 놓친 것) — 시험 단계 확인용
  const listed = new Set(phones.flatMap((p) => [p.number, p.original].filter(Boolean)));
  const missing = analysis.units.filter((u) => !listed.has(u.rep_no));
  const raws = (scan.reads || []).map((r) => r.raw);
  $('not-phone').innerHTML = (missing.length
    ? `<article class="card grey"><div class="title">목록에 없는 번호 ${missing.length}개 (지웠거나 놓친 것)</div>${missing.map((u) => `<div>${esc(u.rep_no)}</div>`).join('')}</article>`
    : '')
    + `<details class="raw-all"><summary>읽은 바코드 원문 ${raws.length}개</summary>${raws.map((r) => `<div>${esc(r)}</div>`).join('')}</details>`;

  // 번호와 사진 보내기: 사진이 붙은 폰이 몇 대인지 미리 알려 줘요
  const withPhoto = phones.filter((p) => p.photo).length;
  sendFrom = 0;
  $('btn-send-reset').hidden = true;
  $('btn-send').textContent = '번호와 사진 보내기';
  $('btn-send').disabled = !phones.length;
  $('send-msg').textContent = phones.length
    ? `${SEND_HINT} 라벨 사진이 있는 폰 ${withPhoto}대${withPhoto < phones.length ? ` · 없는 폰 ${phones.length - withPhoto}대` : ''}.`
    : '';
  $('note').value = '';
  $('note-box').hidden = true;
  $('share-msg').textContent = SHARE_HINT;
  for (const m of document.querySelectorAll('main')) m.hidden = m.id !== 'result';
  window.scrollTo(0, 0);
}

// 한 번에 보내는 사진 수. 카톡은 사진을 한 번에 30장까지 묶어 보내서, 넘으면 나눠 보내요.
const SEND_BATCH = 30;
// 나눠 보내는 중이면 다음에 보낼 사진의 자리(0이면 처음부터)
let sendFrom = 0;

function sendButtonText(total) {
  if (total <= SEND_BATCH || sendFrom === 0) return '번호와 사진 보내기';
  return `다음 사진 보내기 (${sendFrom + 1}~${Math.min(sendFrom + SEND_BATCH, total)}번째 / ${total}장)`;
}

/**
 * 번호와 사진 같이 보내기(사장님 요청): 폰마다 번호가 읽힌 순간의 라벨 사진 + 번호 목록(글).
 * 사진이 30장을 넘으면 30장씩 나눠 보내요: 처음에는 글과 첫 30장, 그다음부터는 버튼을 다시 눌러 다음 묶음.
 */
async function sendNumbers() {
  if (!current) return;
  const msg = $('send-msg');
  const phones = current.scan.phones || [];
  if (!phones.length) return;
  const btn = $('btn-send');
  btn.disabled = true;
  try {
    // 글: 폰마다 `번호. 모델` 줄, 빈 줄, 일련번호만 있는 줄(이름이 없으면 그 번호 바코드의 모델 코드), 이름이 있으면 모델별 대수.
    // 사진: 같은 사진에 여러 대가 있으면 한 번만.
    const listed = phones.map((p) => {
      const k = keysOf(p);
      return { ...p, code: k.code, gtin: k.gtin, name: nameOfPhone(p) };
    });
    let text;
    try {
      text = await invoke('share_text', { phones: listed, analysis: current.analysis });
    } catch (e) {
      // 글을 못 만들어도 번호는 보내요(이름이 있으면 이름까지)
      const model = (p) => (!p.name ? p.brand : p.name.startsWith(p.brand) ? p.name : `${p.brand} ${p.name}`);
      text = [`굳폰 재고 ${phones.length}대`, ...listed.map((p, i) => `${i + 1}. ${model(p)}\n\n${p.number}`)].join('\n\n');
    }
    const all = [...new Set(phones.map((p) => p.photo).filter(Boolean))];
    if (sendFrom >= all.length) sendFrom = 0;
    const first = sendFrom === 0;
    const paths = all.slice(sendFrom, sendFrom + SEND_BATCH);
    const title = all.length > SEND_BATCH
      ? `사진 보내기 (${sendFrom + 1}~${sendFrom + paths.length} / ${all.length}장)`
      : '번호와 사진 보내기';
    // 번호 목록(글)은 첫 묶음에만 싣고, 복사는 매번 해 둬요(어느 묶음 뒤에든 붙여 넣을 수 있게).
    const sent = await invoke('plugin:boxscan|share', { text: first ? text : `(이어서) 굳폰 재고 사진 ${sendFrom + 1}~${sendFrom + paths.length}번째`, paths, title, copy: first });
    const n = sent && typeof sent.files === 'number' ? sent.files : paths.length;
    sendFrom += paths.length;
    const left = all.length - sendFrom;
    if (!all.length) {
      msg.textContent = '라벨 사진이 없어서 번호 목록만 보내요. 번호 목록은 복사도 해 뒀어요.';
    } else if (left > 0) {
      msg.textContent = `사진 ${n}장을 보내요(전체 ${all.length}장 중 ${sendFrom}장까지). 카톡은 한 번에 30장까지라 나눠 보내요. `
        + '보낸 뒤에 버튼을 한 번 더 누르면 다음 사진이 가요. 번호 목록은 복사해 뒀어요.';
    } else {
      msg.textContent = `${first ? `사진 ${n}장과 번호 목록을 보내요.` : `마지막 사진 ${n}장을 보내요.`} 보낼 곳을 골라 주세요. `
        + '번호 목록은 복사도 해 뒀어요: 카톡에 사진만 가면 채팅창에 붙여 넣으면 돼요.';
      sendFrom = 0;
    }
    btn.textContent = sendButtonText(all.length);
    // 보낼 곳을 고르다 취소했을 수도 있어요(앱은 실제로 보냈는지 알 수 없어요). 나눠 보내는 중에는 처음부터 다시 보낼 수 있게 해요.
    $('btn-send-reset').hidden = sendFrom === 0;
  } catch (e) {
    msg.textContent = String(e);
  } finally {
    btn.disabled = false;
  }
}

function buildReport() {
  const { scan, analysis } = current;
  return {
    app: APP_VERSION,
    mode: scan.mode || 'live',
    // 임시로 적어 둔 목록을 되살린 결과인지([완료]로 끝낸 것이 아님)
    draft: !!scan.draft,
    device: scan.device,
    duration_ms: scan.duration_ms,
    phones: scan.phones || [],
    photos: scan.photos || [],
    // 사진 파일에서 읽기: 사진마다 크기·읽는 시간·읽은 바코드(어느 사진이 안 읽혔는지 보려고)
    photo_reads: scan.photo_reads || [],
    failed_photos: scan.failed_photos || 0,
    // 바코드만으로 모델을 알 수 있는 폰의 수(브랜드별): 다음 단계 설계에 쓰는 0단계 확인 항목
    ident: current.ident || {},
    // 폰마다 모델 열쇠와 이름(같은 라벨 칸이 맞게 붙였는지 사장님 보고서로 다시 재요). dropped = [이 폰은 모델 모름],
    // source = 이름이 어디서 왔는지(라벨 글씨·같은 모델 박스·이름표), label_rejected = 사장님이 자기 라벨 글씨를 버림(0.0.14)
    models: (scan.phones || []).map((p) => {
      const k = keysOf(p);
      const info = nameInfo(p);
      return { number: p.number, code: k.code, gtin: k.gtin, doubt: k.doubt, keyed: k.keyed, dropped: k.dropped,
        name: info.state === 'NAMED' ? info.text : null, source: info.source, label_rejected: !!(current.rejected && current.rejected.has(p.number)) };
    }),
    book_size: book.size,
    learned: bookInfo.learned || 0,
    // 0.0.14 라벨 글씨: 열쇠별로 옮길 이름, 번호마다 읽은 횟수·표·의심·처음 읽은 글(가린 것), 글씨 읽기 상태
    label_keys: scan.label_keys || null,
    labels: scan.labels || null,
    text: scan.text || null,
    reads: scan.reads,
    analysis,
    note: $('note').value.trim(),
  };
}

async function share() {
  if (!current) return;
  const msg = $('share-msg');
  try {
    msg.textContent = '보고서를 만드는 중…';
    const path = await invoke('save_report', { dir: current.scan.scans_dir, report: buildReport() });
    // 보고서 + 찍은 사진·저장한 화면 + 폰마다 남긴 라벨 사진(앱이 그 순간 본 것을 확인하려고)
    const shots = (current.scan.phones || []).map((p) => p.photo).filter(Boolean);
    const paths = [...new Set([path, ...(current.scan.photos || []), ...shots])];
    const model = current.scan.device?.model || '폰';
    await invoke('plugin:boxscan|share', {
      text: `굳폰 재고 시험 결과 · ${model} · ${(current.scan.phones || []).length}대`,
      paths,
    });
    msg.textContent = '보낼 곳을 골라 주세요(카톡 → 나와의 채팅).';
  } catch (e) {
    msg.textContent = String(e);
  }
}

$('btn-live').addEventListener('click', start);
$('btn-import').addEventListener('click', importPhotos);
$('btn-again').addEventListener('click', showHome);
$('btn-note').addEventListener('click', () => {
  $('note-box').hidden = false;
  $('note').focus();
});
$('btn-share').addEventListener('click', share);
$('btn-send').addEventListener('click', sendNumbers);
$('btn-send-reset').addEventListener('click', () => {
  sendFrom = 0;
  $('btn-send').textContent = '번호와 사진 보내기';
  $('btn-send-reset').hidden = true;
  $('send-msg').textContent = '처음 사진부터 다시 보내요. [번호와 사진 보내기]를 누르세요.';
});
// 결과 화면(과 입고 2/3 목록)의 누르기: 라벨 사진 크게·작게, 용량 단추, 이름 저장, [숫자가 달라요 · 이 폰은 모델 모름], [이름 고치기], [라벨 글씨 이름 빼기]
function cardClick(e) {
  const t = e.target;
  const img = t.closest('img.shot');
  if (img && img.dataset.photo) {
    toggleShot(img);
    return;
  }
  const chip = t.closest('button.chip');
  if (chip) {
    const form = chip.closest('.fix-form, article.naming');
    if (form) {
      const input = form.querySelector('.in-capacity');
      input.value = chip.dataset.cap;
      input.dataset.touched = '1'; // 고른 용량은 미리 채우기가 덮지 않아요
    }
    return;
  }
  const save = t.closest('button.save');
  if (save) {
    const naming = save.closest('article.naming');
    if (naming) saveNaming(naming);
    else saveFix(save.closest('article.card'));
    return;
  }
  const drop = t.closest('button.drop');
  if (drop) {
    dropPhone(drop.closest('article.naming'));
    return;
  }
  const only = t.closest('button.only');
  if (only) {
    dropOne(only.closest('article.card'));
    return;
  }
  const reject = t.closest('button.reject');
  if (reject) {
    rejectLabel(reject.closest('article.card'));
    return;
  }
  const fix = t.closest('button.fix');
  if (fix) {
    openFix(fix.closest('article.card'));
    return;
  }
  const cancel = t.closest('button.cancel');
  if (cancel) closeFix(cancel.closest('article.card'));
}
$('result').addEventListener('click', cardClick);
// 이름 붙이기 칸에 사장님이 적은 칸은 표시해 둬요(미리 채운 이름이 바뀌어도 적은 글은 그대로 둬요)
$('result').addEventListener('input', (e) => {
  if (e.target.closest('article.naming')) e.target.dataset.touched = '1';
});

// 첫 화면의 모델 이름표
$('btn-book-view').addEventListener('click', () => {
  const list = $('book-list');
  list.hidden = !list.hidden;
  $('btn-book-view').textContent = list.hidden ? '이름표 보기' : '이름표 닫기';
  if (!list.hidden) renderBookList();
  if (!bookInfo.loaded) ensureBook().then(renderBookLine);
});
$('btn-book-send').addEventListener('click', sendBook);
$('btn-book-import').addEventListener('click', () => {
  $('book-import').hidden = !$('book-import').hidden;
  if (!$('book-import').hidden) $('book-text').focus();
});
$('btn-book-import-go').addEventListener('click', () => importBook(false));
$('btn-book-replace').addEventListener('click', () => importBook(true));
// 지우기는 두 번 눌러야 해요(잘못 눌러 지우지 않게)
$('book-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('button.del');
  if (!btn) return;
  if (!btn.dataset.armed) {
    btn.dataset.armed = '1';
    btn.textContent = '한 번 더 누르면 지워요';
    return;
  }
  btn.disabled = true;
  try {
    applyBook(await invoke('plugin:boxscan|set_model', { key: btn.closest('.entry').dataset.key, model: '', colour: '', capacity: '' }));
    $('book-msg').textContent = '이름표에서 지웠어요.';
    renderBookLine();
  } catch (err) {
    $('book-msg').textContent = String(err);
    btn.disabled = false;
  }
});

// [지우기](라벨에서 배운 이름): 두 번 눌러야 해요. 사장님이 붙인 이름표(models.txt)는 그대로예요.
$('btn-learned-forget').addEventListener('click', async () => {
  const btn = $('btn-learned-forget');
  if (!btn.dataset.armed) {
    btn.dataset.armed = '1';
    btn.textContent = '한 번 더 누르면 배운 이름을 모두 지워요';
    return;
  }
  btn.disabled = true;
  try {
    applyBook(await invoke('plugin:boxscan|forget_learned'));
    renderBookLine();
    $('book-msg').textContent = '라벨에서 배운 이름을 모두 지웠어요. 사장님이 붙인 이름표는 그대로예요.';
  } catch (err) {
    $('book-msg').textContent = String(err);
    delete btn.dataset.armed;
    btn.textContent = '지우기';
  } finally {
    btn.disabled = false;
  }
});

// 앱이 켜질 때: 결과 화면이 받지 못한 결과가 있으면 되살려요.
// (결과를 받을 화면이 그 사이에 새로 만들어졌거나, 찍는 중에 앱이 꺼진 경우예요. 찍던 목록을 잃지 않게 해요.)
// 확인하고 되살리는 동안에는 [찍기 시작]·[사진에서 읽기]를 잠가 둬요: 그 사이에 새로 찍기 시작하면 되살릴 목록과 엇갈려요.
// 못 받은 결과가 둘 이상이면 한 번에 하나씩 보여 줘요: 하나를 보고 [처음으로]를 누르면 다음 것을 확인해요.
const RECOVER_WAIT_MS = 4000;
// 물었는데 답을 못 받으면(오류가 났거나 끝내 안 옴) [처음으로]를 누를 때 다시 물어요. 연달아 이만큼 못 받으면 그만 물어요:
// 답이 안 오는 폰에서 돌아올 때마다 버튼이 몇 초씩 잠기면 안 되니까요.
const RECOVER_TRIES = 3;
let unanswered = 0;
// 지금까지 물은 횟수. 가장 나중에 물은 것의 답만 "더 없다"고 정할 수 있어요:
// 옛 물음의 답이 뒤늦게 와서 "더 없음"으로 바꿔 버리면, 그 사이에 알게 된 "더 있을 수 있음"이 지워져요.
let asks = 0;

function missed() {
  unanswered += 1;
  recheck = unanswered < RECOVER_TRIES;
}

async function recover() {
  if (busy) return;
  recheck = false;
  const asked = ++asks;
  setBusy(true);
  let mine = true; // 이 확인이 잠금을 쥐고 있는지
  // 답이 끝내 안 와도 앱은 쓸 수 있게, 기다리는 것은 여기까지만 해요. (답이 온 뒤 되살리는 동안에는 풀지 않아요.)
  const timer = setTimeout(() => {
    mine = false;
    setBusy(false);
    missed();
  }, RECOVER_WAIT_MS);
  try {
    let pending;
    try {
      pending = await invoke('plugin:boxscan|pending_result');
    } catch (e) {
      if (mine) missed(); // 기다리다 그만둔 뒤에 온 오류는 이미 셌어요
      // 다시 물어볼 수 있는 동안에는 앱을 끄라고 하지 않아요: 완전히 끄면 파일에 못 적고 앱이 들고 있던 목록(저장 공간이 꽉 찬 폰)이 사라져요.
      showError(unanswered < RECOVER_TRIES
        ? `앞에서 찍던 목록이 남아 있는지 확인하지 못했어요. 다음에 [처음으로]를 누를 때 다시 확인해요. (${e})`
        : `앞에서 찍던 목록이 남아 있는지 확인하지 못했어요. 찍던 목록이 있었다면 앱을 완전히 껐다가 다시 켜 주세요. (${e})`);
      return;
    } finally {
      clearTimeout(timer);
    }
    unanswered = 0;
    // 이미 띄운 결과가 또 왔으면(받았다는 알림이 못 갔거나 폰에서 지워지지 않음) 다시 띄우지 않아요
    const live = fresh(pending && pending.live);
    const imported = live ? null : fresh(pending && pending.import);
    const more = !!(live || imported);
    // 하나를 보여 줬으면(보여 줄 것이 있으면) 더 있을 수 있어요. 옛 물음의 늦은 답은 "더 있을 수 있음"으로 올리기만 하고 내리지는 못해요.
    const settle = () => {
      recheck = asked === asks ? more : recheck || more;
    };
    // 폰에 남아 있지만 읽지 못한 결과가 있으면 알려 줘요(지우지는 않았어요). 답이 늦게 와서 화면을 바꾸지 않을 때에도 알림은 남겨요:
    // 폰은 깨진 파일을 한 번만 세고 옆으로 치워서, 지금 알리지 않으면 다시 물어도 나오지 않아요. (알림은 첫 화면에 있어요.)
    if (pending && pending.unreadable) {
      showError(`폰에 남아 있는 앞의 결과 ${pending.unreadable}개를 읽지 못했어요. 파일이 깨졌거나, 앱을 새 판으로 바꾼 직후라면 예전 판에서 찍은 것이라 그럴 수 있어요.`);
    }
    if (!mine) {
      // 답이 너무 늦게 왔어요. 그 사이에 다른 것을 시작했거나 결과를 보고 있으면 화면을 바꾸지 않아요.
      // 지우지 않았으니 잃지는 않아요: [처음으로]를 누를 때 다시 확인해요.
      if (busy || !$('result').hidden) {
        settle();
        return;
      }
      mine = true;
      setBusy(true);
    }
    try {
      if (live) await openLiveResult(live, pendingNotice(live));
      else if (imported) await openImportResult(imported, IMPORT_PENDING_NOTICE);
      settle();
    } catch (e) {
      showError(`앞에서 찍은 결과를 화면에 띄우지 못했어요. 결과는 폰에 남아 있어요. (${e})`);
    }
  } finally {
    if (mine) setBusy(false);
  }
}

// ---- 1단계 입고 2/3이 0단계 카드를 그대로 빌려 써요(컨트롤러 결정 a) ----
// 목록(요소)마다 맥락 {scan: {phones, label_keys}, dropped, rejected, byNumber, el, onChange}. 카드 단추는 ctxOf(card)로 자기 목록의 맥락을 써요.
const phoneLists = new WeakMap();

/** 카드의 맥락: 입고 2/3 목록 안이면 그 목록의 것, 아니면 0단계 결과(current). */
function ctxOf(card) {
  const box = card && card.closest('[data-gp0-list]');
  return (box && phoneLists.get(box)) || current;
}

/** 이름표와 라벨 표시로 만든 맥락(DOM·current를 안 만져요). */
function ctxFrom(phones, labelKeys, marks) {
  return {
    scan: { phones: phones || [], label_keys: labelKeys || {} },
    dropped: new Set((marks && marks.dropped) || []),
    rejected: new Set((marks && marks.rejected) || []),
    byNumber: new Map(),
  };
}

const marksOf = (ctx) => ({ dropped: [...ctx.dropped], rejected: [...ctx.rejected] });

/** 그 폰의 보이는 이름(nameInfo의 답 {text, state, name, fixKey, labelKey, …}). DOM과 current를 안 만지는 순수 함수예요. */
function phoneName(p, labelKeys, marks) {
  return nameInfo(p, ctxFrom([p], labelKeys, marks));
}

/** 목록의 카드 모델 줄을 다시 칠해요. */
function repaintList(ctx) {
  for (const card of ctx.el.querySelectorAll('article.card[data-i]')) paintCard(card, ctx.scan.phones[Number(card.dataset.i)]);
  renderLists();
}

/** 이름을 고치거나 표시를 바꾼 뒤: 0단계 결과면 예전처럼, 입고 2/3 목록이면 다시 칠하고 onChange(marks). */
function refreshCtx(ctx) {
  if (ctx === current) {
    renderModels();
    return;
  }
  repaintList(ctx);
  if (ctx.onChange) ctx.onChange(marksOf(ctx));
}

/**
 * [el]에 폰 카드들을 0단계 결과 화면처럼 그려요([이름 고치기]·[이 폰은 모델 모름]도). 이름표에 적거나 표시를 바꾸면 onChange(marks).
 * `data.fold`(입고 2/3)면 카드의 기술 줄과 사진을 접어 둬요.
 */
function renderPhones(el, data, onChange) {
  const ctx = ctxFrom(data.phones, data.label_keys, data.marks);
  ctx.el = el;
  ctx.onChange = onChange;
  phoneLists.set(el, ctx);
  el.dataset.gp0List = '1';
  const phones = ctx.scan.phones;
  el.innerHTML = phones.length ? phones.map((p, i) => phoneCard(p, i, undefined, !!data.fold)).join('') : '<p class="muted">목록이 비어 있어요.</p>';
  repaintList(ctx);
  if (!el.dataset.gp0Wired) {
    el.dataset.gp0Wired = '1';
    el.addEventListener('click', cardClick);
  }
  loadShots();
  return ctx;
}

// 시작은 1단계(ui/inv/main.js)가 맡아요: 되살리기(recover)·이름표 읽기(ensureBook)를 거기서 불러요.
window.gp0 = { start, recover, showHome, nameOf: phoneName, renderPhones, ack, ensureBook, renderBookLine };
