// 모델 표: 모델명 줄마다 펫네임·용량·종류·출고가를 고치고, 색상을 더하고, 새 모델명을 만들고, 여러 줄을 붙여 넣어요.
// 잘못 적은 모델명·색상 글은 [모델명 고치기]·[색상 고치기]로 고쳐요(번호는 그대로라 붙은 폰에도 고친 글이 보여요).
// 저장하면 그 줄만 답으로 바꿔요(다른 줄에 고친 값이 그대로예요, 화면 U3). 저장 안 한 줄은 칸·줄 표시와 표 위 글로
// 보여 주고, 표를 다시 읽기 전에 먼저 물어요. 출고가를 넣은 답에 채울 수 있는 원가 대기가 있으면 채울지 물어요.
import { api } from './api.js';
import { h, clear, askText, askYes, askPick, toast, rowDirty, dirtyNote, once } from './dom.js';
import { parseMoney, importText, priceAskText } from './logic.js';

const DEFAULT_KIND = '휴대폰';
/** 한 번에 붙여 넣을 수 있는 줄 수(빈 줄 빼고, 서버 `UNITS_MAX`와 같아요). */
const PASTE_MAX = 500;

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

/** 원가 대기 가운데 출고가로 채울 수 있는 폰(모델·출고가 있음, 거래처가 '출고가')을 세어 묻고, 모델명마다 채워요. */
async function fillOffer() {
  let cw;
  let sup;
  try {
    [cw, sup] = await Promise.all([api('GET', '/cost-wait'), api('GET', '/suppliers')]);
  } catch {
    return; // 못 읽으면 묻지 않아요(원가 대기 화면에서 채울 수 있어요).
  }
  const rule = new Map((sup.suppliers || []).map(x => [x.supplier_id, x.cost_rule]));
  const names = new Set();
  let n = 0;
  for (const g of cw.groups || []) {
    const priced = g.model && g.model.release_price !== null && g.model.release_price !== undefined;
    if (!priced || !g.supplier || rule.get(g.supplier.supplier_id) !== 'release_price') continue;
    n += g.units.length;
    names.add(g.model.model_name_id);
  }
  if (!n || !(await askYes(`원가 대기 ${n}대를 출고가로 채울까요?`))) return;
  // 못 넣은 모델은 세었다가 끝에 한 알림으로 말해요: 모델마다 따로 띄우면 알림이 여럿 쌓여 읽기 어려워요(설치 전 점검 SRVSLIP-X2).
  let sum = 0;
  let bad = 0;
  let why = '';
  for (const id of names) {
    try {
      sum += (await api('POST', `/model-names/${id}/fill-cost`, {})).updated;
    } catch (e) {
      bad += 1;
      why = e.message;
    }
  }
  toast(bad ? `${sum}대에 넣었어요 · 모델 ${bad}개는 못 넣었어요: ${why}` : `${sum}대에 넣었어요`);
}

