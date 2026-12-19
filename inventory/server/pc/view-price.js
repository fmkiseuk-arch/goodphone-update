// 판매 ④ 관리자 [자료] ⑯ 단가표(설계 5-4): 파일 올리기(요약 · 읽지 못한 줄 · 지난 판과 견준 것) · 지난 판([이 판 쓰기]) ·
// 설정(매장 지역 · 기종 맞추기 · 추가 조건(거래처 · 기종 · 요금제) · 공통 조건). 추가금은 만원으로 적고 원으로 저장해요.
// DOM은 h로만 만들고, 서버가 준 글은 모두 글자로만 넣어요.
import { api } from './api.js';
import { h, clear, askYes } from './dom.js';
import { fmtKst } from './logic.js';
import { bytesToBase64 } from './pk-logic.js';
import { forgetPrice } from './price-data.js';
import {
  CARS, TYPS, confForm, formBody, summaryLines, blankRow, tableLine, sizeText, fileCheck, upErrText,
} from './price-admin.js';

export const PV_MSG = Object.freeze({
  CONFLICT: '다른 곳에서 먼저 저장했어요. 다시 불러와 주세요',
  SAVED: '단가표 설정을 저장했어요',
  READ: '파일을 읽지 못했어요. 다시 골라 주세요',
  NO_TABLE: '아직 올린 단가표가 없어요',
});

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

