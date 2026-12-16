// [자료] 탭(판매 ①, 개통실·관리자): ① 받기 ② 달라진 것 ③ 제로노트 주소(관리자만).
// 마디마다 따로 읽고 따로 다시 그려요(한 마디가 실패해도 나머지는 보여요). 서버 글은 모두 글 마디로만 넣어요.
import { api } from './api.js';
import { h, clear } from './dom.js';
import { runText, changeText } from './logic.js';

/** 받는 중이면 받기 기록을 다시 보는 간격. */
const POLL_MS = 3000;

/** 마디 하나: 제목 + (몸 밖에 남는 알림 글) + 몸. reload()가 몸만 다시 그려요. */
function section(id, title, draw) {
  const msg = h('p', { class: 'sub', id: `${id}Msg`, role: 'status' });
  const body = h('div', { class: 'section-body' });
  const reload = async () => {
    clear(body);
    try {
      await draw(body, msg);
    } catch (e) {
      body.append(h('p', { class: 'error' }, e.message));
    }
  };
  return { el: h('section', { class: 'settings sd', id }, h('h2', {}, title), msg, body), body, msg, reload };
}

/** 받기 기록 표: 줄마다 시작 · 누가 · 결과 · 걸린 시간 · 부름 · 달라진 것, 문제 글은 그 줄 아래 작은 글. */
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
  return h('table', { class: 'sd-runs' },
    h('thead', {}, h('tr', {}, ['시작', '누가', '결과', '걸린 시간', '부름', '달라진 것'].map(x => h('th', {}, x)))),
    h('tbody', {}, rows));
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

/** 받기를 고르는 칸의 글. */
function runOption(r) {
  const t = runText(r, 0);
  return `${t.when} · ${t.result} · 달라진 것 ${r.changes ?? 0}줄`;
}

export async function renderSalesData(root, ctx) {
  const admin = ctx.session.role === 'admin';
  let pollTimer = null;
  let wasRunning = false;
  let chosenRun = null;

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
        table.append(changesTable(c.lines || []));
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
            msg.textContent = a.started ? '받기를 시작했어요' : '이미 받는 중이에요';
            // 아주 빨리 끝나 다음 읽기에서 이미 끝났어도 '끝났어요'와 달라진 것 새로 고침이 나오게요.
            wasRunning = true;
          } catch (e) {
            msg.textContent = e.message;
          }
          if (body.isConnected) runs.reload();
        },
      },
    }, '지금 받기');
    body.append(
      h('div', { class: 'row' }, now, running ? h('span', { class: 'sub' }, '받는 중이에요 · 3초마다 다시 봐요') : null),
      h('p', { class: 'sub' }, '매일 새벽에 자동으로 받아요. 최근 30번까지 보여요.'),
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
    }
  });

  root.append(h('h2', { class: 'sd-title' }, '자료 · 제로노트 받기'), runs.el, changes.el);

  if (admin) {
    const source = section('sdSource', '③ 제로노트 주소', async (body, msg) => {
      const s = await api('GET', '/sales/source');
      const input = h('input', {
        id: 'sdBase', type: 'text', autocomplete: 'off', maxlength: 200, value: s.base || '', placeholder: '사이트 주소',
      });
      const save = async () => {
        try {
          await api('PUT', '/sales/source', { base: input.value.trim() });
          msg.textContent = '저장했어요';
        } catch (e) {
          msg.textContent = e.status === 400 ? '주소 모양이 맞지 않아요 — https로 시작하는 사이트 주소만 적어요' : e.message;
          return;
        }
        source.reload();
        runs.reload();
      };
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') save();
      });
      body.append(
        h('p', {}, '지금 값: ', h('span', { class: 'sd-now' }, s.base || '(비어 있음)')),
        h('div', { class: 'row' },
          h('label', { for: 'sdBase', class: 'inline' }, '주소'), input,
          h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장')),
        h('p', { class: 'sub' }, '사이트 주소만 적어요. 이 주소는 서버에만 저장돼요. 비우고 저장하면 받기를 꺼요.'));
    });
    root.append(source.el);
    await Promise.all([runs.reload(), changes.reload(), source.reload()]);
  } else {
    await Promise.all([runs.reload(), changes.reload()]);
  }
}