/** 모델 표 화면(VIEWS.models). */
export async function renderModels(root, ctx) {
  const query = h('input', { id: 'models-q', type: 'text', maxlength: 60, autocomplete: 'off' });
  const table = h('div', { class: 'models-table' });
  const note = h('p', { class: 'dirty-note' });
  const noPrice = h('input', { id: 'models-noprice', type: 'checkbox' });
  const syncNote = () => dirtyNote(table, note);
  table.addEventListener('gp-dirty', syncNote);
  // 저장 안 한 줄 수에 붙여넣기 칸과 새 모델명 칸에 적던 것을 더해 맡겨요: 메뉴로 떠날 때와 [로그아웃]할 때 물어요(점검 PCADMIN-4 ·
  // PCSTOCK-4). 아래의 '새 모델명' 칸들과 붙여넣기 칸이 만들어진 뒤에만 불려요.
  if (ctx.setLeave) {
    ctx.setLeave(() => {
      const typed = [fresh.model_name, fresh.pet_name, fresh.capacity, fresh.release_price].some(el => el.value.trim());
      return syncNote() + (paste.value.trim() ? 1 : 0) + (typed ? 1 : 0);
    });
  }

  /** 저장 안 한 줄이 있으면 사라진다고 먼저 물어요. 계속해도 되면 true. */
  async function okToDrop() {
    const n = syncNote();
    return n === 0 || askYes(`저장 안 한 줄 ${n}개의 고친 값이 사라져요. 계속할까요?`);
  }

  /** '출고가 없는 것만': 저장된 출고가가 있는 줄을 숨겨요(다시 그리지 않아요). */
  function applyNoPrice(tr) {
    tr.classList.toggle('gone', noPrice.checked && tr.dataset.priced === '1');
  }
  noPrice.addEventListener('change', () => table.querySelectorAll('tr[data-model-name]').forEach(applyNoPrice));

  /** 저장 안 한 칸(keep: [서버 이름, 적힌 글])을 새로 그린 줄에 그대로 옮겨 적어요. 그런 줄은 '출고가 없는 것만'이어도 숨기지 않아요. */
  function retype(tr, keep) {
    for (const [field, value] of keep) {
      const input = tr.querySelector(`input[data-field="${field}"]`);
      if (!input) continue;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    if (keep.length) tr.classList.remove('gone');
  }

  /** 앞 표의 저장 안 한 칸을 새 줄들(rows)에 옮겨 적어요(버리기로 한 dropped 그대로인 칸은 빼요). 새 표에 없는 줄은 앞 줄을 맨 위에
   *  남겨요. 앞 표에 커서가 있었으면 그 자리의 새 칸을 돌려줘요. */
  function carry(rows, dropped) {
    const left = [];
    let spot = null;
    for (const old of table.querySelectorAll('tr[data-model-name]')) {
      const cells = [...old.querySelectorAll('input')];
      const keep = cells.filter(el => el.classList.contains('changed') && dropped.get(el) !== el.value);
      const at = cells.find(el => el === document.activeElement);
      if (!keep.length && !at) continue;
      let next = rows.find(tr => tr.dataset.modelName === old.dataset.modelName);
      if (next) {
        retype(next, keep.map(el => [el.dataset.field, el.value]));
      } else if (keep.length) {
        next = old;
        left.push(old);
      }
      if (next && at) spot = next.querySelector(`input[data-field="${at.dataset.field}"]`);
    }
    rows.unshift(...left);
    return spot;
  }

  // 다시 읽기가 겹치면(빨리 두 번 누른 [찾기]) 가장 나중 것만 그려요: 표가 두 번 그려지지 않게(점검 HANDOFFICE-6).
  let loads = 0;
  /** 표를 다시 읽어요. dropped(버리기로 한 칸 → 그 글)를 주면 답이 올 때까지 앞 표를 두고, 그 밖의 저장 안 한 칸은 새 표에 옮겨 적어요
   *  (붙여넣기를 넣는 사이 표에 적은 글이 말없이 사라졌어요, 점검 PCADMIN-5). */
  async function load(dropped = null) {
    loads += 1;
    const mine = loads;
    if (!dropped) clear(table);
    try {
      const q = query.value.trim();
      const r = await api('GET', q ? `/models?q=${encodeURIComponent(q)}` : '/models');
      if (mine !== loads) return;
      const rows = (r.model_names || []).map(rowOf);
      const spot = dropped && carry(rows, dropped);
      clear(table);
      drawTable(rows);
      if (spot) spot.focus();
    } catch (e) {
      if (mine !== loads) return;
      if (dropped && syncNote()) {
        toast(e.message);
        return;
      }
      clear(table).append(h('p', { class: 'error' }, e.message));
    }
    syncNote();
  }

  /** 모델명 줄 하나. 저장·색상 더하기의 답으로 이 줄만 바꿔요. */
  function rowOf(n) {
    const pet = textInput('pet_name', n.pet_name, 60);
    const cap = textInput('capacity', n.capacity, 60);
    const kind = textInput('kind', n.kind, 60);
    const price = textInput('release_price', n.release_price === null ? '' : String(n.release_price), 20);
    price.classList.add('money');
    price.inputMode = 'numeric';
    const textOf = input => input.value.trim() || null;
    // 칸마다 [칸, 서버 이름, 저장한 값과 다른가].
    const checks = [
      [pet, 'pet_name', () => textOf(pet) !== (n.pet_name ?? null)],
      [cap, 'capacity', () => textOf(cap) !== (n.capacity ?? null)],
      [kind, 'kind', () => textOf(kind) !== (n.kind ?? null)],
      [price, 'release_price', () => parseMoney(price.value) !== n.release_price],
    ];
    /** 저장 안 한 칸의 [서버 이름, 적힌 글]. */
    const edits = () => checks.filter(([, , changed]) => changed()).map(([input, field]) => [field, input.value]);
    let tr = null;
    /** 이 줄을 새 답으로 바꿔요. keep(저장 안 한 칸)은 새 줄에 그대로 옮겨 적고, 적던 칸이면 커서도 옮겨요. */
    const swap = (fresh, keep = []) => {
      const next = rowOf(fresh);
      const at = checks.find(([input]) => input === document.activeElement);
      retype(next, keep);
      tr.replaceWith(next);
      if (at) next.querySelector(`input[data-field="${at[1]}"]`).focus();
      syncNote();
    };
    const save = once(async () => {
      // 종류는 비울 수 없어요. 보내면 '보낸 내용이 맞지 않아요'뿐이라 어느 칸인지 몰랐어요(점검 TEXT-4).
      if (textOf(kind) === null) {
        toast('종류를 넣어 주세요');
        kind.focus();
        return;
      }
      const body = {};
      const text = (input, field) => {
        const v = textOf(input);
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
      const odd = 'release_price' in body && priceAskText(p);
      if (odd && !(await askYes(odd))) {
        price.focus();
        return;
      }
      const sent = checks.map(([input]) => input.value);
      let row;
      try {
        row = await api('PATCH', `/model-names/${n.model_name_id}`, body);
      } catch (e) {
        toast(e.message);
        return;
      }
      toast('저장했어요');
      // 답을 기다리는 사이 더 적은 칸은 그대로 옮겨요(점검 PCADMIN-5: 말없이 옛 값으로 돌아갔어요).
      swap(row, checks.filter(([input], i) => input.value !== sent[i]).map(([input, field]) => [field, input.value]));
      await offerFill(row);
    });
    const addColour = async () => {
      const colour = await askText('색상', { max: 60 });
      if (colour === null) return;
      try {
        await api('POST', '/models', { model_name_id: n.model_name_id, colour });
        toast('색상을 더했어요');
        // 그 줄만 다시 읽어요(모델명으로 찾아 같은 번호의 줄).
        const r = await api('GET', `/models?q=${encodeURIComponent(n.model_name)}`);
        const fresh = (r.model_names || []).find(x => x.model_name_id === n.model_name_id);
        // 그 줄의 저장 안 한 값은 지우지 않아요(전체 다시 점검 I2).
        if (fresh) swap(fresh, edits());
      } catch (e) {
        toast(e.message);
      }
    };
    // 이미 있는 모델명·색상으로 고치면 합칠 수 없다는 글과 할 일을 그 칸에 남겨요(4초 뒤 사라지지 않게, 점검 MFLOWSTOCK-6).
    // [이름 바꾸기]는 재고·확인 대기 폰에만 있어서(unitNameable), 팔렸거나 옮겨진 폰은 그대로 두라고 해요(3차 점검 A6-stock-2).
    const dupNote = (cell, what) => {
      for (const old of cell.querySelectorAll('p.error')) old.remove();
      cell.append(h('p', { class: 'error' },
        `같은 ${what}이 이미 있어요. 둘을 합칠 수는 없어요. 재고·확인 대기 폰은 [재고 현황]에서 찾아 [번호 찾기] → [묶음 보기]의 `
        + `[이름 바꾸기]로 옮겨 주세요. 이미 팔렸거나 이동중·고객분출인 폰은 그대로 둬도 돼요`));
    };
    // 잘못 적은 모델명을 고쳐요(점검 CRITIC-1). 이 줄의 저장 안 한 칸은 그대로 옮겨요.
    const fixName = async () => {
      const name = await askText('모델명 고치기', {
        value: n.model_name, max: 60, label: '고친 모델명 (이 모델명이 붙은 폰에 모두 고친 글로 보여요)',
      });
      if (name === null) return;
      if (name === n.model_name) {
        toast('바뀐 것이 없어요');
        return;
      }
      let row;
      try {
        row = await api('PATCH', `/model-names/${n.model_name_id}`, { model_name: name });
      } catch (e) {
        if (e.code === 'duplicate') dupNote(nameCell, '모델명');
        else toast(e.message);
        return;
      }
      toast('모델명을 고쳤어요');
      swap(row, edits());
    };
    // 잘못 적은 색상을 고쳐요(점검 CRITIC-1). 색상이 여럿이면 어느 것인지 먼저 골라요.
    const fixColour = async () => {
      const colours = n.colours || [];
      let target = colours[0];
      if (colours.length > 1) {
        const picked = await askPick('고칠 색상', colours.map(c => [String(c.model_id), c.colour]));
        if (picked === null) return;
        target = colours.find(c => String(c.model_id) === picked);
      }
      if (!target) return;
      const colour = await askText('색상 고치기', {
        value: target.colour, max: 60, label: '고친 색상 (이 색상이 붙은 폰에 모두 고친 글로 보여요)',
      });
      if (colour === null) return;
      if (colour === target.colour) {
        toast('바뀐 것이 없어요');
        return;
      }
      let r;
      try {
        r = await api('PATCH', `/models/${target.model_id}`, { colour });
      } catch (e) {
        if (e.code === 'duplicate') dupNote(colourCell, '색상');
        else toast(e.message);
        return;
      }
      toast('색상을 고쳤어요');
      const list = colours.map(c => (c.model_id === r.model_id ? { ...c, colour: r.colour } : c))
        .sort((a, b) => (a.colour < b.colour ? -1 : a.colour > b.colour ? 1 : 0));
      swap({ ...n, colours: list }, edits());
    };
    // 나란한 단추 둘은 .row 안에 둬요(틈 없이 붙어 옆 단추를 잘못 누르지 않게).
    const colourCell = h('td', {}, (n.colours || []).map(c => c.colour).join(', '),
      h('div', { class: 'row' },
        h('button', { type: 'button', on: { click: addColour } }, '색상 더하기'),
        (n.colours || []).length
          ? h('button', { type: 'button', on: { click: fixColour } }, '색상 고치기') : null));
    const nameCell = h('td', {},
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장'),
        h('button', { type: 'button', on: { click: fixName } }, '모델명 고치기')));
    tr = h('tr', { 'data-model-name': n.model_name_id, 'data-priced': n.release_price === null ? '0' : '1' },
      h('td', { class: 'number' }, n.model_name),
      h('td', {}, pet), h('td', {}, cap), h('td', {}, kind), h('td', {}, price),
      colourCell,
      nameCell);
    rowDirty(tr, checks.map(([input, , changed]) => [input, changed]));
    applyNoPrice(tr);
    return tr;
  }

  function drawTable(rows) {
    if (!rows.length) {
      table.append(h('p', { class: 'empty' }, '모델이 없어요'));
      return;
    }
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
  const createName = once(async () => {
    for (const [input, text] of [[fresh.model_name, '모델명을 넣어 주세요'], [fresh.kind, '종류를 넣어 주세요']]) {
      if (!input.value.trim()) {
        toast(text);
        input.focus();
        return;
      }
    }
    const price = parseMoney(fresh.release_price.value);
    if (Number.isNaN(price)) {
      toast('출고가는 숫자로 넣어 주세요');
      return;
    }
    const odd = priceAskText(price);
    if (odd && !(await askYes(odd))) {
      fresh.release_price.focus();
      return;
    }
    const body = {
      model_name: fresh.model_name.value.trim(),
      pet_name: fresh.pet_name.value.trim() || null,
      capacity: fresh.capacity.value.trim() || null,
      kind: fresh.kind.value.trim(),
      release_price: price,
    };
    const sent = Object.values(fresh).map(input => [input, input.value]);
    let row;
    try {
      row = await api('POST', '/model-names', body);
    } catch (e) {
      toast(e.message);
      return;
    }
    toast('새 모델명을 만들었어요');
    // 답을 기다리는 사이 적기 시작한 다음 모델명은 지우지 않아요(점검 PCADMIN-5).
    for (const [input, text] of sent) if (input.value === text) input.value = input === fresh.kind ? DEFAULT_KIND : '';
    // 표를 다시 읽지 않고 맨 위에 그 줄만 더해요(다른 줄의 고친 값이 그대로예요).
    const tbody = table.querySelector('tbody');
    if (tbody) tbody.prepend(rowOf({ colours: [], ...row }));
    else await load();
    await offerFill(row);
  });
  const label = (input, text) => h('div', {}, h('label', { for: input.id }, text), input);

  // 붙여넣기: 미리 보기 → [넣기]. [넣기]는 미리 본 글(sent)만 보내요. 칸을 고치면 옛 미리 보기와 [넣기]를 지워서
  // 다시 미리 봐야 넣을 수 있어요(turn: 답을 기다리는 사이 칸이 바뀌었거나 다시 눌렀으면 그 답은 버려요).
  const paste = h('textarea', { id: 'models-paste', rows: 8, placeholder: '모델명 | 펫네임 | 색상 | 출고가' });
  const pasteOut = h('div', { class: 'paste-result' });
  let turn = 0;
  paste.addEventListener('input', () => {
    turn += 1;
    clear(pasteOut);
  });
  const preview = async () => {
    clear(pasteOut);
    turn += 1;
    const mine = turn;
    const sent = paste.value;
    // 서버가 받는 줄 수를 넘으면 보내지 않고 나눠 넣으라고 말해요(점검 PCADMIN-11).
    const n = sent.split('\n').filter(l => l.trim()).length;
    if (n > PASTE_MAX) {
      pasteOut.append(h('p', { class: 'error' }, `한 번에 ${PASTE_MAX}줄까지 넣을 수 있어요(지금 ${n}줄). 나눠서 넣어 주세요`));
      return;
    }
    try {
      const a = await api('POST', '/models/import', { text: sent, apply: false });
      if (mine !== turn) return;
      pasteOut.append(h('p', {}, importText(a)));
      const bad = a.bad || [];
      if (bad.length) pasteOut.append(h('ul', { class: 'blocked' }, bad.map(b => h('li', {}, `${b.line}번째 줄: ${b.why}`))));
      pasteOut.append(h('button', {
        type: 'button', class: 'primary',
        on: {
          click: async ev => {
            const btn = ev.currentTarget;
            btn.disabled = true; // 두 번 눌러도 한 번만 보내요.
            const atClick = paste.value;
            if (!(await okToDrop())) {
              btn.disabled = false;
              return;
            }
            // [예]로 버리기로 한 값이에요. 이 뒤에 표에 적은 것은 다시 읽은 표에 옮겨요.
            const dropped = new Map([...table.querySelectorAll('input.changed')].map(el => [el, el.value]));
            try {
              await api('POST', '/models/import', { text: sent, apply: true });
              toast('넣었어요');
              turn += 1; // 넣는 사이 누른 [미리 보기]의 늦은 답은 버려요(빈 칸 아래에 옛 미리 보기가 다시 생기지 않게).
              clear(pasteOut);
              // 누른 뒤 칸에 새로 적은 글은 지우지 않아요(점검 MFLOWSTOCK-8).
              if (paste.value === atClick) paste.value = '';
              await fillOffer();
            } catch (e) {
              toast(e.message);
              btn.disabled = false;
              dropped.clear(); // 못 넣었으면 버리지 않아요.
            }
            await load(dropped);
          },
        },
      }, '넣기'));
    } catch (e) {
      if (mine === turn) pasteOut.append(h('p', { class: 'error' }, e.message));
    }
  };

  const find = async () => {
    if (await okToDrop()) await load();
  };
  query.addEventListener('keydown', ev => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      find();
    }
  });
  root.append(
    h('div', { class: 'row' },
      h('label', { for: 'models-q', class: 'inline' }, '모델 찾기'), query,
      h('button', { type: 'button', on: { click: find } }, '찾기'),
      h('label', { for: 'models-noprice', class: 'inline' }, noPrice, ' 출고가 없는 것만')),
    note,
    table,
    h('h2', {}, '새 모델명'),
    h('div', { class: 'fields' },
      label(fresh.model_name, '모델명'), label(fresh.pet_name, '펫네임'), label(fresh.capacity, '용량'),
      label(fresh.kind, '종류'), label(fresh.release_price, '출고가')),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', on: { click: createName } }, '새 모델명')),
    h('h2', {}, '붙여넣기'),
    h('label', { for: 'models-paste' }, `한 줄에 모델명 | 펫네임 | 색상 | 출고가 (한 번에 ${PASTE_MAX}줄까지)`),
    paste,
    h('div', { class: 'row' }, h('button', { type: 'button', on: { click: preview } }, '미리 보기')),
    pasteOut);
  await load();
}
