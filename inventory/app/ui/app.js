// 굳폰 재고(시험) 화면. 서버 없이 폰 안에서만 돌아요.
const { invoke } = window.__TAURI__.core;

const APP_VERSION = '0.0.3';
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

async function runScan(mode) {
  showError('');
  const expectedRaw = $('expected').value.trim();
  const expected = mode === 'photo' && expectedRaw ? Number(expectedRaw) : null;
  try {
    const scan = await invoke(mode === 'photo' ? 'plugin:boxscan|scan_photo' : 'plugin:boxscan|scan_live');
    $('device').textContent = deviceLine(scan.device);
    // 한 장 찍기를 취소하면 사진이 없어요.
    if (mode === 'photo' && !scan.photo_path) return;
    // 한 장 찍기는 위치로, 훑기는 읽은 순서로 박스를 나눠요.
    const analysis = await invoke(mode === 'photo' ? 'analyze' : 'analyze_live', { reads: scan.reads });
    current = { mode, scan, analysis, expected };
    showResult();
  } catch (e) {
    showError(String(e));
  }
}

function brandName(brand) {
  return { Apple: '아이폰', Samsung: '갤럭시', Unknown: '모름' }[brand] || brand;
}

function unitCard(u, index, grey) {
  const rows = [];
  // 위에 있는 IMEI가 IMEI1이에요. 폰클 7자리와 맞춰 보기 쉽게 뒤 7자리도 보여 줘요.
  if (u.imeis.length) rows.push(`<div><span class="k">IMEI</span> ${u.imeis.map((i) => `${esc(i)} <span class="muted">(뒤 7자리 ${esc(i.slice(-7))})</span>`).join('<br>')}</div>`);
  if (u.serial) rows.push(`<div><span class="k">일련번호</span> ${esc(u.serial)}</div>`);
  if (u.model) rows.push(`<div><span class="k">모델</span> ${esc(u.model)}</div>`);
  if (u.ean) rows.push(`<div><span class="k">상품 바코드</span> ${esc(u.ean)}</div>`);
  const problems = u.problems.map((p) => `<div class="error">${esc(p)}</div>`).join('');
  // 이 라벨에서 읽은 바코드 원문을 모두 보여 줘요(시험 단계: 화면 캡처만으로 바코드 안의 값을 알 수 있게).
  const raws = (u.raws || []).length
    ? `<div class="raws"><span class="k">읽은 바코드 ${u.raws.length}개</span>${u.raws.map((r) => `<div>${esc(r)}</div>`).join('')}</div>`
    : '';
  const title = grey ? '폰 라벨이 아닌 바코드' : `${index + 1}. ${brandName(u.brand)}`;
  const rep = grey ? '' : `<div class="rep">${esc(u.rep_no || '대표 번호 없음')}</div>`;
  return `<article class="card${grey ? ' grey' : ''}"><div class="title">${title}</div>${rep}${rows.join('')}${problems}${raws}</article>`;
}

function showResult() {
  const { mode, scan, analysis, expected } = current;
  const n = analysis.units.length;
  $('sum-count').textContent = expected ? `${n}대 읽음 / 기대 ${expected}대` : `${n}대 읽음`;
  if (mode === 'photo') {
    const passes = (scan.passes || []).length ? ` · 단계별 ${scan.passes.join('/')}` : '';
    $('sum-time').textContent = `읽는 데 ${seconds(scan.decode_ms)} · 사진 ${scan.width}×${scan.height}${passes}`;
  } else {
    const per = n ? ` · 한 대에 ${seconds(scan.duration_ms / n)}` : '';
    $('sum-time').textContent = `훑은 시간 ${seconds(scan.duration_ms)}${per}`;
  }
  $('units').innerHTML = n
    ? analysis.units.map((u, i) => unitCard(u, i, false)).join('')
    : '<p class="muted">읽은 폰 라벨이 없어요. 라벨에 조금 더 가까이 대 보세요.</p>';
  $('not-phone').innerHTML = analysis.not_phone.map((u, i) => unitCard(u, i, true)).join('');
  $('note').value = '';
  $('note-box').hidden = true;
  $('share-msg').textContent = '';
  $('home').hidden = true;
  $('result').hidden = false;
  window.scrollTo(0, 0);
}

function buildReport() {
  const { mode, scan, analysis, expected } = current;
  return {
    app: APP_VERSION,
    mode,
    device: scan.device,
    decode_ms: mode === 'photo' ? scan.decode_ms : null,
    duration_ms: mode === 'live' ? scan.duration_ms : null,
    photo: mode === 'photo' ? { w: scan.width, h: scan.height, path: scan.photo_path, passes: scan.passes } : null,
    expected,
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
    const paths = [path];
    if (current.mode === 'photo' && current.scan.photo_path) paths.push(current.scan.photo_path);
    const model = current.scan.device?.model || '폰';
    await invoke('plugin:boxscan|share', {
      text: `굳폰 재고 시험 결과 · ${model} · ${current.analysis.units.length}대`,
      paths,
    });
    msg.textContent = '보낼 곳을 골라 주세요(카톡 → 나와의 채팅).';
  } catch (e) {
    msg.textContent = String(e);
  }
}

$('btn-photo').addEventListener('click', () => runScan('photo'));
$('btn-live').addEventListener('click', () => runScan('live'));
$('btn-again').addEventListener('click', showHome);
$('btn-note').addEventListener('click', () => {
  $('note-box').hidden = false;
  $('note').focus();
});
$('btn-share').addEventListener('click', share);
