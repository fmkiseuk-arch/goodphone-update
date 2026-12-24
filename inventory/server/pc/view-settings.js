// 설정(관리자): 맨 위 '승인 기다림' 칸, ① 개통실 사람 ② 결제 방식·통신사 ③ 최소 앱 버전 ④ 위치 ⑤ 매장 짝
// ⑥ 폰·브라우저 ⑦ 앱 주소 ⑧ 판매 장부 연결 ⑨ 관리자 자동 로그아웃. 마디마다 따로 읽고 따로 다시 그려요(한 마디가
// 실패해도 나머지는 보여요).
import { api } from './api.js';
import { h, askText, askYes, toast, rowDirty, dirtyNote, once, PIN_AUTOCOMPLETE } from './dom.js';
import {
  linesToList, deviceText, deviceActions, replacesQuestion, addressText, fmtKst, pendingDevices, waitKindText,
  ledgerErrText, ledgerStatusRows, IDLE_MINUTES, idleMinutesText, officeMerge, officeSavedText, rosterRefreshText, rosterFailText, rosterBarText, officeChecked, minVersionCheck,
  appVersionsText, shareQuestion, placeOffQuestion,
} from './logic.js';

/** 이 화면에 있는 동안 '승인 기다림' 칸만 다시 읽는 간격. */
const WAIT_EVERY_MS = 10_000;

/** 마디 하나: 제목 + 몸. draw(몸, reload)가 새 칸에 다 그린 뒤 한 번에 바꾸고, 실패하면 그 글을 보여 줘요.
 *  다시 그리기가 겹치면 가장 나중 것만 남아요(같은 표가 두 번 그려지지 않게). keeps()가 참이면(저장 안 한 것이 있으면) 실패했을 때
 *  앞 몸을 그대로 두고 까닭만 띄워요(점검 PCADMIN-5: 오류 한 줄로 바뀌어 체크와 [저장]이 사라졌어요). */
function section(title, draw, keeps = () => false) {
  const body = h('div', { class: 'section-body' });
  let gen = 0;
  const reload = async () => {
    const mine = ++gen;
    const next = h('div');
    try {
      await draw(next, reload);
    } catch (e) {
      if (mine === gen && keeps()) {
        toast(e.message);
        return;
      }
      next.append(h('p', { class: 'error' }, e.message));
    }
    if (mine === gen) body.replaceChildren(...next.childNodes);
  };
  return { el: h('section', { class: 'settings' }, h('h2', {}, title), body), reload };
}

/** PATCH /settings. okText는 저장한 뒤 알림 글이에요. 되면 저장된 설정(답)을 돌려줘요. 실패하면 까닭만 띄우고 null이에요: 화면에
 *  적던 것은 그대로 둬요(점검 PCADMIN-5: 실패해도 다시 그려서 사라졌어요). */
async function patchSettings(body, okText = '저장했어요') {
  let saved;
  try {
    saved = await api('PATCH', '/settings', body);
  } catch (e) {
    toast(e.message);
    return null;
  }
  toast(okText);
  return saved;
}

/** ③ · ⑨ · ⑩의 [저장]: 되면 저장된 값(settings)만 답으로 바꾸고 칸(inputs)의 '저장 안 함' 표시를 다시 맞춰요. 다시 그리지 않아서,
 *  답을 기다리는 사이 더 바꾼 칸은 그대로 남고 떠날 때 물어요(점검 PCADMIN-5: 말없이 옛 값으로 돌아갔어요). */
async function saveInPlace(settings, body, inputs) {
  const saved = await patchSettings(body);
  if (!saved) return;
  Object.assign(settings, saved);
  for (const input of inputs) input.dispatchEvent(new Event('change'));
}

/** 칸 하나짜리 줄(③ · ⑨ · ⑩)에 '저장 안 함' 표시를 달고 그 줄을 돌려줘요. 떠날 때 `.dirty`를 세서 물어요(renderSettings). */
function changedRow(row, input, isChanged) {
  rowDirty(row, [[input, isChanged]]);
  return row;
}

/** 방금 [명단 새로 받기]의 결과 글(끊은 로그인 수, 못 받았으면 못 받은 글). 토스트가 사라져도 다시 그린 ① · ⑤ 칸에 남아요
 *  (4차 점검 B6-roster-1 · 5차 점검 G2-3). 설정 화면을 새로 열면 비워요. 수와 까닭만 있고 손님 값은 없어요. */
