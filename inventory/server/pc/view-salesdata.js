// [자료] 탭(판매 ①, 개통실·관리자): ① 받기 ② 달라진 것, 관리자만 ③ 제로노트 주소 ④~⑫ 관리 값 고치기 ⑬ 파일로 넣기
// ⑭ 장부 이름표(판매 ②), 개통실·관리자 ⑮ 서식지(판매 ③, view-forms.js), 관리자 ⑯ 단가표(판매 ④, view-price.js).
// 마디마다 따로 읽고 따로 다시 그려요(한 마디가 실패해도 나머지는 보여요). 서버 글은 모두 글 마디로만 넣어요.
import { api } from './api.js';
import { h, clear, askYes, downloadBlob, toast } from './dom.js';
import {
  runText, runSummary, changeKindOf, changeText, GRID_COLS, gridRows, gridValue, hideItems, importAdmin,
  fmtKst, nameChoices, agencyRows, hideValue, exportAdmin, adminFileName, importQuestion, importBackupNote, sameJson,
} from './logic.js';
import { gridEditor } from './sales-grid.js';
import { sales, load } from './sales-data.js';
import { prepare } from './sales-calc.js';
import { formsSection } from './view-forms.js';
import { priceSection } from './view-price.js';

/** 받는 중이면 받기 기록을 다시 보는 간격. */
const POLL_MS = 3000;

/** 마디 하나: 제목 + (몸 밖에 남는 알림 글) + 몸. reload()가 몸만 다시 그려요.
 *  다시 그리기가 겹치면(빨리 두 번 저장 등) 마지막 것만 몸에 붙어요: 그리기에는 몸 대신 `append`·`isConnected`만
 *  있는 창을 주고, 더 새 그리기가 시작되면 앞 창은 붙이지 않고 `isConnected`도 거짓이에요(앞 그리기의 타이머도 멈춰요).
 *  못 그렸으면 그 까닭을 몸에 적어요. 저장 안 한 것이 있는 마디(unsaved)면 앞 몸을 도로 보여 주고 까닭은 알림 글에 붙여요(점검
 *  PCADMIN-5: 적던 칸과 [저장]이 사라지고 되돌릴 길이 없었어요).
 *  사람이 누른 일의 답은 msg.tell(글)로 적어요: [저장]은 긴 표 아래에, 알림 글은 그 위에 있어서 화면 밖이면 저장됐는지 틀렸는지 못
 *  봤어요(점검 LEFT-18). 그때는 잠깐 뜨는 알림(news)으로도 보여요. 저절로 바뀌는 글은 알림이 뜨지 않게 textContent로만 적어요. */
function section(id, title, draw) {
  const msg = h('p', { class: 'sub', id: `${id}Msg`, role: 'status' });
  msg.tell = (text, news = text) => {
    msg.textContent = text;
    const at = msg.getBoundingClientRect();
    if (at.top < 0 || at.bottom > window.innerHeight) toast(news);
  };
  const body = h('div', { class: 'section-body' });
  let gen = 0;
  // 끝까지 그린 마지막 몸.
  let drawn = [];
  const reload = async () => {
    const my = ++gen;
    clear(body);
    const view = {
      append: (...nodes) => {
        if (my === gen) body.append(...nodes);
      },
      get isConnected() {
        return my === gen && body.isConnected;
      },
    };
    try {
      await draw(view, msg);
      if (my === gen) drawn = [...body.childNodes];
    } catch (e) {
      if (my !== gen) return;
      if (drawn.length && sec.unsaved && sec.unsaved() > 0) {
        body.replaceChildren(...drawn);
        const why = `화면을 다시 읽지 못했어요: ${e.message}`;
        msg.tell([msg.textContent, why].filter(Boolean).join(' · '), why);
        return;
      }
      body.append(h('p', { class: 'error' }, e.message));
    }
  };
  const sec = { el: h('section', { class: 'settings sd', id }, h('h2', {}, title), msg, body), body, msg, reload };
  return sec;
}

/** 받기 기록 표: 줄마다 시작 · 누가 · 결과 · 걸린 시간 · 받기 수 · 달라진 것, 문제 글은 그 줄 아래 작은 글. */
function runsTable(runs, now) {
  if (!runs.length) return h('p', { class: 'empty' }, '아직 받은 기록이 없어요');
  const rows = [];
  for (const r of runs) {
    const t = runText(r, now);
    const bad = r.result === 'failed' || r.result === 'partial';
    rows.push(h('tr', { class: bad ? 'sd-bad' : null, 'data-run': r.run },
      h('td', {}, t.when),
      h('td', {}, t.who),
      h('td', { class: 'sd-res' }, t.result),
      h('td', {}, t.took),
      h('td', {}, t.calls),
      h('td', {}, r.result === 'failed' || r.result === 'running' ? '' : `${r.changes ?? 0}줄`)));
    const problems = Array.isArray(r.problems) ? r.problems : [];
    if (problems.length) {
      const td = h('td', {}, problems.map(p => h('div', {}, String(p))));
      td.colSpan = 6;
      rows.push(h('tr', { class: 'sd-prob' }, td));
    }
  }
  return h('div', { class: 'scroll' }, h('table', { class: 'sd-runs' },
    h('thead', {}, h('tr', {}, ['시작', '누가', '결과', '걸린 시간', '받기', '달라진 것'].map(x => h('th', {}, x)))),
    h('tbody', {}, rows)));
}

/** 달라진 것 표: 통신사 · 종류 · 이름 · 내용. */
function changesTable(lines) {
  if (!lines.length) return h('p', { class: 'empty' }, '달라진 것이 없어요');
  return h('table', { class: 'sd-chg' },
    h('thead', {}, h('tr', {}, ['통신사', '종류', '이름', '내용'].map(x => h('th', {}, x)))),
    h('tbody', {}, lines.map(l => {
      const c = changeText(l);
      return h('tr', {}, h('td', {}, c.car), h('td', {}, c.what), h('td', {}, c.name), h('td', {}, c.text));
    })));
}

