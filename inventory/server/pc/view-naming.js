// [이름 붙이기]·[이름 바꾸기]: 맨 위에 비슷한 모델의 단추가 있고(붙인 글 · 바코드로 서버가 찾아요), 앱이 읽은 이름(바꾸기면 지금
// 모델명)으로 열자마자 모델 표에서 찾아요. 없으면 새 모델을 만들어 붙여요: 칸은 붙인 글로 채워 두고 출고가도 받아요. 열쇠가 다른
// 모델에 붙어 있거나(409 key_bound) 번호의 회사나 상자에 적힌 기종과 다른 모델이거나(409 code_differs) 옆 사람이 먼저 붙였거나 확인했으면(409 changed)
// 서버의 물음을 그대로 묻고 '예'면 다시 보내요.
import { api } from './api.js';
import { h, clear, askChoice, askYes, toast } from './dom.js';
import { modelText, parseMoney, priceAskText } from './logic.js';
import { namingText, newModelOf } from './intake-extra.js';
import { keyMeter, modelLine } from './intake-list.js';
import { cutScan, onEnter } from './intake-pick.js';

const NEW_KIND = '휴대폰';
/** 창을 연 때의 상태마다, 더는 이름을 붙일 수 없게 된 까닭(out은 확인 전에 팔린 폰이에요). */
const GONE = { pending: '빼거나 반려했어요', stock: '옮기거나 내보냈어요', out: '확인했어요' };
/** 저절로 옮긴 칸 · 단추에서 이만큼 안에 누른 Enter는 앞에서 두 번 눌린 것이에요. */
const TWICE_MS = 500;

/**
 * 단추로 저절로 초점을 옮겨요. 사람이 옮긴 것이 아니라서, 다른 뜻으로 누른 것은 이 단추를 누른 것으로 보지 않아요: 앞의 창을 끝낸 Enter가
 * 두 번 눌리거나 아직 눌려 있는 것, 상자를 찍은 것(글자를 잇달아 친 뒤의 Enter), 화면을 내리는 스페이스(창의 단추는 눌러요). 사람이 떠났다가
 * 돌아오면 여느 단추예요.
 */
export function landOn(btn) {
  let last = performance.now();
  const guard = ev => {
    const now = performance.now();
    if (ev.key === ' ' && !btn.closest('dialog')) btn.blur();
    else if (ev.key?.length === 1) last = now;
    else if (ev.key === 'Enter' && (ev.repeat || now - last < TWICE_MS)) ev.preventDefault();
  };
  btn.addEventListener('keydown', guard);
  btn.addEventListener('blur', () => {
    // 다른 창으로 갈 때도 blur가 와요. 그때 커서는 이 단추에 그대로 있어요.
    if (document.activeElement !== btn) btn.removeEventListener('keydown', guard);
  });
  btn.focus();
}

/** 창 위에 예 · 아니요를 물어요. 창의 단추를 누른 Enter가 두 번 눌려도 대답한 것이 아니에요. 커서는 [아니요]에, yes면 [예]에 있어요. */
function ask(question, yes = false) {
  const answer = askYes(question);
  landOn([...document.body.querySelectorAll('dialog.ask button')].at(yes ? -1 : -2));
  return answer;
}

/**
 * 다른 모델로 기억된 상품 바코드가 이 상자의 것인지 물어요. 옆 상자의 것이면 이 폰의 이름만 붙여요. 모르고 누른 Enter가 다른 폰의 바코드를
 * 옮기지 않게 커서는 [이 폰만 이름 붙이기]예요.
 */
function askWhose(question) {
  const answer = askChoice(question, [['move', '바코드도 바꾸기'], ['leave', '이 폰만 이름 붙이기']]);
  landOn([...document.body.querySelectorAll('dialog.ask button')].at(-2));
  return answer;
}

/**
 * 폰 한 대의 이름 붙이기 대화 상자. 붙이면 닫고 onDone({price})를 불러요(price는 새로 만들기에서 넣은 출고가, 없으면
 * null). opts.rename이면 제목이 '이름 바꾸기'이고, 앱이 읽은 이름이 없을 때 칸의 처음 글이 지금 모델명이에요.
 */
