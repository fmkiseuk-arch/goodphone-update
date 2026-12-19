// 판매 ④ [상담] 단가표 칸(설계 5-5): 계산 칸 아래. 판 · 지역 · 고른 줄 · 부가 체크 · 공통 조건 체크를 칸 안에 두고
// 상담이 바뀌면 다시 그려요. 모바일 견적이 있을 때만 보여요(세컨 · 유선 · 기타 · 단말 고르기 전은 숨김). 처음 받은 판을 지키고, 새 판은 알림 줄만 보여요
// ([새로 보기]를 누르거나 새 상담일 때 바꿔요). 설정(추가 조건 · 공통 조건)은 늘 가장 새것을 써요(서버가 접수 때 지금
// 설정으로 다시 계산해요). DOM은 h로만 만들고, 서버 글은 모두 글자로만 넣어요.
import { h, clear } from './dom.js';
import { loadPrice } from './price-data.js';
import {
  REGIONS, typOf, rowsFor, pickRow, addonInit, condsFor, regionOf, quote, readReq, manText, signMan,
} from './price-calc.js';

export const PB_MSG = Object.freeze({
  LOADING: '단가표를 받는 중이에요…',
  NO_TABLE: '단가표가 아직 없어요',
  DOWN: '단가표를 받지 못했어요',
  NEW: '새 단가표가 있어요',
  NO_NEW: '단가표에 신규 가격이 없어요',
  NO_TYP: '이 유형은 단가표를 쓰지 않아요',
});
const TYP_NAME = Object.freeze({ 이동: '번호이동', 기변: '기기변경', 신규: '신규' });
const own = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
const comma = n => String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** 판 저장 때 글(KST): `12월 18일 저장`. */
export function savedText(at) {
  const d = new Date(Number(at) + 9 * 3_600_000);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 저장`;
}

/** 금액 대신 보일 까닭(계산의 why). */
export function whyText(why, typ) {
  if (why === '없음') return '단가표에 재고없음으로 적혀 있어요';
  if (why === '문의') return '단가표에 문의로 적혀 있어요';
  if (why === '가격 없음') return typ === 'new' ? PB_MSG.NO_NEW : '단가표에 이 가격이 없어요';
  return String(why || '');
}

/** 받을 금액: 만 글 + 음수면 돌려줄 금액 글. */
export function totalText(total) {
  return { value: manText(total), back: total < 0 ? `손님에게 돌려줄 금액 ${comma(total)}원` : '' };
}

/**
 * 상담 입력이 바뀐 뒤 칸 상태 {key, region, row, rowHand, joined, joinHand, conds}. 단말 · 통신사 · 유형(key)이 바뀌면
 * 줄 · 부가 · 조건을 처음 값으로 되돌려요. 지역이 바뀌면 줄 · 부가만. 손으로 고른 줄 · 체크는 요금제 · 상담 부가가 바뀌어도
 * 그대로예요(그 줄이 사라지면 다시 골라요).
 */
export function stateFor(prev, input, region, rows, addons) {
  const key = [input.car, input.typ, input.dev.name, input.dev.cap || ''].join('|');
  const s = prev && prev.key === key
    ? { ...prev, joined: { ...prev.joined }, conds: [...prev.conds] }
    : { key, region, row: null, rowHand: false, joined: {}, joinHand: false, conds: [] };
  if (s.region !== region) {
    s.region = region;
    s.rowHand = false;
    s.joinHand = false;
  }
  if (!s.rowHand || !rows.some(r => r.row === s.row)) {
    const p = pickRow(rows, input.planFee);
    s.row = p ? p.row : null;
    s.rowHand = false;
  }
  if (!s.joinHand) s.joined = addonInit(addons, input.car, input.consultAdds, input.hasIns);
  return s;
}

/** 칸 상태 → 접수에 보낼 고른 값(서버 `PriceReq` 모양). 못 만들면 null. */
export function reqOf(st, tableId, input, addons) {
  if (!st || !input) return null;
  const typ = typOf(input.typ);
  if (!typ || !st.row || !st.region) return null;
  const unjoined = [...new Set((addons || []).filter(a => a.car === input.car && !st.joined[a.name]).map(a => a.name))];
  return readReq({
    table_id: tableId, region: st.region, car: input.car, typ, row: st.row, unjoined, conds: [...st.conds],
    plan_fee: Math.round(Number(input.planFee) || 0),
  });
}

const capRank = c => {
  const m = /^(\d+)(GB|TB)$/.exec(String(c || ''));
  return m ? Number(m[1]) * (m[2] === 'TB' ? 1024 : 1) : 0;
};

/** 상담 단말 → 칸의 dev {name, cap, minCap}. minCap은 같은 무리(fam)에 더 작은 용량 단말이 없을 때(용량이 없으면 참). */
export function devOf(dev, list) {
  const me = capRank(dev.cap);
  const smaller = !!me && (list || []).some(d => d.fam === dev.fam && d.code !== dev.code && capRank(d.cap) && capRank(d.cap) < me);
  return { name: String(dev.name || ''), cap: String(dev.cap || ''), minCap: !smaller };
}

/** 상담 상태 → 칸 입력. 모바일 견적이 있을 때만 다 채우고, 아니면 {mode}만(칸은 숨어요). */
export function boxInput(D, S, Q) {
  const mode = S ? String(S.mode || '') : '';
  if (mode !== 'm' || !Q || !Q.dev || !Q.pl) return { mode };
  const C = D && D.car && D.car[S.car];
  return {
    mode,
    car: Q.carName,
    typ: Q.typ,
    dev: devOf(Q.dev, C && C.list),
    planFee: Math.round(Number(Q.pl[2]) || 0),
    consultAdds: [S.a1, S.a2, S.a3].map(x => String(x || '').trim()).filter(Boolean),
    hasIns: !!String(S.ins || '').trim(),
  };
}

/** 지역마다 마지막에 고른 지역(이 화면 메모리). */
let lastRegion = null;

/**
 * 단가표 칸. update(input)은 상담이 바뀔 때마다, check()는 [상담]이 다시 보일 때, reset()은 새 상담일 때 불러요.
 * input = boxInput(…): {mode, car: 'SK'|'KT'|'LG', typ: '이동'|'기변'|'신규', dev: {name, cap, minCap}, planFee, consultAdds,
 * hasIns}. 모바일이면 견적 전에도 판을 미리 받아 둬요.
 * → {el, update, check, reset, setAgency, req(agency), view(agency)}
 */
export function priceBox() {
  /** 본 판(지키는 판) {tag, table, conf, my_region}. */
  let P = null;
  /** 가장 새로 받은 답(설정 · 새 판 알림). */
  let latest = null;
  /** idle · loading · ready · none · down */
  let phase = 'idle';
  let regionHand = false;
  let region = null;
  let st = null;
  let input = null;
  let agency = '';
  const el = h('section', { class: 'pb', id: 'csPrice', 'aria-label': '단가표' });
  el.hidden = true;

  /** 모바일 상담(판을 받아 둘 때). */
  const want = () => !!input && input.mode === 'm';
  /** 칸이 보일 때: 모바일 견적이 있어요. */
  const mobile = () => want() && !!input.dev;
  /** 겹쳐 묻지 않게(창 돌아옴 · 30초 · 다시 그림이 한꺼번에 올 수 있어요). */
  let checking = null;
  const conf = () => (latest && latest.conf) || (P && P.conf) || null;
  const data = () => (P && P.table && P.table.data) || null;
  const regions = () => REGIONS.filter(r => own(data() && data().regions, r));
  const addons = () => {
    const R = data() && region && own(data().regions, region) ? data().regions[region] : null;
    return (R && R.addons) || [];
  };

  async function fetchFirst() {
    phase = 'loading';
    draw();
    try {
      const r = await loadPrice();
      if (r.none) {
        phase = 'none';
      } else {
        P = r;
        latest = r;
        phase = 'ready';
      }
    } catch {
      phase = 'down';
    }
    draw();
  }

  /** 새 판이 있는지만 봐요(본 판은 그대로). 없던 판이 생겼으면 그 판을 써요. */
  function check() {
    if (phase === 'idle' || phase === 'loading') return Promise.resolve();
    if (phase === 'down') return fetchFirst();
    if (!checking) checking = checkNow().finally(() => { checking = null; });
    return checking;
  }

  async function checkNow() {
    try {
      const r = await loadPrice();
      if (r.none) {
        latest = null;
      } else {
        latest = r;
        if (phase === 'none') {
          P = r;
          phase = 'ready';
          st = null;
        }
      }
    } catch {
      return;
    }
    draw();
  }

  /** 새 판으로 바꿔요([새로 보기] · 새 상담). */
  function renew() {
    if (latest && P && latest.table.table_id !== P.table.table_id) {
      P = latest;
      st = null;
      regionHand = false;
    }
    draw();
  }

  /** 지금 상태로 계산. → {rows, why, req, q} */
  function compute(ag) {
    if (!mobile() || phase !== 'ready') return null;
    const c = conf();
    if (!regionHand) {
      const ro = regionOf(latest ? latest.my_region : P.my_region, lastRegion, regions());
      region = ro.region;
      if (!region) return { why: ro.why };
    }
    if (!typOf(input.typ)) return { why: PB_MSG.NO_TYP };
    const found = rowsFor(data(), region, input.car, input.dev, c && c.matches);
    st = stateFor(st, input, region, found.rows, addons());
    if (!found.rows.length) return { why: found.why, rows: [] };
    const req = reqOf(st, P.table.table_id, input, addons());
    let q = null;
    try {
      q = req ? quote(data(), P.table.at, c, req, ag) : null;
    } catch {
      q = null;
    }
    return { rows: found.rows, req, q };
  }

  const line = (k, v, cls) => h('div', { class: `pb-line${cls ? ` ${cls}` : ''}` }, h('span', { class: 'pb-k' }, k), h('span', { class: 'pb-v' }, v));

  function draw() {
    clear(el);
    el.hidden = !mobile();
    if (!mobile()) return;
    const head = h('div', { class: 'pb-head' }, h('h3', {}, '단가표'));
    el.append(head);
    if (phase === 'idle' || phase === 'loading') {
      el.append(h('p', { class: 'sub pb-why' }, PB_MSG.LOADING));
      return;
    }
    if (phase === 'down') {
      el.append(h('p', { class: 'pb-why' }, PB_MSG.DOWN, ' ',
        h('button', { type: 'button', class: 'ghost', on: { click: () => fetchFirst() } }, '다시 보기')));
      return;
    }
    if (phase === 'none') {
      el.append(h('p', { class: 'pb-why' }, PB_MSG.NO_TABLE));
      return;
    }
    const r = compute(agency);
    el.dataset.table = String(P.table.table_id);
    head.append(h('span', { class: 'sub' }, savedText(P.table.at)));
    if (region) {
      const sel = h('select', { 'aria-label': '단가표 지역', id: 'pb-region' }, regions().map(x => h('option', { value: x }, x)));
      sel.value = region;
      sel.addEventListener('change', () => {
        region = sel.value;
        lastRegion = region;
        regionHand = true;
        draw();
      });
      head.append(sel);
    }
    head.append(h('span', { class: 'pb-what' },
      `${input.car} ${TYP_NAME[input.typ] || input.typ} · ${r && r.q ? r.q.name : input.dev.name}`));
    if (latest && latest.table.table_id !== P.table.table_id) {
      el.append(h('p', { class: 'notice pb-new' }, PB_MSG.NEW, ' ',
        h('button', { type: 'button', class: 'ghost', on: { click: renew } }, '새로 보기')));
    }
    if (!r || r.why || !r.q) {
      el.append(h('p', { class: 'pb-why' }, (r && r.why) || '단가표로 계산하지 못했어요'));
      return;
    }
    const q = r.q;
    el.append(line('단가', q.base === null ? whyText(q.why, q.typ) : manText(q.base), 'pb-base'));
    if (r.rows.length > 1) {
      const sel = h('select', { 'aria-label': '단가표 조건', id: 'pb-row' }, r.rows.map(x =>
        h('option', { value: String(x.row) }, [x.head, x.cond].filter(Boolean).join(' · ') || '조건')));
      sel.value = String(st.row);
      sel.addEventListener('change', () => {
        st = { ...st, row: Number(sel.value), rowHand: true };
        draw();
      });
      el.append(h('div', { class: 'pb-line' }, h('span', { class: 'pb-k' }, '조건'), sel));
    } else if (q.cond) {
      el.append(line('조건', q.cond));
    }
    const mine = addons().filter(a => a.car === input.car);
    if (mine.length) {
      el.append(h('div', { class: 'pb-checks', role: 'group', 'aria-label': '단가표 부가서비스' },
        h('span', { class: 'pb-k' }, '부가서비스'),
        mine.map(a => {
          const box = h('input', { type: 'checkbox', checked: !!st.joined[a.name] });
          box.addEventListener('change', () => {
            st = { ...st, joined: { ...st.joined, [a.name]: box.checked }, joinHand: true };
            draw();
          });
          return h('label', { class: 'pb-check' }, box, `${a.name} (안 들면 ${a.add === null ? '추가금 문의' : signMan(a.add)})`);
        })));
      const sum = q.unjoined.reduce((n, u) => n + (u.add || 0), 0);
      const ask = q.unjoined.filter(u => u.add === null).length;
      el.append(line('안 든 부가', `${sum ? signMan(sum) : '0원'}${ask ? ` · 추가금 문의 ${ask}개` : ''}`, 'pb-unjoined'));
    }
    for (const x of q.extra) el.append(line('추가 조건', `${x.text}${x.memo ? ` · ${x.memo}` : ''}`, 'pb-extra'));
    const shown = condsFor(conf(), input.car, q.typ, agency);
    const names = [...shown.map(c => c.name), ...st.conds.filter(n => !shown.some(c => c.name === n))];
    if (names.length) {
      el.append(h('div', { class: 'pb-checks', role: 'group', 'aria-label': '단가표 공통 조건' },
        h('span', { class: 'pb-k' }, '공통 조건'),
        names.map(n => {
          const c = q.conds.find(x => x.name === n) || shown.find(x => x.name === n) || { name: n, add: null, memo: '' };
          const box = h('input', { type: 'checkbox', checked: st.conds.includes(n) });
          box.addEventListener('change', () => {
            const conds = box.checked ? [...st.conds, n] : st.conds.filter(x => x !== n);
            st = { ...st, conds };
            draw();
          });
          const add = c.add === null ? '설정에 없는 조건' : signMan(c.add);
          return h('label', { class: 'pb-check', title: c.memo || null }, box, `${n} (${add})`);
        })));
    }
    if (q.total === null) {
      el.append(line('손님에게 받을 금액', whyText(q.why, q.typ), 'pb-total'));
    } else {
      const t = totalText(q.total);
      el.append(line('손님에게 받을 금액', t.value, 'pb-total'));
      if (t.back) el.append(h('p', { class: 'pb-back' }, `→ ${t.back}`));
    }
  }

  return {
    el,
    update(next) {
      input = next;
      if (want() && phase === 'idle') fetchFirst();
      else draw();
    },
    check,
    /** 새 상담: 고른 것을 비우고 새 판이 있으면 그 판으로. */
    reset() {
      st = null;
      agency = '';
      renew();
    },
    setAgency(a) {
      agency = String(a || '');
      draw();
    },
    req(ag) {
      const r = compute(String(ag ?? agency));
      return r && r.q ? r.req : null;
    },
    view(ag) {
      const r = compute(String(ag ?? agency));
      return r && r.q ? r.q : null;
    },
  };
}
