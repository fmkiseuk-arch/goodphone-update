// 설정(관리자): 맨 위 '승인 기다림' 칸, ① 개통실 사람 ② 결제 방식·통신사 ③ 최소 앱 버전 ④ 위치 ⑤ 매장 짝
// ⑥ 폰·브라우저 ⑦ 앱 주소. 마디마다 따로 읽고 따로 다시 그려요(한 마디가 실패해도 나머지는 보여요).
import { api } from './api.js';
import { h, askText, askYes, toast, rowDirty, dirtyNote } from './dom.js';
import {
  linesToList, deviceText, deviceActions, replacesQuestion, addressText, fmtKst, pendingDevices, waitKindText,
} from './logic.js';

/** 이 화면에 있는 동안 '승인 기다림' 칸만 다시 읽는 간격. */
const WAIT_EVERY_MS = 10_000;

/** 마디 하나: 제목 + 몸. draw(몸, reload)가 새 칸에 다 그린 뒤 한 번에 바꾸고, 실패하면 그 글을 보여 줘요.
 *  다시 그리기가 겹치면 가장 나중 것만 남아요(같은 표가 두 번 그려지지 않게). */
function section(title, draw) {
  const body = h('div', { class: 'section-body' });
  let gen = 0;
  const reload = async () => {
    const mine = ++gen;
    const next = h('div');
    try {
      await draw(next, reload);
    } catch (e) {
      next.append(h('p', { class: 'error' }, e.message));
    }
    if (mine === gen) body.replaceChildren(...next.childNodes);
  };
  return { el: h('section', { class: 'settings' }, h('h2', {}, title), body), reload };
}

/** PATCH /settings 한 칸. */
async function patchSettings(body, reload) {
  try {
    await api('PATCH', '/settings', body);
    toast('저장했어요');
  } catch (e) {
    toast(e.message);
  }
  await reload();
}

async function drawOffice(body, reload) {
  const [settings, roster] = await Promise.all([api('GET', '/settings'), api('GET', '/roster')]);
  const chosen = new Set(settings.office_names || []);
  const names = (roster.staff || []).map(s => s.name);
  const boxes = [];
  const line = (name, note) => {
    const box = h('input', { type: 'checkbox', checked: chosen.has(name) });
    boxes.push([name, box]);
    return h('li', {}, h('label', { class: 'inline' }, box, ` ${name}${note}`));
  };
  const items = (roster.staff || []).map(s => line(s.name, s.test ? ' (시험)' : ''));
  for (const name of chosen) if (!names.includes(name)) items.push(line(name, ' (명단에 없음)'));
  body.append(
    h('ul', { class: 'checks' }, items),
    h('button', {
      type: 'button', class: 'primary',
      on: { click: () => patchSettings({ office_names: boxes.filter(([, b]) => b.checked).map(([n]) => n) }, reload) },
    }, '저장'));
}

async function drawLists(body, reload) {
  const settings = await api('GET', '/settings');
  const area = (id, label, values, field) => {
    const ta = h('textarea', { id, rows: 5, value: (values || []).join('\n') });
    return h('div', {},
      h('label', { for: id }, label), ta,
      h('button', {
        type: 'button', class: 'primary', on: { click: () => patchSettings({ [field]: linesToList(ta.value) }, reload) },
      }, '저장'));
  };
  body.append(h('div', { class: 'fields' },
    area('set-payments', '결제 방식(한 줄에 하나)', settings.payment_methods, 'payment_methods'),
    area('set-carriers', '통신사(한 줄에 하나)', settings.carriers, 'carriers')));
}

async function drawVersion(body, reload) {
  const settings = await api('GET', '/settings');
  const input = h('input', {
    id: 'set-min-version', type: 'text', maxlength: 20, autocomplete: 'off', value: settings.min_app_version ?? '',
  });
  body.append(h('div', { class: 'row' },
    h('label', { for: 'set-min-version', class: 'inline' }, '최소 앱 버전'), input,
    h('button', {
      type: 'button', class: 'primary',
      on: { click: () => patchSettings({ min_app_version: input.value.trim() }, reload) },
    }, '저장')));
}