/** 달라진 것의 종류 단추(전체 다음 차례). '그 밖'은 전체에서만 보여요. */
const CHANGE_KINDS = ['공시', '출고가', '새 단말', '빠진 것'];

/** 종류 단추 줄 + 표. 고른 종류(kind, null = 전체)는 onPick으로 알려 다음 받기에도 지켜요. */
function changesView(lines, kind, onPick) {
  const area = h('div', {});
  const draw = k => {
    const shown = k ? lines.filter(l => changeKindOf(l) === k) : lines;
    const button = (label, value) => h('button', {
      type: 'button', class: value === k ? 'chip on' : 'chip', 'aria-pressed': value === k ? 'true' : 'false',
      'data-kind': value ?? 'all',
      on: { click: () => { onPick(value); draw(value); } },
    }, `${label} ${value ? lines.filter(l => changeKindOf(l) === value).length : lines.length}`);
    area.replaceChildren(
      lines.length ? h('div', { class: 'row sd-kinds' }, button('전체', null), CHANGE_KINDS.map(x => button(x, x))) : '',
      lines.length && !shown.length ? h('p', { class: 'empty' }, '이 종류는 달라진 것이 없어요') : changesTable(shown));
  };
  draw(kind);
  return area;
}

/** 받기를 고르는 칸의 글. */
function runOption(r) {
  const t = runText(r, 0);
  return `${t.when} · ${t.result} · 달라진 것 ${r.changes ?? 0}줄`;
}

/** ④~⑫ 표 마디: [id, 제목, 키, 설명]. ⑥ 보이기·숨기기와 ⑬ 파일로 넣기는 따로 그려요. */
const GRID_SECTIONS = [
  ['sdSet', '④ 통신사별 기본값', 'set', '주요 요금제는 요금제 이름 일부나 월요금, 추가지원금은 금액(예: 15만), 보험 기본은 보험 계열, 새 항목 보이기는 Y·N(빈 칸은 Y)이에요.'],
  ['sdNote', '⑤ 날 수', 'note', '고객 안내에 쓰는 날 수예요. 숫자만 적어요.'],
  ['sdAdds', '⑦ 부가서비스 칸', 'adds', '자료에 있는 부가는 월요금을 자료 값으로 맞춰요. 보이기를 끄면 상담에서 빠져요.'],
  ['sdIns', '⑧ 보험 분류', 'insfix', '흐린 글은 자동으로 정한 값이에요. 바꿀 칸만 적고, 비우면 자동 값을 써요.'],
  ['sdCombos', '⑨ 결합 할인 표', 'combos', '속도 칸은 금액(원) 또는 30% 꼴, 없으면 비워요. 사용을 끄면 상담에서 빠져요.'],
  ['sdCardx', '⑩ 카드 신청 주소', 'cardx', '카드는 통신사|제휴카드|이름(또는 DC카드) 꼴이에요. 주소를 비우면 자료의 주소를 써요.'],
  ['sdXdev', '⑪ 직접 넣는 단말', 'xdev', '제로노트에 없는 단말을 직접 넣어요. 출고가는 원이에요.'],
  ['sdXsup', '⑫ 직접 넣는 공시', 'xsup', '단말은 모델명이나 펫네임, 요금제 칸은 이름 일부나 월요금(비우면 모든 요금제)이에요.'],
];

const HIDE_KINDS = ['단말', '요금제', '카드', '보험', '부가', '유선'];
const HIDE_CARS = [['SKT', 'SK'], ['KT', 'KT'], ['LGUPLUS', 'LG']];
const HIDE_WCARS = [['SKB', 'SK 유선'], ['KT', 'KT 유선'], ['LGUPLUS', 'LG 유선']];

/** ④~⑫ · ⑭ 표를 연 뒤 다른 PC · 다른 탭이 그 표를 저장했을 때(점검 PCADMIN-8 · SRVSALES-9 · SEAMPC-6): 저장하지 않고, 적던 줄은 그대로 둬요. */
const GRID_CHANGED = '다른 곳에서 먼저 저장했어요. 이 표를 적어 둔 뒤 화면을 다시 열어 주세요';

const cellText = v => (v === null || v === undefined ? '' : String(v));

/** ⑧ 보험 줄: 자료의 보험 전부(insfix·숨김 없이 계산한 자동 값을 흐린 글로) + 자료에 없는 고친 줄. */
function insRows(vals) {
  let auto = [];
  if (sales.snap) {
    try {
      auto = prepare(sales.snap, { ...vals, insfix: {}, hide: { ...(vals.hide || {}), 보험: [] } }).adm.ins;
    } catch {
      auto = [];
    }
  }
  const keyOf = r => `${r[0]}|${r[2]}`;
  const phOf = new Map(auto.map(r => [keyOf(r), ['', cellText(r[1]), cellText(r[3]), cellText(r[4]), cellText(r[5]), cellText(r[6])]]));
  const rows = gridRows('insfix', vals.insfix, auto.map(keyOf));
  return { rows, ph: rows.map(r => phOf.get(r[0]) || null) };
}