/** ⑯ 단가표 마디(관리자만). section은 view-salesdata의 마디 만들기예요. → {el, body, msg, reload} */
export function priceSection(section) {
  /** 설정 입력 글(confForm 꼴). dirty면 마디를 다시 그려도 적던 것을 그대로 둬요. */
  let F = null;
  let dirty = false;
  /** 방금 올린 결과(다시 그려도 보여요). */
  let last = null;
  /** 줄 객체 → {칸: 입력 요소}. 저장 오류를 그 칸에 표시해요. */
  let els = new WeakMap();
  let regionEls = new Map();

  const sec = section('sdPrice', '⑯ 단가표', async (body, msg) => {
    const [tl, conf, pl, lists] = await Promise.all([
      api('GET', '/price-tables'),
      api('GET', '/price/conf'),
      api('GET', '/places'),
      api('GET', '/slips/lists').catch(() => ({ agencies: {} })),
    ]);
    if (!body.isConnected) return;
    if (!F || !dirty) F = confForm(conf);
    els = new WeakMap();
    regionEls = new Map();
    const parts = [uploadBox(msg)];
    if (last) parts.push(resultBox(last));
    parts.push(tablesBox(tl.tables || [], msg), confBox((pl.places || []).filter(p => p.active), lists.agencies || {}, msg));
    body.append(...parts);
  });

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
        msg.textContent = PV_MSG.READ;
        return;
      } finally {
        file.value = '';
      }
      if (bad) {
        msg.textContent = bad;
        return;
      }
      if (!(await askYes(`'${f.name}'을(를) 지금 단가표로 올릴까요? 올리면 상담·접수가 바로 이 판을 써요`))) return;
      btn.disabled = true;
      msg.textContent = '올리는 중이에요…';
      try {
        last = await api('POST', '/price-tables', { file: b64, name: [...f.name].slice(0, NAME_MAX).join('') });
      } catch (e) {
        btn.disabled = false;
        msg.textContent = upErrText(e);
        return;
      }
      forgetPrice();
      msg.textContent = `단가표 판 ${last.table_id}을(를) 올렸어요. 지금부터 이 판을 써요`;
      sec.reload();
    });
    return h('div', { class: 'row pv-up' }, btn, file,
      h('span', { class: 'sub' }, "엑셀 파일(.xlsx · .xlsm, 16MB까지)에서 '시세표 서울' · '시세표 충청' · '시세표 세종' 탭만 읽어요."));
  }

  /** 방금 올린 결과: 지역마다 수 · 견준 것 · 새/빠진 기종 · 읽지 못한 줄(앞 20개). */
  function resultBox(r) {
    const box = h('div', { class: 'pv-result', role: 'status' }, h('h3', {}, `방금 올린 단가표(판 ${r.table_id})`),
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
        h('ul', {}, list.map(s => h('li', {}, `${s.row}번 줄${s.col ? ` ${s.col}칸` : ''}: ${s.why}`)))));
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
      if (!(await askYes(`판 ${t.table_id}(${t.file_name})을(를) 지금 단가표로 쓸까요? 상담은 다시 열 때 이 판을 써요`))) return;
      try {
        await api('POST', `/price-tables/${t.table_id}/use`, {});
      } catch (e) {
        msg.textContent = e.message;
        return;
      }
      forgetPrice();
      msg.textContent = `판 ${t.table_id}을(를) 지금 단가표로 정했어요`;
      sec.reload();
    };
    box.append(h('div', { class: 'scroll' }, h('table', { class: 'pv-tables' },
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
    const touch = () => {
      dirty = true;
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

    /** 줄 목록 하나: 머리 · 줄마다 칸 · [빼기] · [줄 더하기]. cells(row, n) → [[칸 이름, 요소]]. */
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
          tbody.append(h('tr', {}, cs.map(([, el]) => h('td', {}, el)), h('td', {}, del)));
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

    const matches = list('matches', '기종 맞추기', ['상담 단말 이름', '단가표 기종 이름'], (row, n) => [
      ['dev', text(row, 'dev', `기종 맞추기 ${n} 상담 단말`, 'pv-name', { maxlength: 80 })],
      ['name', text(row, 'name', `기종 맞추기 ${n} 단가표 기종`, 'pv-name', { maxlength: 80 })],
    ]);

    const extra = list('extra', '추가 조건', ['통신사', '대리점', '단가표 기종 이름', '유형', '요금제 월정액(원)', '추가금(만원)', '메모'],
      (row, n) => {
        const ag = pick(`추가 조건 ${n} 대리점`, agencyOpts(row.car, row.agency, false), row.agency, v => {
          row.agency = v;
          touch();
        });
        const car = pick(`추가 조건 ${n} 통신사`, CARS.map(c => [c, c]), row.car, v => {
          row.car = v;
          if (!(agencies[v] || []).includes(row.agency)) row.agency = '';
          refill(ag, agencyOpts(v, row.agency, false), row.agency);
          touch();
        });
        return [
          ['car', car],
          ['agency', ag],
          ['name', text(row, 'name', `추가 조건 ${n} 기종`, 'pv-name', { maxlength: 80 })],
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

    const saveBtn = h('button', { type: 'button', class: 'primary', id: 'pv-save' }, '설정 저장');
    saveBtn.addEventListener('click', async () => {
      unmark();
      const { body, err } = formBody(F, places.map(p => p.place_id));
      if (err) {
        msg.textContent = err.msg;
        mark(err.field);
        return;
      }
      saveBtn.disabled = true;
      let after;
      try {
        after = await api('PUT', '/price/conf', body);
      } catch (e) {
        saveBtn.disabled = false;
        if (e.status === 409 || e.code === 'price_conf_changed') {
          msg.textContent = PV_MSG.CONFLICT;
        } else {
          msg.textContent = e.message + (e.field ? ` (${e.field})` : '');
          mark(e.field);
        }
        return;
      }
      F = confForm(after);
      dirty = false;
      forgetPrice();
      msg.textContent = PV_MSG.SAVED;
      sec.reload();
    });
    const reloadBtn = h('button', {
      type: 'button',
      on: {
        click: () => {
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
      h('p', { class: 'sub' }, '매장마다 쓰는 시세표예요. 정하지 않은 매장은 서울 표를 써요. 단가표를 쓰지 않는 매장은 [안 씀]이에요.'),
      regions,
      h('h4', {}, '기종 맞추기'),
      h('p', { class: 'sub' }, '상담 단말 이름으로 단가표 기종을 찾지 못할 때만 짝을 적어요.'),
      matches,
      h('h4', {}, '추가 조건(거래처 · 기종 · 요금제)'),
      h('p', { class: 'sub' }, '그 대리점에서 그 기종을 그 요금제로 개통할 때 더 받는 금액이에요(예: 85,000원 요금제면 15만 더).'),
      extra,
      h('h4', {}, '공통 조건'),
      h('p', { class: 'sub' }, '할부 · 결합 미가입 · 역외 차감 · 기변 1년 미만처럼 상담에서 고르는 조건이에요. 통신사 · 대리점이 [모두]면 모두에 써요.'),
      conds,
      h('div', { class: 'buttons' }, reloadBtn, saveBtn));
  }

  return sec;
}
