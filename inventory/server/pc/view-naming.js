// [이름 붙이기]·[이름 바꾸기]: 앱이 읽은 이름(바꾸기면 지금 모델명)으로 열자마자 찾고, 모델 표에서 골라 붙이거나 새
// 모델을 만들어 붙여요(새 모델은 출고가도 받아요). 열쇠가 다른 모델에 붙어 있으면(409 key_bound) 서버의 물음을 그대로
// 묻고 '예'면 rebind로 다시 보내요.
import { api } from './api.js';
import { h, clear, askYes, toast } from './dom.js';
import { appModelText, modelText, parseMoney } from './logic.js';

const NEW_KIND = '휴대폰';

/**
 * 폰 한 대의 이름 붙이기 대화 상자. 붙이면 닫고 onDone({price})를 불러요(price는 새로 만들기에서 넣은 출고가, 없으면
 * null). opts.rename이면 제목이 '이름 바꾸기'이고, 앱이 읽은 이름이 없을 때 칸의 처음 글이 지금 모델명이에요.
 */
export function openNaming(unit, onDone, opts = {}) {
  const dlg = h('dialog', { class: 'naming' });
  const message = h('p', { class: 'error' });
  const results = h('div', { class: 'naming-results' });
  let busy = false;
  let gen = 0; // 늦게 온 찾기 답은 버려요.

  const close = () => {
    if (dlg.open) dlg.close();
    dlg.remove();
  };
  dlg.addEventListener('close', () => dlg.remove());

  async function bind(body, price) {
    if (busy) return;
    busy = true;
    message.textContent = '';
    try {
      let r;
      try {
        r = await api('POST', `/units/${unit.unit_id}/model`, { ...body, rebind: false });
      } catch (e) {
        if (e.code !== 'key_bound') throw e;
        if (!(await askYes(e.message))) return;
        r = await api('POST', `/units/${unit.unit_id}/model`, { ...body, rebind: true });
      }
      close();
      toast(`${(r.applied_unit_ids || []).length}대에 이름을 붙였어요`);
      onDone({ price });
    } catch (e) {
      message.textContent = e.message;
    } finally {
      busy = false;
    }
  }

  const first = unit.app_model?.model ?? (opts.rename ? unit.model?.model_name : null) ?? '';
  const query = h('input', {
    id: 'naming-q', type: 'text', maxlength: 60, autocomplete: 'off', value: first,
  });
  async function search() {
    const my = ++gen;
    clear(results);
    message.textContent = '';
    try {
      const r = await api('GET', `/models?q=${encodeURIComponent(query.value.trim())}`);
      if (my !== gen) return;
      const rows = [];
      for (const name of r.model_names || []) {
        for (const c of name.colours || []) {
          rows.push(h('tr', {},
            h('td', {}, modelText({ model_name: name.model_name, pet_name: name.pet_name, colour: c.colour })),
            h('td', {}, name.capacity ?? ''),
            h('td', {}, h('button', {
              type: 'button', on: { click: () => bind({ model_id: c.model_id }, null) },
            }, '고르기'))));
        }
      }
      results.append(rows.length ? h('table', {}, h('tbody', {}, rows)) : h('p', { class: 'empty' }, '찾지 못했어요'));
    } catch (e) {
      if (my === gen) message.textContent = e.message;
    }
  }
  query.addEventListener('keydown', ev => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      search();
    }
  });

  const am = unit.app_model || {};
  const field = (id, label, value, max) => {
    const input = h('input', { id, type: 'text', maxlength: max, autocomplete: 'off', value: value ?? '' });
    return [input, h('div', {}, h('label', { for: id }, label), input)];
  };
  const [nameIn, nameBox] = field('naming-new-name', '모델명', '', 60);
  const [petIn, petBox] = field('naming-new-pet', '펫네임', am.model, 60);
  const [capIn, capBox] = field('naming-new-cap', '용량', am.capacity, 60);
  const [colourIn, colourBox] = field('naming-new-colour', '색상', am.colour, 60);
  const [priceIn, priceBox] = field('naming-new-price', '출고가', '', 15);
  priceIn.inputMode = 'numeric';
  priceIn.classList.add('money');
  const create = () => {
    const name = nameIn.value.trim();
    const colour = colourIn.value.trim();
    if (!name || !colour) {
      message.textContent = '모델명과 색상을 넣어 주세요';
      return;
    }
    const price = parseMoney(priceIn.value);
    if (Number.isNaN(price)) {
      message.textContent = '출고가는 숫자로 넣어 주세요';
      return;
    }
    bind({
      new: {
        model_name: name,
        pet_name: petIn.value.trim() || null,
        capacity: capIn.value.trim() || null,
        kind: NEW_KIND,
        colour,
      },
    }, price);
  };

  const appText = appModelText(unit.app_model);
  dlg.append(
    h('h2', {}, `${opts.rename ? '이름 바꾸기' : '이름 붙이기'} · ${unit.number}`),
    // dlg.append는 진짜 append라 null을 'null' 글로 넣어요. 앱 이름이 없으면 아예 넣지 않아요(점검).
    ...(appText ? [h('p', { class: 'app-model' }, appText)] : []),
    h('div', { class: 'row' },
      h('label', { for: 'naming-q', class: 'inline' }, '찾기'), query,
      h('button', { type: 'button', on: { click: search } }, '찾기')),
    results,
    h('h3', {}, '새로 만들기'),
    h('div', { class: 'fields' }, nameBox, petBox, capBox, colourBox, priceBox),
    h('div', { class: 'row' }, h('button', { type: 'button', on: { click: create } }, '만들고 붙이기')),
    message,
    h('div', { class: 'buttons' }, h('button', { type: 'button', on: { click: close } }, '닫기')),
  );
  document.body.appendChild(dlg);
  dlg.showModal();
  query.focus();
  if (first.trim()) search();
}