let rosterNote = '';

/**
 * [명단 새로 받기] 줄(① 개통실 사람 · ⑤ 매장 짝, 실무자 점검 DOOR-3): 서버가 가진 출퇴근 명단을 받은 때와, 지금 새로
 * 받는 단추예요. 서버는 한 시간마다 저절로 받아요. 출퇴근에 새 사람·새 매장을 넣은 바로 뒤에 눌러요. 받으면 끊은 로그인 수를
 * 알려요(rosterRefreshText). 끝나면 after(받았는지)를 불러요: 받았으면 명단을 쓰는 마디들을 다시 그리고, 못 받았으면 옆 글만
 * 바꿔요(retell). fetchedAt을 모르면(null) 받은 때는 적지 않아요.
 */
function rosterBar(fetchedAt, after) {
  const btn = h('button', { type: 'button' }, '명단 새로 받기');
  const note = h('span', { class: 'muted' }, rosterBarText(rosterNote, fetchedAt));
  const bar = h('div', { class: 'row roster-bar' }, btn, note);
  /** 옆 글을 방금 받은 결과(rosterNote)로 바꿔요. */
  bar.retell = () => {
    note.textContent = rosterBarText(rosterNote, fetchedAt);
  };
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    let got = false;
    try {
      rosterNote = rosterRefreshText(await api('POST', '/roster/refresh', {}));
      toast(rosterNote);
      got = true;
    } catch (e) {
      // 못 받았으면 아무 로그인도 끊지 못했어요: 토스트가 사라져도 옆에 남겨요(5차 점검 G2-3).
      rosterNote = rosterFailText(e);
      toast(e.message);
    }
    await after(got);
    btn.disabled = false;
  });
  return bar;
}

/** 체크가 저장된 것과 다른지(칸의 `data-saved`가 저장된 값이에요). */
const officeChanged = box => box.checked !== (box.dataset.saved === 'true');

/** ① 개통실 사람에서 바꾸고 아직 저장하지 않은 체크(이름 → 참·거짓). 못 누르는 흐린 줄(명단에 없는 사람)은 빼요. */
function officeChecks(el) {
  return new Map([...el.querySelectorAll('ul.checks input[data-office]')].filter(officeChanged).map(b => [b.dataset.office, b.checked]));
}

/** keepChecks()는 화면에서 바꾸고 아직 저장하지 않은 체크예요(새 눈 점검 DOOR-3: [명단 새로 받기]로 다시 그리면 말없이 풀렸어요).
 *  서버 값을 다 읽은 뒤에 불러서, 읽는 동안 바꾼 체크도 남아요. 바꾸지 않은 칸은 저장된 값 그대로예요. */
