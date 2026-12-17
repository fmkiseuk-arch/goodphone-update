// 모델 표: 모델명 줄마다 펫네임·용량·종류·출고가를 고치고, 색상을 더하고, 새 모델명을 만들고, 여러 줄을 붙여 넣어요.
// 출고가를 넣은 답에 채울 수 있는 원가 대기가 있으면 채울지 물어요.
import { api } from './api.js';
import { h, clear, askText, askYes, toast } from './dom.js';
import { parseMoney, importText } from './logic.js';

const DEFAULT_KIND = '휴대폰';

/** 출고가를 넣은 답 뒤: 채울 수 있는 원가 대기가 있으면 묻고 채워요. */
async function offerFill(row) {
  const n = row && row.cost_wait_fill;
  if (!(n > 0)) return;
  if (!(await askYes(`이 모델의 원가 대기 ${n}대(거래처가 '출고가'인 것)에도 넣을까요?`))) return;
  try {
    const r = await api('POST', `/model-names/${row.model_name_id}/fill-cost`, {});
    toast(`${r.updated}대에 넣었어요`);
  } catch (e) {
    toast(e.message);
  }
}

function textInput(field, value, max) {
  return h('input', {
    type: 'text', maxlength: max, autocomplete: 'off', 'data-field': field, title: FIELD_TITLE[field],
    value: value ?? '',
  });
}

const FIELD_TITLE = {
  pet_name: '펫네임', capacity: '용량', kind: '종류', release_price: '출고가',
};

