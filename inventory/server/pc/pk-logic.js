// 폰클 들여오기·대량입고 파일 화면의 글 만들기(설계 2-8·4-3). 화면 없이 시험해요.
import { fmtKst } from './logic.js';

// 건너뜀 이유(설계 2-3 표의 차례)와 화면 글.
const SKIP = [
  ['gone', '판매·반품·분실로 나간 줄'],
  ['status', '현황이 입고·출고·회수가 아닌 줄'],
  ['bad_number', '번호 모양이 맞지 않는 줄'],
  ['bad_row', '빈 칸이나 맞지 않는 값이 있는 줄'],
  ['dup_in_file', '파일 안에서 겹친 줄'],
  ['live', '이미 있는 폰'],
  ['known_out', '우리 서버에서 판매·반품·분실로 나간 폰'],
  ['no_place', '들여오지 않음을 고른 줄'],
];

/** 1234 → '1,234'. */
function num(n) {
  return String(Math.trunc(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 건너뜀 이유별 [글, 수](0은 빼요). */
export function pkSkipRows(skipped) {
  const s = skipped || {};
  return SKIP.filter(([k]) => Number(s[k]) > 0).map(([k, text]) => [text, Number(s[k])]);
}

/** 큰 숫자 줄: '들어갈 폰 n대 · 묶음 m개 · 건너뜀 k대'. */
export function pkHeadline(p) {
  const skipped = Object.values(p.skipped || {}).reduce((a, n) => a + (Number(n) || 0), 0);
  return `들어갈 폰 ${num(p.add)}대 · 묶음 ${num(p.batches)}개 · 건너뜀 ${num(skipped)}대`;
}

/** 건너뛴 줄 하나: '12번 줄: 번호 모양이 맞지 않아요'. */
export function pkBadRowText(r) {
  if (r.reason === 'bad_number') return `${r.row}번 줄: 번호 모양이 맞지 않아요`;
  if (r.field) return `${r.row}번 줄: ${r.field} 칸이 비었거나 맞지 않아요`;
  return `${r.row}번 줄: 값이 맞지 않아요`;
}

const FILE_REASON = {
  not_xlsx: '엑셀(xlsx) 파일이 아니에요. 폰클 [엑셀다운로드]로 받은 파일을 골라 주세요',
  too_big: '파일이 너무 커요',
  too_many: '줄이 너무 많아요(5,000줄까지)',
  base64: '파일을 읽지 못했어요. 다시 골라 주세요',
};

/** 미리 보기·들여오기 오류 글. 파일 오류(400 `pk_file`)는 이유마다, 나머지는 서버 글 그대로예요. */
export function pkFileError(e) {
  if (e.status === 413) return '파일이 너무 커요(4MB까지)';
  if (e.code === 'pk_file') {
    if (e.reason === 'missing' && Array.isArray(e.missing)) return `파일에 없는 칸이 있어요: ${e.missing.join(', ')}`;
    return FILE_REASON[e.reason] || e.message;
  }
  return e.message;
}

/** 고르기 값('' = 안 고름, 'none' = 들여오지 않음, 아니면 위치 번호 글) → 서버 몸 `choices`. */
export function pkChoicesBody(stores, home) {
  const val = v => (v === 'none' ? null : Number(v));
  const out = { stores: {} };
  for (const [name, v] of stores) {
    if (v !== '') out.stores[name] = val(v);
  }
  if (home !== '') out.home = val(home);
  return out;
}

/** [들여오기]를 누를 수 있는지: 고를 것을 다 골랐고 들어갈 폰이 있어요. */
export function pkCanCommit(p) {
  return Boolean(p && p.ready && p.add > 0);
}

/** [들여오기] 확인 글. */
export function pkAskText(p) {
  return `폰 ${num(p.add)}대를 들여올까요? 되돌리기는 이 폰들에 아직 아무 일이 없을 때만 돼요`;
}

/** 들여오기 끝 글. */
export function pkDoneText(r) {
  return `들여왔어요: 폰 ${num(r.units)}대 · 묶음 ${num(r.batches)}개`;
}

/** 지난 들여오기 한 줄의 칸: 때 · 한 사람 · 폰 · 묶음 · 상태. */
export function pkImportCells(r) {
  const state = r.undone_at === null || r.undone_at === undefined ? '들어감' : `되돌림 ${fmtKst(r.undone_at)}`;
  return [fmtKst(r.at), r.by_display, `${num(r.units)}대`, `${num(r.batches)}개`, state];
}

/** `Content-Disposition`의 파일 이름. 없거나 이상한 글자가 있으면 `fallback`. */
export function fileNameOf(disposition, fallback) {
  const m = /filename="([^"]*)"/.exec(disposition || '');
  if (!m || !/^[A-Za-z0-9._-]+$/.test(m[1])) return fallback;
  return m[1];
}

/** 바이트 → base64 글(큰 파일도 3만 바이트 조각으로). */
export function bytesToBase64(bytes) {
  const CHUNK = 30_000; // 3의 배수라 조각마다 따로 풀어도 이어져요.
  let out = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += btoa(String.fromCharCode(...bytes.subarray(i, i + CHUNK)));
  }
  return out;
}

/** 대량입고 파일에 모델 없는 폰이 있을 때 알림('' = 없음). */
export function pkNoModelText(n) {
  if (!(Number(n) > 0)) return '';
  return `모델이 없는 폰 ${num(n)}대는 종류·모델명·색상이 비어 있어요. 폰클에서 채워 주세요`;
}

/** 한 번에 받는 대량입고 파일의 묶음 수. */
export const PK_FILE_MAX = 200;

/** [이 목록 대량입고 파일]을 못 누를 때의 글('' = 눌러도 돼요). */
export function pkListNote(n) {
  if (n > PK_FILE_MAX) return `한 번에 ${PK_FILE_MAX}묶음까지 받아요. 날짜를 좁혀 주세요`;
  return '';
}

/**
 * 받은 대량입고 파일에 든 묶음(got) 가운데 지금 목록(ids)에 있는 것, 받은 차례대로. 받은 뒤 목록에 새 묶음이 늘거나 다른
 * 데서 먼저 표시해도, 파일에 든 묶음만 '폰클 넣음'으로 표시하게요.
 */
export function pkGotPick(ids, got) {
  const now = new Set(ids);
  return got.filter(id => now.has(id));
}
