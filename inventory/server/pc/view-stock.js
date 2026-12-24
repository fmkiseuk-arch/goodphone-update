// 재고 현황: 모델(색상)마다 전체 · 불량 · 위치별 재고(확인 대기는 괄호) · 고객분출 · 이동중(설계 9장).
// 숫자를 누르면 표 아래에 그 칸의 번호 목록이 나오고, 번호마다 [번호 찾기]로 가요. 서버 글은 모두 글자로만 넣어요.
import { api } from './api.js';
import { h, buzz, clear, toast } from './dom.js';
import {
  stockQuery, stockCellText, countCell, stockModelText, stockUnitsPath, unitStateText, modelText, lookupHash,
} from './logic.js';
import { keyMeter } from './intake-list.js';
import { cutScan, onEnter } from './intake-pick.js';
import { isGuest, readPaste, readScan, stayText } from './paste-everywhere.js';

const COLUMN_TEXT = {
  total: '전체', defect: '불량', stock: '재고', pending: '확인 대기', customer_out: '고객분출', transit: '이동중',
};

/** 재고 현황 화면(VIEWS.stock). */
export async function renderStock(root, ctx) {
  const suppliers = ((await api('GET', '/suppliers')).suppliers || []).filter(s => s.active);
  const supplierSel = h('select', { id: 'stock-supplier' },
    h('option', { value: '' }, '전체'),
    suppliers.map(s => h('option', { value: String(s.supplier_id) }, s.name)));
  const query = h('input', {
    id: 'stock-q', type: 'text', maxlength: 60, autocomplete: 'off', placeholder: '예: 17 256, S948',
  });
  const message = h('p', { class: 'error' });
  const tableArea = h('div', { class: 'stock-table' });
  const unitsArea = h('div', { class: 'stock-units' });
  let gen = 0;
  // 번호 목록은 따로 세요: 표를 새로 읽는 중에 숫자를 눌러도 새 표가 버려지지 않게(전체 점검 2B-1).
  let unitsGen = 0;

  /** 표를 다시 읽어 그려요. 늦게 온 예전 답은 버려요. */
  async function load() {
    const my = ++gen;
    clear(message);
    const parsed = stockQuery(query.value);
    if (parsed.error) {
      message.append(parsed.error);
      return;
    }
    const params = [];
    if (supplierSel.value) params.push(`supplier_id=${encodeURIComponent(supplierSel.value)}`);
    if (parsed.q) params.push(`q=${encodeURIComponent(parsed.q)}`);
    let r;
    try {
      r = await api('GET', `/stock${params.length ? `?${params.join('&')}` : ''}`);
    } catch (e) {
      if (my === gen) message.append(e.message);
      return;
    }
    if (my !== gen) return;
    unitsGen += 1;
    clear(unitsArea);
    clear(tableArea);
    tableArea.append(drawTable(r, parsed.q !== '', supplierSel.value ? Number(supplierSel.value) : null));
  }

  /** 칸의 번호 목록: 위치 칸은 재고와 확인 대기를 함께 보여요. */
  async function showUnits(row, column, place, supplierId, names) {
    const my = ++unitsGen;
    clear(unitsArea);
    const columns = column === 'place' ? ['stock', 'pending'] : [column];
    let units = [];
    try {
      for (const c of columns) {
        const r = await api('GET', stockUnitsPath({
          model_id: row.model_id, column: c, place_id: place ? place.place_id : null, supplier_id: supplierId,
        }));
        units = units.concat(r.units || []);
      }
    } catch (e) {
      if (my === unitsGen) unitsArea.append(h('p', { class: 'error' }, e.message));
      return;
    }
    if (my !== unitsGen) return;
    const m = stockModelText(row);
    const title = column === 'place' ? place.name : COLUMN_TEXT[column];
    unitsArea.append(
      h('h3', {}, `${[m.model, m.colour].filter(Boolean).join(' · ')} · ${title} ${units.length}대`),
      units.length
        ? h('div', { class: 'scroll' }, h('table', { class: 'stock-unit-list' },
          h('thead', {}, h('tr', {}, ['번호', '상태', '위치', '모델', ''].map(t => h('th', {}, t)))),
          h('tbody', {}, units.map(u => {
            const from = names.get(u.place_id) ?? '';
            return h('tr', {},
              h('td', { class: 'number' }, u.number),
              h('td', {}, unitStateText(u, from)),
              h('td', {}, from),
              h('td', {}, modelText(u.model)),
              h('td', {}, h('button', { type: 'button', on: { click: () => ctx.go(lookupHash([u.number])) } }, '번호 찾기')));
          }))))
        : h('p', { class: 'empty' }, '번호가 없어요'),
      h('div', { class: 'row' },
        h('button', { type: 'button', on: { click: () => ctx.go(lookupHash(units.map(u => u.number))) } },
          '모두 번호 찾기')));
  }

  function drawTable(r, searched, supplierId) {
    const places = r.places || [];
    const names = new Map(places.map(p => [p.place_id, p.name]));
    const rows = r.rows || [];
    if (!rows.length) return h('p', { class: 'empty' }, searched ? '찾은 모델이 없어요' : '살아 있는 폰이 없어요');
    /** 누르는 숫자 칸(빈칸이면 글만). */
    const cell = (text, open) => h('td', { class: 'num' },
      text === '' ? '' : h('button', { type: 'button', class: 'link', on: { click: open } }, text));
    const body = rows.map(row => {
      const m = stockModelText(row);
      const by = row.by_place || {};
      return h('tr', {},
        h('td', {}, m.model),
        h('td', {}, m.colour),
        cell(countCell(row.total), () => showUnits(row, 'total', null, supplierId, names)),
        cell(countCell(row.defect), () => showUnits(row, 'defect', null, supplierId, names)),
        places.map(p => cell(stockCellText(by[String(p.place_id)]), () => showUnits(row, 'place', p, supplierId, names))),
        cell(countCell(row.customer_out), () => showUnits(row, 'customer_out', null, supplierId, names)),
        cell(countCell(row.transit), () => showUnits(row, 'transit', null, supplierId, names)));
    });
    const t = r.totals || {};
    const tby = t.by_place || {};
    const total = h('tr', { class: 'totals' },
      h('th', {}, '합계'), h('th', {}, ''),
      h('th', { class: 'num' }, countCell(t.total)),
      h('th', { class: 'num' }, countCell(t.defect)),
      places.map(p => h('th', { class: 'num' }, stockCellText(tby[String(p.place_id)]))),
      h('th', { class: 'num' }, countCell(t.customer_out)),
      h('th', { class: 'num' }, countCell(t.transit)));
    // 합계는 맨 위 줄, 머리 줄은 표 상자 안에서 위에 붙어 있어요(긴 표를 내려도 칸 이름이 보여요).
    return h('div', { class: 'scroll stock-scroll' }, h('table', { class: 'stock' },
      h('thead', {}, h('tr', {},
        ['모델', '색상', '전체', '불량'].map(x => h('th', {}, x)),
        places.map(p => h('th', {}, p.name)),
        ['고객분출', '이동중'].map(x => h('th', {}, x)))),
      h('tbody', {}, total, body)));
  }

  const seek = numbers => {
    ctx.go(lookupHash(numbers));
    toast('번호라서 [번호 찾기]에서 찾았어요');
  };
  /** 모델명 칸에 온 글이 폰의 번호면(시트의 줄도) 그 폰을 찾으러 가요. 폰의 번호가 없는 손님 글은 주소에도 서버에도 안 보내고 말만 해요. */
  const byNumber = text => {
    const got = readPaste(text);
    if (got && got.all.length) seek(got.all);
    else if (isGuest(text)) toast(stayText('guest', ''));
    else return false;
    return true;
  };
  const find = () => byNumber(query.value) || load();
  supplierSel.addEventListener('change', load);
  onEnter(query, keyMeter(), (fast, at) => {
    if (!fast) {
      find();
      return;
    }
    const { number, code, say } = readScan(cutScan(query, at));
    if (number || code) seek([number || code]);
    else {
      toast(say);
      buzz();
    }
  }, true);
  query.addEventListener('paste', ev => {
    if (byNumber(ev.clipboardData.getData('text/plain'))) ev.preventDefault();
  });
  root.append(
    h('div', { class: 'row' },
      h('label', { for: 'stock-supplier', class: 'inline' }, '거래처'), supplierSel,
      h('label', { for: 'stock-q', class: 'inline' }, '모델명'), query,
      h('button', { type: 'button', class: 'primary', on: { click: find } }, '찾기'),
      h('button', { type: 'button', on: { click: load } }, '새로 고침')),
    h('p', { class: 'muted' }, '위치 칸은 재고(불량 포함)예요. 괄호는 그 위치의 확인 대기예요. 숫자를 누르면 번호가 나와요.'),
    message, tableArea, unitsArea);
  await load();
}