/** 관리자만: ④~⑬. 관리 값은 GET sales/admin으로 한 번 읽고, 저장한 키만 바꿔 그 마디를 다시 그려요. */
function adminSections() {
  let vals = {};
  const saveKey = async (key, value, msg) => {
    try {
      await api('PUT', `/sales/admin/${key}`, { value });
    } catch (e) {
      msg.tell(e.message);
      return false;
    }
    vals[key] = value;
    // 상담 화면이 새 값으로 계산하도록 자료를 다시 받은 뒤에 '저장했어요'를 보여요.
    await load({ force: true });
    msg.tell('저장했어요');
    return true;
  };

  const grids = GRID_SECTIONS.map(([id, title, key, note]) => {
    let grid = null;
    const sec = section(id, title, async (body, msg) => {
      grid = null;
      // 이 표를 그린 값(과 여기서 보냈는데 답을 못 받은 값). 서버 값이 이 가운데 없으면 다른 곳에서 먼저 저장한 거예요.
      let mine = [vals[key]];
      let rows = gridRows(key, vals[key]);
      let ph = null;
      if (key === 'insfix') ({ rows, ph } = insRows(vals));
      const fixedRows = key === 'set' || key === 'note' || key === 'insfix';
      body.append(h('p', { class: 'sub' }, note));
      if (key === 'insfix' && !rows.length) {
        body.append(h('p', { class: 'empty' }, '자료를 아직 받지 않아서 보험 줄이 없어요'));
        return;
      }
      grid = gridEditor({
        cols: GRID_COLS[key], rows, ph, fixedRows,
        onSave: async (r, saved) => {
          const g = gridValue(key, r);
          if (g.error) {
            msg.tell(g.error);
            return;
          }
          // 저장은 표를 통째로 바꿔요. 바로 앞에 다시 읽어 견줘서, 다른 곳이 넣은 줄을 말없이 지우지 않아요.
          let fresh;
          try {
            fresh = (await api('GET', '/sales/admin')).values || {};
          } catch (e) {
            msg.tell(e.message);
            return;
          }
          if (!mine.some(v => sameJson(v, fresh[key]))) {
            msg.tell(GRID_CHANGED);
            return;
          }
          mine.push(g.value);
          if (!(await saveKey(key, g.value, msg))) return;
          mine = [g.value];
          // 저장하는 사이 더 적은 줄이 있으면 다시 그리지 않아요(그 줄이 사라져요).
          if (!saved()) sec.reload();
        },
      });
      body.append(grid);
    });
    sec.unsaved = () => (grid ? grid.unsaved() : 0);
    return sec;
  });

  // ⑥이 그려지면 채워요: 아직 저장하지 않은 체크가 있는지, 지금 고른 종류·통신사·찾기 글 그대로 목록만 다시 그리기.
  let hideDirty = () => false;
  let hideRedraw = () => {};
  // ⑥에서 저장된 것과 다르게 바꾸고 아직 저장하지 않은 체크 수(떠날 때 물어요).
  let hideUnsaved = () => 0;

  const hide = section('sdHide', '⑥ 보이기·숨기기', async (body, msg) => {
    const kind = h('select', { id: 'sdHideKind', 'aria-label': '종류' }, HIDE_KINDS.map(k => h('option', { value: k }, k)));
    const car = h('select', { id: 'sdHideCar', 'aria-label': '통신사' });
    const find = h('input', { id: 'sdHideFind', type: 'text', autocomplete: 'off', placeholder: '찾기', 'aria-label': '찾기' });
    const list = h('ul', { class: 'checks sd-hide' });
    const count = h('span', { class: 'sub' });
    let items = [];
    const pending = new Map();
    const hiddenNow = () => new Set(((vals.hide || {})[kind.value]) || []);
    const fillCars = () => {
      clear(car);
      for (const [v, t] of kind.value === '유선' ? HIDE_WCARS : HIDE_CARS) car.append(h('option', { value: v }, t));
    };
    const draw = () => {
      clear(list);
      const hid = hiddenNow();
      const q = find.value.trim().toLowerCase();
      const visible = it => (pending.has(it.key) ? pending.get(it.key) : !hid.has(it.key));
      for (const it of items) {
        if (q && !it.label.toLowerCase().includes(q)) continue;
        const box = h('input', { type: 'checkbox', checked: visible(it), 'aria-label': `보이기 ${it.label}` });
        box.addEventListener('change', () => {
          pending.set(it.key, box.checked);
          countText();
        });
        list.append(h('li', {}, h('label', { class: 'inline' }, box, ` ${it.label}`)));
      }
      if (!items.length) list.append(h('li', { class: 'empty' }, sales.snap ? '이 종류·통신사 항목이 없어요' : '자료를 아직 받지 않아서 목록이 없어요'));
      countText();
    };
    const countText = () => {
      const hid = hiddenNow();
      const n = items.filter(it => !(pending.has(it.key) ? pending.get(it.key) : !hid.has(it.key))).length;
      count.textContent = `${items.length}개 중 ${n}개 숨김`;
    };
    const pick = () => {
      pending.clear();
      items = hideItems(sales.snap, kind.value, car.value);
      draw();
    };
    kind.addEventListener('change', () => {
      fillCars();
      pick();
    });
    car.addEventListener('change', pick);
    find.addEventListener('input', draw);
    const save = async () => {
      // 누른 때의 종류와 체크만 저장해요. 답을 기다리는 사이 다른 종류를 고르거나 더 바꾼 체크는 섞이지 않고 그대로 남아요(점검
      // PCADMIN-5: 누른 바로 뒤 종류를 바꾸면 '저장했어요'라면서 저장되지 않았어요).
      const at = kind.value;
      const sent = new Map(pending);
      // 화면을 연 뒤 받기(또는 다른 창)가 숨긴 항목이 다시 보이지 않게, 저장 바로 앞에 관리 값을 다시 읽고
      // 여기서 바꾼 체크만 얹어요(실무자 점검 ADMIN-5).
      let fresh;
      try {
        fresh = (await api('GET', '/sales/admin')).values || {};
      } catch (e) {
        msg.tell(e.message);
        return;
      }
      vals = fresh;
      if ((await saveKey('hide', hideValue(vals.hide, at, sent), msg)) && kind.value === at) {
        for (const [key, on] of sent) if (pending.get(key) === on) pending.delete(key);
      }
      if (!body.isConnected) return;
      items = hideItems(sales.snap, kind.value, car.value);
      draw();
    };
    hideDirty = () => pending.size > 0;
    hideUnsaved = () => {
      const hid = hiddenNow();
      return [...pending].filter(([k, on]) => on === hid.has(k)).length;
    };
    hideRedraw = () => {
      if (!body.isConnected) return;
      items = hideItems(sales.snap, kind.value, car.value);
      draw();
    };
    fillCars();
    body.append(
      h('p', { class: 'sub' }, '끄면 상담 화면에서 빠져요. 다른 종류·통신사로 바꾸기 전에 [저장]을 눌러요.'),
      h('div', { class: 'row' }, kind, car, find, count),
      list,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장')));
    pick();
  });

  hide.unsaved = () => hideUnsaved();
  const tables = [['hide', hide], ...GRID_SECTIONS.map(([, , key], i) => [key, grids[i]])];
  /** 그 키들의 표(④~⑫). 키를 안 주면 모두예요. */
  const tablesOf = keys => tables.filter(([key]) => !keys || keys.includes(key)).map(([, sec]) => sec);
  /** 그 표들에서 고치고 아직 저장하지 않은 줄 · 체크 수. */
  const unsavedIn = keys => tablesOf(keys).reduce((n, sec) => n + sec.unsaved(), 0);
  /** 관리 값을 다시 읽고 그 표들만 다시 그려요. ⑬은 넣은 키를 줘요: 다른 표에 적던 줄이 말없이 사라졌어요(점검 SEAMPC-5). */
  const reloadAll = async keys => {
    vals = (await api('GET', '/sales/admin')).values || {};
    await Promise.all(tablesOf(keys).map(sec => sec.reload()));
  };

  const importer = section('sdImport', '⑬ 파일로 넣기', async (body, msg) => {
    const saveFile = made => downloadBlob(new Blob([made.text], { type: 'application/json' }), made.name);
    // 지금 관리 값(④~⑫)을 [파일로 넣기]가 그대로 받는 파일로 내려받아요(실무자 점검 ADMIN-8). 못 읽으면 던져요.
    // 내려받은 글과 파일 이름을 돌려줘요.
    const backup = async () => {
      const values = (await api('GET', '/sales/admin')).values || {};
      const made = { text: exportAdmin(values), name: adminFileName(Date.now()) };
      saveFile(made);
      return made;
    };
    // 넣기 앞에 받아 둔 값. 브라우저가 저절로 내려받기를 막았거나 저장을 취소했어도 화면은 알 수 없어서, 넣은 뒤(멈췄을
    // 때도) 파일 이름을 알리고 그 자리에서 다시 받게 들고 있어요(새 눈 점검 ADMIN-8). 이 화면을 떠나면 사라져요.
    let before = null;
    const beforeNote = h('p', { class: 'sub', id: 'sdBackupNote' });
    const beforeRow = h('div', { class: 'row' },
      h('button', { type: 'button', id: 'sdBackupAgain', on: { click: () => before && saveFile(before) } }, '넣기 전 값 다시 내려받기'));
    beforeNote.hidden = true;
    beforeRow.hidden = true;
    const showBefore = () => {
      beforeNote.textContent = importBackupNote(before.name);
      beforeNote.hidden = false;
      beforeRow.hidden = false;
    };
    const saveNow = async () => {
      try {
        await backup();
      } catch (e) {
        msg.tell(`지금 값을 내려받지 못했어요: ${e.message}`);
        return;
      }
      msg.tell('지금 값을 파일로 내려받았어요');
    };
    const file = h('input', { id: 'sdFile', type: 'file', 'aria-label': '관리 값 파일' });
    file.accept = '.json,application/json';
    // 브라우저 기본 파일 칸 글(영어)은 숨기고 한국어 버튼으로 열어요.
    file.hidden = true;
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      let text = '';
      try {
        text = await f.text();
      } catch {
        msg.tell('파일을 읽지 못했어요');
        return;
      } finally {
        file.value = '';
      }
      const got = importAdmin(text);
      if (got.error) {
        msg.tell(got.error);
        return;
      }
      const keys = got.puts.map(([key]) => key);
      const lost = unsavedIn(keys);
      if (!(await askYes(importQuestion(got.puts) + (lost ? ` 저장 안 한 줄 ${lost}개가 없어져요.` : '')))) return;
      // 넣기 바로 앞에 지금 값을 파일로 내려받아 둬요. 내려받지 못했으면 넣지 않아요(되돌릴 파일이 없으니까요).
      try {
        before = await backup();
      } catch (e) {
        msg.tell(`지금 값을 내려받지 못해서 파일 값을 넣지 않았어요: ${e.message}`);
        return;
      }
      showBefore();
      let done = 0;
      for (const [key, value] of got.puts) {
        try {
          await api('PUT', `/sales/admin/${key}`, { value });
        } catch (e) {
          msg.tell(`${key}에서 멈췄어요: ${e.message}${done ? ` (앞의 ${done}가지는 넣었어요)` : ''}`);
          if (done) await reloadAll(keys.slice(0, done)).catch(() => {});
          load({ force: true });
          return;
        }
        done += 1;
      }
      await load({ force: true });
      msg.tell(`${done}가지를 넣었어요`);
      await reloadAll(keys).catch(e => {
        msg.tell(e.message);
      });
    });
    body.append(
      h('p', { class: 'sub' }, '가게 처음 값 파일(.json)을 골라 한 번에 넣어요. 파일에 있는 항목만 바뀌어요.'),
      h('p', { class: 'sub' }, '넣기 바로 앞에 지금 값(④~⑫)을 파일(goodphone-admin-날짜-시각.json)로 먼저 내려받아 둬요. 되돌리려면 그 파일을 [파일로 넣기]로 다시 넣어요.'),
      h('div', { class: 'row' },
        h('button', { type: 'button', id: 'sdExport', on: { click: saveNow } }, '지금 값 내려받기'),
        h('button', { type: 'button', class: 'primary', on: { click: () => file.click() } }, '파일로 넣기'), file),
      beforeNote, beforeRow);
  });

  return {
    els: [grids[0].el, grids[1].el, hide.el, ...grids.slice(2).map(g => g.el), importer.el],
    reload: async () => {
      importer.reload();
      try {
        await load();
      } catch {
        // 자료가 없어도 관리 값은 고칠 수 있어요.
      }
      await reloadAll();
    },
    // 받기가 끝났을 때: 서버가 새 항목을 숨겼을 수 있어서 ⑥만 새 값으로 다시 그려요(ADMIN-5). 저장하지 않은 체크가
    // 있으면 그대로 둬요(저장할 때 다시 읽어요). ④~⑫ 표는 적던 줄이 있을 수 있어서 다시 그리지 않아요.
    fetched: async () => {
      if (hideDirty()) return;
      let fresh;
      try {
        fresh = (await api('GET', '/sales/admin')).values || {};
      } catch {
        return;
      }
      await load({ force: true });
      if (hideDirty()) return;
      vals = fresh;
      hideRedraw();
    },
    /** ④~⑫에서 고치고 아직 저장하지 않은 줄 · 체크 수. */
    unsaved: () => unsavedIn(),
  };
}

