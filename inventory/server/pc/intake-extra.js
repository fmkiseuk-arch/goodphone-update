// 입고 화면 규칙(화면 U3, 설계 5-4): 작업 줄 요약, 입고가 안내, 모델별 입고가 무리, [표 복사] 글, 통신사 한꺼번에의
// 처음 값, [다음 묶음], 폰클 넣음 글, 최근 확인의 날짜 단추, 원가 대기 합치기, 사유 단추.
// 화면·저장소·지금 시각을 쓰지 않아요(지금 시각은 화면 파일이 넘겨요). 받은 값은 고치지 않아요.
import { fmtWon, fmtKst, modelText, carrierText, appModelText, pasteAskText } from './logic.js';
import { EACH_NO, LESS_WON, looksText, taxDoubts, taxOut } from './cost-paste.js';
import { LINE_MAX, moneyOf, numbersIn, oneNumber, tidy } from './paste-read.js';

/** 사유 단추 글(누르면 사유 칸을 채우기만 해요). '확인'이라는 글은 쓰지 않아요. */
export const REASONS = Object.freeze({
  remove: Object.freeze(['중복으로 찍음', '다른 묶음 폰', '불량으로 돌려보냄', '수량 착오']),
  reject: Object.freeze(['명세서와 다름', '다른 매장 폰', '중복 등록', '잘못 등록']),
  place: Object.freeze(['다른 매장으로 감', '매장을 잘못 고름']),
});

/** 확인 전이거나 재고인 폰(요약의 입고가 수가 세는 폰). */
const live = u => u.state === 'pending' || u.state === 'stock';

/** [번호 복사]·[표 복사]·모델별 입고가에 들어가는 폰: 반려만 빼고 모두(판매·이동중·고객분출도 들어온 폰이에요, 대량입고 파일과 같아요). */
const arrived = u => u.state !== 'rejected';

/** 폰 줄의 입고가·통신사·비고 칸을 고칠 수 있는지: 반려만 빼고 어느 상태든(서버 `PATCH /units`와 같아요). */
export function unitEditable(u) {
  return u.state !== 'rejected';
}

/**
 * [이름 붙이기]·[이름 바꾸기]와 '통신사 한꺼번에'가 닿는 폰: 확인 전·재고, 그리고 확인 전에 팔린 폰
 * (그 폰도 [확인]이 모델·통신사를 봐요. 서버 이름 붙이기·통신사 넣기와 같아요).
 */
export function unitNameable(u) {
  return live(u) || (u.state === 'out' && u.confirmed === false);
}

const SOURCE_TEXT = { table: '서버 표', supplier: '거래처의 평소 이름', app_guess: '앱 추측', new: '새 모델' };
const VIA_TEXT = { paste: '붙여넣음', photo: '사진', scan: '찍음' };

/** 손입력 칸의 글: 손으로 친 번호(길이 안 적힌 옛 것도)와 고친 번호만 '손입력'이고, 나머지는 들어온 길이에요. */
export function readText(u) {
  if (u.read === 'corrected' || (u.read === 'manual' && !Object.hasOwn(VIA_TEXT, u.via))) return '손입력';
  return Object.hasOwn(VIA_TEXT, u.via) ? VIA_TEXT[u.via] : '';
}

/** 붙인 글이 그 모델의 이름과 색을 그대로 말하는지(띄어쓰기 · 이음표 · 대소문자 · 용량 단위는 안 봐요). */
function sameWords(said, m) {
  const bare = s => String(s ?? '').toUpperCase().replace(/[\s\-_·.,()[\]/]/g, '').replace(/(\d)(?:GB?|기가)/g, '$1');
  const names = [m.model_name, m.model_name.split(' (')[0], m.pet_name && `${m.pet_name}${m.capacity ?? ''}`];
  return names.some(name => name && bare(said) === bare(name) + bare(m.colour));
}

/** 앱이 읽은 이름 한 줄('갤럭시 A17 그레이 128GB'), 없으면 ''. */
function readName(u) {
  const am = u.app_model || {};
  return [am.model, am.colour, am.capacity].filter(Boolean).join(' ');
}

/**
 * 모델 칸의 작은 글들 `[{text, kind}]`. 모델이 없으면 무슨 글로 온 폰인지, 있으면 견줄 붙인 글이에요(그 모델과 같은 말이면 견줄 것이 없어서
 * 빼요). kind는 붙인 글이면 'said', 글과 다른 모델이 붙었으면(differs, 묶음의 `text_differs`) 눈에 띄게 'differs', 나머지는 ''예요.
 * 바코드와 다른 모델이 붙었으면(byKey, 묶음의 `key_differs`) 맨 앞에 'key'로 말해요.
 */
export function modelNotes(u, differs = false, byKey = false) {
  if (u.model && byKey) return [{ text: '바코드와 다른 모델이에요', kind: 'key' }, ...modelNotes(u, differs)];
  const said = (u.name_text || '').trim();
  const from = SOURCE_TEXT[u.model_source] || u.model_source;
  if (!u.model) return [said ? { text: `붙인 글: ${said}`, kind: 'said' } : { text: [from, readName(u)].filter(Boolean).join(' · '), kind: '' }];
  if (said && differs) return [{ text: `글과 다른 모델이에요 · 붙인 글: ${said}`, kind: 'differs' }];
  // 거래처가 늘 넣던 이름으로 저절로 정한 것은 한 번 볼 만해요. [입고하기]로 온 다른 폰은 사람이 고른 모델인지 서버가 찾은 모델인지 여기서는 몰라요
  const usual = u.model_source === 'supplier' ? [{ text: from, kind: '' }] : [];
  if (said) return sameWords(said, u.model) ? usual : [...usual, { text: `붙인 글: ${said}`, kind: 'said' }];
  return u.via ? usual : [{ text: from, kind: '' }];
}

