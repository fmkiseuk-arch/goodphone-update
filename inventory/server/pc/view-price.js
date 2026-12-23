// 판매 ④ 관리자 [자료] ⑯ 단가표(설계 5-4): 파일 올리기(요약 · 읽지 못한 줄 · 지난 판과 견준 것) · 지난 판([이 판 쓰기]) ·
// 설정(매장 지역 · 기종 맞추기 · 추가 조건(대리점 · 기종 · 요금제) · 공통 조건). 추가금은 만원으로 적고 원으로 저장해요.
// DOM은 h로만 만들고, 서버가 준 글은 모두 글자로만 넣어요.
import { api } from './api.js';
import { h, clear, askYes } from './dom.js';
import { fmtKst } from './logic.js';
import { bytesToBase64 } from './pk-logic.js';
import { forgetPrice, loadPrice } from './price-data.js';
import {
  CARS, TYPS, confForm, formBody, summaryLines, blankRow, tableLine, sizeText, fileCheck, upErrText,
  skipLine, staleNames, bookNames, upQuestion, useQuestion, resultWarns, upDoneText, bigAddQuestion,
} from './price-admin.js';

export const PV_MSG = Object.freeze({
  CONFLICT: '다른 곳에서 먼저 저장했어요. 다시 불러와 주세요',
  SAVED: '단가표 설정을 저장했어요',
  READ: '파일을 읽지 못했어요. 다시 골라 주세요',
  NO_TABLE: '아직 올린 단가표가 없어요',
  STALE: '지금 단가표에 없는 이름이에요',
  DIRTY: '저장하지 않은 설정이 있어요',
  RELOAD: '저장하지 않은 단가표 설정이 지워져요. 다시 불러올까요?',
});

// 적던 설정(실무자 점검 ADMIN-11): 다른 메뉴에 다녀와도 남게 모듈에 둬요. F는 설정 입력 글(confForm 꼴)이고, dirty면
// 마디를 다시 그려도(다른 메뉴에 갔다 와도) 적던 것을 그대로 둬요. [설정 저장] · [다시 불러오기]와 로그아웃 · 사람이
// 바뀔 때(priceDraftClear) 비워요. 손님 값은 없어요(매장 지역 · 기종 · 추가금 · 메모뿐이에요).
let F = null;
let dirty = false;
let leaveGuard = false;
// 방금 올린 결과: 못 찾은 지역 탭 · 읽지 못한 줄 경고를 다른 메뉴에 다녀와도 다시 보게 모듈에 둬요(점검 PCADMIN-9).
let last = null;
// 비운 차례: 올리는 사이 로그아웃했으면 늦게 온 결과를 다음 사람에게 보이지 않아요.
let cleared = 0;
// 지금 화면의 ⑯ 마디: 올리는 사이 다른 메뉴에 다녀왔으면 새로 그린 마디에 결과를 그려요.
let shown = null;

/** 적던 단가표 설정과 올린 결과를 버려요(app.js가 로그아웃 · 다른 사람 로그인 때 불러요). */
export function priceDraftClear() {
  F = null;
  dirty = false;
  last = null;
  cleared += 1;
}

/** 저장하지 않은 단가표 설정이 있는지([로그아웃]이 지우기 전에 물어요, 2차 점검 MSEAMPC-2 · MFLOWADMIN-4). */
export function priceDirty() {
  return dirty;
}

/** 저장하지 않은 설정이 있으면 탭을 닫거나 새로 고칠 때 브라우저가 한 번 물어요. 한 번만 걸어요. */
function guardLeave() {
  if (leaveGuard) return;
  leaveGuard = true;
  window.addEventListener('beforeunload', e => {
    if (!dirty) return;
    e.preventDefault();
    e.returnValue = '';
  });
}

/** 매장 지역 고르기: 빈 값은 서울(설정에 적지 않아요). */
const REGION_OPTS = [['', '서울(기본)'], ['충청', '충청'], ['세종', '세종'], ['off', '안 씀']];
const NAME_MAX = 120;

