// 설정(관리자): ① 개통실 사람 ② 결제 방식·통신사 ③ 최소 앱 버전 ④ 위치 ⑤ 매장 짝 ⑥ 폰·브라우저 ⑦ 앱 주소.
// 마디마다 따로 읽고 따로 다시 그려요(한 마디가 실패해도 나머지는 보여요).
import { api } from './api.js';
import { h, clear, askText, askYes, toast } from './dom.js';
import { linesToList, deviceText, deviceActions, replacesQuestion, addressText, fmtKst } from './logic.js';

/** 마디 하나: 제목 + 몸. draw(body, reload)가 그리고, 실패하면 그 글을 보여 줘요. */
function section(title, draw) {
  const body = h('div', { class: 'section-body' });
  const reload = async () => {
    clear(body);
    try {
      await draw(body, reload);
    } catch (e) {
      body.append(h('p', { class: 'error' }, e.message));
    }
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

async function drawPlaces(body, reload) {
  const r = await api('GET', '/places');
  const rows = (r.places || []).map(p => {
    const name = h('input', { type: 'text', maxlength: 60, autocomplete: 'off', value: p.name, 'data-field': 'name' });
    const sort = h('input', { type: 'text', inputmode: 'numeric', maxlength: 6, value: String(p.sort), class: 'money' });
    const active = h('input', { type: 'checkbox', checked: p.active });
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
      try {
        await api('PATCH', `/places/${p.place_id}`, patch);
        toast('저장했어요');
      } catch (e) {
        toast(e.message);
      }
      await reload();
    };
    return h('tr', {},
      h('td', {}, name), h('td', {}, sort), h('td', {}, h('label', { class: 'inline' }, active, ' 쓰기')),
      h('td', {}, h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장')));
  });
  const create = async () => {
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
  body.append(
    h('table', {}, h('thead', {}, h('tr', {}, ['이름', '순서', '쓰기', ''].map(t => h('th', {}, t)))), h('tbody', {}, rows)),
    h('button', { type: 'button', on: { click: create } }, '새 위치'));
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
    ? h('table', {}, h('thead', {}, h('tr', {}, ['출퇴근 매장', '재고 위치', ''].map(t => h('th', {}, t)))), h('tbody', {}, rows))
    : h('p', { class: 'empty' }, '맞출 매장이 없어요'));
}

async function drawDevices(body, reload) {
  const r = await api('GET', '/devices');
  const act = async (d, action) => {
    try {
      await api('POST', `/devices/${d.device_id}/${action}`, {});
      toast('바꿨어요');
    } catch (e) {
      toast(e.message);
    }
    await reload();
  };
  // 단추마다 [글, 누르면 할 일]. 승인은 예전 폰이 해제될 때만 묻고, 거절·해제는 늘 먼저 물어요.
  const ACTIONS = {
    approve: ['승인', async d => {
      const q = replacesQuestion(d);
      if (q && !(await askYes(q))) return;
      act(d, 'approve');
    }],
    reject: ['거절', async d => {
      if (await askYes('거절하면 그 기기는 해제할 때까지 로그인할 수 없어요. 거절할까요?')) act(d, 'reject');
    }],
    share: ['공용 폰으로', d => act(d, 'share')],
    release: ['해제', async d => {
      if (await askYes('해제하면 그 기기는 바로 로그아웃돼요. 해제할까요?')) act(d, 'release');
    }],
  };
  const rows = (r.devices || []).map(d => {
    const buttons = deviceActions(d).map(a => {
      const [text, fn] = ACTIONS[a];
      return h('button', { type: 'button', on: { click: () => fn(d) } }, text);
    });
    return h('tr', {},
      h('td', {}, deviceText(d)), h('td', {}, d.person ?? ''), h('td', {}, d.model ?? ''),
      h('td', {}, fmtKst(d.last_seen_at)), h('td', {}, buttons));
  });
  body.append(rows.length
    ? h('table', {}, h('thead', {}, h('tr', {}, ['기기', '사람', '모델', '마지막으로 본 때', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, rows))
    : h('p', { class: 'empty' }, '기기가 없어요'));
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
  const parts = [
    section('① 개통실 사람', drawOffice),
    section('② 결제 방식 · 통신사', drawLists),
    section('③ 최소 앱 버전', drawVersion),
    section('④ 위치', drawPlaces),
    section('⑤ 매장 짝', drawAliases),
    section('⑥ 폰 · 브라우저', drawDevices),
    section('⑦ 앱 주소', async body => drawAddress(body, ctx)),
  ];
  root.append(...parts.map(p => p.el));
  await Promise.all(parts.map(p => p.reload()));
}
