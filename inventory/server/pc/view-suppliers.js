// 거래처: 줄마다 이름·입고가 정하는 법·기본 결제·기본 통신사·쓰기를 고치고 [저장](바뀐 칸만), [새 거래처].
import { api } from './api.js';
import { h, clear, askText, toast } from './dom.js';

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

  const rows = suppliers.map(s => {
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
    const save = async () => {
      const body = {};
      const n = name.value.trim();
      if (n !== s.name) body.name = n;
      if (rule.value !== s.cost_rule) body.cost_rule = rule.value;
      if (pay.value && pay.value !== s.default_payment) body.default_payment = pay.value;
      const c = carrier.value || null;
      if (c !== s.default_carrier) body.default_carrier = c;
      if (active.checked !== s.active) body.active = active.checked;
      if (!Object.keys(body).length) {
        toast('바뀐 것이 없어요');
        return;
      }
      try {
        await api('PATCH', `/suppliers/${s.supplier_id}`, body);
        toast('저장했어요');
      } catch (e) {
        toast(e.message);
      }
      await redraw();
    };
    return h('tr', {},
      h('td', {}, name), h('td', {}, rule), h('td', {}, pay), h('td', {}, carrier),
      h('td', {}, h('label', { class: 'inline' }, active, ' 쓰기')),
      h('td', {}, h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장')));
  });

  const create = async () => {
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

  root.append(
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', on: { click: create } }, '새 거래처')),
    suppliers.length
      ? h('div', { class: 'scroll' }, h('table', { class: 'suppliers' },
        h('thead', {}, h('tr', {},
          ['이름', '입고가 정하는 법', '기본 결제', '기본 통신사', '쓰기', ''].map(t => h('th', {}, t)))),
        h('tbody', {}, rows)))
      : h('p', { class: 'empty' }, '거래처가 없어요'));
}