/** 장부 이름표 종류(약속 1-4 표 차례)와 단추 글. */
const NAME_KINDS = [
  ['store', '매장'], ['agency', '대리점'], ['device', '단말'], ['plan', '요금제'], ['benefit', '혜택'], ['ins', '보험'],
  ['add', '부가'], ['wired', '유선'], ['wtype', '유선 유형'], ['route', '판매루트'],
];
const NAME_NOTES = {
  store: '우리 매장마다 장부의 매장 글을 적어요. 장부의 권역 식이 이 글로 찾아요.',
  agency: '통신사마다 쓰는 대리점을 켜요. 켠 대리점만 접수 칸에서 고를 수 있어요.',
  device: "우리 이름은 '통신사|단말 코드'예요. 장부 이름은 요금제 탭의 짧은 이름(예: S942_256)이에요.",
  plan: "우리 이름은 '통신사|요금제'예요. 장부 요금제 탭과 똑같은 이름이어야 장부 식이 찾아요.",
  benefit: "우리 이름은 '통신사|혜택'이에요. 장부의 짧은 이름을 적어요.",
  ins: "우리 이름은 '통신사|보험'이에요. 장부의 짧은 이름을 적어요.",
  add: "우리 이름은 '통신사|부가'예요. 장부의 짧은 이름을 적어요.",
  wired: "우리 이름은 '유선 통신사|상품'(SKB·KT·LGUPLUS·ETC)이에요.",
  wtype: '동판 · 재약정 · 단품 · 번들의 장부 글을 적어요.',
  route: '판매루트 목록이에요. 접수 칸에는 가나다 차례로 보여요.',
};

