// 폰클 가져오기(관리자, 폰클 들여오기 설계 2-8): 파일 고르기 → 미리 보기(위치 고르기마다 다시 받아요) →
// [들여오기](확인 한 번 더) · 아래에 지난 들여오기 20개와 [되돌리기].
import { api, apiFile } from './api.js';
import { h, clear, askYes, toast, downloadBlob } from './dom.js';
import {
  pkSkipRows, pkHeadline, pkBadRowText, pkFileError, pkChoicesBody, pkCanCommit, pkAskText, pkDoneText, pkImportCells,
  bytesToBase64, fileNameOf, pkNoModelText,
} from './pk-logic.js';

/** 대량입고 파일(설계 4-3): 묶음들 → 폰클 입고표준폼 xlsx를 내려받고 알림 글을 띄워요. 오류는 던져요. */
export async function downloadPkFile(batchIds) {
  const r = await apiFile('POST', '/pk-file', { batch_ids: batchIds });
  downloadBlob(r.blob, fileNameOf(r.headers.get('Content-Disposition'), 'pk.xlsx'));
  toast(pkNoModelText(r.headers.get('X-Gp-No-Model')) || '대량입고 파일을 받았어요');
}

const GUIDE = '폰클 종합재고관리 [엑셀다운로드]로 받은 파일을 골라요. 미리 보기를 보고 [들여오기]를 눌러야 들어가요.';
// [들여오기] 답이 끊겼을 때: 폰은 들어갔을 수 있어요. 다시 눌러도 서버가 바뀐 것을 알아채서 두 번 들어가지는 않아요.
const LOST = '답을 받지 못했어요. 들어갔을 수 있으니 아래 지난 들여오기를 먼저 봐 주세요';
/** 서버의 답을 못 받은 오류인지: 끊겼거나, 터널이 대신 준 5xx(502처럼 서버의 오류 글이 없어요)예요. */
const lost = e => e.code === 'network' || (e.code === 'unknown' && e.status >= 500);

const retryBtn = fn => h('button', { type: 'button', on: { click: () => fn() } }, '다시 해 보기');