/** 이름을 붙이는 창의 글: '붙인 글: …', 앱의 이름이면 '앱이 읽은 이름: …'(또는 '앱이 보여 준 이름: …'), 둘 다 없으면 ''. */
export function namingText(u) {
  const said = (u.name_text || '').trim();
  return said ? `붙인 글: ${said}` : appModelText(u.app_model);
}

/** 단추에 보일 글의 길이. 넘으면 줄여요. */
const SAID_MAX = 40;

/** 이름을 붙일 다음 창을 여는 단추의 글: '다음 이름 붙이기 (갤럭시 가상폰 블랙 2대)'. u는 그 글의 폰 하나, n은 모두 몇 대인지예요. */
export function nameNextText(u, n) {
  const said = [...((u.name_text || '').trim() || readName(u) || u.number)];
  return `다음 이름 붙이기 (${said.length > SAID_MAX ? `${said.slice(0, SAID_MAX - 1).join('')}…` : said.join('')} ${n}대)`;
}

/** 폰클 코드로 적은 이름(`SM-S942N_256G` · `S942N` · `UIP17PR-256` · `UIPAIR-256`). 말로 부르는 이름(`S26` · `FLIP7`)은 아니에요. */
const CODE = /^(?:(?:SM-?)?[A-Z]\d{3}[A-Z]*|(?!FL)[A-Z]{0,2}IP\d+[A-Z]*|[A-Z][A-Z0-9]*(?=[-_](?:64|\d{3,4}|\dT)))(?:[-_]?(?:\d{2,4}|\dT)(?:GB?|B)?)?(?:-[A-Z]+)?$/i;

/**
 * 코드를 모델 표의 모양으로: `s942n`과 256G → `SM-S942N_256G`, `uip17pm`과 1T → `UIP17PM-1T`. 국내 갤럭시 코드는 N으로 끝나서, 빼고 적은
 * `A175`에는 붙여요: 그대로 만들면 같은 폰의 모델이 둘이 돼요. 용량을 모르면 용량 없이예요.
 */
function codeName(word, size) {
  const code = word.toUpperCase();
  const cap = size.replace(/B$/, '');
  const [, base, end, had] = /^(?:SM-?)?([A-Z]\d{3})([A-Z]{0,2})([-_]?\d+[GTB]*)?$/.exec(code) || [];
  if (base && (cap || !had)) return `SM-${base}${end || 'N'}${cap ? `_${cap}` : ''}`;
  const apple = /^([A-Z]{0,2}IP\d+[A-Z]*)(?:[-_]\d+[GTB]*)?$/.exec(code);
  return apple && cap ? `${apple[1]}-${cap.replace(/G$/, '')}` : code;
}

/**
 * [이름 붙이기]의 '새로 만들기' 칸에 미리 넣을 글. hints는 서버가 찾은 것(`GET /units/{id}/model`)이고 아직 없으면 null이에요. 폰클
 * 코드는 모델명이고, 말로 적은 이름은 펫네임이라 모델명을 비워 둬요. 표에 있는 이름의 새 색이면 말로 적었어도 그 모델명이에요.
 */
export function newModelOf(u, hints) {
  const am = u.app_model || {};
  const { suggest, candidates, pet_name: pet } = hints || {};
  // 붙인 글의 용량은 [입고하기]처럼 256G로, 앱이 읽은 것은 읽은 그대로
  const size = u.name_text ? (am.capacity || '').replace(/([GT])B$/, '$1') : am.capacity || '';
  const code = (am.model || '').split(' ').find(w => CODE.test(w));
  const names = [suggest && suggest.model_name, code && codeName(code, size)].filter(Boolean);
  const bare = name => name.split(' (')[0];
  const known = [u.model, ...(candidates || [])].find(m => m && names.some(name => [m.model_name, bare(m.model_name)].includes(name)));
  const name = known ? known.model_name : names.find(x => CODE.test(bare(x))) || '';
  // 붙인 글의 나머지는 사람 이름 · 매장 · 5G일 수 있어서, 서버가 폰 이름이라고 한 것만 넣어요
  const spoken = suggest ? suggest.model_name.replace(/\s+\d+[GT]B?$/i, '') : u.name_text ? '' : am.model || '';
  return {
    name,
    pet: known ? known.pet_name || '' : pet || (name ? '' : spoken),
    cap: size,
    colour: (suggest && suggest.colour) || am.colour || '',
  };
}

/**
 * 확인 대기 묶음에 손댈 것이 하나도 없는지(목록의 '바로 확인하면 돼요'): [확인]을 막는 것도, 살펴볼 표시도, [확인]이 채우지 못할
 * 입고가도 없어요.
 */
export function nothingLeft(row) {
  const m = row.marks || {};
  const hand = ['new_model', 'text_differs', 'key_differs', 'manual', 'carrier_unknown', 'carrier_odd', 'carrier_guess', 'cost_left', 'sold_unconfirmed', 'out_before'];
  return !row.mine && Boolean(row.supplier) && !(row.flags || []).length && row.unit_count === row.declared_count
    && hand.every(key => !m[key]) && (m.photos_have || 0) >= (m.photos_want || 0);
}

/**
 * 입고가 빈 칸의 안내: 확인 전(확인 전에 팔린 폰도, [확인]이 그 폰에도 넣어요) + 거래처 '출고가' + 출고가를 알면
 * '확인하면 319,000원', 재고면 '원가 대기', 아니면 ''.
 */
