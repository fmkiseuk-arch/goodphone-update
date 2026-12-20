// 거래처: 줄마다 이름·입고가 정하는 법·기본 결제·기본 통신사·쓰기를 고치고 [저장](바뀐 칸만), [새 거래처].
// 저장하면 그 줄만 답으로 바꿔요(다른 줄의 고친 값이 그대로예요, 화면 U3). 저장 안 한 줄은 표 위에 세어 보여요.
import { api } from './api.js';
import { h, clear, askText, askYes, toast, rowDirty, dirtyNote } from './dom.js';
import { supplierBody } from './logic.js';

const RULE_TEXT = { release_price: '출고가', cost_wait: '원가 대기' };

function selectOf(field, options, current) {
  const sel = h('select', { 'data-field': field }, options.map(([value, text]) => h('option', { value }, text)));
  sel.value = current;
  return sel;
}

/** 거래처 화면(VIEWS.suppliers). */
export async function renderSuppliers(root, ctx) {
  const [r, lists] = await Promise.all([api('GET', '/suppliers'), api('GET', '/lists')]);
  const redraw = async () => {
    clear(root);
    try {
      await renderSuppliers(root, ctx);
    } catch (e) {
      root.append(h('p', { class: 'error' }, e.message));
    }
  };
  const suppliers = r.suppliers || [];
  const note = h('p', { class: 'dirty-note' });
  const box = h('div', { class: 'scroll' });
  const syncNote = () => dirtyNote(box, note);
  box.addEventListener('gp-dirty', syncNote);
  // 메뉴를 누르면 저장 안 한 줄이 있을 때 먼저 물어요(app.js route, 점검 FLOWS-6).
  if (ctx.setLeave) ctx.setLeave(syncNote);

  /** 거래처 줄 하나. 저장 답(그 줄)으로 이 줄만 바꿔요. */
  function rowOf(s) {
    const name = h('input', { type: 'text', maxlength: 60, autocomplete: 'off', 'data-field': 'name', value: s.name });
    const rule = selectOf('cost_rule', Object.entries(RULE_TEXT), s.cost_rule);
    const pays = (lists.payment_methods || []).map(m => [m, m]);
    if (s.default_payment !== null && !pays.some(([m]) => m === s.default_payment)) {
      pays.push([s.default_payment, s.default_payment]);
    }
    const pay = selectOf('default_payment', pays, s.default_payment ?? '');
    const carriers = [['', '없음'], ...(lists.carriers || []).map(c => [c, c])];
    if (s.default_carrier !== null && !carriers.some(([c]) => c === s.default_carrier)) {
      carriers.push([s.default_carrier, s.default_carrier]);
    }
    const carrier = selectOf('default_carrier', carriers, s.default_carrier ?? '');
    const active = h('input', { type: 'checkbox', checked: s.active, 'data-field': 'active' });
    let tr = null;
    let sync = null;
    const save = async () => {
      const { error, body } = supplierBody(s, {
        name: name.value, cost_rule: rule.value, default_payment: pay.value, default_carrier: carrier.value, active: active.checked,
      });
      if (error) {
        // 이름을 지웠으면 보내지 않고 이름을 되돌려요(점검 FLOWS-6).
        toast(error);
        name.value = s.name;
        sync();
        return;
      }
      if (!Object.keys(body).length) {
        toast('바뀐 것이 없어요');
        return;
      }
      let row;
      try {
        row = await api('PATCH', `/suppliers/${s.supplier_id}`, body);
      } catch (e) {
        toast(e.message);
        return;
      }
      // 입고가 정하는 법을 바꾸면 이미 들어온 확인 대기 묶음도 [확인] 때 새 방법을 따라요. 그 수를 알려요(점검 FLOWS-3).
      const pending = body.cost_rule !== undefined && row.pending_batches > 0 ? row.pending_batches : 0;
      toast(pending ? `저장했어요. 확인 대기 ${pending}묶음은 [확인] 때 새 방법으로 입고가가 정해져요` : '저장했어요');
      tr.replaceWith(rowOf(row));
      syncNote();
    };
    tr = h('tr', { 'data-supplier': s.supplier_id },
      h('td', {}, name), h('td', {}, rule), h('td', {}, pay), h('td', {}, carrier),
      h('td', {}, h('label', { class: 'inline' }, active, ' 쓰기')),
      h('td', {}, h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장')));
    sync = rowDirty(tr, [
      [name, () => name.value.trim() !== s.name],
      [rule, () => rule.value !== s.cost_rule],
      [pay, () => Boolean(pay.value) && pay.value !== s.default_payment],
      [carrier, () => (carrier.value || null) !== s.default_carrier],
      [active, () => active.checked !== s.active],
    ]);
    return tr;
  }

  const create = async () => {
    const n = syncNote();
    if (n && !(await askYes(`저장 안 한 줄 ${n}개의 고친 값이 사라져요. 계속할까요?`))) return;
    const name = await askText('거래처 이름', { max: 60 });
    if (name === null) return;
    try {
      await api('POST', '/suppliers', { name });
      toast('새 거래처를 만들었어요');
    } catch (e) {
      toast(e.message);
    }
    await redraw();
  };

  if (suppliers.length) {
    box.append(h('table', { class: 'suppliers' },
      h('thead', {}, h('tr', {},
        ['이름', '입고가 정하는 법', '기본 결제', '기본 통신사', '쓰기', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, suppliers.map(rowOf))));
  }
  root.append(
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', on: { click: create } }, '새 거래처')),
    note,
    suppliers.length ? box : h('p', { class: 'empty' }, '거래처가 없어요'));
}