/** 폰클 가져오기 화면(VIEWS.pkimport). */
export async function renderPkImport(root) {
  const [placesR, listR] = await Promise.all([api('GET', '/places'), api('GET', '/pk-import')]);
  const places = (placesR.places || []).filter(p => p.active);
  // file: 고른 파일의 base64 · stores: 출고처 → 고른 값('' · 'none' · 위치 번호 글) · gen: 늦게 온 미리 보기를 버려요.
  const S = { file: null, name: '', preview: null, stores: new Map(), home: '', busy: false, gen: 0 };

  const msg = h('p', { id: 'pk-msg', role: 'status' });
  const box = h('div', { id: 'pk-preview' });
  const listBox = h('div', { id: 'pk-list' });
  const input = h('input', { id: 'pk-file', type: 'file', 'aria-label': '폰클 엑셀 파일' });
  input.accept = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  input.hidden = true;
  const pickBtn = h('button', { type: 'button', class: 'primary', on: { click: () => input.click() } }, '파일 고르기');
  const fileName = h('span', { class: 'pk-file-name' });

  const say = (text, bad) => {
    msg.textContent = text;
    msg.className = bad ? 'error' : '';
  };

  input.addEventListener('change', async () => {
    const f = input.files && input.files[0];
    if (!f) return;
    let bytes;
    try {
      bytes = new Uint8Array(await f.arrayBuffer());
    } catch {
      say('파일을 읽지 못했어요', true);
      return;
    } finally {
      input.value = '';
    }
    if (bytes.length > 4 * 1024 * 1024) {
      say('파일이 너무 커요(4MB까지)', true);
      return;
    }
    S.file = bytesToBase64(bytes);
    S.name = f.name;
    S.stores = new Map();
    S.home = '';
    S.preview = null;
    clear(box); // 앞 파일의 표와 고르기를 지워요.
    fileName.textContent = f.name;
    await loadPreview();
  });

  /** 위치 고르기 상자: '' 고르세요 · 위치들 · 'none' 들여오지 않음. */
  function placeSelect(id, label, value, onChange) {
    const sel = h('select', { id, 'aria-label': label },
      h('option', { value: '' }, '고르세요'),
      places.map(p => h('option', { value: String(p.place_id) }, p.name)),
      h('option', { value: 'none' }, '들여오지 않음'));
    sel.value = value;
    if (sel.value !== value) sel.value = '';
    sel.addEventListener('change', () => onChange(sel.value));
    return sel;
  }

  async function loadPreview() {
    if (!S.file) return;
    const gen = ++S.gen;
    say('미리 보기를 받는 중…');
    let p;
    try {
      p = await api('POST', '/pk-import/preview', { file: S.file, choices: pkChoicesBody(S.stores, S.home) });
    } catch (e) {
      if (gen !== S.gen) return;
      S.preview = null;
      say(pkFileError(e), true);
      if (!lost(e)) {
        clear(box);
        return;
      }
      // 끊긴 것뿐이면 고른 위치를 그대로 두고, 같은 것을 다시 보낼 단추를 내요(최종 점검 HANDOFFICE-5).
      const go = box.querySelector('#pk-commit');
      if (go) go.disabled = true;
      msg.append(' ', retryBtn(loadPreview));
      return;
    }
    if (gen !== S.gen) return;
    S.preview = p;
    // 이번 파일에 없는 출고처의 고르기는 버려요.
    const names = new Set((p.stores_unknown || []).map(s => s.store));
    for (const k of [...S.stores.keys()]) if (!names.has(k)) S.stores.delete(k);
    if (!p.need_home) S.home = '';
    say('');
    drawPreview(p);
  }

  function drawPreview(p) {
    clear(box);
    const parts = [h('p', { class: 'pk-big' }, pkHeadline(p))];
    const skips = pkSkipRows(p.skipped);
    if (skips.length) {
      parts.push(h('h3', {}, '건너뛰는 줄'),
        h('table', { class: 'facts pk-skips' }, h('tbody', {},
          skips.map(([text, n]) => h('tr', {}, h('th', {}, text), h('td', {}, `${n}대`))))));
    }
    if ((p.bad_rows || []).length) {
      parts.push(h('details', { class: 'pk-bad-rows' },
        h('summary', {}, `맞지 않는 줄 보기(처음 ${p.bad_rows.length}개)`),
        h('ul', {}, p.bad_rows.map(r => h('li', {}, pkBadRowText(r))))));
    }
    if ((p.by_place || []).length) {
      parts.push(h('h3', {}, '위치별 들어갈 폰'),
        h('table', { class: 'facts pk-places' }, h('tbody', {},
          p.by_place.map(b => h('tr', {}, h('th', {}, b.name), h('td', {}, `${b.count}대`))))));
    }
    if ((p.stores_unknown || []).length) {
      parts.push(h('h3', {}, '위치를 모르는 출고처'),
        h('p', { class: 'muted' }, '출고처마다 위치를 골라요. 고른 것은 이번 들여오기에만 써요.'),
        h('div', { class: 'scroll' }, h('table', { class: 'list pk-stores' },
          h('thead', {}, h('tr', {}, ['출고처', '대수', '위치'].map(t => h('th', {}, t)))),
          h('tbody', {}, p.stores_unknown.map((s, i) => h('tr', {},
            h('td', {}, s.store),
            h('td', {}, `${s.count}대`),
            h('td', {}, placeSelect(`pk-store-${i}`, `${s.store} 위치`, S.stores.get(s.store) ?? '', v => {
              S.stores.set(s.store, v);
              loadPreview();
            }))))))));
    }
    if (p.need_home) {
      parts.push(h('h3', {}, '출고처 없는 폰(입고·회수) 위치'),
        h('div', { class: 'row' }, placeSelect('pk-home', '출고처 없는 폰 위치', S.home, v => {
          S.home = v;
          loadPreview();
        })));
    }
    const news = [];
    if ((p.new_model_names || []).length) {
      news.push(h('details', {},
        h('summary', {}, `새 모델명 ${p.new_model_names.length}개`),
        h('ul', {}, p.new_model_names.map(m =>
          h('li', {}, [m.model_name, m.kind, m.capacity, m.pet_name].filter(Boolean).join(' · '))))));
    }
    if (p.new_colours > 0) news.push(h('p', {}, `새 색 ${p.new_colours}개`));
    if ((p.new_suppliers || []).length) {
      news.push(h('details', {},
        h('summary', {}, `새 거래처 ${p.new_suppliers.length}곳`),
        h('ul', {}, p.new_suppliers.map(n => h('li', {}, n)))));
    }
    if ((p.carriers_unknown || []).length) {
      news.push(h('p', {}, `모르는 통신사(모름으로 넣어요): ${p.carriers_unknown.join(', ')}`));
    }
    if (news.length) parts.push(h('h3', {}, '새로 만들 것'), ...news);

    const go = h('button', { id: 'pk-commit', type: 'button', class: 'primary', disabled: !pkCanCommit(p) || S.busy },
      S.busy ? '들여오는 중…' : '들여오기');
    go.addEventListener('click', commit);
    const why = !p.ready ? '위치를 다 골라야 들여올 수 있어요' : p.add > 0 ? '' : '들여올 폰이 없어요';
    parts.push(h('div', { class: 'row' }, go, why ? h('span', { class: 'muted' }, why) : null));
    box.append(...parts);
  }

  async function commit() {
    const p = S.preview;
    if (!pkCanCommit(p) || S.busy) return;
    if (!(await askYes(pkAskText(p)))) return;
    S.busy = true;
    drawPreview(p);
    try {
      const r = await api('POST', '/pk-import/commit', {
        file: S.file, choices: pkChoicesBody(S.stores, S.home), plan: p.plan,
      });
      S.file = null;
      S.preview = null;
      S.stores = new Map();
      S.home = '';
      fileName.textContent = '';
      clear(box);
      say(pkDoneText(r));
      toast(pkDoneText(r));
      await loadList();
    } catch (e) {
      S.busy = false;
      const changed = e.code === 'pk_plan_changed';
      if (changed) await loadPreview(); // 바뀐 것을 새 미리 보기로 보여 줘요.
      else if (S.preview) drawPreview(S.preview);
      // 새 미리 보기를 못 받았으면 그 까닭(과 [다시 해 보기])을 그대로 둬요.
      if (!changed || S.preview) say(lost(e) ? LOST : pkFileError(e), true);
      await loadList(); // 답만 못 받고 들어갔을 수 있어요.
    } finally {
      S.busy = false;
    }
  }

  function drawList(rows) {
    clear(listBox);
    if (!rows.length) {
      listBox.append(h('p', { class: 'empty' }, '아직 들여온 적이 없어요'));
      return;
    }
    listBox.append(h('div', { class: 'scroll' }, h('table', { class: 'list pk-imports' },
      h('thead', {}, h('tr', {}, ['때', '한 사람', '폰', '묶음', '상태', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, rows.map(r => h('tr', { 'data-import': r.import_id },
        pkImportCells(r).map(c => h('td', {}, c)),
        // 되돌릴 수 없는 까닭은 하나예요: 들여온 폰을 한 대라도 썼어요(서버 can_undo). 되돌린 줄은 비워 둬요.
        h('td', {}, r.can_undo ? h('button', { type: 'button', on: { click: () => undo(r) } }, '되돌리기')
          : r.undone_at ? null : h('span', { class: 'muted' }, '이미 쓴 폰이 있어서 되돌릴 수 없어요'))))))));
  }

  async function loadList() {
    try {
      const r = await api('GET', '/pk-import');
      drawList(r.imports || []);
    } catch (e) {
      clear(listBox);
      listBox.append(h('p', { class: 'error' }, e.message), retryBtn(loadList));
    }
  }

  async function undo(r) {
    if (!(await askYes(`이 들여오기(폰 ${r.units}대)를 되돌릴까요? 폰과 묶음이 반려로 바뀌어요`))) return;
    try {
      await api('POST', `/pk-import/${r.import_id}/undo`, {});
      toast('되돌렸어요');
    } catch (e) {
      toast(e.code === 'pk_import_used' && e.count ? `${e.message}(${e.count}대)` : e.message);
    }
    await loadList();
  }

  root.append(
    h('p', { class: 'muted' }, GUIDE),
    h('div', { class: 'row' }, pickBtn, fileName, input),
    msg,
    box,
    h('h2', {}, '지난 들여오기'),
    listBox);
  drawList(listR.imports || []);
}
