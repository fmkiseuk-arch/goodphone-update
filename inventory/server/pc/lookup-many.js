// [번호 찾기]에서 번호를 둘 넘게 찾았을 때 맨 위에 두는 것: 요약표 · [표 복사] · 고른 폰 한꺼번에.
// 한꺼번에 하는 일도 있는 한 대 주소로 한 대씩 차례로 보내요. 하나가 안 돼도 나머지는 계속해요.
import { api } from './api.js';
import { h, askYes, once, toast } from './dom.js';
import { supplierText, unitButtons, unitErrText, unitStateText } from './logic.js';
import { josa } from './paste-everywhere.js';
import { askUnitAction, unitPath } from './unit-actions.js';
import { copyOut, zeroNote } from './view-batch.js';

/** 한꺼번에 바꾸는 대수. */
const MANY_MAX = 500;
/** 한 대의 답을 기다리는 시간. 이어서 이만큼 닿지 않으면 서버가 꺼진 것이라 멈춰요. */
const SEND_MS = 30_000;
const OFF_MAX = 3;

// ───────── 요약표 ─────────

/** 그 번호의 줄에 보일 폰: 지금 있는 폰, 없으면 마지막에 나간 폰, 없으면 반려된 폰(서버가 늦은 것부터 줘요). */
const mainUnit = units => units.find(u => u.state !== 'out' && u.state !== 'rejected')
  || units.find(u => u.state !== 'rejected') || units[0] || null;

/** 찾은 답 → 번호마다 한 줄 {number, unit: 없으면 null, more: 그 번호의 다른 기록 수}. */
export function manyRows(results) {
  return results.map(r => ({ number: r.query, unit: mainUnit(r.units), more: Math.max(0, r.units.length - 1) }));
}

/** 줄의 칸: 모델 · 색상 · 상태 · 위치 · 입고일 · 거래처. 입고가는 안 넣어요(복사한 표는 카톡 · 시트로 나가요). */
function cells({ unit: u }) {
  if (!u) return ['', '', '못 찾음', '', '', ''];
  return [
    u.model?.model_name, u.model?.colour, `${unitStateText(u)}${u.defect ? ' · 불량' : ''}`, u.place_name, u.in_date, supplierText(u),
  ].map(v => String(v ?? '').replace(/\s+/g, ' '));
}

/** [표 복사] 글: 머리줄 없이 줄마다 '번호⇥모델명⇥색상⇥상태⇥위치⇥입고일⇥거래처'(번호를 가져온 시트의 옆 칸에 그대로 붙어요). */
export const manyText = rows => rows.map(r => [r.number, ...cells(r)].join('\t')).join('\n');

// ───────── 고른 폰 한꺼번에 ─────────

/** 체크를 뺄 번호들: 앞에서 뺀 것(off)에, 한꺼번에 바꾸는 수를 넘은 폰을 더해요. */
export function trimOff(rows, off) {
  const on = rows.filter(r => r.unit && !off.has(r.number));
  return new Set([...off, ...on.slice(MANY_MAX).map(r => r.number)]);
}

/** 고른 폰이 모두 할 수 있는 단추. */
export function sharedButtons(units, role) {
  const [first, ...rest] = units.map(u => unitButtons(u, role));
  return first.filter(b => rest.every(list => list.some(x => x.label === b.label)));
}

/** 보내기 전에 한 번 묻는 글. there는 고른 위치에 이미 있어서 안 보내는 수예요. */
function question(id, units, { body, to }, there) {
  const n = `${units.length}대`;
  const toward = `${to}${josa(to, '으로', '로')}`;
  switch (id) {
    case 'return': {
      const other = units.filter(u => u.supplier && u.supplier.supplier_id !== body.supplier_id).length;
      return `${other ? `${other}대는 다른 거래처에서 온 폰이에요. ` : ''}${n}를 ${toward} 반품할까요?`;
    }
    case 'fix_place':
      return `${there ? `${there}대는 이미 ${to}에 있어요. 나머지 ` : ''}${n}의 위치를 ${toward} 고칠까요?`;
    case 'lost': return `${n}를 분실로 바꿀까요?`;
    case 'defect': return `${n}를 ${body.defect ? '불량' : '정상'}으로 바꿀까요?`;
    case 'cancel_send': return `${n}의 보내기를 취소할까요?`;
    default: return `${n}의 나감을 취소할까요?`;
  }
}