export function costHint(u, rule) {
  if (u.cost !== null && u.cost !== undefined) return '';
  const price = u.model ? u.model.release_price : null;
  const toConfirm = u.state === 'pending' || (u.state === 'out' && u.confirmed === false);
  if (toConfirm && rule === 'release_price' && price !== null && price !== undefined) {
    return `확인하면 ${fmtWon(price)}`;
  }
  if (u.state === 'stock') return '원가 대기';
  return '';
}

/** 차례를 지키며 세요: [{label, n}]. */
function countBy(items, labelOf) {
  const out = [];
  const at = new Map();
  for (const it of items) {
    const label = labelOf(it);
    if (!at.has(label)) {
      at.set(label, out.length);
      out.push({ label, n: 0 });
    }
    out[at.get(label)].n += 1;
  }
  return out;
}

/**
 * 작업 줄 요약: 모델(처음 나온 차례, 이름 없는 폰은 끝에 '이름 없음'), 통신사, 빈 입고가(손으로 넣어야 하는 칸),
 * 확인하면 출고가가 들어갈 칸, 넣은 입고가 합계. 모델·통신사는 [확인]이 보는 폰(확인 전에 팔린 폰도, 점검
 * MFLOWSTOCK-2)을 세서 막힘 글과 맞고, 입고가 수는 확인 전·재고 폰만 세요.
 */
export function batchSummary(units, rule) {
  const alive = (units || []).filter(live);
  const toName = (units || []).filter(unitNameable);
  const named = toName.filter(u => u.model);
  const models = countBy(named, u => u.model.model_id).map(m => ({
    label: modelText(named.find(u => u.model.model_id === m.label).model), n: m.n,
  }));
  const unnamed = toName.length - named.length;
  if (unnamed) models.push({ label: '이름 없음', n: unnamed });
  const carriers = countBy(toName, u => carrierText(u.carrier));
  let empty = 0;
  let auto = 0;
  let sum = 0;
  for (const u of alive) {
    if (u.cost === null || u.cost === undefined) {
      if (costHint(u, rule).startsWith('확인하면')) auto += 1;
      else empty += 1;
    } else {
      sum += u.cost;
    }
  }
  return { models, carriers, empty, auto, sum };
}

/** 요약 글 셋: 모델 · 통신사 · 입고가. */
export function summaryText(s) {
  const list = items => items.map(x => `${x.label} ${x.n}대`).join(' · ');
  const cost = [`빈 입고가 ${s.empty}`];
  if (s.auto > 0) cost.push(`확인하면 출고가 ${s.auto}`);
  cost.push(`합계 ${fmtWon(s.sum)}`);
  return { models: list(s.models), carriers: list(s.carriers), cost: cost.join(' · ') };
}

/**
 * 모델별 입고가 무리: 모델 있는 반려 아닌 폰(판매·이동중·고객분출도)을 모델마다(처음 나온 차례). `empty`는 빈 칸 폰
 * 번호예요. 서버 [원가 대기]·목록 표시와 같은 폰이라 [넣기]가 팔린 폰의 빈 칸도 채워요(점검 MFLOWSTOCK-1).
 */
export function modelGroups(units) {
  const out = [];
  const at = new Map();
  for (const u of (units || []).filter(x => arrived(x) && x.model)) {
    const id = u.model.model_id;
    if (!at.has(id)) {
      at.set(id, out.length);
      out.push({ model: u.model, units: [], empty: [] });
    }
    const g = out[at.get(id)];
    g.units.push(u);
    if (u.cost === null || u.cost === undefined) g.empty.push(u.unit_id);
  }
  return out;
}

/** 모델별 [번호 복사]에 들어가는 폰: 묶음에서 그 모델이 붙은 반려 아닌 폰 모두(무리의 `units`와 같아요). */
export function modelUnits(units, model) {
  return (units || []).filter(u => arrived(u) && u.model && u.model.model_id === model.model_id);
}

/** 그 모델의 지난 입고가 `{cost, at}`(모델명으로 찾아요), 없으면 null. */
export function lastCostOf(lastCosts, model) {
  if (!model || !Array.isArray(lastCosts)) return null;
  const hit = lastCosts.find(x => x.model_name_id === model.model_name_id);
  return hit ? { cost: hit.cost, at: hit.at } : null;
}

/** 지난 입고가 글: '지난번 290,000원 (12월 3일)'(한국 날짜), 없으면 ''. */
export function lastText(last) {
  if (!last) return '';
  const d = new Date(last.at + 9 * 3600 * 1000);
  return `지난번 ${fmtWon(last.cost)} (${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일)`;
}

/** [표 복사] 글: 반려 아닌 폰 줄마다 '번호⇥모델명⇥색상⇥통신사⇥입고가⇥결제'(없는 칸은 빈칸), 머리 줄 없이. */
export function copyTable(units) {
  const cell = v => (v === null || v === undefined ? '' : String(v));
  return (units || []).filter(arrived).map(u => [
    u.number, cell(u.model && u.model.model_name), cell(u.model && u.model.colour), carrierText(u.carrier),
    cell(u.cost), cell(u.payment),
  ].join('\t')).join('\n');
}

/**
 * 통신사 한꺼번에의 처음 값: 거래처 기본 통신사가 목록에 있으면 그것, 없으면 '모름만'이 채울 폰들의 평소 통신사(줄의 노란 글이 말하는 것이고,
 * 모두 같을 때만), 그것도 아니면 목록 첫 값(빈 목록이면 '').
 */