/** ⑭ 한 종류의 줄들을 견줄 글. 서버는 우리 이름 차례로 주고 화면은 적은 차례라 차례는 보지 않고, 같은 우리 이름은 서버처럼 나중 줄만 봐요. */
const namesKey = rows => JSON.stringify([...new Map((rows || []).map(([a, b]) => [String(a), String(b)]))].sort(([a], [b]) => (a < b ? -1 : 1)));

/** ⑭ 장부 이름표(판매 ② 설계 5-5 · 약속 1-4, 관리자): 종류를 골라 [우리 이름 | 장부 이름] 표를 고쳐 [저장].
 *  장부 이름은 직접 적거나 장부 목록에서 골라요. 위의 '장부 이름이 없는 값'을 누르면 그 값으로 줄이 생겨요.
 *  대리점은 장부 목록의 대리점을 통신사마다 켜고 꺼요. */
function namesSection() {
  let kind = 'store';
  let data = null;
  let places = [];
  let rows = null;
  let agencyOn = null;
  let dirty = false;
  // 이 종류를 그린 값(과 여기서 보냈는데 답을 못 받은 값). 서버 값이 이 가운데 없으면 다른 곳에서 먼저 저장한 거예요(④~⑫와 같아요).
  let mine = [];
  // 받은 장부 목록을 지금 보이는 표에 넣어요. 적는 칸은 그대로 둬요: 표를 통째로 다시 그리면 커서가 사라져 치던 글이 끊겼어요.
  let newLists = () => {};

  const placeName = id => {
    const p = places.find(x => String(x.place_id) === String(id));
    return p ? String(p.name) : String(id);
  };
  const startKind = () => {
    rows = ((data && data.names && data.names[kind]) || []).map(r => [String(r[0]), String(r[1])]);
    agencyOn = new Set(agencyRows(data && data.lists, (data && data.names && data.names.agency) || [])
      .filter(r => r.on).map(r => r.key));
    dirty = false;
    mine = [namesKey(data && data.names && data.names[kind])];
  };

  const sec = section('sdNames', '⑭ 장부 이름표', async (body, msg) => {
    data = await api('GET', '/ledger/names');
    try {
      const l = await api('GET', '/slips/lists');
      places = (l && l.as && Array.isArray(l.as.places)) ? l.as.places : [];
    } catch {
      places = [];
    }
    startKind();
    const head = h('div', { class: 'row ln-head' });
    const kinds = h('div', { class: 'choices ln-kinds', role: 'group', 'aria-label': '이름표 종류' });
    const area = h('div', { class: 'ln-area' });

    const paintHead = () => {
      const fetchNow = h('button', {
        type: 'button',
        on: {
          click: async () => {
            fetchNow.disabled = true;
            try {
              const r = await api('POST', '/ledger/lists/fetch', {});
              data.lists = r.lists;
              data.lists_at = r.lists_at;
              msg.tell('장부 목록을 받았어요');
            } catch (e) {
              msg.tell(e.message);
              fetchNow.disabled = false;
              return;
            }
            newLists();
          },
        },
      }, '장부 목록 지금 받기');
      clear(head).append(
        h('span', { class: 'sub ln-lists-at' },
          data.lists_at ? `장부 목록 받은 때: ${fmtKst(data.lists_at)}` : '장부 목록을 아직 받지 않았어요'),
        fetchNow);
    };
    const paintKinds = () => {
      clear(kinds).append(...NAME_KINDS.map(([k, label]) => h('button', {
        type: 'button', class: k === kind ? 'on' : null, 'aria-pressed': k === kind ? 'true' : 'false',
        on: {
          click: async () => {
            if (k === kind) return;
            if (dirty && !(await askYes('저장하지 않은 줄이 있어요. 버리고 다른 종류를 볼까요?'))) return;
            kind = k;
            startKind();
            msg.textContent = '';
            paintKinds();
            paintArea();
          },
        },
      }, label)));
    };

    /** 지금 표에 적은 것(저장 답이 온 뒤 누른 때와 견줘요). */
    const typedNow = () => JSON.stringify([rows, [...agencyOn].sort()]);
    // 저장하는 동안 [저장]과 종류 단추를 잠가요: 빨리 두 번 눌러도 한 번만 보내고, 답이 오기 전에 다른 종류에 다녀와 저장하기 전 이름을
    // 보거나(그대로 저장하면 되돌아가요) 물음 창이 떠 있는 사이 표가 새로 그려져 보이는 표와 보내는 종류가 달라지지 않게요(점검 PCADMIN-5).
    let saving = false;
    const lock = (on, btn) => {
      saving = on;
      for (const b of [...kinds.childNodes, btn]) if (b) b.disabled = on;
    };
    const save = async ev => {
      if (saving) return;
      let out;
      if (kind === 'agency') {
        out = agencyRows(data.lists, data.names.agency || []).filter(r => agencyOn.has(r.key)).map(r => [r.key, r.agency]);
      } else {
        const filled = rows.map(([a, b]) => [a.trim(), b.trim()]).filter(([a, b]) => a || b);
        for (const el of area.querySelectorAll('[aria-invalid]')) el.removeAttribute('aria-invalid');
        const half = rows.findIndex(([a, b]) => !a.trim() !== !b.trim());
        if (half >= 0) {
          // 긴 표의 어느 줄인지 보이게 빈 칸을 빨갛게 표시하고 커서를 넣어요(⑮ 서식지 설정과 같아요). 채우면 지워요(blankFixed).
          const cell = area.querySelectorAll('table.ln-rows tbody tr')[half]
            .querySelector(rows[half][0].trim() ? 'input.ln-ledger' : 'input.ln-ours, select.ln-ours-store');
          cell.setAttribute('aria-invalid', 'true');
          cell.focus();
          msg.tell('우리 이름과 장부 이름을 둘 다 적어 주세요');
          return;
        }
        out = filled;
      }
      const btn = ev && ev.currentTarget;
      lock(true, btn);
      const at = kind;
      const sent = typedNow();
      try {
        // 저장은 이 종류를 통째로 바꿔요. 바로 앞에 다시 읽어 견줘서, 다른 곳이 더한 줄을 말없이 지우지 않아요(점검 SEAMPC-6).
        const fresh = (await api('GET', '/ledger/names')).names || {};
        if (!mine.includes(namesKey(fresh[at]))) {
          msg.tell(GRID_CHANGED);
          lock(false, btn);
          return;
        }
        mine.push(namesKey(out));
        const r = await api('PUT', `/ledger/names/${encodeURIComponent(at)}`, { rows: out });
        msg.tell(`저장했어요(${r.n}줄)`);
      } catch (e) {
        msg.tell(e.message);
        lock(false, btn);
        return;
      }
      mine = [namesKey(out)];
      // 저장하는 사이 더 적은 줄이 있으면 다시 그리지 않아요(그 줄이 사라져요, 점검 PCADMIN-5).
      if (typedNow() !== sent) {
        data.names[at] = out;
        lock(false, btn);
        return;
      }
      dirty = false;
      await sec.reload();
    };

    const agencyArea = () => {
      newLists = () => {
        paintHead();
        paintArea();
      };
      const list = agencyRows(data.lists, data.names.agency || []);
      if (!list.length) return h('p', { class: 'empty' }, '장부 목록을 받으면 대리점이 보여요');
      return h('div', { class: 'scroll' }, h('table', { class: 'ln-agency' },
        h('thead', {}, h('tr', {}, ['통신사', '대리점', '켜기'].map(t => h('th', {}, t)))),
        h('tbody', {}, list.map(r => h('tr', {},
          h('td', {}, r.car),
          h('td', {}, r.agency),
          h('td', {}, h('input', {
            type: 'checkbox', checked: agencyOn.has(r.key), 'aria-label': `${r.car} ${r.agency} 켜기`,
            on: {
              change: ev => {
                if (ev.target.checked) agencyOn.add(r.key);
                else agencyOn.delete(r.key);
                dirty = true;
              },
            },
          })))))));
    };

    const rowsArea = () => {
      const blankFixed = ev => ev.target.removeAttribute('aria-invalid');
      const tbody = h('tbody', { on: { input: blankFixed, change: blankFixed } });
      let choices = nameChoices(kind, data.lists);
      /** 그 줄의 장부 이름을 장부 목록에서 고르는 칸(목록이 없으면 null). */
      const pickCell = (row, ledger) => (choices.length ? h('select', {
        class: 'ln-pick', 'aria-label': '장부 목록에서 고르기',
        on: {
          change: ev => {
            if (!ev.target.value) return;
            ledger.value = ev.target.value;
            ledger.removeAttribute('aria-invalid');
            row[1] = ev.target.value;
            dirty = true;
          },
        },
      }, h('option', { value: '' }, '장부 목록에서'), choices.map(c => h('option', { value: c }, c))) : null);
      newLists = () => {
        paintHead();
        choices = nameChoices(kind, data.lists);
        tbody.querySelectorAll('.ln-ledger-cell').forEach((cell, i) => {
          const [ledger, old] = cell.childNodes;
          if (old) old.remove();
          const pick = pickCell(rows[i], ledger);
          if (pick) cell.append(pick);
        });
      };
      const paintRows = () => {
        clear(tbody).append(...rows.map((row, i) => {
          const ours = kind === 'store'
            ? h('select', {
              class: 'ln-ours-store', 'aria-label': '우리 매장',
              on: { change: ev => { row[0] = ev.target.value; dirty = true; } },
            },
            h('option', { value: '', selected: row[0] === '' }, '매장 고르기'),
            places.map(p => h('option', { value: String(p.place_id), selected: String(p.place_id) === row[0] }, String(p.name))),
            row[0] && !places.some(p => String(p.place_id) === row[0])
              ? h('option', { value: row[0], selected: true }, row[0]) : null)
            : h('input', {
              type: 'text', class: 'ln-ours', maxlength: 100, autocomplete: 'off', value: row[0], 'aria-label': '우리 이름',
              on: { input: ev => { row[0] = ev.target.value; dirty = true; } },
            });
          const ledger = h('input', {
            type: 'text', class: 'ln-ledger', maxlength: 100, autocomplete: 'off', value: row[1], 'aria-label': '장부 이름',
            on: { input: ev => { row[1] = ev.target.value; dirty = true; } },
          });
          return h('tr', {},
            h('td', {}, ours),
            h('td', {}, h('div', { class: 'row ln-ledger-cell' }, ledger, pickCell(row, ledger))),
            h('td', {}, h('button', {
              type: 'button',
              on: { click: () => { rows.splice(i, 1); dirty = true; paintRows(); } },
            }, '빼기')));
        }));
      };
      paintRows();
      const have = new Set(rows.map(r => r[0]));
      const needed = ((data.needed && data.needed[kind]) || []).filter(v => !have.has(v));
      const neededBox = needed.length ? h('div', { class: 'row ln-needed' },
        h('span', { class: 'sub' }, '장부 이름이 없는 값:'),
        needed.map(v => h('button', {
          type: 'button', class: 'chip',
          on: {
            click: ev => {
              rows.push([v, '']);
              dirty = true;
              ev.target.remove();
              paintRows();
              const last = tbody.querySelector('tr:last-child input.ln-ledger');
              if (last) last.focus();
            },
          },
        }, kind === 'store' ? placeName(v) : v))) : null;
      return h('div', {},
        neededBox,
        h('div', { class: 'scroll' }, h('table', { class: 'ln-rows' },
          h('thead', {}, h('tr', {}, ['우리 이름', '장부 이름', ''].map(t => h('th', {}, t)))),
          tbody)),
        h('button', {
          type: 'button',
          on: {
            click: () => {
              rows.push(['', '']);
              dirty = true;
              paintRows();
            },
          },
        }, '줄 더하기'));
    };

    const paintArea = () => {
      clear(area).append(
        h('p', { class: 'sub' }, NAME_NOTES[kind]),
        kind === 'agency' ? agencyArea() : rowsArea(),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장')));
    };

    paintHead();
    paintKinds();
    paintArea();
    body.append(
      h('p', { class: 'sub' }, '장부의 식은 장부가 쓰는 짧은 이름으로 찾아요. 이름표가 비어도 접수는 되고, 그 칸에는 우리 이름이 그대로 들어가요.'),
      head, kinds, area);
  });
  sec.unsaved = () => (dirty ? 1 : 0);
  return sec;
}

export async function renderSalesData(root, ctx) {
  const admin = ctx.session.role === 'admin';
  let pollTimer = null;
  let wasRunning = false;
  let chosenRun = null;
  let chosenKind = null;
  // 받기가 끝난 것을 봤을 때 부를 것(관리자: ⑥ 보이기·숨기기를 새 값으로).
  let onFetchEnd = null;
  const summary = h('p', { class: 'sd-summary' });

  const changes = section('sdChanges', '② 달라진 것', async body => {
    const r = await api('GET', '/sales/runs');
    const done = (r.runs || []).filter(x => (x.result === 'ok' || x.result === 'partial') && x.id !== null);
    if (!done.length) {
      body.append(h('p', { class: 'empty' }, '아직 받은 자료가 없어요'));
      return;
    }
    if (!done.some(x => x.run === chosenRun)) chosenRun = done[0].run;
    const pick = h('select', { id: 'sdRun', 'aria-label': '받기 고르기' },
      done.map(x => h('option', { value: x.run, selected: x.run === chosenRun }, runOption(x))));
    const table = h('div', { class: 'sd-chgbox' });
    const show = async () => {
      clear(table);
      try {
        const c = await api('GET', `/sales/changes?run=${encodeURIComponent(chosenRun)}`);
        if (!table.isConnected) return;
        clear(table);
        table.append(changesView(c.lines || [], chosenKind, k => { chosenKind = k; }));
      } catch (e) {
        if (table.isConnected) table.append(h('p', { class: 'error' }, e.message));
      }
    };
    pick.addEventListener('change', () => {
      chosenRun = Number(pick.value);
      show();
    });
    body.append(h('div', { class: 'row' }, h('label', { for: 'sdRun', class: 'inline' }, '받기'), pick), table);
    await show();
  });

  const runs = section('sdRuns', '① 받기', async (body, msg) => {
    clearTimeout(pollTimer);
    const r = await api('GET', '/sales/runs');
    const running = r.running !== null && r.running !== undefined;
    summary.textContent = runSummary(r.runs || [], Date.now());
    if (!r.source_set) {
      body.append(h('p', { class: 'notice' }, '제로노트 주소가 비어 있어서 받지 않아요(관리자가 아래 ③에서 적어요)'));
    }
    const now = h('button', {
      type: 'button', class: 'primary', disabled: !r.source_set,
      on: {
        click: async () => {
          now.disabled = true;
          try {
            const a = await api('POST', '/sales/fetch', {});
            msg.tell(a.started ? '받기를 시작했어요' : '이미 받는 중이에요');
            // 아주 빨리 끝나 다음 읽기에서 이미 끝났어도 '끝났어요'와 달라진 것 새로 고침이 나오게요.
            wasRunning = true;
          } catch (e) {
            msg.tell(e.message);
          }
          if (body.isConnected) runs.reload();
        },
      },
    }, '지금 받기');
    body.append(
      h('div', { class: 'row' }, now, running ? h('span', { class: 'sub' }, '받는 중이에요 · 3초마다 다시 봐요') : null),
      h('p', { class: 'sub' }, '매일 오전 9시 15분에 자동으로 받아요. 최근 30번까지 보여요.'),
      runsTable(r.runs || [], Date.now()));
    if (running) {
      wasRunning = true;
      pollTimer = setTimeout(() => {
        if (body.isConnected) runs.reload();
      }, POLL_MS);
    } else if (wasRunning) {
      wasRunning = false;
      if (msg.textContent === '받기를 시작했어요' || msg.textContent === '이미 받는 중이에요') msg.textContent = '받기가 끝났어요';
      changes.reload();
      if (onFetchEnd) onFetchEnd();
    }
  });

  // 맨 위 바로가기: 누르면 그 마디로 내려가요(주소 '#'은 그대로라 화면을 다시 그리지 않아요).
  const jumps = h('nav', { class: 'row sd-jumps', 'aria-label': '마디 바로가기' });
  const addJumps = els => {
    for (const el of els) {
      const title = el.querySelector('h2');
      jumps.append(h('button', {
        type: 'button', class: 'chip', 'data-jump': el.id,
        on: { click: () => el.scrollIntoView({ block: 'start' }) },
      }, title ? title.textContent : el.id));
    }
  };
  // ⑮ 서식지(판매 ③): 개통실은 장 확인, 관리자는 위치표 넣기·설정까지.
  const forms = formsSection(section, ctx);
  // 저장 안 한 줄 수를 맡겨요: 메뉴로 떠날 때 · [로그아웃] · 창을 닫을 때 물어요(점검 PCADMIN-4 · SRVSALES-X1 · HANDOFFICE-2).
  // ⑯ 단가표 설정은 다른 메뉴에 다녀와도 남아서 여기서는 세지 않아요(ADMIN-11, 로그아웃과 창 닫기는 따로 물어요).
  const typed = [forms.unsaved];
  if (ctx.setLeave) ctx.setLeave(() => typed.reduce((n, count) => n + count(), 0));
  addJumps([runs.el, changes.el]);
  root.append(h('h2', { class: 'sd-title' }, '자료 · 제로노트 받기'), summary, jumps, runs.el, changes.el);

  if (admin) {
    let sourceTyped = () => 0;
    const source = section('sdSource', '③ 제로노트 주소', async (body, msg) => {
      sourceTyped = () => 0;
      const s = await api('GET', '/sales/source');
      const input = h('input', {
        id: 'sdBase', type: 'text', autocomplete: 'off', maxlength: 200, value: s.base || '', placeholder: '사이트 주소',
      });
      const now = h('span', { class: 'sd-now' }, s.base || '(비어 있음)');
      sourceTyped = () => (input.value.trim() !== (s.base || '') ? 1 : 0);
      const save = async () => {
        const sent = input.value.trim();
        try {
          await api('PUT', '/sales/source', { base: sent });
          msg.tell('저장했어요');
        } catch (e) {
          msg.tell(e.status === 400 ? '주소 모양이 맞지 않아요 — https로 시작하는 사이트 주소만 적어요' : e.message);
          return;
        }
        if (input.value.trim() === sent) source.reload();
        else {
          // 저장하는 사이 더 고친 주소가 있으면 다시 그리지 않아요(그 글이 사라져요, 점검 PCADMIN-5).
          s.base = sent;
          now.textContent = sent || '(비어 있음)';
        }
        runs.reload();
      };
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') save();
      });
      body.append(
        h('p', {}, '지금 값: ', now),
        h('div', { class: 'row' },
          h('label', { for: 'sdBase', class: 'inline' }, '주소'), input,
          h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장')),
        h('p', { class: 'sub' }, '사이트 주소만 적어요. 이 주소는 서버에만 저장돼요. 비우고 저장하면 받기를 꺼요.'));
    });
    const parts = adminSections();
    onFetchEnd = parts.fetched;
    const names = namesSection();
    const price = priceSection(section);
    typed.push(() => sourceTyped(), parts.unsaved, names.unsaved);
    addJumps([source.el, ...parts.els, names.el, forms.el, price.el]);
    root.append(source.el, h('h2', { class: 'sd-title' }, '관리 값 고치기(관리자)'), ...parts.els,
      h('h2', { class: 'sd-title' }, '판매 장부(관리자)'), names.el, h('h2', { class: 'sd-title' }, '서식지 인쇄'), forms.el,
      h('h2', { class: 'sd-title' }, '단가표(관리자)'), price.el);
    await Promise.all([runs.reload(), changes.reload(), source.reload(), names.reload(), forms.reload(), price.reload(),
      parts.reload().catch(e => {
      root.append(h('p', { class: 'error' }, e.message));
    })]);
  } else {
    addJumps([forms.el]);
    root.append(h('h2', { class: 'sd-title' }, '서식지 인쇄'), forms.el);
    await Promise.all([runs.reload(), changes.reload(), forms.reload()]);
  }
}