/** 끝난 글: '7대 했어요 · 1대는 못 했어요: 번호(까닭)'. bad = [[번호, 까닭]…], 까닭이 같은 번호는 모아요. */
export function manyDone(total, ok, bad) {
  const why = new Map();
  for (const [number, text] of bad) why.set(text, [...(why.get(text) || []), number]);
  const left = total - ok - bad.length;
  const list = [...why].map(([text, numbers]) => `${numbers.join(', ')}(${text})`).join(' · ');
  if (!ok && !left) return `한 대도 못 했어요: ${list}`;
  return `${left ? '중간에 멈췄어요. ' : ''}${[
    ok ? `${ok}대 했어요` : '', left ? `${left}대는 안 보냈어요` : '', bad.length ? `${bad.length}대는 못 했어요: ${list}` : '',
  ].filter(Boolean).join(' · ')}`;
}

/** 차례로 보내는 가운데인 화면. */
let sending = null;
/** 고른 폰을 보내는 가운데인지(그 화면이 떠 있는 동안이에요). */
export const manySending = () => Boolean(sending && sending.isConnected);

/** 한 대씩 보내고 {text: 끝난 글, left: 못 했거나 안 보낸 번호들}을 돌려줘요. 화면을 떠나거나 로그인이 끝나거나 서버가 꺼졌으면 거기서 멈춰요. */
async function sendAll(host, units, { method, tail, body }, step) {
  const bad = [];
  const left = new Set(units.map(u => u.number));
  let off = 0;
  for (const [i, u] of units.entries()) {
    if (!host.isConnected || off === OFF_MAX) break;
    step(`바꾸는 중이에요 ${i + 1}/${units.length}`);
    try {
      await api(method, unitPath(u, tail), body, { timeoutMs: SEND_MS });
      left.delete(u.number);
      off = 0;
    } catch (e) {
      if (e.status === 401) break;
      bad.push([u.number, unitErrText(e)]);
      off = e.code === 'network' ? off + 1 : 0;
    }
  }
  return { text: manyDone(units.length, units.length - left.size, bad), left };
}

/**
 * 요약표와 단추. opts: {host: [번호 찾기] 화면, off: 체크를 뺀 번호들(다시 찾아도 이어 써요), said: 한꺼번에 바꾼 뒤의 글 줄, jump(번호),
 * done(글 줄, 이제 체크를 뺄 번호들)}. 글 줄은 표를 내려도 보이게 단추 줄 안에 둬요.
 * 보내는 동안 host의 단추와 칸은 모두 잠가요. done에서 다시 찾으며 새로 그려요.
 */