export function bulkCarrier(supplier, carriers, units = []) {
  const list = carriers || [];
  const own = supplier ? supplier.default_carrier : null;
  if (own && list.includes(own)) return own;
  const usual = new Set(units.filter(u => u.carrier === 'unknown' && unitNameable(u)).map(u => u.carrier_usual));
  const [same] = usual;
  if (usual.size === 1 && list.includes(same)) return same;
  return list.length ? list[0] : '';
}

/**
 * [다음 묶음]: 대기 목록(오래된 것부터)에서 내 묶음도 지금 묶음도 아닌 묶음 번호, 없으면 null.
 * currentAt(지금 묶음을 등록한 때)을 주면 그때나 그 뒤에 등록된 첫 묶음부터 찾고, 없으면 처음으로 돌아가요
 * (막혀서 남은 옛 묶음으로만 계속 가지 않게, 점검).
 */
export function nextPending(rows, currentId, currentAt) {
  const open = (rows || []).filter(r => !r.mine && r.batch_id !== currentId);
  const after = currentAt === null || currentAt === undefined ? null : open.find(r => r.registered_at >= currentAt);
  const hit = after || open[0];
  return hit ? hit.batch_id : null;
}

/** 이름을 바꾼 뒤: 저절로 들어간 입고가가 지금 모델 출고가와 다르면 알릴 글, 아니면 ''. */
export function staleAutoCost(u) {
  if (!u || !u.cost_auto || u.cost === null || u.cost === undefined) return '';
  const price = u.model ? u.model.release_price : null;
  if (price === u.cost) return '';
  return `입고가 ${fmtWon(u.cost)}은 바꾸기 전 모델 출고가로 저절로 들어간 값이에요. 맞는지 봐 주세요`;
}

/** 폰클 넣음 글: '폰클 넣음 · 누가 · MM-DD HH:mm', 표시가 없으면 ''. */
export function pkText(v) {
  if (!v || v.pk_done_at === null || v.pk_done_at === undefined) return '';
  return `폰클 넣음 · ${v.pk_done_by ?? ''} · ${fmtKst(v.pk_done_at)}`;
}

/**
 * '폰클 넣음'을 찍은 뒤에 다시 확인한 묶음이면 알림 글, 아니면 ''. 되돌리기([빼기 취소] · [확인 취소]) 뒤 다시 [확인]해도
 * 예전 표시는 그대로라, 이번 폰을 폰클에 따로 넣으라고 알려요(최종 점검 SRVOFFICE-2). 시험 묶음은 폰클에 넣지 않아서 ''예요.
 */
export function pkAgainText(v) {
  if ((v.flags || []).includes('test')) return '';
  if (v.state !== 'confirmed' || !v.pk_done_at || !v.confirmed || !(v.confirmed.at > v.pk_done_at)) return '';
  return '폰클에 넣은 뒤에 다시 확인한 묶음이에요. 이번에 확인한 폰만 폰클에 따로 넣거나 고쳐 주세요(대량입고 파일에는 이 묶음의 폰이 다 들어 있어요). '
    + '다 했으면 [표시 지우기] 뒤 [폰클에 넣었어요]를 다시 눌러 주세요';
}

/** [최근 확인] 목록의 폰클 칸: 시험 묶음은 폰클에 넣지 않으니 '시험'(점검 MFLOWSTOCK-7), 아니면 '넣음' · '안 넣음'. */
export function pkCellText(b) {
  if ((b.flags || []).includes('test')) return '시험';
  return b.pk_done_at === null || b.pk_done_at === undefined ? '안 넣음' : '넣음';
}

/**
 * 대량입고 파일과 [모두 폰클에 넣었어요]에 넣을 묶음 → {ids, note}. 시험 묶음(표시 'test')은 빼요:
 * 줄은 '시험' 표시와 함께 목록에 남고, 폰클에 올릴 파일과 넣음 표시에는 들어가지 않아요. note는 뺀 수 알림('' = 없음).
 */
export function pkListPick(rows) {
  const ids = [];
  let test = 0;
  for (const b of rows || []) {
    if ((b.flags || []).includes('test')) test += 1;
    else ids.push(b.batch_id);
  }
  return { ids, note: test ? `시험 묶음 ${test}개는 파일과 폰클 넣음 표시에서 빼요` : '' };
}

const DAY_MS = 86_400_000;
const KST_MS = 9 * 3600 * 1000;
const pad2 = n => String(n).padStart(2, '0');

/** 1970-01-01(한국 날짜)부터 센 날 수. */
const kstDay = ms => Math.floor((ms + KST_MS) / DAY_MS);