/** ④ 위치: 저장하면 그 줄만 답으로 바꿔요(다른 줄의 고친 값이 그대로예요, 화면 U3). */
async function drawPlaces(body, reload) {
  const r = await api('GET', '/places');
  const note = h('p', { class: 'dirty-note' });
  const box = h('div', { class: 'scroll' });
  const syncNote = () => dirtyNote(box, note);
  box.addEventListener('gp-dirty', syncNote);
  const rowOf = p => {
    const name = h('input', { type: 'text', maxlength: 60, autocomplete: 'off', value: p.name, 'data-field': 'name' });
    const sort = h('input', { type: 'text', inputmode: 'numeric', maxlength: 6, value: String(p.sort), class: 'money' });
    const active = h('input', { type: 'checkbox', checked: p.active });
    let tr = null;
    const save = async () => {
      const patch = {};
      if (name.value.trim() !== p.name) patch.name = name.value.trim();
      const n = Number(sort.value.trim());
      if (!/^-?\d+$/.test(sort.value.trim())) {
        toast('순서는 숫자로 넣어 주세요');
        return;
      }
      if (n !== p.sort) patch.sort = n;
      if (active.checked !== p.active) patch.active = active.checked;
      if (!Object.keys(patch).length) {
        toast('바뀐 것이 없어요');
        return;
      }
      let row;
      try {
        row = await api('PATCH', `/places/${p.place_id}`, patch);
      } catch (e) {
        toast(e.message);
        return;
      }
      toast('저장했어요');
      tr.replaceWith(rowOf(row));
      syncNote();
    };
    tr = h('tr', { 'data-place': p.place_id },
      h('td', {}, name), h('td', {}, sort), h('td', {}, h('label', { class: 'inline' }, active, ' 쓰기')),
      h('td', {}, h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장')));
    rowDirty(tr, [
      [name, () => name.value.trim() !== p.name],
      [sort, () => sort.value.trim() !== String(p.sort)],
      [active, () => active.checked !== p.active],
    ]);
    return tr;
  };
  const create = async () => {
    const n = syncNote();
    if (n && !(await askYes(`저장 안 한 줄 ${n}개의 고친 값이 사라져요. 계속할까요?`))) return;
    const name = await askText('위치 이름', { max: 60 });
    if (name === null) return;
    try {
      await api('POST', '/places', { name });
      toast('새 위치를 만들었어요');
    } catch (e) {
      toast(e.message);
    }
    await reload();
  };
  box.append(h('table', {}, h('thead', {}, h('tr', {}, ['이름', '순서', '쓰기', ''].map(t => h('th', {}, t)))),
    h('tbody', {}, (r.places || []).map(rowOf))));
  body.append(note, box, h('button', { type: 'button', on: { click: create } }, '새 위치'));
}

async function drawAliases(body, reload) {
  const [r, places] = await Promise.all([api('GET', '/place-aliases'), api('GET', '/places')]);
  const active = (places.places || []).filter(p => p.active);
  const put = async (store, placeId) => {
    try {
      await api('PUT', '/place-aliases', { store, place_id: placeId });
      toast(placeId === null ? '짝을 지웠어요' : '짝을 맞췄어요');
    } catch (e) {
      toast(e.message);
    }
    await reload();
  };
  const picker = (store, current) => {
    const opts = active.map(p => [String(p.place_id), p.name]);
    if (current === null) opts.unshift(['', '위치를 골라 주세요']);
    else if (!opts.some(([v]) => v === String(current))) {
      const known = (places.places || []).find(p => p.place_id === current);
      opts.push([String(current), known ? `${known.name} (안 씀)` : '안 쓰는 위치']);
    }
    const sel = h('select', {}, opts.map(([value, text]) => h('option', { value }, text)));
    sel.value = current === null ? '' : String(current);
    sel.addEventListener('change', () => {
      if (sel.value) put(store, Number(sel.value));
    });
    return sel;
  };
  const rows = [
    ...(r.aliases || []).map(a => h('tr', {},
      h('td', {}, a.store), h('td', {}, picker(a.store, a.place_id)),
      h('td', {}, h('button', { type: 'button', on: { click: () => put(a.store, null) } }, '짝 지우기')))),
    ...(r.unmapped || []).map(store => h('tr', {},
      h('td', {}, store), h('td', {}, picker(store, null)), h('td', { class: 'muted' }, '짝 없음'))),
  ];
  body.append(rows.length
    ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['출퇴근 매장', '재고 위치', ''].map(t => h('th', {}, t)))), h('tbody', {}, rows)))
    : h('p', { class: 'empty' }, '맞출 매장이 없어요'));
}

/** 기기 줄의 단추들(승인·거절·공용·해제). 누른 뒤 done()으로 다시 그려요. */
function deviceButtons(d, done) {
  const act = async action => {
    try {
      await api('POST', `/devices/${d.device_id}/${action}`, {});
      toast('바꿨어요');
    } catch (e) {
      toast(e.message);
    }
    await done();
  };
  // 단추마다 [글, 누르면 할 일]. 승인은 예전 폰이 해제될 때만 묻고, 거절·해제는 늘 먼저 물어요.
  const ACTIONS = {
    approve: ['승인', async () => {
      const q = replacesQuestion(d);
      if (q && !(await askYes(q))) return;
      act('approve');
    }],
    reject: ['거절', async () => {
      if (await askYes('거절하면 그 기기는 해제할 때까지 로그인할 수 없어요. 거절할까요?')) act('reject');
    }],
    share: ['공용 폰으로', () => act('share')],
    release: ['해제', async () => {
      if (await askYes('해제하면 그 기기는 바로 로그아웃돼요. 해제할까요?')) act('release');
    }],
  };
  return deviceActions(d).map(a => {
    const [text, fn] = ACTIONS[a];
    return h('button', { type: 'button', class: a === 'approve' ? 'primary' : null, on: { click: fn } }, text);
  });
}