export function openNaming(unit, onDone, opts = {}) {
  const dlg = h('dialog', { class: 'naming' });
  const message = h('p', { class: 'error naming-say', role: 'status' });
  const similar = h('div', { class: 'naming-similar' });
  const results = h('div', { class: 'naming-results' });
  let busy = false;
  let gen = 0; // 늦게 온 찾기 답은 버려요.
  let typed = false; // 사람이 칸을 고치거나 직접 찾았는지
  let moved = -Infinity; // 창이 커서를 저절로 옮긴 때

  const close = () => {
    if (dlg.open) dlg.close();
    dlg.remove();
  };
  dlg.addEventListener('close', () => dlg.remove());

  const send = body => api('POST', `/units/${unit.unit_id}/model`, body);
  /** 창을 닫고 묶음을 다시 읽게 해요. say가 있으면 알림으로 띄워요. */
  function finish(say, price) {
    close();
    // 닫히면 창을 연 단추로 초점이 돌아가요. 두 번 눌린 Enter가 그 단추를 또 누르지 않게 떼요.
    document.activeElement?.blur();
    if (say) toast(say);
    onDone({ price });
  }

  async function bind(body, price) {
    if (busy) return;
    busy = true;
    message.textContent = '';
    // 이 창이 알던 모델과 상태도 보내요. 그사이 옆 사람이 바꿨으면 서버가 안 바꾸고 물어요
    const said = { ...body, rebind: false, was: { model_id: unit.model?.model_id ?? null, state: unit.state } };
    try {
      let r = null;
      while (!r) {
        try {
          r = await send(said);
        } catch (e) {
          if (!['key_bound', 'code_differs', 'changed'].includes(e.code)) throw e;
          if (e.gtin_only) {
            said.gtin = await askWhose(e.message);
            if (!said.gtin) return;
            continue;
          }
          if (!(await ask(e.message))) {
            if (e.code === 'changed') finish('', null); // 옆 사람이 붙인 이름이 보이게
            return;
          }
          if (e.code === 'changed') said.was = e.now;
          else if (e.code === 'code_differs') said.other_code = true;
          else said.rebind = true;
        }
      }
      finish(await bindRest(r, said.was.state), price);
    } catch (e) {
      if (e.code === 'bad_state' || e.code === 'not_found') {
        finish(`그사이 다른 사람이 이 폰을 ${GONE[unit.state]}. 묶음을 다시 읽었어요`, null);
        return;
      }
      const cell = { model_name: nameIn, pet_name: petIn, capacity: capIn, colour: colourIn }[e.field];
      stop(e.message, body.new && cell ? [cell] : []);
    } finally {
      busy = false;
    }
  }

  /**
   * 붙인 뒤(r) 글이 같은 폰이 더 있으면 한 번만 묻고 다 붙여요: 'S26 블랙'처럼 다 적지 않은 글은 서버가 기억하지 않아서 저절로 붙지 않아요.
   * 이름을 바꿨으면 그 폰들은 바꾸기 전과 같은 모델(had)이에요: 한 번에 잘못 붙인 이름이라면 한 대만 고쳐지고 나머지가 틀린 채로 남아요. 이미
   * 붙은 이름을 덮는 것이라 커서는 [아니요]예요. 몇 대에 붙였는지, 상품 바코드는 같은데 안 바꾼 폰(gtin_kept)이 몇 대인지 말할 글을 돌려줘요:
   * 그런 폰은 [확인]한 재고이거나 다른 묶음에 있으면 표시가 안 보여요.
   */
  async function bindRest({ model_id, applied_unit_ids: ids, same_text_unit_ids: rest, same_text_model_id: had, gtin_kept: kept }, state) {
    const [n, left] = [(ids || []).length, (rest || []).length];
    const says = `${n}대에 이름을 붙였어요`;
    const but = k => (k ? ` · 같은 바코드의 ${k}대는 안 바꿨어요. 상자를 보고 이름을 확인해 주세요` : '');
    if (!left) return says + but(kept);
    const yes = await (had ? ask(`같은 글의 폰 ${left}대도 지금 같은 모델이에요. ${n + left}대를 모두 바꿀까요?`)
      : ask(`같은 글의 폰이 ${left}대 더 있어요. ${n + left}대에 모두 붙일까요?`, true));
    if (!yes) return (had ? `${says} · 같은 글의 폰 ${left}대는 그대로예요` : says) + but(kept);
    try {
      const all = await send({ model_id, rebind: false, same: true, same_text_model_id: had, was: { model_id, state } });
      return `${all.applied_unit_ids.length}대에 이름을 붙였어요${but(all.gtin_kept)}`;
    } catch (e) {
      return `${says} · 나머지 ${left}대에는 못 붙였어요: ${e.code === 'changed' ? '그사이 이 폰이 바뀌었어요' : e.message}${but(kept)}`;
    }
  }

  /** 못 만든 까닭을 말하고, 그 까닭이 된 칸에 표시하고 그 칸으로 가요(고치면 표시가 없어져요). */
  function stop(text, cells) {
    message.textContent = text;
    for (const el of cells) el.setAttribute('aria-invalid', 'true');
    if (cells.length) cells[0].focus();
  }
  dlg.addEventListener('input', ev => {
    typed = true;
    moved = -Infinity;
    ev.target.setAttribute('aria-invalid', 'false');
  });

  /** 표에 있는 비슷한 모델(글이 어느 폰인지 말하지 않으면 최근에 들어온 모델): 이름마다 한 줄이고 색을 누르면 바로 붙어요([입고하기]의 후보와 같은 모양). */
  function showSimilar(models) {
    const names = new Map();
    for (const m of models) {
      const name = modelLine({ ...m, colour: null });
      names.set(name, [...(names.get(name) || []), m]);
    }
    similar.append(h('p', { class: 'muted' }, '맞는 모델이 있으면 색을 눌러 주세요. 바로 붙어요'), ...[...names].map(([name, list]) => h('div', { class: 'it-cand-row' },
      h('span', { class: 'it-cand-name' }, name),
      list.map(m => h('button', {
        type: 'button', class: 'chip', 'aria-label': modelLine(m), on: { click: () => bind({ model_id: m.model_id }, null) },
      }, m.colour || '이 모델')))));
  }

  const first = unit.app_model?.model ?? (opts.rename ? unit.model?.model_name : null) ?? '';
  const query = h('input', {
    id: 'naming-q', type: 'text', maxlength: 60, autocomplete: 'off', value: first,
  });
  let asked = first; // 찾아 둔 글
  /**
   * 모델 표에서 찾아요. auto(열자마자 찾기)면 위의 비슷한 모델에 이미 있는 것은 다시 안 보여요. 고를 모델이 하나도 없으면 true예요.
   */
  async function search(auto = false) {
    const my = ++gen;
    asked = query.value;
    typed ||= !auto;
    clear(results);
    message.textContent = '';
    try {
      const r = await api('GET', `/models?q=${encodeURIComponent(query.value.trim())}`);
      const got = auto ? await hints : null;
      if (my !== gen) return false;
      const top = new Set((got ? got.candidates : []).map(m => m.model_id));
      const rows = [];
      for (const name of r.model_names || []) {
        for (const c of name.colours || []) {
          if (top.has(c.model_id) && !opts.rename) continue;
          rows.push(h('tr', {},
            h('td', {}, modelText({ model_name: name.model_name, pet_name: name.pet_name, colour: c.colour })),
            h('td', {}, name.capacity ?? ''),
            h('td', {}, h('button', {
              type: 'button', on: { click: () => bind({ model_id: c.model_id }, null) },
            }, '고르기'))));
        }
      }
      if (rows.length) results.append(h('table', {}, h('tbody', {}, rows)));
      else if (!top.size) results.append(h('p', { class: 'empty' }, '찾지 못했어요'));
      return !rows.length && !top.size;
    } catch (e) {
      if (my === gen) message.textContent = e.message;
      return false;
    }
  }
  query.addEventListener('keydown', ev => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      if (!ev.repeat) search(); // 창을 연 Enter를 아직 누르고 있어요.
    }
  });

  // 화살표로 고르러 가요. 창이 저절로 찾아 둔 처음에는 찾기 칸의 ↓가 위의 후보부터예요. 사람이 찾은 뒤에는 보이는 대로(찾은 것은 ↓, 후보는 ↑)예요:
  // 그때도 후보부터면 ↓ Enter에 찾은 것과 다른 모델이 묻지 않고 붙어요.
  dlg.addEventListener('keydown', ev => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[ev.key];
    const [above, below] = [similar, results].map(el => [...el.querySelectorAll('button')]);
    const stops = typed ? [...above, query, ...below] : [query, ...above, ...below];
    const at = stops.indexOf(ev.target);
    if (!step || ev.isComposing || at < 0 || (ev.target === query && !/Down|Up/.test(ev.key))) return;
    ev.preventDefault();
    if (ev.target === query && step > 0 && query.value !== asked) search(); // 아래에 있는 것은 앞 글로 찾은 것이에요.
    else stops[at + step]?.focus();
  });

  const field = (id, label, max) => {
    const input = h('input', { id, type: 'text', maxlength: max, autocomplete: 'off', value: '' });
    // Enter로도 만들어요. 찍개로 찍은 글은 이름이 아니라서 빼요.
    onEnter(input, keyMeter(), (fast, at) => {
      if (fast) {
        cutScan(input, at);
        message.textContent = '찍은 글은 넣지 않았어요. 이 칸은 손으로 적어 주세요';
      } else if (performance.now() - moved > TWICE_MS) create();
    });
    return [input, h('div', {}, h('label', { for: id }, label), input)];
  };
  const [nameIn, nameBox] = field('naming-new-name', '모델명', 60);
  const [petIn, petBox] = field('naming-new-pet', '펫네임', 60);
  const [capIn, capBox] = field('naming-new-cap', '용량', 60);
  const [colourIn, colourBox] = field('naming-new-colour', '색상', 60);
  const [priceIn, priceBox] = field('naming-new-price', '출고가', 15);
  priceIn.inputMode = 'numeric';
  priceIn.classList.add('money');
  let filled = { name: '', pet: '', cap: '', colour: '' };
  /** 붙인 글로 칸을 채워요. 사람이 고친 칸은 두어요. */
  function fill(next) {
    for (const [key, input] of [['name', nameIn], ['pet', petIn], ['cap', capIn], ['colour', colourIn]]) {
      if (input.value === filled[key]) input.value = next[key];
    }
    filled = next;
  }
  const create = async () => {
    const name = nameIn.value.trim();
    const colour = colourIn.value.trim();
    if (!name || !colour) {
      const text = name ? '색상을' : colour ? '모델명을' : '모델명과 색상을';
      stop(`${text} 넣어 주세요`, [nameIn, colourIn].filter(el => !el.value.trim()));
      return;
    }
    const price = parseMoney(priceIn.value);
    if (Number.isNaN(price)) {
      stop('출고가는 숫자로 넣어 주세요', [priceIn]);
      return;
    }
    const made = {
      new: {
        model_name: name,
        pet_name: petIn.value.trim() || null,
        capacity: capIn.value.trim() || null,
        kind: NEW_KIND,
        colour,
      },
    };
    const odd = priceAskText(price);
    if (odd && !busy && !(await ask(odd))) {
      moved = performance.now(); // [아니요]를 누른 Enter가 두 번 눌려도 또 묻지 않게.
      priceIn.focus();
      return;
    }
    bind(made, price);
  };

  // 비슷한 모델과 새 이름은 [입고하기]와 같은 셈으로 서버가 찾아 줘요. 못 받아도 창은 그대로 쓸 수 있어요.
  const hints = api('GET', `/units/${unit.unit_id}/model`).catch(() => null);
  fill(newModelOf(unit, null));

  const text = namingText(unit);
  dlg.append(
    h('h2', {}, `${opts.rename ? '이름 바꾸기' : '이름 붙이기'} · ${unit.number}`),
    // dlg.append는 진짜 append라 null을 'null' 글로 넣어요. 글이 없으면 아예 넣지 않아요(점검).
    ...(text ? [h('p', { class: 'app-model' }, text)] : []),
    message,
    similar,
    h('div', { class: 'row' },
      h('label', { for: 'naming-q', class: 'inline' }, '찾기'), query,
      h('button', { type: 'button', on: { click: () => search() } }, '찾기')),
    results,
    h('h3', {}, '새로 만들기'),
    h('div', { class: 'fields' }, nameBox, petBox, capBox, colourBox, priceBox),
    h('div', { class: 'row' }, h('button', { type: 'button', on: { click: create } }, '만들고 붙이기')),
    h('div', { class: 'buttons' }, h('button', { type: 'button', on: { click: close } }, '닫기')),
  );
  document.body.appendChild(dlg);
  dlg.showModal();
  query.focus();
  const none = first.trim() ? search(true) : true;
  hints.then(async got => {
    if (got) {
      fill(newModelOf(unit, got));
      if (got.warn) similar.append(h('p', { class: 'notice' }, got.warn));
      if (got.candidates.length) showSimilar(got.candidates);
    }
    // 고를 모델이 하나도 없으면 새로 만들 칸으로 가요: 비어 있는 칸, 다 찼으면 출고가(Enter로 만들어요).
    if (similar.firstChild || !(await none) || typed || document.activeElement !== query) return;
    moved = performance.now();
    ([nameIn, colourIn].find(el => !el.value) || priceIn).focus();
  });
}
