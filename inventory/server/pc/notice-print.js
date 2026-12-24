// 판매 ③-2 견적서 · 안내장 인쇄 도움(설계 5-5): 문구 파일 받기 · 인쇄 창 안 체크 넷 · 단말 상세 기다리기.
// 창(서식지 인쇄 · [견적서·안내장])은 forms-print.js가 열고, 장은 notice-vals.js가 만들고 notice-draw.js가 그려요.
// 손님 값(이름 · 번호 · 주민번호 · 주소)은 받지도 찍지도 않아요.
import { h } from './dom.js';
import { api } from './api.js';
import { detail } from './sales-data.js';
import { checkNotice } from './notice-kit.js';
import { NOTICE_DOCS, noticeShow, noticeDefault, noticeModel } from './notice-vals.js';

export const EP_MSG = Object.freeze({
  NONE: '안내장 문구가 아직 없어요',
  FAIL: '안내장 문구를 받지 못해 견적서·안내장은 빠져요',
  BAD: '안내장 문구 파일을 읽지 못했어요. 관리자가 [자료] → [서식지]에서 다시 넣어 주세요',
  HEAD: '견적서·안내장 (서식지 뒤에 같이)',
  WIRED: '카드 발급 안내 1장이 같이 나와요',
  NOTHING: '이 상담은 견적서·안내장이 없어요(유선은 카드를 고를 때만 카드 발급 안내가 나와요)',
  WAIT: '단말 사진을 여는 중이에요',
  DRAW_FAIL: '견적서·안내장을 그리지 못했어요',
  FORMS_ONLY: '견적서·안내장을 그리지 못했어요. 서식지만 인쇄할까요?',
});

/** 받아 둔 문구 파일 {v, tag, kit}(이 화면 메모리에만). */
let NK = null;

/** 받아 둔 문구 파일을 잊어요(다음 loadNotice가 새로 받아요). 문구 파일을 넣은 뒤에 불러요. */
export function forgetNotice() {
  NK = null;
}

/** 문구 파일: 글 표지가 같으면 받아 둔 것을, 바뀌었으면 새로 받아요. 없으면 null, 못 받거나 틀리면 던져요. */
export async function loadNotice() {
  // 받는 중에 forgetNotice가 돌아도 '같아요' 답은 보낸 때의 것으로 받아요(거짓 '읽지 못했어요' 막기).
  const had = NK;
  let r;
  try {
    r = await api('GET', '/notice/kit' + (had ? '?have=' + encodeURIComponent(had.tag) : ''));
  } catch (e) {
    if (e && e.code === 'notice_no_kit') {
      NK = null;
      return null;
    }
    throw e;
  }
  if (r && r.same && had && r.tag === had.tag) return had;
  let kit = null;
  try {
    kit = JSON.parse(r.kit_text);
  } catch {
    kit = null;
  }
  if (!kit || checkNotice(kit)) throw { status: 200, code: 'bad_notice', message: EP_MSG.BAD };
  NK = { v: r.v, tag: String(r.tag || ''), kit };
  return NK;
}

/**
 * 견적서·안내장 그리기를 감싸요: draw(root) → 넘친 장 이름들. 그리다 오류가 나면 이번에 붙인 장만 걷어요(서식지 장은
 * 그대로라 서식지 인쇄는 묻고 계속돼요). → {over, failed}
 */
export function guardNotice(root, draw) {
  const n = root.childNodes.length;
  try {
    return { over: draw(root) || [], failed: false };
  } catch (e) {
    // 까닭은 개발자 도구에만 남겨요(손님 값은 장 모형에 없어요).
    console.error('견적서·안내장 그리기 오류', e);
    while (root.childNodes.length > n) root.removeChild(root.lastChild);
    return { over: [], failed: true };
  }
}

const DETAIL_WAIT = 5000;

/** 단말 상세(사진 · 사양)를 5초까지 기다려요(설계 5-5-3). 모바일 · 세컨만이고, 못 받으면 null(사진 없이). */
export function noticeDetail(input, ms = DETAIL_WAIT) {
  const S = input && input.S;
  const code = input && input.dev && input.dev.code;
  if (!S || !code || !(input.mode === 'm' || input.mode === 's')) return Promise.resolve(null);
  let to = null;
  const late = new Promise((ok) => {
    to = setTimeout(() => ok(null), ms);
  });
  const got = detail('device', { car: S.car, code: String(code) }).then(
    (v) => (v && typeof v === 'object' ? v : null),
    () => null,
  );
  return Promise.race([got, late]).finally(() => clearTimeout(to));
}

/**
 * 인쇄 창 안 견적서 · 안내장 체크 넷(설계 5-5-1). input = 상담 값(notice-vals 입력, today 포함),
 * nk = loadNotice 답(null = 문구 없음, 'fail' = 못 받음), onChange = 체크를 바꿀 때.
 * 모바일 · 세컨은 보이는 장마다 체크(기본 켬), 유선 + 카드는 카드 발급 안내만 체크 없이 붙어요.
 * → {el(보일 것이 없으면 null), keys(): 고른 장, count(): 그릴 장 수, lock(on)}
 */
export function noticeBlock(input, nk, onChange) {
  const show = noticeShow(input);
  const def = noticeDefault(input);
  const none = { el: null, keys: () => [], count: () => 0, lock() {} };
  if (!show.length && !def.length) return none;
  if (!nk || nk === 'fail') return { ...none, el: h('p', { class: 'note fp-ep-none' }, nk === 'fail' ? EP_MSG.FAIL : EP_MSG.NONE) };
  const boxes = [];
  const fixed = show.length ? [] : def;
  const keys = () => [...fixed, ...boxes.filter((b) => b.checked).map((b) => b.value)];
  const el = h('div', { class: 'fp-ep' }, h('p', { class: 'fp-ep-h' }, EP_MSG.HEAD));
  if (show.length) {
    const ul = h('ul');
    for (const [k, name] of NOTICE_DOCS) {
      if (!show.includes(k)) continue;
      const id = 'fp-ep-' + k;
      const box = h('input', { id, name: id, type: 'checkbox', value: k, checked: def.includes(k) });
      box.addEventListener('change', () => {
        if (onChange) onChange();
      });
      boxes.push(box);
      const n = noticeModel(input, nk.kit, [k]).length;
      ul.append(h('li', null, h('label', { class: 'chk', for: id }, box, `${name} (${n}장)`)));
    }
    el.append(ul);
  } else {
    el.append(h('p', { class: 'note' }, EP_MSG.WIRED));
  }
  return {
    el,
    keys,
    count: () => noticeModel(input, nk.kit, keys()).length,
    lock(on) {
      for (const b of boxes) b.disabled = on;
    },
  };
}