function deviceTable(list, done) {
  const rows = list.map(d => h('tr', {},
    h('td', {}, deviceText(d)), h('td', {}, d.person ?? ''), h('td', {}, d.model ?? ''),
    h('td', {}, fmtKst(d.last_seen_at)), h('td', {}, deviceButtons(d, done))));
  return h('div', { class: 'scroll' },
    h('table', {}, h('thead', {}, h('tr', {}, ['기기', '사람', '모델', '마지막으로 본 때', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, rows)));
}

/** ⑥ 표: 대기·승인된 기기는 바로 보이고, 해제·거절된 기기는 접어 둬요. */
async function drawDevices(body, done) {
  const r = await api('GET', '/devices');
  const all = r.devices || [];
  if (!all.length) {
    body.append(h('p', { class: 'empty' }, '기기가 없어요'));
    return;
  }
  const live = all.filter(d => d.state === 'pending' || d.state === 'approved');
  const gone = all.filter(d => d.state !== 'pending' && d.state !== 'approved');
  body.append(live.length ? deviceTable(live, done) : h('p', { class: 'empty' }, '쓰는 기기가 없어요'));
  if (gone.length) {
    body.append(h('details', { class: 'gone' },
      h('summary', {}, `해제·거절된 기기 ${gone.length}`), deviceTable(gone, done)));
  }
}

/** 기다리는 기기 칸(주의 색 카드). */
function waitCard(list, done) {
  const rows = list.map(d => h('tr', {},
    h('td', {}, d.person ?? ''), h('td', {}, waitKindText(d)), h('td', {}, d.model ?? ''),
    h('td', {}, fmtKst(d.requested_at)), h('td', {}, deviceButtons(d, done))));
  return h('section', { class: 'settings wait-box' },
    h('h2', {}, `승인 기다림 ${list.length}`),
    h('div', { class: 'scroll' },
      h('table', {}, h('thead', {}, h('tr', {}, ['사람', '기기', '모델', '요청 시각', ''].map(t => h('th', {}, t)))),
        h('tbody', {}, rows))));
}

/** 맨 위 '승인 기다림' 자리. 기다리는 기기가 없으면 비어 있어요. 화면에 있는 동안(root가 문서에 붙어 있는 동안)
 *  10초마다 이 자리만 다시 읽고, 기다리는 기기가 바뀌면 changed()를 불러요(⑥ 표·메뉴 숫자). */
function waitSlot(root, done, changed) {
  const el = h('div', { class: 'wait-slot' });
  let seen = null;
  let timer = null;
  let gen = 0;
  const reload = async () => {
    clearTimeout(timer);
    const mine = ++gen;
    let list = null;
    try {
      list = pendingDevices((await api('GET', '/devices')).devices);
    } catch {
      // 못 읽으면 지난 그림을 그대로 두고 다음에 다시 읽어요.
    }
    if (mine !== gen) return; // 더 늦게 시작한 읽기가 그려요.
    if (list) {
      const key = list.map(d => `${d.device_id}:${d.requested_at}`).join(',');
      const moved = seen !== null && key !== seen;
      seen = key;
      el.replaceChildren(...(list.length ? [waitCard(list, done)] : []));
      if (moved) changed();
    }
    clearTimeout(timer);
    if (root.isConnected) timer = setTimeout(reload, WAIT_EVERY_MS);
  };
  return { el, reload };
}

function drawAddress(body, ctx) {
  const url = ctx.session.public_url;
  body.append(h('p', { class: 'address' }, addressText(url)));
  if (url) {
    body.append(
      h('img', { src: '/pc/api/address-qr.svg', alt: '앱 주소 QR', class: 'qr' }),
      h('p', { class: 'muted' }, '앱의 주소 바꾸기에서 이 QR을 찍어요'));
  }
}

/** 설정 화면(VIEWS.settings, 관리자). */
export async function renderSettings(root, ctx) {
  const counts = () => ctx.refreshTitle && ctx.refreshTitle();
  // 기기 단추를 누른 뒤: 기다림 칸과 ⑥ 표를 같이 다시 그리고 메뉴 숫자도 고쳐요.
  const done = async () => {
    await Promise.all([wait.reload(), devices.reload()]);
    counts();
  };
  const devices = section('⑥ 폰 · 브라우저', body => drawDevices(body, done));
  const wait = waitSlot(root, done, () => {
    devices.reload();
    counts();
  });
  const parts = [
    section('① 개통실 사람', drawOffice),
    section('② 결제 방식 · 통신사', drawLists),
    section('③ 최소 앱 버전', drawVersion),
    section('④ 위치', drawPlaces),
    section('⑤ 매장 짝', drawAliases),
    devices,
    section('⑦ 앱 주소', async body => drawAddress(body, ctx)),
  ];
  root.append(wait.el, ...parts.map(p => p.el));
  await Promise.all([wait.reload(), ...parts.map(p => p.reload())]);
}