/** 새 줄의 처음 값. */
const NEW_ROW = Object.freeze({
  matches: () => ({ dev: '', name: '' }),
  extra: () => ({ car: 'SK', agency: '', name: '', typ: 'all', fee: '', add: '', memo: '' }),
  conds: () => ({ name: '', car: '', agency: '', typ: 'all', add: '', memo: '' }),
});

/** select 하나(값이 목록에 없으면 첫 값). */
function pick(label, opts, value, onChange) {
  const s = h('select', { 'aria-label': label }, opts.map(([v, t]) => h('option', { value: v }, t)));
  s.value = value;
  if (s.value !== value) s.value = opts.length ? opts[0][0] : '';
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

/** ⑯ 단가표 마디(관리자만). section은 view-salesdata의 마디 만들기예요(누른 일의 답은 msg.tell로 적어요). → {el, body, msg, reload} */
export function priceSection(section) {
  guardLeave();
  /** 올린 바로 뒤에 적은 알림 글. 올린 뒤 첫 다시 그리기에서 없는 이름 경고까지 보고 끝말을 다시 정해요(그 뒤에는 ''). */
  let upMsg = '';
  /** 줄 객체 → {칸: 입력 요소}. 저장 오류를 그 칸에 표시해요. */
  let els = new WeakMap();
  let regionEls = new Map();
  /** 지금 판 {table_id, data(판 내용)}: 기종 이름 고르기 목록 · 없는 이름 표시에 써요. 판이 없거나 못 받으면 null. */
  let now = null;
  /** 설정 칸의 자리(몸 밖이에요). 단가표를 올리거나 바꿔 몸을 다시 그려도 적던 칸은 그대로 둬요: 새로 만들면 커서가 사라져 치던 글이 끊겼어요. */
  const confHold = h('div', {});
  /** 그 자리에 그린 F와 매장 · 대리점 목록, 거기 적힌 기종 이름을 지금 판(now)에 맞추는 일. */
  let heldF = null;
  let heldBy = '';
  let syncNames = () => {};

  const sec = section('sdPrice', '⑯ 단가표', async (body, msg) => {
    // 저장했거나 [다시 불러오기]면 F가 새것이에요. 옛 칸에 더 적으면 사라지니 먼저 비워요.
    if (heldF !== F) clear(confHold);
    const [tl, conf, pl, lists, pr] = await Promise.all([
      api('GET', '/price-tables'),
      api('GET', '/price/conf'),
      api('GET', '/places'),
      api('GET', '/slips/lists').catch(() => ({ agencies: {} })),
      // 지금 판의 기종 이름. 판이 아직 없거나 못 받아도 설정 화면은 그대로 그려요(이름 표시만 없어요).
      loadPrice().catch(() => null),
    ]);
    if (!body.isConnected) return;
    now = pr && !pr.none && pr.table && pr.table.data ? pr.table : null;
    const parts = [uploadBox(msg)];
    // 방금 올린 판이 지금 판일 때만 저장된 설정의 이름을 그 판과 견줘 보여요.
    const stale = last && now && now.table_id === last.table_id ? staleNames(conf, now.data) : null;
    if (last) parts.push(resultBox(last, stale));
    // 올린 뒤 첫 다시 그리기: 결과 상자의 경고가 없는 이름뿐이어도 알림 글이 경고로 끝나게 다시 적어요(점검 ADMIN-2).
    // 그 사이 다른 알림 글이 적혔으면 건드리지 않아요.
    if (upMsg) {
      if (last && msg.textContent === upMsg) msg.textContent = upDoneText(last, stale);
      upMsg = '';
    }
    parts.push(tablesBox(tl.tables || [], msg));
    body.append(...parts);
    const places = (pl.places || []).filter(p => p.active);
    const agencies = lists.agencies || {};
    const by = JSON.stringify([places, agencies]);
    // 설정 칸에 보일 것이 그대로면 기종 이름만 새 판에 맞춰요.
    if (F && heldF === F && heldBy === by && (dirty || F.v === conf.v)) {
      syncNames();
      return;
    }
    if (!F || !dirty) F = confForm(conf);
    els = new WeakMap();
    regionEls = new Map();
    heldF = F;
    heldBy = by;
    clear(confHold).append(confBox(places, agencies, msg));
  });
  sec.el.append(confHold);

  /** [단가표 파일 올리기]: 화면 검사(확장자 · 16MB) → 묻기 → `POST price-tables`. 올린 판이 바로 지금 판이에요. */
  function uploadBox(msg) {
    const file = h('input', { id: 'pv-file', type: 'file', 'aria-label': '단가표 엑셀 파일' });
    file.accept = '.xlsx,.xlsm';
    file.hidden = true;
    const btn = h('button', { type: 'button', class: 'primary', id: 'pv-upload', on: { click: () => file.click() } },
      '단가표 파일 올리기');
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      const bad = fileCheck(f.name, f.size);
      let b64 = '';
      try {
        if (!bad) b64 = bytesToBase64(new Uint8Array(await f.arrayBuffer()));
      } catch {
        msg.tell(PV_MSG.READ);
        return;
      } finally {
        file.value = '';
      }
      if (bad) {
        msg.tell(bad);
        return;
      }
      if (!(await askYes(upQuestion(f.name)))) return;
      btn.disabled = true;
      msg.textContent = '올리는 중이에요…';
      const n0 = cleared;
      let done;
      try {
        done = await api('POST', '/price-tables', { file: b64, name: [...f.name].slice(0, NAME_MAX).join('') });
      } catch (e) {
        btn.disabled = false;
        msg.tell(upErrText(e));
        return;
      }
      btn.disabled = false;
      forgetPrice();
      if (cleared !== n0) return;
      last = done;
      upMsg = upDoneText(last, null);
      msg.tell(upMsg);
      shown.reload();
    });
    return h('div', { class: 'row pv-up' }, btn, file,
      h('span', { class: 'sub' }, "엑셀 파일(.xlsx · .xlsm, 16MB까지)에서 '시세표 서울' · '시세표 충청' · '시세표 세종' 탭만 읽어요."));
  }

  /**
   * 방금 올린 결과: 경고(못 찾은 지역 탭 · 기종 0줄 · 설정의 없는 기종 이름)를 먼저, 그 아래 지역마다 수 · 견준 것 ·
   * 새/빠진 기종 · 읽지 못한 줄(앞 20개). stale = staleNames 결과(견주지 못했으면 null).
   */
  function resultBox(r, stale) {
    const box = h('div', { class: 'pv-result', role: 'status' }, h('h3', {}, `방금 올린 단가표(판 ${r.table_id})`),
      resultWarns(r, stale).map(l => h('p', { class: 'notice pv-warn' }, l)),
      summaryLines(r).map(l => h('p', {}, l)));
    const d = r.diff;
    const more = (list, n) => (n > list.length ? ` 외 ${n - list.length}개` : '');
    if (d && d.added_n) box.append(h('p', { class: 'sub' }, `새 기종: ${d.added.join(', ')}${more(d.added, d.added_n)}`));
    if (d && d.removed_n) box.append(h('p', { class: 'sub' }, `빠진 기종: ${d.removed.join(', ')}${more(d.removed, d.removed_n)}`));
    for (const [region, list] of Object.entries(r.skipped || {})) {
      if (!Array.isArray(list) || !list.length) continue;
      const n = (r.summary && r.summary[region] && r.summary[region].skipped) || list.length;
      box.append(h('details', { class: 'pv-skip' },
        h('summary', {}, `${region} 읽지 못한 줄 ${n}개${n > list.length ? `(앞 ${list.length}개)` : ''}`),
        h('ul', {}, list.map(s => h('li', {}, skipLine(s))))));
    }
    return box;
  }

  /** 지난 판 목록(최근 20개): 지금 판 표시, 다른 판은 [이 판 쓰기]. */
  function tablesBox(tables, msg) {
    const box = h('div', { class: 'pv-tables-box' }, h('h3', {}, '올린 단가표'));
    if (!tables.length) {
      box.append(h('p', { class: 'empty' }, PV_MSG.NO_TABLE));
      return box;
    }
    const use = async t => {
      if (!(await askYes(useQuestion(t)))) return;
      try {
        await api('POST', `/price-tables/${t.table_id}/use`, {});
      } catch (e) {
        msg.tell(e.message);
        return;
      }
      forgetPrice();
      msg.tell(`판 ${t.table_id}을(를) 지금 단가표로 정했어요`);
      sec.reload();
    };
    box.append(h('p', { class: 'sub pv-tables-note' }, '최근 20개만 보여요'), h('div', { class: 'scroll' }, h('table', { class: 'pv-tables' },
      h('thead', {}, h('tr', {}, ['판', '올린 때', '누가', '파일', '기종', ''].map(x => h('th', {}, x)))),
      h('tbody', {}, tables.map(t => h('tr', { class: t.current ? 'pv-now' : null, 'data-table': String(t.table_id) },
        h('td', {}, String(t.table_id)),
        h('td', {}, fmtKst(t.at)),
        h('td', {}, t.by || ''),
        h('td', {}, `${t.file_name} · ${sizeText(t.file_size)}`),
        h('td', {}, tableLine(t)),
        h('td', {}, t.current
          ? h('span', { class: 'chip pv-cur' }, '지금 판')
          : h('button', { type: 'button', on: { click: () => use(t) } }, '이 판 쓰기'))))))));
    return box;
  }

  /** 설정: 매장 지역 · 기종 맞추기 · 추가 조건 · 공통 조건 → [설정 저장](통째로 바꿔요, 판이 다르면 409). */
  function confBox(places, agencies, msg) {
    const unsaved = h('p', { class: 'dirty-note', id: 'pv-dirty', role: 'status' }, dirty ? PV_MSG.DIRTY : '');
    const touch = () => {
      dirty = true;
      unsaved.textContent = PV_MSG.DIRTY;
    };
    const regions = h('div', { class: 'scroll' }, h('table', { class: 'pv-regions' },
      h('thead', {}, h('tr', {}, h('th', {}, '매장'), h('th', {}, '단가표 지역'))),
      h('tbody', {}, places.map(p => {
        const key = String(p.place_id);
        const s = pick(`${p.name} 단가표 지역`, REGION_OPTS, F.store_region[key] || '', v => {
          if (v) F.store_region[key] = v;
          else delete F.store_region[key];
          touch();
        });
        s.id = `pv-region-${key}`;
        regionEls.set(key, s);
        return h('tr', {}, h('th', {}, p.name), h('td', {}, s));
      }))));

    const allAgencies = [...new Set(CARS.flatMap(c => agencies[c] || []))];
    /** 대리점 고르기: 목록에 없는 지금 값도 남겨요(꺼진 대리점). */
    const agencyOpts = (car, cur, any) => {
      const list = car ? agencies[car] || [] : allAgencies;
      const opts = [['', any ? '모두' : '고르세요'], ...list.map(a => [a, a])];
      if (cur && !list.includes(cur)) opts.push([cur, `${cur}(목록에 없음)`]);
      return opts;
    };
    const refill = (sel, opts, value) => {
      clear(sel);
      sel.append(...opts.map(([v, t]) => h('option', { value: v }, t)));
      sel.value = value;
      if (sel.value !== value) sel.value = '';
    };
    const text = (row, key, label, cls, extra) => {
      const i = h('input', { type: 'text', class: cls, 'aria-label': label, value: row[key], autocomplete: 'off', ...extra });
      i.addEventListener('input', () => {
        row[key] = i.value;
        touch();
      });
      return i;
    };

    /** 기종 이름이 있는 줄 → 그 줄 다시 보기(nameCell). */
    const syncs = new WeakMap();
    /**
     * 단가표 기종 이름 칸: 지금 판의 이름을 고르기 목록(datalist)으로 붙이고, 지금 판에 없는 이름이면 칸 아래에 알려요
     * (경고만, 저장은 돼요). key = 'matches'(모든 통신사 이름) · 'extra'(그 줄 통신사 이름). → [입력, 알림 줄, 다시 보기]
     */
    const nameCell = (key, row, label) => {
      const i = text(row, 'name', label, 'pv-name', { maxlength: 80 });
      const warn = h('p', { class: 'pv-stale' }, PV_MSG.STALE);
      const sync = () => {
        i.setAttribute('list', `pv-names-${key === 'extra' && CARS.includes(row.car) ? row.car : 'all'}`);
        warn.hidden = !now || staleNames({ [key]: [row] }, now.data)[key].length === 0;
      };
      i.addEventListener('input', sync);
      sync();
      syncs.set(row, sync);
      return [i, warn, sync];
    };
    const nameLists = ['all', ...CARS].map(k => h('datalist', { id: `pv-names-${k}` }));
    syncNames = () => {
      const names = bookNames(now && now.data);
      ['all', ...CARS].forEach((k, i) => clear(nameLists[i]).append(...names[k].map(n => h('option', { value: n }))));
      for (const row of [...F.matches, ...F.extra]) syncs.get(row)();
    };

    /** 줄 목록 하나: 머리 · 줄마다 칸 · [빼기] · [줄 더하기]. cells(row, n) → [[칸 이름, 요소, (칸 아래 덧붙일 것)]]. */
    const list = (key, title, heads, cells) => {
      const tbody = h('tbody', {});
      const draw = focusLast => {
        clear(tbody);
        F[key].forEach((row, i) => {
          const cs = cells(row, i + 1);
          els.set(row, Object.fromEntries(cs));
          const del = h('button', {
            type: 'button', 'aria-label': `${title} ${i + 1} 빼기`,
            on: {
              click: () => {
                F[key].splice(F[key].indexOf(row), 1);
                touch();
                draw(false);
              },
            },
          }, '빼기');
          tbody.append(h('tr', {}, cs.map(([, el, more]) => h('td', {}, el, more || null)), h('td', {}, del)));
        });
        if (!F[key].length) {
          const td = h('td', { class: 'muted' }, '줄이 없어요');
          td.colSpan = heads.length + 1;
          tbody.append(h('tr', {}, td));
        }
        if (focusLast && F[key].length) {
          const first = Object.values(els.get(F[key][F[key].length - 1]) || {})[0];
          if (first) first.focus();
        }
      };
      draw(false);
      const add = h('button', {
        type: 'button',
        on: {
          click: () => {
            F[key].push(NEW_ROW[key]());
            touch();
            draw(true);
          },
        },
      }, `${title} 줄 더하기`);
      return h('div', { class: `pv-list pv-${key}` },
        h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, [...heads, ''].map(x => h('th', {}, x)))), tbody)),
        h('div', { class: 'row' }, add));
    };

    const matches = list('matches', '기종 맞추기', ['상담 단말 이름', '단가표 기종 이름'], (row, n) => {
      const [name, stale] = nameCell('matches', row, `기종 맞추기 ${n} 단가표 기종`);
      return [
        ['dev', text(row, 'dev', `기종 맞추기 ${n} 상담 단말`, 'pv-name', { maxlength: 80 })],
        ['name', name, stale],
      ];
    });

    const extra = list('extra', '추가 조건', ['통신사', '대리점', '단가표 기종 이름', '유형', '요금제 월정액(원)', '추가금(만원)', '메모'],
      (row, n) => {
        const ag = pick(`추가 조건 ${n} 대리점`, agencyOpts(row.car, row.agency, false), row.agency, v => {
          row.agency = v;
          touch();
        });
        const [name, stale, syncName] = nameCell('extra', row, `추가 조건 ${n} 기종`);
        const car = pick(`추가 조건 ${n} 통신사`, CARS.map(c => [c, c]), row.car, v => {
          row.car = v;
          if (!(agencies[v] || []).includes(row.agency)) row.agency = '';
          refill(ag, agencyOpts(v, row.agency, false), row.agency);
          syncName();
          touch();
        });
        return [
          ['car', car],
          ['agency', ag],
          ['name', name, stale],
          ['typ', pick(`추가 조건 ${n} 유형`, TYPS, row.typ, v => {
            row.typ = v;
            touch();
          })],
          ['fee', text(row, 'fee', `추가 조건 ${n} 요금제`, 'pv-fee', { inputmode: 'numeric', placeholder: '85,000' })],
          ['add', text(row, 'add', `추가 조건 ${n} 추가금`, 'pv-add', { inputmode: 'decimal', placeholder: '15' })],
          ['memo', text(row, 'memo', `추가 조건 ${n} 메모`, 'pv-memo', { maxlength: 200 })],
        ];
      });

    const conds = list('conds', '공통 조건', ['이름', '통신사', '대리점', '유형', '추가금(만원)', '메모'], (row, n) => {
      const ag = pick(`공통 조건 ${n} 대리점`, agencyOpts(row.car, row.agency, true), row.agency, v => {
        row.agency = v;
        touch();
      });
      const car = pick(`공통 조건 ${n} 통신사`, [['', '모두'], ...CARS.map(c => [c, c])], row.car, v => {
        row.car = v;
        if (v && !(agencies[v] || []).includes(row.agency)) row.agency = '';
        refill(ag, agencyOpts(v, row.agency, true), row.agency);
        touch();
      });
      return [
        ['name', text(row, 'name', `공통 조건 ${n} 이름`, 'pv-name', { maxlength: 80, placeholder: '할부' })],
        ['car', car],
        ['agency', ag],
        ['typ', pick(`공통 조건 ${n} 유형`, TYPS, row.typ, v => {
          row.typ = v;
          touch();
        })],
        ['add', text(row, 'add', `공통 조건 ${n} 추가금`, 'pv-add', { inputmode: 'decimal', placeholder: '5' })],
        ['memo', text(row, 'memo', `공통 조건 ${n} 메모`, 'pv-memo', { maxlength: 200 })],
      ];
    });

    syncNames();

    const marks = [];
    const unmark = () => {
      for (const el of marks.splice(0)) el.removeAttribute('aria-invalid');
    };
    /** 오류 field(`extra.2.fee` · `store_region.3`)의 칸에 표시하고 그 칸으로 가요. 빈 줄은 번호에서 빠져요. */
    const mark = field => {
      const [key, a, b] = String(field || '').split('.');
      let el = null;
      if (key === 'store_region') el = regionEls.get(a) || null;
      else if (F[key] && Array.isArray(F[key])) {
        const row = F[key].filter(r => !blankRow(r))[Number(a)];
        const m = row && els.get(row);
        el = m ? m[b] || Object.values(m)[0] : null;
      }
      if (!el) return;
      el.setAttribute('aria-invalid', 'true');
      marks.push(el);
      el.focus();
    };

    // 다른 곳에서 먼저 저장해 '다시 불러와 주세요'(409)라고 했으면 [다시 불러오기]가 또 묻지 않아요.
    let conflict = false;
    const saveBtn = h('button', { type: 'button', class: 'primary', id: 'pv-save' }, '설정 저장');
    saveBtn.addEventListener('click', async () => {
      unmark();
      const { body, err } = formBody(F, places.map(p => p.place_id));
      if (err) {
        mark(err.field);
        msg.tell(err.msg);
        return;
      }
      const big = bigAddQuestion(body);
      if (big && !(await askYes(big))) return;
      saveBtn.disabled = true;
      const mine = F;
      const sent = JSON.stringify(F);
      const n0 = cleared;
      let after;
      try {
        after = await api('PUT', '/price/conf', body);
      } catch (e) {
        saveBtn.disabled = false;
        if (e.status === 409 || e.code === 'price_conf_changed') {
          msg.tell(PV_MSG.CONFLICT);
          conflict = true;
        } else {
          mark(e.field);
          msg.tell(e.message + (e.field ? ` (${e.field})` : ''));
        }
        return;
      }
      forgetPrice();
      if (cleared !== n0) return;
      // 그사이 다른 메뉴에 다녀왔으면 지금 보이는 마디(shown)에 알리고 그려요.
      shown.msg.tell(PV_MSG.SAVED);
      if (JSON.stringify(F) === sent) {
        F = confForm(after);
        dirty = false;
      } else if (F === mine) {
        // 저장하는 사이 더 적은 것은 그대로 두고 판만 맞춰요: 다음 [설정 저장]이 '다른 곳에서 먼저 저장했어요'가 되지 않게요(점검
        // PCADMIN-5).
        F.v = after.v;
      }
      if (dirty) saveBtn.disabled = false;
      else shown.reload();
    });
    const reloadBtn = h('button', {
      type: 'button',
      on: {
        click: async () => {
          if (dirty && !conflict && !(await askYes(PV_MSG.RELOAD))) return;
          F = null;
          dirty = false;
          msg.textContent = '';
          sec.reload();
        },
      },
    }, '다시 불러오기');

    return h('div', { class: 'pv-conf' },
      h('h3', {}, '단가표 설정'),
      h('p', { class: 'sub' }, '추가금은 만원 단위로 적어요(3 = 3만 원, 0.5 = 5천 원). 빼 주는 금액은 앞에 -를 붙여요(-1 = 1만 원 빼기).'),
      h('p', { class: 'sub pv-memo-note' }, '메모는 판매사 [상담] 단가표 칸에도 그대로 보여요. 직원에게 보이면 안 되는 글은 적지 않아요.'),
      h('h4', {}, '매장 지역'),
      h('p', { class: 'sub' }, '매장마다 쓰는 시세표예요. 정하지 않은 매장은 서울 표를 써요. 단가표를 쓰지 않는 매장은 [안 씀]이에요. 서울·수도권 매장은 서울, 충청·아산 매장은 충청, 세종 매장은 세종을 골라요.'),
      regions,
      h('h4', {}, '기종 맞추기'),
      h('p', { class: 'sub' }, '상담 단말 이름으로 단가표 기종을 찾지 못할 때만 짝을 적어요. 단가표 기종 이름은 지금 단가표의 이름과 글자 하나까지 같아야 해요(칸을 누르면 지금 단가표의 이름이 나와요).'),
      nameLists,
      matches,
      h('h4', {}, '추가 조건(대리점 · 기종 · 요금제)'),
      h('p', { class: 'sub' }, '그 대리점에서 그 기종을 그 요금제로 개통할 때 더 받는 금액이에요(예: 85,000원 요금제면 15만 더). 대리점 목록은 [자료] ⑭ 장부 이름표에서 켜 둔 대리점이에요.'),
      extra,
      h('h4', {}, '공통 조건'),
      h('p', { class: 'sub' }, '할부 · 결합 미가입 · 역외 차감 · 기변 1년 미만처럼 상담에서 고르는 조건이에요. 통신사 · 대리점이 [모두]면 모두에 써요.'),
      conds,
      unsaved,
      h('div', { class: 'buttons' }, reloadBtn, saveBtn));
  }

  // 적던 설정이 있으면 다시 그리기가 실패해도 앞 몸을 그대로 둬요(점검 PCADMIN-5).
  sec.unsaved = () => (dirty ? 1 : 0);
  shown = sec;
  return sec;
}
