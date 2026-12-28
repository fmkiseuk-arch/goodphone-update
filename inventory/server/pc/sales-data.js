// 판매 자료(약속 1-1)·관리 값(1-2)을 서버에서 받아 탭이 열려 있는 동안 기억해요(판매 ① 계획 3C).
// 계산 파일의 `prepare`로 한 번 맞춰 둔 `D`를 상담 화면이 써요. 상세(1-3)·그림 마디(1-5)도 여기서 기억해요.
import { api } from './api.js';
import { prepare } from './sales-calc.js';
import { needCheck } from './sales-text.js';

/** 지금 자료. `D`는 `prepare` 결과, `snap`은 받은 자료 묶음(1-1, [자료] 관리 값 고치기가 읽어요), `id`·`rev`는 받은 자료 판·관리 값 판,
 *  `lastError`는 마지막 실패. */
export const sales = { D: null, snap: null, id: null, rev: null, checkedAt: 0, lastError: null };

let snap = null;
let values = null;
let loading = null;
const subs = new Set();

/** 자료가 바뀌면 부를 함수를 등록해요. 되돌린 함수를 부르면 풀려요. */
export function onChange(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}

function haveQuery(v) {
  return v === null ? '' : '?have=' + encodeURIComponent(String(v));
}

async function fetchBoth() {
  try {
    const [d, a] = await Promise.all([
      api('GET', '/sales/data' + haveQuery(sales.id)),
      api('GET', '/sales/admin' + haveQuery(sales.rev)),
    ]);
    const nextSnap = d.same ? snap : d.snap;
    const nextValues = a.same ? values : a.values;
    const changed = !d.same || !a.same || sales.D === null;
    let D = sales.D;
    if (changed) D = prepare(nextSnap, nextValues);
    snap = nextSnap;
    values = nextValues;
    sales.snap = nextSnap;
    sales.id = d.id;
    sales.rev = a.rev;
    sales.D = D;
    sales.checkedAt = Date.now();
    sales.lastError = null;
    if (changed) {
      for (const fn of [...subs]) {
        try {
          fn(D);
        } catch {
          // 화면 하나가 못 그려도 다른 화면은 알려요.
        }
      }
    }
    return { changed };
  } catch (e) {
    // 실패는 확인으로 세지 않아요: 창으로 돌아오면 바로 다시 불러요. `D`는 그대로예요.
    sales.lastError = e;
    return { changed: false };
  }
}

/**
 * 자료·관리 값을 같이 확인해요. 앞 확인에서 60초 안이고 `force`가 아니면 부르지 않아요. 처음 받기 전에는
 * `have`를 빼요. 둘 다 그대로면 `changed:false`, 하나라도 새것이면 기억한 것과 합쳐 `prepare`해요. 부르지 않았으면 `skipped:true`.
 */
export function load({ force = false } = {}) {
  if (loading) return loading;
  if (!force && !needCheck(sales.checkedAt, Date.now())) return Promise.resolve({ changed: false, skipped: true });
  loading = fetchBoth().finally(() => {
    loading = null;
  });
  return loading;
}

const details = new Map();
const detailWait = new Map();

/**
 * 상세(약속 1-3): `kind`는 `plan`·`device`·`wired`, `params`는 묻는 값. 답은 객체 또는 `null`(제로노트에 없음)이고
 * 탭이 열려 있는 동안 기억해요. 못 받으면(503 `sales_detail_down`·닿지 않음) `'down'`이고 기억하지 않아요.
 * 같은 것을 동시에 부르면 한 번만 불러요.
 */
export function detail(kind, params = {}) {
  const qs = new URLSearchParams({ kind, ...params }).toString();
  if (details.has(qs)) return Promise.resolve(details.get(qs));
  if (detailWait.has(qs)) return detailWait.get(qs);
  const p = api('GET', '/sales/detail?' + qs)
    .then(
      r => {
        const v = r && r.detail !== undefined ? r.detail : null;
        details.set(qs, v);
        return v;
      },
      () => 'down',
    )
    .finally(() => detailWait.delete(qs));
  detailWait.set(qs, p);
  return p;
}

const IMG_MAX = 300;
const imgs = new Map();

/**
 * 그림 마디(약속 1-5). 그림 답이 `no-store`라 `(img, slot)`마다 `<img>` 하나를 만들어 두고 다시 그릴 때 그
 * 마디를 옮겨 붙여요(다시 받지 않게). 300개가 넘으면 처음 넣은 것부터 버려요. 못 불러오면 숨겨요.
 */
export function imgNode(img, slot) {
  const key = `${img}|${slot}`;
  const had = imgs.get(key);
  if (had) return had;
  const node = new Image();
  node.alt = '';
  node.addEventListener('error', () => {
    node.hidden = true;
    node.dataset.down = '1';
  });
  if (/^[0-9a-f]{64}$/.test(String(img))) node.src = '/pc/sales/img/' + img;
  else node.hidden = true;
  imgs.set(key, node);
  if (imgs.size > IMG_MAX) imgs.delete(imgs.keys().next().value);
  return node;
}

/** 못 불러온 그림 마디를 잊어요(다음에 그릴 때 다시 받아요). 잊은 것이 있으면 `true`. */
export function forgetDownImgs() {
  let any = false;
  for (const [k, node] of imgs) {
    if (node.dataset.down) {
      imgs.delete(k);
      any = true;
    }
  }
  return any;
}
