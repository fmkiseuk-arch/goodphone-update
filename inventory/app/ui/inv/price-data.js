// 판매 ④ 앱 단가표 받기(계획 C Task 3, PC price-data.js와 같은 규칙): 지금 판 + 설정을 이 화면 메모리에 두고, 다시 물을
// 때는 표지(`have`)만 보내요. 같은 판이면 서버는 `{tag, same, my_region}`만 줘요. 판이 없으면(404 `price_no_table`)
// `{none: true}`. 폰 저장소에는 두지 않아요. 앱 답의 판 내용 칸은 `table.book`이라(앱 답에는 data 칸을 두지 않아요)
// 같은 바이트 단가표 칸(price-box.js)이 읽는 `table.data`로 옮겨 둬요.
import { call } from './api.js';

/** 받아 둔 것 {tag, table, conf, my_region}(이 화면 메모리에만). */
let P = null;

/** 받아 둔 것을 잊어요(다음 loadPrice가 통째로 받아요). */
export function forgetPrice() {
  P = null;
}

const get = (have) => call('inv_price', { have: have || null });

/** 지금 판 + 설정 + 내 매장 지역. force면 받아 둔 것을 쓰지 않아요. 못 받으면 던져요. */
export async function loadPrice({ force = false } = {}) {
  // 받는 중에 forgetPrice가 돌아도 '같아요' 답은 보낸 때의 것으로 받아요.
  const had = force ? null : P;
  let r;
  try {
    r = await get(had ? had.tag : null);
    // 보낼 때 받아 둔 것이 없었는데 '같아요'면(드문 겹침) 통째로 한 번 더 받아요.
    if (r && r.same && !(had && r.tag === had.tag)) r = await get(null);
  } catch (e) {
    if (e && e.code === 'price_no_table') {
      P = null;
      return { none: true };
    }
    throw e;
  }
  if (r && r.same) {
    P = { ...had, my_region: r.my_region ?? null };
    return P;
  }
  const t = (r && r.table) || {};
  P = {
    tag: String((r && r.tag) || ''),
    table: { table_id: t.table_id, at: t.at, data: t.book },
    conf: r && r.conf,
    my_region: (r && r.my_region) ?? null,
  };
  return P;
}