export function manyPanel(rows, ctx, { host, off, said: told, jump, done }) {
  const found = rows.filter(r => r.unit);
  const most = Math.min(found.length, MANY_MAX);
  const chosen = () => found.filter(r => !off.has(r.number)).map(r => r.unit);
  const boxes = new Map(found.map(r => [r.number, h('input', {
    type: 'checkbox', 'aria-label': `${r.number} 고르기`,
    on: {
      change: e => {
        if (!e.target.checked) off.add(r.number);
        else if (chosen().length < MANY_MAX) off.delete(r.number);
        else toast(`한꺼번에는 ${MANY_MAX}대까지예요`);
        sync();
      },
    },
  })]));
  const all = h('input', { type: 'checkbox', 'aria-label': '모두 고르기', on: { change: () => pick(() => all.checked) } });
  const count = h('b', { class: 'lm-n' });
  const acts = h('div', { class: 'lm-acts' });
  const area = h('div', { class: 'copy-area' });

  /** want인 폰만 골라요(앞에서부터 MANY_MAX대). */
  function pick(want) {
    const on = new Set(found.filter(want).slice(0, MANY_MAX));
    for (const r of found) off[on.has(r) ? 'delete' : 'add'](r.number);
    sync();
  }
  const run = once(async id => {
    const picked = chosen();
    try {
      const said = await askUnitAction(id, picked);
      if (!said) return;
      // 고른 위치에 이미 있는 폰은 서버가 거절해서 빼요
      const units = picked.filter(u => id !== 'fix_place' || u.place_id !== said.body.place_id);
      if (!(await askYes(question(id, units, said, picked.length - units.length)))) return;
      const now = h('span', { class: 'lm-now' });
      // 묻는 동안 한 대 단추의 답이 와서 다시 그렸을 수 있어요
      (host.querySelector('.lm-acts') || acts).append(now);
      for (const el of host.querySelectorAll('button, input, textarea')) el.disabled = true;
      sending = host;
      const { text, left } = await sendAll(host, units, said, t => { now.textContent = t; });
      if (sending === host) sending = null;
      if (!host.isConnected) {
        toast(text);
        return;
      }
      // 일부만 됐으면 남은 폰만 골라 둬요: 바꾼 폰은 상태가 달라져서 같이 고르면 다시 누를 단추가 안 보여요
      const past = left.size ? picked.map(u => u.number).filter(n => !left.has(n)) : [];
      done(h('p', { class: `notice${left.size ? '' : ' ok'} lm-said`, role: 'status' }, text), past);
    } catch (e) {
      toast(e.message);
    }
  });
  const kindOf = u => unitStateText(u).split('(')[0];
  /** 단추가 없을 때의 까닭. */
  const noActs = units => (!units.length ? '한꺼번에 바꿀 폰을 골라 주세요'
    : units.some(u => kindOf(u) !== kindOf(units[0])) ? '같이 할 수 있는 일이 없어요. 상태가 같은 폰만 골라 주세요'
      : '이 상태의 폰은 한꺼번에 바꿀 것이 없어요');
  /** 고른 폰에 맞춰 체크와 단추를 다시 맞춰요. */
  function sync() {
    const units = chosen();
    for (const [number, box] of boxes) box.checked = !off.has(number);
    all.checked = units.length > 0 && units.length === most;
    all.indeterminate = units.length > 0 && units.length < most;
    count.textContent = `고른 폰 ${units.length}대`;
    const list = units.length ? sharedButtons(units, ctx.session.role) : [];
    acts.replaceChildren(...(list.length
      ? list.map(b => h('button', { type: 'button', on: { click: () => run(b.id) } }, b.label))
      : [h('span', { class: 'muted' }, noActs(units))]));
  }

  /** what을 복사하는 단추. */
  const copier = (what, text, area, told, cls) => h('button', { type: 'button', class: cls, on: { click: () => copyOut(text, area, what, n => told(n) + zeroNote(text)) } }, `${what} 복사`);
  const kinds = new Map();
  for (const { unit } of found) kinds.set(kindOf(unit), (kinds.get(kindOf(unit)) || 0) + 1);
  sync();
  return h('section', { class: 'lm' },
    h('div', { class: 'lm-bar' },
      told,
      h('div', { class: 'row' }, found.length ? [count, acts] : null,
        copier('표', manyText(rows), area, n => `표 ${n}줄을 복사했어요`, 'lm-copy'),
        copier('일련번호', rows.map(r => r.number).join('\n'), area, n => `일련번호 ${n}개를 복사했어요`)),
      kinds.size > 1 ? h('div', { class: 'row lm-kinds' }, h('span', { class: 'muted' }, '이것만 고르기'),
        [...kinds].map(([kind, n]) => h('button', { type: 'button', class: 'chip', on: { click: () => pick(r => kindOf(r.unit) === kind) } }, `${kind} ${n}대`))) : null,
      found.length > MANY_MAX ? h('p', { class: 'muted lm-max' }, `한꺼번에는 ${MANY_MAX}대까지예요. 앞의 ${MANY_MAX}대만 골라 뒀어요`) : null,
      area),
    h('div', { class: 'scroll' }, h('table', { class: 'list' },
      h('thead', {}, h('tr', {}, h('th', { class: 'lm-c' }, found.length ? h('label', {}, all) : null),
        ['번호', '모델', '색상', '상태', '위치', '입고일', '거래처'].map(t => h('th', {}, t)))),
      h('tbody', {}, rows.map(r => {
        const [model, ...rest] = cells(r);
        const pet = r.unit?.model?.pet_name;
        return h('tr', { class: 'click', on: { click: e => { if (!e.target.closest('.lm-c')) jump(r.number); } } },
          h('td', { class: 'lm-c' }, r.unit ? h('label', {}, boxes.get(r.number)) : null),
          h('td', {}, h('button', { type: 'button', class: 'link number' }, r.number)),
          h('td', {}, model, pet ? h('small', {}, pet) : null),
          rest.map((text, i) => h('td', {}, text, i === 1 && r.more ? h('small', {}, `지난 기록 ${r.more}개`) : null)));
      })))));
}
