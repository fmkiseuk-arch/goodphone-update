// 한 대 버튼(번호 찾기·묶음 보기가 같이 써요): 반품 · 분실 · 불량/정상 · 보내기 취소 · 나감 취소(관리자) · 위치 고치기.
// 버튼마다 사유(와 거래처·위치)를 묻고 보내요. 성공이든 실패든 onDone을 불러 그 폰을 다시 그려요(그 사이 다른 곳에서
// 상태가 바뀌어 409가 와도 새 상태의 버튼만 보이게).
import { api } from './api.js';
import { h, askText, askPick, toast, once } from './dom.js';
import { unitButtons, placeFixChoices, pickStart, unitErrText } from './logic.js';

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

/** 버튼 하나를 눌렀을 때: 물을 것을 묻고 보내요. 묻다가 [취소]하면 아무것도 안 해요. */
async function act(id, u, opts) {
  const base = `/units/${encodeURIComponent(u.unit_id)}`;
  const reasonThen = async (title, method, path, extra = {}) => {
    const reason = await askText(title);
    if (reason === null) return;
    await runUnitAction(method, path, { ...extra, reason }, opts.onDone);
  };
  switch (id) {
    case 'return': {
      const current = opts.supplierId ?? u.supplier?.supplier_id ?? null;
      const list = ((await api('GET', '/suppliers')).suppliers || [])
        .filter(s => s.active || s.supplier_id === current);
      if (!list.length) {
        toast('거래처가 없어요. [거래처]에서 먼저 넣어 주세요');
        return;
      }
      const options = list.map(s => [String(s.supplier_id), s.name]);
      const picked = await askPick('어느 거래처로 반품해요?', options, pickStart(options, current));
      if (picked === null) return;
      await reasonThen('반품 사유', 'POST', `${base}/return`, { supplier_id: Number(picked) });
      return;
    }
    case 'lost':
      await reasonThen('분실 사유', 'POST', `${base}/lost`);
      return;
    case 'cancel_send':
      await reasonThen('보내기 취소 사유', 'POST', `${base}/cancel-send`);
      return;
    case 'cancel_out':
      await reasonThen('나감 취소 사유', 'POST', `${base}/cancel-out`);
      return;
    case 'fix_place': {
      // 지금 위치는 빼고 고르게 해요(그대로 [확인]하면 사유를 쓴 뒤에야 '이미 그 위치예요'가 나와서).
      const options = placeFixChoices((await api('GET', '/lists')).places || [], u.place_id);
      if (!options.length) {
        toast('고칠 다른 위치가 없어요');
        return;
      }
      const picked = await askPick('어느 위치로 고쳐요?', options);
      if (picked === null) return;
      await reasonThen('위치를 고치는 사유', 'POST', `${base}/place`, { place_id: Number(picked) });
      return;
    }
    case 'defect':
      // 불량/정상은 바로 바꿔요(반대 버튼으로 곧장 되돌릴 수 있어요).
      await runUnitAction('PATCH', base, { defect: !u.defect }, opts.onDone);
      return;
    default:
  }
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
