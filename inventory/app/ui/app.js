// 굳폰 재고(시험) 화면. 서버 없이 폰 안에서만 돌아요.
// 찍는 화면(카메라 + 아래 작은 칸)은 코틀린(boxscan 플러그인)이고, 여기는 첫 화면과 결과 화면이에요.
const { invoke } = window.__TAURI__.core;

const APP_VERSION = '0.0.10';
const $ = (id) => document.getElementById(id);

// 지금 보고 있는 결과(보고서로 보낼 것)
let current = null;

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
}

function deviceLine(device) {
  if (!device || !device.model) return '';
  return `이 폰: ${device.model} · 안드로이드 SDK ${device.sdk}`;
}

async function start() {
  showError('');
  const btn = $('btn-live');
  btn.disabled = true; // 두 번 눌러서 찍는 화면이 두 번 열리지 않게
  try {
    const scan = await invoke('plugin:boxscan|scan_live');
    $('device').textContent = deviceLine(scan.device);
    // 공용 규칙(러스트)으로도 한 번 더 읽어서, 폰마다 IMEI를 붙이고 놓친 번호가 없는지 봐요.
    const analysis = await invoke('analyze_live', { reads: scan.reads });
    current = { scan, analysis };
    showResult();
  } catch (e) {
    showError(String(e));
  } finally {
    btn.disabled = false;
  }
}

/** 사진 파일에서 읽기(카톡으로 받은 사진을 공유했거나 사진첩에서 고름). */
async function importPhotos() {
  showError('');
  const btn = $('btn-import');
  btn.disabled = true;
  try {
    const res = await invoke('plugin:boxscan|import_photos');
    const photos = res.photos || [];
    if (!photos.length) return; // 고르지 않고 닫았어요
    $('device').textContent = deviceLine(res.device);
    // 사진마다 따로 묶고(좌표가 사진마다 달라요) 같은 폰은 한 대로 합쳐요.
    const analysis = await invoke('analyze_photos', { photos: photos.map((p) => p.reads) });
    const scan = {
      ...res,
      mode: 'photos',
      photo_reads: photos,
      photos: photos.map((p) => p.path),
      reads: photos.flatMap((p) => p.reads),
    };
    current = { scan, analysis };
    showResult();
  } catch (e) {
    showError(String(e));
  } finally {
    btn.disabled = false;
  }
}

const SOURCE_TAG = { 자동: '자동으로 읽음', 사진: '사진으로 읽음', 직접: '직접 넣음', 고침: '고침' };

function phoneCard(p, i, unit) {
  const rows = [];
  if (unit && unit.imeis.length) rows.push(`<div><span class="k">IMEI</span> ${unit.imeis.map(esc).join('<br>')}</div>`);
  if (unit && unit.ean) rows.push(`<div><span class="k">상품 바코드</span> ${esc(unit.ean)}</div>`);
  if (p.raw) rows.push(`<div><span class="k">읽은 바코드</span> ${esc(p.raw)}</div>`);
  if (p.original) rows.push(`<div><span class="k">원래 읽힌 번호</span> ${esc(p.original)}</div>`);
  const problems = (unit ? unit.problems : []).map((x) => `<div class="error">${esc(x)}</div>`).join('');
  return `<article class="card"><div class="title">${i + 1}. ${esc(p.brand)} · ${esc(SOURCE_TAG[p.source] || p.source)}</div>`
    + `<div class="rep">${esc(p.number)}</div>${rows.join('')}${problems}</article>`;
}

function showResult() {
  const { scan, analysis } = current;
  const phones = scan.phones || [];
  const count = (b) => phones.filter((p) => p.brand === b).length;
  $('sum-count').textContent = `${phones.length}대 · 아이폰 ${count('아이폰')} · 갤럭시 ${count('갤럭시')}`;
  if (scan.mode === 'photos') {
    const unread = scan.photo_reads.filter((p) => !p.found).length;
    $('sum-time').textContent = `사진 ${scan.photo_reads.length}장${unread ? ` · 번호를 못 읽은 사진 ${unread}장` : ''}`;
  } else {
    $('sum-time').textContent = `찍은 시간 ${seconds(scan.duration_ms)}${phones.length ? ` · 한 대에 ${seconds(scan.duration_ms / phones.length)}` : ''}`;
  }

  const byNumber = new Map(analysis.units.map((u) => [u.rep_no, u]));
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

  $('note').value = '';
  $('note-box').hidden = true;
  $('share-msg').textContent = '';
  $('home').hidden = true;
  $('result').hidden = false;
  window.scrollTo(0, 0);
}

function buildReport() {
  const { scan, analysis } = current;
  return {
    app: APP_VERSION,
    mode: scan.mode || 'live',
    device: scan.device,
    duration_ms: scan.duration_ms,
    phones: scan.phones || [],
    photos: scan.photos || [],
    // 사진 파일에서 읽기: 사진마다 크기·읽는 시간·읽은 바코드(어느 사진이 안 읽혔는지 보려고)
    photo_reads: scan.photo_reads || [],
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
    const paths = [path, ...(current.scan.photos || [])];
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