/** 날 수 → 'YYYY-MM-DD'. */
function dayText(day) {
  const d = new Date(day * DAY_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** 최근 확인의 날짜 단추 → {from, to}(한국 날짜): today · yesterday · week(이번 주 월요일부터 오늘), 그 밖(recent)은 null. */
export function rangeDates(range, nowMs) {
  const today = kstDay(nowMs);
  switch (range) {
    case 'today': return { from: dayText(today), to: dayText(today) };
    case 'yesterday': return { from: dayText(today - 1), to: dayText(today - 1) };
    case 'week': {
      const monday = today - ((today + 3) % 7); // 1970-01-01은 목요일이라 +3이면 월요일이 0이에요.
      return { from: dayText(monday), to: dayText(today) };
    }
    default: return null;
  }
}

/** 날짜 칸에서 고를 수 있는 가장 앞 날(오늘 − 92일, 서버 RECENT_MAX_DAYS와 같아요). */
export function minDate(nowMs) {
  return dayText(kstDay(nowMs) - 92);
}

/** 못 찾은 번호가 7자리보다 짧은 숫자뿐이면 true: 엑셀을 거치며 앞의 0이 빠진 갤럭시 번호일 수 있어요(최종 점검 PCSTOCK-7). */
export function lostZero(number) {
  return /^\d{1,6}$/.test(String(number));
}

/** 입고가 [넣기] 답({updated, skipped})에서, 그 사이 동료가 모델을 고쳐 넣지 않은 폰 수(최종 점검 RACE-2). */
export function costChanged(answer) {
  return (answer.skipped || []).filter(s => s.why === 'changed').length;
}

/** 입고가 [넣기] 뒤의 글. next는 모델이 바뀐 폰이 있을 때 이어서 할 일이에요(화면마다 달라요). */
export function costDoneText(answer, next) {
  const changed = costChanged(answer);
  const skipped = (answer.skipped || []).length - changed;
  return `${answer.updated}대에 넣었어요${skipped ? ` · 건너뜀 ${skipped}대` : ''}`
    + (changed ? ` · 모델이 바뀐 ${changed}대는 넣지 않았어요. ${next}` : '');
}

/** 원가 대기 무리를 거래처·입고일·모델로 합쳐요(처음 나온 차례). 열쇠는 'supplier_id|in_date|model_id', 없는 값은 '-'. */
export function mergeCostGroups(groups) {
  const out = [];
  const at = new Map();
  for (const g of groups || []) {
    const key = [g.supplier ? g.supplier.supplier_id : '-', g.in_date, g.model ? g.model.model_id : '-'].join('|');
    if (!at.has(key)) {
      at.set(key, out.length);
      out.push({ key, supplier: g.supplier || null, in_date: g.in_date, model: g.model || null, units: [], batch_ids: [] });
    }
    const m = out[at.get(key)];
    m.units.push(...g.units);
    if (!m.batch_ids.includes(g.batch_id)) m.batch_ids.push(g.batch_id);
  }
  return out;
}

// ───────── 입고가 칸에 시트 붙이기 (붙여넣기 입고 PS3) ─────────
// 돈이라서 하나라도 알 수 없으면 아무것도 넣지 않아요. 까닭과 그 줄을 보여 주고 사람이 다시 복사해요.

/** 시트의 입고가 칸 머리글([입고하기]가 입고가로 읽는 이름과 같아요). */
const COST_HEAD = /^(?:(?:입고|매입)(?:가격?|단가|금액|원가)|원가|단가)$/;
/** 무슨 돈인지 말하지 않는 머리글. 금액이 든 칸이 그것 하나뿐일 때만 입고가예요. */
const ANY_HEAD = /^(?:(?:구매|공급)(?:가격?|단가|금액|원가)|가격|금액)$/;
/** 입고가가 아닌 줄 아는 돈. 입고가 칸 옆에 있어도 헷갈리지 않아요. */
const OTHER_HEAD = /출고|판매|소비자|할부|지원금|보조금|부가세|VAT|세액|요금/i;
const MONEY_HEAD = /^[가-힣]*(?:가|금|액|가격)$/;
const SUM_ROW = /^(?:합계|소계|총계|총합계?|총액|계|총\d{1,4}(?:대|개))$/;
/** 251220처럼 적은 날짜. */
const SHORT_DATE = /^2[4-9](?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;
const GROUPED = /^[₩\\]?\s?\d{1,3}(?:,\d{3})+(?![\d,])/;
const bareName = cell => cell.replace(/\([^)]*\)|\s/g, '');
/** 머리글의 이름. 괄호는 단위와 '부가세 포함'만 떼요: `금액(출고가)`의 괄호는 무슨 돈인지 말해요. */
const headName = cell => cell.replace(/\s/g, '').replace(/\((?:(?:단위:?)?(?:원|₩|KRW)|(?:VAT|부가세)포함가?|[,·/])+\)/gi, '');
const isCost = cell => COST_HEAD.test(headName(cell)) || ANY_HEAD.test(headName(cell));

/** 만원 · 천원 단위라고 적은 입고가 머리글이면 그 단위. */
const unitOf = cell => { const m = /\((?:단위\s*:?\s*)?([만천]원?)\)/.exec(cell); return m && isCost(cell.replace(m[0], '')) ? `${m[1][0]}원` : ''; };

const ASIDE = '괄호 속 말 때문에 입고가인지 알 수 없어요. 입고가가 맞으면 머리글을 빼고 붙여 주세요';

/** 입고가로 볼 수 없는 금액 머리글이면 그 까닭, 금액의 머리글이 아니면 ''. */
function notCost(cell) {
  const aside = headName(cell) !== bareName(cell) && isCost(bareName(cell)) && !/출고|판매|소비자|할부|지원금/.test(cell);
  if (aside) return ASIDE;
  return MONEY_HEAD.test(bareName(cell)) ? '입고가 칸이 아니에요' : '';
}

/** 한 칸의 입고가 → `{won}`, 아니면 `{why}`. moneyOf보다 엄해요: 폰 번호 · 날짜 · 차례 숫자 · 만 단위로 적은 90이 입고가가 되면 안 돼요. */
function costOf(cell) {
  if (!cell) return { why: '입고가가 비어 있어요' };
  const won = moneyOf(cell);
  if (won === null || /\d\s+\d|^0\d|만\s*\d{1,3}(?!\d)/.test(cell) || SHORT_DATE.test(cell) || (cell.includes(',') && !GROUPED.test(cell))) return { why: '금액이 아니에요' };
  if (won > 0 && won < 10000) return { why: '너무 작은 금액이에요. 원 단위로 적힌 칸을 붙여 주세요' };
  return won < 10000000 ? { won } : { why: '너무 큰 금액이에요' };
}

/**
 * 입고가 칸에 붙인 글을 읽어요. units는 표의 폰들(보이는 차례, 뺀 폰도), at은 붙인 칸이 그 가운데 몇째인지예요. 번호가 같이 있으면
 * 번호로, 금액만이면 그 칸부터 아래로 맞춰요.
 * → null(값 하나거나 그사이 빠진 폰의 칸이에요. 브라우저가 지금처럼 그 칸에 넣어요) · `{stop, lines, shape}`(아무것도 안 넣는 까닭과 그 줄들. shape:
 *   금액이 이상한 것이 아니라 이 칸에 넣을 꼴이 아니에요) ·
 *   `{puts: [{u, cost, said}], strange, gone, left, twice}`(넣을 것 · 이 묶음에 없는 번호들 · 뺀 폰의 번호들 · 폰이 모자라 남은 줄 수 · 소계가
 *   들어갔을지 모르는 폰의 번호들. 넣는 폰의 비고에 다른 금액이 있으면 look도 있어요)
 */
export function readCosts(text, units, at) {
  if (!units[at] || !unitEditable(units[at])) return null;
  const phones = new Map();
  for (const u of units) phones.set(u.number, [...(phones.get(u.number) || []), ...(unitEditable(u) ? [u] : [])]); // 뺀 폰이면 []
  const numberOf = cell => {
    const bare = cell.replace(/\s/g, '').toUpperCase();
    if (phones.has(bare)) return bare;
    const zero = /^\d{5,6}$/.test(bare) ? bare.padStart(7, '0') : ''; // 시트가 앞의 0을 지운 번호
    return phones.has(zero) ? zero : oneNumber(cell);
  };
  const lines = tidy(text).trimEnd().split('\n');
  const tabbed = lines.some(l => l.includes('\t'));
  const cellsOf = line => {
    if (tabbed) return line.split('\t').map(c => c.trim().replace(/^"(.*)"$/, '$1').trim());
    // '번호 금액'처럼 빈칸으로 나눈 줄과 그 머리글
    const [, number, cost] = /^(\S+)\s+(.+)$/.exec(line.trim()) || [];
    const two = number && (/^[0-9A-Za-z]+$/.test(number) && numberOf(number) ? 'won' in costOf(cost) : /번호$/.test(number) && isCost(cost));
    return two ? [number, cost] : [line.trim()];
  };
  const all = lines.map((line, i) => ({ n: i + 1, said: line.trim().replace(/\s+/g, ' '), cells: cellsOf(line) }));
  const rows = all.filter(r => r.said);
  if (rows.length < 2 && rows.every(r => r.cells.filter(Boolean).length === 1)) return null;

  const stop = (why, bad = []) => ({
    stop: why,
    lines: bad.map(([r, what]) => `${r.n}번째 줄${r.said && ` '${r.said.length > 40 ? `${r.said.slice(0, 39)}…` : r.said}'`}: ${what}`),
  });
  const notHere = why => ({ ...stop(why), shape: true });
  const badLines = bad => stop('읽지 못한 줄이 있어요. 고치거나 빼고 다시 붙여 주세요', bad);
  if (rows.length > LINE_MAX) return stop(`한 번에 ${LINE_MAX}줄까지예요. 이 묶음의 줄만 복사해 주세요`);

  const unit = rows.flatMap(r => r.cells.map(unitOf)).find(Boolean);
  if (unit) return stop(`단위가 ${unit}이에요. 원으로 바꾸거나 [원가 대기]에 붙여 주세요`);

  const cell = (r, c) => r.cells[c] || '';
  const ours = (r, c) => phones.has(numberOf(cell(r, c)));
  const cols = [...Array(Math.max(...rows.map(r => r.cells.length))).keys()].filter(c => rows.some(r => cell(r, c)));
  const hits = new Map(cols.map(c => [c, rows.filter(r => ours(r, c)).length]));
  const num = cols.reduce((a, b) => (hits.get(b) > hits.get(a) ? b : a));
  const noCost = '번호만 있고 금액이 없어요. 번호와 입고가 두 칸을 복사해 주세요';

  if (cols.length === 1) {
    // 카톡에서 온 줄('1234031 S26 블랙 110만')
    const mixed = rows.some(r => {
      const words = cell(r, num).split(/\s+/);
      const at = words.findIndex(w => phones.has(numberOf(w)));
      return at >= 0 && words.length > 2 && /\d\s?만|\d,\d{3}|\d{6,}/.test(words.filter((_, i) => i !== at).join(' '));
    });
    if (mixed) return notHere('번호와 금액이 한 줄에 섞여 있어서 나눌 수 없어요. 시트에서 번호와 입고가 두 칸을 복사해 주세요');
    if (hits.get(num) === rows.length) return stop(noCost);
    // 가운데의 빈 줄은 빼면 아래 금액이 한 칸씩 밀려서, 빈 금액으로 봐요.
    const list = all.map(r => ({ r, ...(ours(r, num) ? { why: '이 묶음의 폰 번호예요' } : costOf(cell(r, num))) }));
    if (list[0].why && isCost(cell(all[0], num))) list.shift();
    else if (list[0].why) list[0].why = notCost(cell(all[0], num)) || list[0].why;
    // 소계 · 합계 줄은 다음 폰의 입고가가 되고 그 아래가 모두 밀려요. 바로 위로 이어진 두 줄 넘는 합과 같은 줄이에요. 어디부터의 합인지는 위로 하나씩
    // 더해 가며 봐요: 한 대짜리 소계는 못 알아보고 남아서, 앞 소계 다음부터라고 정해 두면 그 뒤의 소계를 모두 놓쳐요.
    const above = []; // 가까운 줄부터
    for (const x of list.filter(x => x.won)) {
      let sum = 0;
      if (above.some((won, i) => (sum += won) === x.won && i > 0)) {
        x.why = '위 금액의 합계와 같아요. 합계 줄이면 빼 주세요. 이 폰의 입고가면 번호와 입고가 두 칸을 복사해 주세요';
      } else above.unshift(x.won);
    }
    const bad = list.filter(x => x.why);
    if (bad.length) return badLines(bad.map(x => [x.r, x.why]));
    const to = units.slice(at, at + list.length);
    // 시트에 뺀 폰의 금액도 있는지 몰라서, 그 줄을 지나면 아래가 모두 한 칸씩 틀릴 수 있어요.
    if (!to.every(unitEditable)) {
      return stop('가운데에 뺀 폰이 있어서 차례로 맞출 수 없어요. 번호와 입고가 두 칸을 복사하거나, 뺀 폰의 위와 아래를 나눠 붙여 주세요');
    }
    const puts = to.map((u, i) => ({ u, cost: list[i].won, said: cell(list[i].r, num) }));
    return { puts, strange: [], gone: [], left: list.length - to.length, twice: twiceOf(puts) };
  }

  if (!hits.get(num) && rows.some(r => r.cells.some(c => numbersIn(c).filter(n => phones.has(numberOf(n))).length > 1))) return stop(EACH_NO);
  if (!hits.get(num)) {
    return notHere(rows.some(r => r.cells.some(c => oneNumber(c))) ? '이 묶음에 있는 번호가 하나도 없어요. 다른 묶음의 시트가 아닌지 봐 주세요'
      : '어느 폰의 입고가인지 알 수 없어요. 번호와 입고가 두 칸이나 입고가 칸만 복사해 주세요');
  }
  // 입고가 칸: 입고가라고 적은 칸, 없으면 무슨 돈인지 말하지 않은 칸, 머리글이 없으면 금액이 든 칸이에요. 값이 다른 금액 칸이 또 있으면
  // 어느 것인지 몰라서 멈춰요. 입고가라고 적은 칸 옆의 출고가처럼 무슨 돈인지 아는 칸만 괜찮아요.
  const head = rows.slice(0, rows.findIndex(r => ours(r, num))).map(r => r.cells.some(isCost)).lastIndexOf(true);
  // 표 위아래에 따로 적은 '(단위: 원, VAT별도)'는 그 표의 모든 금액 이야기예요
  const less = rows.filter((r, i) => i !== head && taxOut(r.said));
  if (less.length) return badLines(less.map(r => [r, r.cells.some(c => notCost(c) === ASIDE) ? ASIDE : LESS_WON]));
  const nameOf = c => (head < 0 ? '' : headName(cell(rows[head], c)));
  const named = cols.filter(c => COST_HEAD.test(nameOf(c)));
  const money = cols.filter(c => !hits.get(c) && rows.some(r => costOf(cell(r, c)).won > 0));
  const [cost] = [...named, ...cols.filter(c => ANY_HEAD.test(nameOf(c))), ...money];
  if (cost === undefined) return notHere(noCost);
  const more = money.filter(c => c !== cost && !(named.length && OTHER_HEAD.test(nameOf(c))));
  const differs = (r, c) => ![undefined, costOf(cell(r, cost)).won].includes(costOf(cell(r, c)).won);
  if (rows.some(r => ours(r, num) && more.some(c => differs(r, c)))) {
    return stop('금액이 든 칸이 여럿이라 어느 것이 입고가인지 알 수 없어요. 번호와 입고가 두 칸만 복사해 주세요');
  }
  // 부가세 칸의 말('별도' · 포함 여부의 X) · 할인 칸 · 비고의 정정한 금액 · 수량도 이 금액의 이야기예요
  const rowAt = line => rows.find(r => r.n === line);
  const { doubts: told, looks: seen } = named.length ? taxDoubts(text) : unnamedDoubts();
  // 칸 안에서 줄을 바꾼 시트는 줄 번호가 어긋나서 그 줄이 없을 수 있어요. 아래에서 멈춰요
  const said = told.filter(d => !d.row || rowAt(d.line)), looks = seen.filter(x => rowAt(x.line));
  const doubts = said.filter(d => !d.row || d.why === LESS_WON || ours(rowAt(d.line), num));
  if (doubts.length) {
    const odd = doubts.filter(d => d.why !== LESS_WON), whole = odd.find(d => !d.row);
    if (whole) return stop(whole.why);
    if (odd.length) return badLines(odd.map(d => [rowAt(d.line), d.why]));
    return badLines(doubts.some(d => d.head) ? [[rows[head], LESS_WON]] : doubts.filter(d => rowAt(d.line)).map(d => [rowAt(d.line), LESS_WON]));
  }
  /** 입고가라고 적은 칸이 없는 표(금액 · 공급가 · 머리글 없는 표): 고른 두 칸의 머리글만 '일련번호 · 입고가'로 바꿔 같은 자로 봐요. */
  function unnamedDoubts() {
    const top = head >= 0 ? head : rows.findIndex(r => ours(r, num)) - 1;
    const titled = head >= 0 || (top >= 0 && rows[top].cells.filter(Boolean).length > 1 && !rows[top].cells.some(c => numberOf(c) || 'won' in costOf(c)));
    const names = cols.length ? [...Array(Math.max(...cols) + 1).keys()].map(c => {
      const was = titled ? cell(rows[top], c) : '';
      return c === num ? '일련번호' : c === cost ? `입고가${/단가/.test(was) ? '(단가)' : ''}${(was.match(/\([^)]*\)/g) || []).join('')}` : was;
    }) : [];
    const lined = all.map(r => (titled && r === rows[top] ? names : r.cells).join('\t'));
    const { doubts, looks } = taxDoubts((titled ? lined : [names.join('\t'), ...lined]).join('\n')), at = d => ({ ...d, line: titled ? d.line : d.line - 1 });
    return { doubts: doubts.map(at), looks: looks.map(at) };
  }
  const [got, strange, gone, bad] = [new Map(), new Set(), new Set(), []];
  for (const r of rows.slice(head + 1)) {
    const number = numberOf(cell(r, num));
    const { won, why } = costOf(cell(r, cost));
    if (!number) {
      if (r.cells.some(c => SUM_ROW.test(bareName(c)))) continue;
      bad.push([r, r.cells.map(notCost).find(Boolean) || (numbersIn(cell(r, num)).filter(n => phones.has(numberOf(n))).length > 1 ? EACH_NO : '번호를 못 읽었어요')]);
    } else if (!phones.has(number)) strange.add(number);
    else if (!phones.get(number).length) gone.add(number);
    else if (why) bad.push([r, why]);
    else if (got.has(number) && got.get(number).won !== won) bad.push([r, '같은 번호가 또 있는데 금액이 달라요']);
    else got.set(number, { won, said: cell(r, cost) });
  }
  if (bad.length) return badLines(bad);
  // 표 둘을 옆으로 나란히 놓은 글이면 오른쪽 표의 폰이 말없이 빠져요
  const missed = c => rows.some(r => ours(r, c) && !got.has(numberOf(cell(r, c))) && !gone.has(numberOf(cell(r, c))));
  if (cols.some(missed)) return stop('번호 칸이 둘이에요. 번호와 입고가 두 칸만 복사해 주세요');
  if (!got.size) return stop('이 묶음에서 뺀 번호뿐이에요. 넣을 폰이 없어요');
  const look = looks.filter(x => got.has(numberOf(cell(rowAt(x.line), num))));
  return {
    puts: [...got].flatMap(([number, { won, said }]) => phones.get(number).map(u => ({ u, cost: won, said }))),
    strange: [...strange], gone: [...gone], left: 0, twice: [], ...(look.length && { look }),
  };
}

/** 한 대짜리 소계가 들어갔을지 모르는 폰들의 번호: 그런 소계는 바로 위와 같은 금액이라, 위와 다른 모델(이름이 없으면 다른 글)인데 금액이 같아요. */
function twiceOf(puts) {
  const other = (a, b) => (a.model && b.model ? a.model.model_name_id !== b.model.model_name_id : a.name_text !== b.name_text);
  return puts.filter((p, i) => i && p.cost && p.cost === puts[i - 1].cost && p.cost !== p.u.cost && other(p.u, puts[i - 1].u)).map(p => p.u.number);
}

/** 금액만 붙였는데 차례가 밀렸을지 모르면 먼저 물을 글, 아니면 ''. 폰보다 많으면 시트와 표가 다르다는 뜻이에요. */
export function leftAsk({ puts, left, twice }) {
  const why = left ? `금액은 ${puts.length + left}줄인데 이 칸부터 폰은 ${puts.length}대예요. 빠진 폰이 있으면`
    : twice.length ? `바로 위와 모델이나 글이 다른데 금액은 같은 폰이 ${twice.length}대 있어요(${someOf(twice)}). 한 대짜리 소계 줄이 섞였으면` : '';
  return why && `${why} 그 아래가 한 칸씩 틀려요. 그래도 차례로 넣을까요?`;
}

/** 붙인 입고가를 넣기 전에 차례로 물을 글들(모두 '예'여야 넣어요). 이미 같은 금액인 폰은 바뀌지 않아서 묻지 않아요. */
export function costAsks(puts) {
  const list = puts.filter(p => p.u.cost !== p.cost);
  const like = list.filter(p => /^\d{7}$/.test(p.said) && p.cost % 10).map(p => p.said); // 다른 묶음의 번호 칸을 잘못 복사한 것
  const had = list.filter(p => p.u.cost !== null).length;
  return [
    like.length ? `폰 번호처럼 생긴 금액이 ${like.length}개 있어요(${someOf(like)}). 그래도 넣을까요?` : '',
    pasteAskText(list.map(p => ({ number: p.u.number, cost: p.cost, release_price: (p.u.model || {}).release_price }))),
    had ? `이미 적힌 ${had}대의 입고가도 바꿀까요?` : '',
  ].filter(Boolean);
}

const someOf = list => list.slice(0, 3).join(', ') + (list.length > 3 ? ` 외 ${list.length - 3}개` : '');

/** 넣거나 되돌리는 사이 누가 고치거나 확인하거나 뺀 폰을 두었다는 글, 없으면 ''. */
export const keptText = n => (n ? `그사이 바뀐 ${n}대는 그대로 뒀어요` : '');

/** 붙인 입고가를 넣은 뒤의 글. n은 바꾼 폰 수이고, 나머지는 readCosts의 답과 kept(그사이 누가 바꿔서 둔 수)예요. */
export function costPutText(n, { puts, strange, gone, left, look = [], kept = 0 }) {
  const same = puts.length - n - kept;
  return [
    n ? `${n}대에 넣었어요` : '',
    same === puts.length ? '모두 이미 같은 금액이에요' : same ? `${same}대는 이미 같은 금액이에요` : '',
    keptText(kept),
    strange.length ? `이 묶음에 없는 번호 ${strange.length}개(${someOf(strange)})` : '',
    gone.length ? `이 묶음에서 뺀 번호 ${gone.length}개(${someOf(gone)})` : '',
    left ? `남은 ${left}줄은 넣지 않았어요` : '',
    ...looksText(look),
  ].filter(Boolean).join(' · ');
}
