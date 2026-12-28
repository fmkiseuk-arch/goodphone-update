// 한 대 버튼(번호 찾기·묶음 보기가 같이 써요): 반품 · 분실 · 불량/정상 · 보내기 취소 · 나감 취소(관리자) · 위치 고치기.
// 버튼마다 사유(와 거래처·위치)를 묻고 보내요. 성공이든 실패든 onDone을 불러 그 폰을 다시 그려요(그 사이 다른 곳에서
// 상태가 바뀌어 409가 와도 새 상태의 버튼만 보이게).
import { api } from './api.js';
import { h, askText, askPick, toast, once } from './dom.js';
import { unitButtons, placeFixChoices, pickStart, unitErrText } from './logic.js';

/** 한 대 주소. */
export const unitPath = (u, tail) => `/units/${encodeURIComponent(u.unit_id)}${tail}`;

/** 요청 하나를 보내고 onDone(답 또는 실패면 null)을 불러요. */
export async function runUnitAction(method, path, body, onDone) {
  let r = null;
  try {
    r = await api(method, path, body);
    toast('바꿨어요');
  } catch (e) {
    toast(unitErrText(e));
    r = null;
  }
  await onDone(r);
}

/**
 * 버튼 하나에 물을 것(거래처 · 위치 · 사유)을 묻고 보낼 것 {method, tail: 폰 주소 뒤, body, to: 고른 거래처 · 위치 이름}을 돌려줘요.
 * 묻다가 [취소]하면 null. 폰이 여러 대여도([번호 찾기]의 한꺼번에, lookup-many.js) 한 번만 물어요.
 */
export async function askUnitAction(id, units, supplierId) {
  /** 모두 같은 값이면 그 값, 섞여 있으면 null. */
  const same = of => (units.every(u => of(u) === of(units[0])) ? of(units[0]) : null);
  const reasonThen = async (title, tail, extra = {}, to = '') => {
    const reason = await askText(title);
    return reason === null ? null : { method: 'POST', tail, body: { ...extra, reason }, to };
  };
  const nameOf = (options, picked) => options.find(([value]) => value === picked)[1];
  switch (id) {
    case 'return': {
      const current = supplierId ?? same(u => u.supplier?.supplier_id ?? null);
      const list = ((await api('GET', '/suppliers')).suppliers || [])
        .filter(s => s.active || s.supplier_id === current);
      if (!list.length) {
        toast('거래처가 없어요. [거래처]에서 먼저 넣어 주세요');
        return null;
      }
      const options = list.map(s => [String(s.supplier_id), s.name]);
      // 여러 대의 거래처가 섞여 있으면 첫 거래처를 미리 골라 두지 않아요(그대로 [확인]하면 모두 엉뚱한 곳으로 가요).
      if (units.length > 1 && current === null) options.unshift(['', '거래처를 골라 주세요']);
      let picked;
      do {
        picked = await askPick('어느 거래처로 반품해요?', options, pickStart(options, current));
      } while (picked === '');
      return picked === null ? null
        : reasonThen('반품 사유', '/return', { supplier_id: Number(picked) }, nameOf(options, picked));
    }
    case 'lost': return reasonThen('분실 사유', '/lost');
    case 'cancel_send': return reasonThen('보내기 취소 사유', '/cancel-send');
    case 'cancel_out': return reasonThen('나감 취소 사유', '/cancel-out');
    case 'fix_place': {
      // 지금 위치는 빼고 고르게 해요(그대로 [확인]하면 사유를 쓴 뒤에야 '이미 그 위치예요'가 나와서).
      const options = placeFixChoices((await api('GET', '/lists')).places || [], same(u => u.place_id));
      if (!options.length) {
        toast('고칠 다른 위치가 없어요');
        return null;
      }
      const picked = await askPick('어느 위치로 고쳐요?', options);
      return picked === null ? null
        : reasonThen('위치를 고치는 사유', '/place', { place_id: Number(picked) }, nameOf(options, picked));
    }
    case 'defect':
      // 불량/정상은 바로 바꿔요(반대 버튼으로 곧장 되돌릴 수 있어요).
      return { method: 'PATCH', tail: '', body: { defect: !units[0].defect }, to: '' };
    default: return null;
  }
}

/** 버튼 하나를 눌렀을 때: 물을 것을 묻고 보내요. 묻다가 [취소]하면 아무것도 안 해요. */
async function act(id, u, opts) {
  const said = await askUnitAction(id, [u], opts.supplierId);
  if (said) await runUnitAction(said.method, unitPath(u, said.tail), said.body, opts.onDone);
}

/** 한 대 줄의 버튼 줄. opts: {skip: 뺄 버튼 id들, onDone(r), supplierId: 반품의 처음 거래처}. 버튼이 없으면 null. */
export function unitActionBar(u, ctx, opts) {
  const skip = opts.skip || [];
  const buttons = unitButtons(u, ctx.session.role).filter(b => !skip.includes(b.id));
  if (!buttons.length) return null;
  // 한 줄의 단추들이 같이 써요: 하나를 누른 일이 끝날 때까지 다른 누름은 무시해요(물음 창이 겹쳐 뜨지 않게, 점검 HANDOFFICE-6).
  const run = once(async id => {
    try {
      await act(id, u, opts);
    } catch (e) {
      toast(e.message);
    }
  });
  return h('div', { class: 'row unit-actions' }, buttons.map(b => h('button', {
    type: 'button', on: { click: () => run(b.id) },
  }, b.label)));
}
