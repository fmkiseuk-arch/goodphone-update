// 판매 ④ 단가표 받아 두기(설계 5-5): 지금 판 + 설정을 이 화면 메모리에 두고, 다시 물을 때는 표지(`?have=`)만 보내요.
// 같은 판이면 서버는 `{tag, same, my_region}`만 줘요. 판이 없으면(404 `price_no_table`) `{none: true}`.
import { api } from './api.js';

/** 받아 둔 것 {tag, table, conf, my_region}(이 화면 메모리에만). */
let P = null;

/** 받아 둔 것을 잊어요(다음 loadPrice가 통째로 받아요). 단가표를 올리거나 설정을 저장한 뒤에 불러요. */
export function forgetPrice() {
  P = null;
}

/** 지금 판 + 설정 + 내 매장 지역. force면 받아 둔 것을 쓰지 않아요. 못 받으면 던져요. */
export async function loadPrice({ force = false } = {}) {
  // 받는 중에 forgetPrice가 돌아도 '같아요' 답은 보낸 때의 것으로 받아요.
  const had = force ? null : P;
  let r;
  try {
    r = await api('GET', '/price' + (had ? '?have=' + encodeURIComponent(had.tag) : ''));
    // 보낼 때 받아 둔 것이 없었는데 '같아요'면(드문 겹침) 통째로 한 번 더 받아요.
    if (r && r.same && !(had && r.tag === had.tag)) r = await api('GET', '/price');
  } catch (e) {
    if (e && e.code === 'price_no_table') {
      P = null;
      return { none: true };
    }
    throw e;
  }
  if (r && r.same && had && r.tag === had.tag) {
    P = { ...had, my_region: r.my_region ?? null };
    return P;
  }
  if (!whole(r, r && r.table && r.table.data)) throw BAD;
  P = { tag: r.tag, table: r.table, conf: r.conf, my_region: r.my_region ?? null };
  return P;
}

/** 이상한 답(받지 않아요). 단가표 칸은 '단가표를 받지 못했어요'로 보여요. */
const BAD = { code: 'price_bad_answer', message: '단가표 답이 이상해요' };

/** 통째 답이 단가표 칸이 쓸 모양인지(표지 · 판 내용 · 저장 때 · 설정). 아니면 'NaN월 NaN일 저장'이 돼요. */
function whole(r, data) {
  const t = r && r.table;
  const obj = (v) => !!v && typeof v === 'object';
  return obj(r) && typeof r.tag === 'string' && r.tag !== '' && obj(t) && Number.isFinite(t.at) && obj(data) && obj(r.conf);
}