/** 모델 표 화면(VIEWS.models). */
export async function renderModels(root, ctx) {
  const query = h('input', { id: 'models-q', type: 'text', maxlength: 60, autocomplete: 'off' });
  const table = h('div', { class: 'models-table' });

  async function load() {
    clear(table);
    try {
      const q = query.value.trim();
      const r = await api('GET', q ? `/models?q=${encodeURIComponent(q)}` : '/models');
      drawTable(r.model_names || []);
    } catch (e) {
      table.append(h('p', { class: 'error' }, e.message));
    }
  }

  function drawTable(names) {
    if (!names.length) {
      table.append(h('p', { class: 'empty' }, '모델이 없어요'));
      return;
    }
    const rows = names.map(n => {
      const pet = textInput('pet_name', n.pet_name, 60);
      const cap = textInput('capacity', n.capacity, 60);
      const kind = textInput('kind', n.kind, 60);
      const price = textInput('release_price', n.release_price === null ? '' : String(n.release_price), 20);
      price.classList.add('money');
      price.inputMode = 'numeric';
      const save = async () => {
        const body = {};
        const text = (input, field) => {
          const v = input.value.trim() || null;
          if (v !== (n[field] ?? null)) body[field] = v;
        };
        text(pet, 'pet_name');
        text(cap, 'capacity');
        text(kind, 'kind');
        const p = parseMoney(price.value);
        if (Number.isNaN(p)) {
          toast('출고가는 숫자로 넣어 주세요');
          return;
        }
        if (p !== n.release_price) body.release_price = p;
        if (!Object.keys(body).length) {
          toast('바뀐 것이 없어요');
          return;
        }
        try {
          const row = await api('PATCH', `/model-names/${n.model_name_id}`, body);
          toast('저장했어요');
          await offerFill(row);
        } catch (e) {
          toast(e.message);
        }
        await load();
      };
      const addColour = async () => {
        const colour = await askText('색상', { max: 60 });
        if (colour === null) return;
        try {
          await api('POST', '/models', { model_name_id: n.model_name_id, colour });
          toast('색상을 더했어요');
        } catch (e) {
          toast(e.message);
        }
        await load();
      };
      return h('tr', { 'data-model-name': n.model_name_id },
        h('td', { class: 'number' }, n.model_name),
        h('td', {}, pet), h('td', {}, cap), h('td', {}, kind), h('td', {}, price),
        h('td', {}, (n.colours || []).map(c => c.colour).join(', '),
          h('div', {}, h('button', { type: 'button', on: { click: addColour } }, '색상 더하기'))),
        h('td', {}, h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장')));
    });
    table.append(h('div', { class: 'scroll' }, h('table', { class: 'models' },
      h('thead', {}, h('tr', {}, ['모델명', '펫네임', '용량', '종류', '출고가', '색상', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, rows))));
  }

  // 새 모델명.
  const fresh = {
    model_name: h('input', { id: 'new-model-name', type: 'text', maxlength: 60, autocomplete: 'off' }),
    pet_name: h('input', { id: 'new-model-pet', type: 'text', maxlength: 60, autocomplete: 'off' }),
    capacity: h('input', { id: 'new-model-cap', type: 'text', maxlength: 60, autocomplete: 'off' }),
    kind: h('input', { id: 'new-model-kind', type: 'text', maxlength: 60, autocomplete: 'off', value: DEFAULT_KIND }),
    release_price: h('input', { id: 'new-model-price', type: 'text', inputmode: 'numeric', autocomplete: 'off' }),
  };
  const createName = async () => {
    const price = parseMoney(fresh.release_price.value);
    if (Number.isNaN(price)) {
      toast('출고가는 숫자로 넣어 주세요');
      return;
    }
    const body = {
      model_name: fresh.model_name.value.trim(),
      pet_name: fresh.pet_name.value.trim() || null,
      capacity: fresh.capacity.value.trim() || null,
      kind: fresh.kind.value.trim(),
      release_price: price,
    };
    try {
      const row = await api('POST', '/model-names', body);
      toast('새 모델명을 만들었어요');
      for (const input of [fresh.model_name, fresh.pet_name, fresh.capacity, fresh.release_price]) input.value = '';
      fresh.kind.value = DEFAULT_KIND;
      await offerFill(row);
    } catch (e) {
      toast(e.message);
    }
    await load();
  };
  const label = (input, text) => h('div', {}, h('label', { for: input.id }, text), input);

  // 붙여넣기.
  const paste = h('textarea', { id: 'models-paste', rows: 8, placeholder: '모델명 | 펫네임 | 색상 | 출고가' });
  const pasteOut = h('div', { class: 'paste-result' });
  const preview = async () => {
    clear(pasteOut);
    try {
      const a = await api('POST', '/models/import', { text: paste.value, apply: false });
      pasteOut.append(h('p', {}, importText(a)));
      const bad = a.bad || [];
      if (bad.length) pasteOut.append(h('ul', { class: 'blocked' }, bad.map(b => h('li', {}, `${b.line}번째 줄: ${b.why}`))));
      pasteOut.append(h('button', {
        type: 'button', class: 'primary',
        on: {
          click: async () => {
            try {
              await api('POST', '/models/import', { text: paste.value, apply: true });
              toast('넣었어요');
              clear(pasteOut);
              paste.value = '';
            } catch (e) {
              toast(e.message);
            }
            await load();
          },
        },
      }, '넣기'));
    } catch (e) {
      pasteOut.append(h('p', { class: 'error' }, e.message));
    }
  };

  query.addEventListener('keydown', ev => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      load();
    }
  });
  root.append(
    h('div', { class: 'row' },
      h('label', { for: 'models-q', class: 'inline' }, '모델 찾기'), query,
      h('button', { type: 'button', on: { click: load } }, '찾기')),
    table,
    h('h2', {}, '새 모델명'),
    h('div', { class: 'fields' },
      label(fresh.model_name, '모델명'), label(fresh.pet_name, '펫네임'), label(fresh.capacity, '용량'),
      label(fresh.kind, '종류'), label(fresh.release_price, '출고가')),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', on: { click: createName } }, '새 모델명')),
    h('h2', {}, '붙여넣기'),
    h('label', { for: 'models-paste' }, '한 줄에 모델명 | 펫네임 | 색상 | 출고가'),
    paste,
    h('div', { class: 'row' }, h('button', { type: 'button', on: { click: preview } }, '미리 보기')),
    pasteOut);
  await load();
}
