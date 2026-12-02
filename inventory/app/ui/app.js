// 굳폰 재고(시험) 화면. 서버 없이 폰 안에서만 돌아요.
// 찍는 화면(카메라 + 아래 작은 칸)은 코틀린(boxscan 플러그인)이고, 여기는 첫 화면과 결과 화면이에요.
const { invoke } = window.__TAURI__.core;

const APP_VERSION = '0.0.12';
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
  $('result').hidden = true;
  $('home').hidden = false;
  window.scrollTo(0, 0);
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
    const scan = await invoke('plugin:boxscan|scan_live');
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

const SOURCE_TAG = { 자동: '자동으로 읽음', 사진: '사진으로 읽음', 직접: '직접 넣음', 고침: '고침' };

function phoneCard(p, i, unit) {
  const rows = [];
  // 모델 코드: 그 번호의 바코드 앞부분(갤럭시 "SMS942EV"). 번호 바코드 자체에서 나온 것이라 확실해요. 보내는 글에도 적어요.
  if (unit && unit.code) rows.push(`<div><span class="k">모델 코드</span> ${esc(unit.code)}</div>`);
  if (p.raw) rows.push(`<div><span class="k">읽은 바코드</span> ${esc(p.raw)}</div>`);
  if (p.original) rows.push(`<div><span class="k">원래 읽힌 번호</span> ${esc(p.original)}</div>`);
  // IMEI·상품 바코드·모델 바코드는 "가장 가까이에서 읽힌 번호"에 붙인 것이라, 박스가 붙어 있으면 옆 박스 것일 수 있어요.
  // 그래서 참고로만 작게 보여 주고, 보내는 글에는 적지 않아요(라벨 사진에 찍혀 있어요).
  const near = [];
  if (unit && unit.imeis.length) near.push(`IMEI ${unit.imeis.map(esc).join(', ')}`);
  if (unit && unit.ean) near.push(`상품 ${esc(unit.ean)}`);
  if (unit && unit.model) near.push(`모델 ${esc(unit.model)}`);
  if (near.length) rows.push(`<div class="near">근처에서 같이 읽힌 바코드(참고) · ${near.join(' · ')}</div>`);
  const problems = (unit ? unit.problems : []).map((x) => `<div class="error">${esc(x)}</div>`).join('');
  // 번호가 읽힌 순간의 라벨 사진(작게, 누르면 크게). 그림은 화면이 뜬 뒤에 하나씩 불러와요.
  const shot = p.photo
    ? `<img class="shot" alt="" data-photo="${esc(p.photo)}">`
    : '<div class="muted small">라벨 사진 없음</div>';
  return `<article class="card"><div class="title">${i + 1}. ${esc(p.brand)} · ${esc(SOURCE_TAG[p.source] || p.source)}</div>`
    + `<div class="rep">${esc(p.number)}</div>${rows.join('')}${problems}${shot}</article>`;
}

/** 라벨 사진을 작게 불러와요. 하나씩 차례로(한꺼번에 부르면 오래된 폰이 버거워요), 같은 사진은 한 번만. */
async function loadShots() {
  const run = ++shotRun;
  const cache = new Map();
  for (const img of document.querySelectorAll('img.shot[data-photo]')) {
    if (run !== shotRun) return; // 다른 결과 화면으로 바뀌었어요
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

function identLine(brands) {
  const parts = Object.entries(brands).map(([brand, b]) => {
    const bits = [];
    if (b.code) bits.push(`모델 코드 ${b.code}`);
    bits.push(`상품 바코드 ${b.ean}`);
    return `${brand} ${b.phones}대 중 ${bits.join(' · ')} (하나라도 ${b.any})`;
  });
  return parts.length ? `바코드로 모델을 알 수 있는 폰(확인용): ${parts.join(' / ')}` : '';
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
  current.ident = identStats(phones, byNumber);
  $('sum-ident').textContent = identLine(current.ident);
  $('units').innerHTML = phones.length
    ? phones.map((p, i) => phoneCard(p, i, byNumber.get(p.number) || byNumber.get(p.original))).join('')
    : '<p class="muted">목록이 비어 있어요.</p>';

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
  $('home').hidden = true;
  $('result').hidden = false;
  window.scrollTo(0, 0);
  loadShots();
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
    // 글: 한 줄에 한 대(번호 옆에 그 번호 바코드의 모델 코드). 사진: 같은 사진에 여러 대가 있으면 한 번만.
    let text;
    try {
      text = await invoke('share_text', { phones, analysis: current.analysis });
    } catch (e) {
      // 글을 못 만들어도 번호는 보내요(모델 코드 없이 번호만)
      text = [`굳폰 재고 ${phones.length}대`, ...phones.map((p, i) => `${i + 1}. ${p.brand} ${p.number}`)].join('\n');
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
$('units').addEventListener('click', (e) => {
  const img = e.target.closest('img.shot');
  if (img && img.dataset.photo) toggleShot(img);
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

recover();