async function drawOffice(body, reload, rosterDone, keepChecks) {
  const [settings, roster] = await Promise.all([api('GET', '/settings'), api('GET', '/roster')]);
  const chosen = new Set(settings.office_names || []);
  const names = (roster.staff || []).map(s => s.name);
  const kept = keepChecks();
  const boxes = [];
  const line = (name, note) => {
    const box = h('input', {
      type: 'checkbox', 'data-office': name, 'data-saved': String(chosen.has(name)), checked: officeChecked(name, settings.office_names, kept),
    });
    boxes.push([name, box]);
    return h('li', {}, h('label', { class: 'inline' }, box, ` ${name}${note}`));
  };
  const items = (roster.staff || []).map(s => line(s.name, s.test ? ' (시험)' : ''));
  // 명단에서 빠진 사람(실무자 점검 ADMIN-6): 서버는 명단에 없는 이름이 하나라도 섞이면 저장을 통째로 거절해요. 그래서
  // 체크를 풀어 못 누르게 보여 주고, 저장할 때 빼고 보낸 뒤 뺀 이름을 알려요.
  const gone = [...chosen].filter(name => !names.includes(name));
  for (const name of gone) {
    items.push(h('li', { class: 'muted' }, h('label', { class: 'inline' },
      h('input', { type: 'checkbox', checked: false, disabled: true }), ` ${name} (명단에 없음 · 저장하면 개통실에서 빠져요)`)));
  }
  // 저장하기 바로 전에 다시 읽고 여기서 바꾼 체크만 얹어요: 그사이 다른 PC가 넣은 사람을 빼지 않아요(점검 PCADMIN-8).
  const save = once(async () => {
    const pressed = boxes.map(([name, b]) => [name, b, b.checked]);
    const changed = pressed.filter(([, b]) => officeChanged(b)).map(([name, , on]) => [name, on]);
    let fresh;
    try {
      fresh = await Promise.all([api('GET', '/settings'), api('GET', '/roster')]);
    } catch (e) {
      toast(e.message);
      return;
    }
    const { send, dropped } = officeMerge(fresh[0].office_names, changed, (fresh[1].staff || []).map(s => s.name));
    if (!(await patchSettings({ office_names: send }, officeSavedText(dropped)))) return;
    // 누른 때의 체크는 저장됐어요. 저장하는 사이 더 바꾼 체크만 다시 그린 칸에 남아요.
    for (const [, b, on] of pressed) b.setAttribute('data-saved', String(on));
    await reload();
  });
  const list = h('ul', { class: 'checks' }, items);
  body.append(
    rosterBar(roster.fetched_at, rosterDone),
    list,
    h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장'));
  rowDirty(list, boxes.map(([, b]) => [b, () => officeChanged(b)]))();
}

/** ② 결제 방식 · 통신사: 단추마다 그 칸만 보내고 그 칸만 고쳐요(옆 칸에 적던 글은 그대로예요, 점검 PCADMIN-5 · HANDOFFICE-3).
 *  저장은 그 목록을 통째로 바꿔요. 바로 앞에 다시 읽어 견줘서, 다른 PC · 다른 탭이 더한 줄을 말없이 지우지 않아요([자료] ④~⑫와 같아요,
 *  점검 SEAMPC-6). */
async function drawLists(body) {
  const settings = await api('GET', '/settings');
  const area = (id, label, field) => {
    let saved = (settings[field] || []).join('\n');
    // 이 칸을 그린 값(과 여기서 보냈는데 답을 못 받은 값). 서버 값이 이 가운데 없으면 다른 곳에서 먼저 저장한 거예요.
    let mine = [saved];
    const ta = h('textarea', { id, rows: 5, value: saved });
    const save = once(async () => {
      const sent = ta.value;
      const list = linesToList(sent);
      // 빈 목록은 서버가 받지 않아요. 보내면 '보낸 내용이 맞지 않아요'뿐이었어요(점검 TEXT-4).
      if (!list.length) {
        toast('하나는 남겨 주세요');
        ta.focus();
        return;
      }
      let fresh;
      try {
        fresh = await api('GET', '/settings');
      } catch (e) {
        toast(e.message);
        return;
      }
      if (!mine.includes((fresh[field] || []).join('\n'))) {
        toast('다른 곳에서 먼저 저장했어요. 이 칸을 적어 둔 뒤 화면을 다시 열어 주세요');
        return;
      }
      mine.push(list.join('\n'));
      const r = await patchSettings({ [field]: list });
      if (!r) return;
      saved = (r[field] || []).join('\n');
      mine = [saved];
      if (ta.value === sent) ta.value = saved; // 저장하는 사이 더 적은 글은 지우지 않아요.
      sync();
    });
    const el = h('div', {},
      h('label', { for: id }, label), ta,
      h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장'));
    const sync = rowDirty(el, [[ta, () => linesToList(ta.value).join('\n') !== saved]]);
    return el;
  };
  body.append(h('div', { class: 'fields' },
    area('set-payments', '결제 방식(한 줄에 하나)', 'payment_methods'),
    area('set-carriers', '통신사(한 줄에 하나)', 'carriers')));
}

/** ③ 최소 앱 버전(실무자 점검 ADMIN-7): 칸 아래에 지금 폰들의 앱 판을 보여 주고, 저장 전에 꼴을 보고 막히는 폰이 있으면
 *  물어요. 폰 목록을 못 읽어도 고칠 수는 있어요(그때 올리면 한 번 물어요). */
async function drawVersion(body) {
  const [settings, devices] = await Promise.all([
    api('GET', '/settings'),
    api('GET', '/devices').then(r => (Array.isArray(r.devices) ? r.devices : []), () => null),
  ]);
  const input = h('input', {
    id: 'set-min-version', type: 'text', maxlength: 20, autocomplete: 'off', value: settings.min_app_version ?? '',
  });
  const save = async () => {
    const next = input.value.trim();
    const check = minVersionCheck(next, settings.min_app_version, devices);
    if (check.error) {
      toast(check.error);
      return;
    }
    if (check.question && !(await askYes(check.question))) return;
    await saveInPlace(settings, { min_app_version: next }, [input]);
  };
  body.append(
    changedRow(h('div', { class: 'row' },
      h('label', { for: 'set-min-version', class: 'inline' }, '최소 앱 버전'), input,
      h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장')),
    input, () => input.value.trim() !== (settings.min_app_version ?? '')),
    h('p', { class: 'muted', id: 'set-app-versions' }, `지금 폰 앱 판: ${appVersionsText(devices)}`),
    h('p', { class: 'muted' },
      '폰 앱이 마지막으로 서버에 닿았을 때의 앱 판이에요. 최소 앱 버전보다 낮은 판의 폰은 앱을 업데이트할 때까지 쓸 수 없어요.'));
}

/**
 * ⑨ 자동 로그아웃 켜기/끄기와 시간(사장님 요청): 관리자는 처음 켜짐, 개통실·직원은 처음 꺼짐(로그인 그대로), 시간은 세 역할
 * 같이 처음 30분. 바꾼 값은 다음 세션 확인(30초 안)부터 이 PC·다른 PC에 들어가요.
 */
async function drawIdle(body) {
  const settings = await api('GET', '/settings');
  const admin = h('input', { id: 'set-idle-logout', type: 'checkbox', checked: settings.admin_idle_logout !== false });
  const others = h('input', { id: 'set-idle-office', type: 'checkbox', checked: settings.office_staff_idle_logout === true });
  const now = () => (IDLE_MINUTES.includes(settings.idle_logout_minutes) ? settings.idle_logout_minutes : 30);
  const minutes = h('select', { id: 'set-idle-minutes' },
    IDLE_MINUTES.map(m => h('option', { value: String(m), selected: m === now() }, idleMinutesText(m))));
  const save = () => saveInPlace(settings, {
    admin_idle_logout: admin.checked,
    office_staff_idle_logout: others.checked,
    idle_logout_minutes: Number(minutes.value),
  }, [admin, others, minutes]);
  body.append(
    h('p', { class: 'note' },
      '켜 둔 화면은 아래 시간 동안 손대지 않으면 저절로 로그아웃돼요. 여러 사람이 쓰는 PC면 켜 두기를 권해요. '
      + '개통실·직원은 처음엔 꺼져 있어서 로그인이 그대로 이어져요(12시간이 지나면 다시 로그인해요). '
      + '켜면 그 화면에서 적던 접수의 손님 값도 로그아웃과 함께 지워져요. 손님이 서식지를 쓰는 동안 끊기지 않게 10분·20분은 권하지 않아요.'),
    changedRow(h('div', { class: 'row' }, h('label', { for: 'set-idle-logout', class: 'inline' }, admin, ' 관리자 화면 자동 로그아웃')),
      admin, () => admin.checked !== (settings.admin_idle_logout !== false)),
    changedRow(h('div', { class: 'row' }, h('label', { for: 'set-idle-office', class: 'inline' }, others, ' 개통실·직원 화면 자동 로그아웃')),
      others, () => others.checked !== (settings.office_staff_idle_logout === true)),
    changedRow(h('div', { class: 'row' },
      h('label', { for: 'set-idle-minutes' }, '손대지 않는 시간 '), minutes,
      h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장')), minutes, () => Number(minutes.value) !== now()));
}

/** ⑩ 폰 앱 최근 앱 목록 화면 가리기 켜기/끄기(사장님 요청, 처음 꺼짐). 폰은 앱을 열거나 돌아올 때 새 값을 받아요. */
async function drawHideRecents(body) {
  const settings = await api('GET', '/settings');
  const box = h('input', { id: 'set-hide-recents', type: 'checkbox', checked: settings.app_hide_recents === true });
  body.append(
    h('p', { class: 'note' },
      '켜 두면 폰에서 최근 앱 목록을 열 때 재고 앱 화면이 보이지 않게 가려요(손님 이름·번호가 비치지 않게). '
      + '안드로이드 13보다 낮은 폰은 화면 캡처도 같이 막혀요. 앱 0.7.2부터 되고, 폰에서 앱을 다시 열거나 돌아올 때 들어가요.'),
    changedRow(h('div', { class: 'row' },
      h('label', { for: 'set-hide-recents', class: 'inline' }, box, ' 최근 앱 목록에서 화면 가리기'),
      h('button', {
        type: 'button', class: 'primary', on: { click: () => saveInPlace(settings, { app_hide_recents: box.checked }, [box]) },
      }, '저장')), box, () => box.checked !== (settings.app_hide_recents === true)));
}

/** ④ 위치: 저장하면 그 줄만 답으로 바꾸고, [새 위치]는 만든 줄만 더해요(다른 줄의 고친 값과, 답을 기다리는 사이 더 적은 칸은
 *  그대로예요, 화면 U3 · 점검 PCADMIN-5). 쓰기를 끄는 위치가 출퇴근 매장의 짝이면 먼저 물어요(ADMIN-12). 저장하거나 만든 뒤에는
 *  placesDone()으로 ⑤ 매장 짝도 다시 그려요(이름 · 안 씀 표시가 바뀌고, 새 위치를 고를 수 있어요). */
async function drawPlaces(body, placesDone) {
  const r = await api('GET', '/places');
  const note = h('p', { class: 'dirty-note' });
  const box = h('div', { class: 'scroll' });
  const syncNote = () => dirtyNote(box, note);
  box.addEventListener('gp-dirty', syncNote);
  const rowOf = p => {
    const name = h('input', { type: 'text', maxlength: 60, autocomplete: 'off', value: p.name, 'data-field': 'name' });
    const sort = h('input', { type: 'text', inputmode: 'numeric', maxlength: 6, value: String(p.sort), class: 'money' });
    const active = h('input', { type: 'checkbox', checked: p.active });
    // 끝날 때까지 다시 눌러도 무시해요: 묻기 전에 짝을 읽는 동안 또 누르면 같은 창이 두 개 떴어요(점검 HANDOFFICE-6).
    const save = once(async () => {
      if (!name.value.trim()) {
        toast('위치 이름을 적어 주세요');
        return;
      }
      const sent = [name.value, sort.value, active.checked];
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
      if (patch.active === false) {
        // 짝을 읽지 못했으면 묻지 못하니 저장하지 않아요(다시 누르면 돼요).
        let pairs;
        try {
          pairs = await api('GET', '/place-aliases');
        } catch (e) {
          toast(e.message);
          return;
        }
        const stores = (pairs.aliases || []).filter(a => a.place_id === p.place_id).map(a => a.store);
        const q = placeOffQuestion(patch.name || p.name, stores);
        if (q && !(await askYes(q))) return;
      }
      let row;
      try {
        row = await api('PATCH', `/places/${p.place_id}`, patch);
      } catch (e) {
        toast(e.message);
        return;
      }
      toast('저장했어요');
      // 누른 뒤 손대지 않은 칸만 저장된 값으로 맞춰요.
      p = row;
      if (name.value === sent[0]) name.value = p.name;
      if (sort.value === sent[1]) sort.value = String(p.sort);
      if (active.checked === sent[2]) active.checked = p.active;
      sync();
      if (placesDone) placesDone();
    });
    const tr = h('tr', { 'data-place': p.place_id },
      h('td', {}, name), h('td', {}, sort), h('td', {}, h('label', { class: 'inline' }, active, ' 쓰기')),
      h('td', {}, h('button', { type: 'button', class: 'primary', on: { click: save } }, '저장')));
    const sync = rowDirty(tr, [
      [name, () => name.value.trim() !== p.name],
      [sort, () => sort.value.trim() !== String(p.sort)],
      [active, () => active.checked !== p.active],
    ]);
    return tr;
  };
  const tbody = h('tbody', {}, (r.places || []).map(rowOf));
  const create = async () => {
    const name = await askText('위치 이름', { max: 60 });
    if (name === null) return;
    let row;
    try {
      row = await api('POST', '/places', { name });
    } catch (e) {
      toast(e.message);
      return;
    }
    toast('새 위치를 만들었어요');
    tbody.append(rowOf(row));
    if (placesDone) placesDone();
  };
  box.append(h('table', {}, h('thead', {}, h('tr', {}, ['이름', '순서', '쓰기', ''].map(t => h('th', {}, t)))), tbody));
  body.append(note, box, h('button', { type: 'button', on: { click: create } }, '새 위치'));
}

async function drawAliases(body, reload, rosterDone) {
  // 명단 받은 때는 못 읽어도 짝은 맞출 수 있어요.
  const [r, places, roster] = await Promise.all([
    api('GET', '/place-aliases'), api('GET', '/places'), api('GET', '/roster').catch(() => null),
  ]);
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
    // 짝 하나가 그 매장 직원 모두의 접수와 입고를 정해요. 있던 짝을 바꾸거나 지울 때는 먼저 물어요(점검 NEWEYE-5).
    sel.addEventListener('change', async () => {
      if (!sel.value) return;
      const [, name] = opts.find(([v]) => v === sel.value);
      if (current !== null && !(await askYes(`출퇴근 매장 '${store}'의 짝을 '${name}'(으)로 바꾸면 이제부터 그 매장 직원의 `
        + '입고와 접수가 그 위치로 들어가요. 바꿀까요?'))) {
        sel.value = String(current);
        return;
      }
      put(store, Number(sel.value));
    });
    return sel;
  };
  const unpair = async store => {
    if (await askYes(`출퇴근 매장 '${store}'의 짝을 지우면 다시 맞출 때까지 그 매장 직원은 접수를 할 수 없고, `
      + '입고도 위치와 사유를 따로 넣어야 해요. 지울까요?')) await put(store, null);
  };
  const rows = [
    ...(r.aliases || []).map(a => h('tr', {},
      h('td', {}, a.store), h('td', {}, picker(a.store, a.place_id)),
      h('td', {}, h('button', { type: 'button', on: { click: once(() => unpair(a.store)) } }, '짝 지우기')))),
    ...(r.unmapped || []).map(store => h('tr', {},
      h('td', {}, store), h('td', {}, picker(store, null)), h('td', { class: 'muted' }, '짝 없음'))),
  ];
  body.append(rosterBar(roster ? roster.fetched_at : null, rosterDone), rows.length
    ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['출퇴근 매장', '재고 위치', ''].map(t => h('th', {}, t)))), h('tbody', {}, rows)))
    : h('p', { class: 'empty' }, '맞출 매장이 없어요'));
}

/** 기기 줄의 단추들(승인·거절·공용·해제). 누른 뒤 done()으로 다시 그려요. 한 줄의 단추는 하나를 누른 일이 끝날 때까지 다시 눌러도
 *  무시해요(점검 HANDOFFICE-6). */
function deviceButtons(d, done) {
  const act = async action => {
    try {
      // 승인은 화면에 보인 사람을 같이 보내요: 묻는 동안 다른 사람이 그 폰으로 로그인했으면 서버가 거절해요(최종 점검 ROLE-2).
      await api('POST', `/devices/${d.device_id}/${action}`, action === 'approve' ? { person: d.person ?? null } : {});
      toast('바꿨어요');
    } catch (e) {
      toast(e.message);
    }
    await done();
  };
  // 단추마다 [글, 누르면 할 일]. 승인은 예전 폰이 해제될 때만 묻고, 거절·공용·해제는 늘 먼저 물어요(공용은 되돌리는
  // 단추가 없어서 잘못 누르면 [해제] → 다시 로그인 → 승인을 해야 해요, ADMIN-10).
  const ACTIONS = {
    approve: ['승인', async () => {
      const q = replacesQuestion(d);
      if (q && !(await askYes(q))) return;
      await act('approve');
    }],
    reject: ['거절', async () => {
      if (await askYes('거절하면 그 기기는 해제할 때까지 로그인할 수 없어요. 거절할까요?')) await act('reject');
    }],
    share: ['공용 폰으로', async () => {
      if (await askYes(shareQuestion(d))) await act('share');
    }],
    release: ['해제', async () => {
      if (await askYes('해제하면 그 기기는 바로 로그아웃돼요. 해제할까요?')) await act('release');
    }],
  };
  const run = once(fn => fn());
  return deviceActions(d).map(a => {
    const [text, fn] = ACTIONS[a];
    return h('button', { type: 'button', class: a === 'approve' ? 'primary' : null, on: { click: () => run(fn) } }, text);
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

/** ⑧ 판매 장부 연결(판매 ② 설계 5-6 · 약속 3장): 상태 표 · 링크·탭·관리자 비밀번호로 [연결] · 열쇠가 없거나
 *  틀리면 [열쇠 다시 받기] · 입구에 맡기지 못한 채면 [이 PC 열쇠 맡기기]. 링크의 장부 번호는 출퇴근 스크립트만 갖고 서버는 저장하지 않아요. 연결되면 링크 칸을
 *  비워 화면에도 다시 보이지 않아요. 비밀번호 칸은 누를 때마다 비워요. */
function ledgerDraw() {
  let note = null;
  // 마지막에 읽은 상태: 누른 뒤 다시 못 읽어도(인터넷 끊김) 칸과 까닭 글을 이것으로 그려요(점검 PCADMIN-5).
  let s = null;
  // 연결될 때까지 적던 링크와 탭: 다시 그려도 그대로 얹어요. 비밀번호는 남기지 않아요.
  let typed = { link: '', tab: null };
  return async (body, reload) => {
    try {
      s = await api('GET', '/ledger');
    } catch (e) {
      if (!s) throw e;
    }
    const savedTab = s.tab || '굳폰';
    const link = h('input', {
      id: 'ledger-link', type: 'text', autocomplete: 'off', maxlength: 300, placeholder: '판매 장부 링크', value: typed.link,
    });
    const tab = h('input', { id: 'ledger-tab', type: 'text', autocomplete: 'off', maxlength: 50, value: typed.tab ?? savedTab });
    link.addEventListener('input', () => { typed.link = link.value; });
    tab.addEventListener('input', () => { typed.tab = tab.value; });
    const pin = h('input', { id: 'ledger-pin', type: 'password', autocomplete: PIN_AUTOCOMPLETE, inputmode: 'numeric', maxlength: 64 });
    const go = h('button', { type: 'button', class: 'primary' }, '연결');
    go.addEventListener('click', async () => {
      go.disabled = true;
      const sent = { link: link.value.trim(), tab: tab.value.trim(), admin_pin: pin.value };
      pin.value = '';
      try {
        const r = await api('PUT', '/ledger', sent);
        typed = { link: '', tab: null };
        s = null;
        const miss = Array.isArray(r.missing) && r.missing.length
          ? ` 장부에 없는 칸은 넣지 않아요: ${r.missing.join(', ')}` : '';
        note = { ok: true, text: `연결됐어요. 장부 목록도 받아요.${miss}` };
      } catch (e) {
        note = { ok: false, text: ledgerErrText(e) };
      }
      await reload();
    });
    let keyBox = null;
    // 열쇠 단추 둘: 비밀번호가 빈칸이면 보내지 않고 무엇을 넣을지 말하고 그 칸으로 가요(LEFT-2). [연결]은 까닭 글이 따로 있어요.
    const noPin = box => {
      if (box.value.trim()) return false;
      toast('관리자 비밀번호를 넣어 주세요');
      box.focus();
      return true;
    };
    if (s.key === 'missing' || s.key === 'wrong') {
      const kpin = h('input', {
        id: 'ledger-key-pin', type: 'password', autocomplete: PIN_AUTOCOMPLETE, inputmode: 'numeric', maxlength: 64,
      });
      const fetchKey = h('button', { type: 'button' }, '열쇠 다시 받기');
      fetchKey.addEventListener('click', async () => {
        if (noPin(kpin)) return;
        fetchKey.disabled = true;
        const admin_pin = kpin.value;
        kpin.value = '';
        try {
          await api('POST', '/ledger/key', { admin_pin });
          note = { ok: true, text: '입구에 맡긴 열쇠를 받았어요. 못 넣은 접수를 다시 넣어요.' };
        } catch (e) {
          note = { ok: false, text: e.message };
        }
        await reload();
      });
      keyBox = h('div', { class: 'row ledger-key' },
        h('label', { for: 'ledger-key-pin', class: 'inline' }, '관리자 비밀번호'), kpin, fetchKey);
    } else if (s.key === 'unescrowed' && s.escrow_clash === true) {
      // 입구에 옛 설치·시험이 남긴 다른 열쇠가 있으면 서버 혼자서는 영영 못 맡겨요. 관리자 비밀번호로 이 PC 열쇠로 바꿔 맡겨요.
      // 잠깐 안 닿은 것(서버가 10분 뒤 다시 맡겨요)에는 보이지 않고, 누르면 한 번 물어요(새 눈 I2).
      const kpin = h('input', {
        id: 'ledger-key-pin', type: 'password', autocomplete: PIN_AUTOCOMPLETE, inputmode: 'numeric', maxlength: 64,
      });
      const putKey = h('button', { type: 'button' }, '이 PC 열쇠 맡기기');
      putKey.addEventListener('click', async () => {
        if (noPin(kpin)) return;
        if (!(await askYes('입구에 맡긴 열쇠를 이 PC 열쇠로 바꿔요. 옛 열쇠도 입구에 남아 [열쇠 다시 받기]가 맞는 것을 찾아요. 바꿀까요?'))) return;
        putKey.disabled = true;
        const admin_pin = kpin.value;
        kpin.value = '';
        try {
          await api('POST', '/ledger/key/put', { admin_pin });
          note = { ok: true, text: '이 PC의 접수 열쇠를 입구에 맡겼어요.' };
        } catch (e) {
          note = { ok: false, text: e.message };
        }
        await reload();
      });
      keyBox = h('div', { class: 'row ledger-key' },
        h('label', { for: 'ledger-key-pin', class: 'inline' }, '관리자 비밀번호'), kpin, putKey);
    }
    const form = h('div', { class: 'row ledger-form' },
      h('label', { for: 'ledger-link', class: 'inline' }, '장부 링크'), link,
      h('label', { for: 'ledger-tab', class: 'inline' }, '탭'), tab,
      h('label', { for: 'ledger-pin', class: 'inline' }, '관리자 비밀번호'), pin, go);
    rowDirty(form, [[link, () => link.value.trim() !== ''], [tab, () => tab.value.trim() !== savedTab]])();
    body.append(h('div', { class: 'ledger' },
      note ? h('p', { class: `notice ${note.ok ? 'ok' : 'bad'} ledger-note`, role: 'status' }, note.text) : null,
      h('table', { class: 'facts ledger-status' },
        h('tbody', {}, ledgerStatusRows(s).map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v))))),
      keyBox,
      h('p', { class: 'muted' },
        "판매 장부 주소창의 링크를 붙여 넣고 관리자 비밀번호로 연결해요. 탭은 '굳폰'이에요. 링크의 장부 번호는 출퇴근 스크립트만 갖고 있어요."),
      form));
  };
}

/** 설정 화면(VIEWS.settings, 관리자). */
export async function renderSettings(root, ctx) {
  // 지난번에 연 설정 화면의 [명단 새로 받기] 결과 글은 남기지 않아요.
  rosterNote = '';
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
  // 명단을 새로 받으면 명단을 쓰는 두 마디(① 개통실 사람 · ⑤ 매장 짝)를 같이 다시 그려요. ①에서 체크만 해 두고 아직
  // 저장하지 않은 것은 새 명단에 그대로 얹어요(⑤는 고르는 대로 바로 저장돼서 남길 것이 없어요). 못 받았으면 다시 그리지 않고
  // 두 마디의 옆 글만 바꿔요(점검 PCADMIN-5: 서버에 닿지 않을 때 다시 그리다 체크와 [저장]까지 사라졌어요).
  const rosterDone = async got => {
    if (got) await Promise.all([office.reload(), aliases.reload()]);
    for (const bar of root.querySelectorAll('.roster-bar')) bar.retell();
  };
  const office = section('① 개통실 사람', (body, reload) => drawOffice(body, reload, rosterDone, () => officeChecks(office.el)),
    () => officeChecks(office.el).size > 0);
  const aliases = section('⑤ 매장 짝', (body, reload) => drawAliases(body, reload, rosterDone));
  const parts = [
    office,
    section('② 결제 방식 · 통신사', drawLists),
    section('③ 최소 앱 버전', drawVersion),
    section('④ 위치', body => drawPlaces(body, () => aliases.reload())),
    aliases,
    devices,
    section('⑦ 앱 주소', async body => drawAddress(body, ctx)),
    section('⑧ 판매 장부 연결', ledgerDraw()),
    section('⑨ 자동 로그아웃', drawIdle),
    section('⑩ 폰 앱 화면 가리기', drawHideRecents),
  ];
  root.append(wait.el, ...parts.map(p => p.el));
  // 저장 안 한 줄 · 칸 수를 맡겨요: 메뉴로 떠날 때 · [로그아웃] · 창을 닫을 때 물어요(점검 PCADMIN-4 · HANDOFFICE-2).
  if (ctx.setLeave) ctx.setLeave(() => root.querySelectorAll('.dirty').length);
  await Promise.all([wait.reload(), ...parts.map(p => p.reload())]);
}
