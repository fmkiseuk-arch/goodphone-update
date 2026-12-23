// 화면 끝에서 끝 시험의 가짜 타우리(ui.e2e.cjs가 addInitScript로 넣어요. APK에 들어가는 ui/에는 두지 않아요).
// window.__TAURI__ = {core: {invoke}, event: {listen}}. invoke는 부른 이름·인자를 window.__calls에 넣고 window.__fake[name]의 답을 줘요.
// 답은 주소의 ?case=… 마다 달라요. 값은 모두 시험용으로 지어낸 것이에요.
(() => {
  const CASE = new URLSearchParams(location.search).get('case') || 'home';
  const calls = [];
  const listeners = {};
  const clone = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const reject = (error) => {
    throw error;
  };

  const BAD = '<img src=x onerror=window.__gp_pwned=1>';
  const BATCH = '0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11';
  const session = { scope: 'device', batch_id: null, expires_at: 0, register_until_at: null };
  const person = { name: '김시험', gen: 'g1', role: 'staff', home_store: '다산', display: '다산 김시험 · 창동', test: false };
  // as_of는 서버가 근무를 물어본 때예요: 화면은 오늘 것일 때만 오늘 근무 매장으로 보여요.
  const work = { working: true, place_id: 3, place_name: '창동', store: '창동', guess: false, unmapped: false, source: 'live', as_of: Date.now() };
  const me = { person, device: { device_id: 1, shared: false }, session, work, default_place_id: null };
  const sharedMe = { person: null, device: { device_id: 2, shared: true }, session, work: null, default_place_id: null };
  const lists = {
    suppliers: [
      { supplier_id: 4, name: '<b>굵게</b>', default_carrier: 'SKT' },
      { supplier_id: 5, name: '시험거래처', default_carrier: null },
    ],
    receive_methods: ['parcel', 'quick', 'direct', 'other'],
    carriers: ['SKT', 'KT', 'LG U+', '자급제'],
    places: [{ place_id: 1, name: '본점' }, { place_id: 3, name: '창동' }],
  };
  const phone = (o) => ({
    brand: '갤럭시', number: '0000001', source: '자동', original: null, raw: 'SMA175AA00000018', format: 'CODE_128', photo: null,
    code: 'SMA175AA', gtin: null, doubt: false, label: null, label_doubt: false, code_one_colour: false, self_dist: false, ...o,
  });
  const galaxy = phone({ label: { model: '갤럭시 A17', colour: '블랙', capacity: '128GB', key: 'SM-A175NZKA' } });
  const iphone = phone({ brand: '아이폰', number: 'TESTSN0001', source: '직접', raw: null, format: null, code: null });
  const scan = (phones, ack) => ({
    duration_ms: 1000, scans_dir: '/scans', device: { model: 'SM-TEST', sdk: 34 }, reads: [], phones, photos: [],
    draft: false, ack, unreadable: 0, slim: false, label_keys: {},
  });
  // 새 초안의 통신사는 Rust Draft::new처럼 'unknown'(모름)이에요.
  const draft = (o = {}) => ({
    batch_id: BATCH, supplier_id: null, supplier_name: null, receive_method: 'parcel', tracking_no: null, declared_count: null,
    count_reason: null, note: null, place_id: null, place_reason: null, carrier: 'unknown', phones: [], label_keys: {}, label_blocked: [],
    label_marks: { dropped: [], rejected: [] }, scanning: false, created_at: 0, ...o,
  });
  const status = (o = {}) => ({
    version: '0.7.4', base_url: 'https://inv.example.com', signed_in: true, me, work_line: '다산 김시험 · 창동',
    outbox: { sending: 0, needs_fix: 0, held: 0, unreadable: 0 }, update_needed: false, warning: null, resent: { count: 0, last: null },
    // 화면 U4: 하던 일 수(초안이 없으면 null, 처리는 0)와 공용 폰 최근 이름.
    doing: {
      intake: state.draft ? state.draft.phones.length : null,
      act: state.act.units.length,
      stocktake: state.stocktake ? state.stocktake.units.length : null,
    },
    recent_names: [],
    ...o,
  });
  const brandCode = (b) => ({ 갤럭시: 'samsung', 아이폰: 'apple' }[b] || b);

  // 가짜의 상태(초안·이름표)
  const state = {
    slips: [],
    draft: null,
    // 만든 입고 초안 수(묶음 번호가 하나씩 달라요)와 [등록]한 묶음 번호.
    drafts: 0,
    registered: [],
    book: [],
    registers: 0,
    act: { units: [], place_id: null, place_reason: null },
    // 처리한 일: action_id → { units, state }(받음·보내기 대기를 셀 때)
    acted: {},
    scanFor: null,
    stocktake: null,
    // 마지막 조사의 없는 것과 나중에 찾은 번호(다시 찾기)
    lastMissing: null,
    refound: [],
    ids: [],
    favs: [],
    salesBumped: false,
    // 판매 ④ 단가표 받기(계획 C): 'ok' · 'none'(404) · 'offline', 지금 판 번호, 내 매장 지역.
    price: 'ok',
    priceTable: 1,
    priceRegion: '서울',
    // 판매 ④ 접수: price가 붙은 접수에 서버가 다시 계산해 남길 값(시험이 넣어요, 없으면 null).
    slipPrice: null,
    shared: new URLSearchParams(location.search).get('shared') || '',
  };
  window.__fakeState = state;

  // 상담 자료(판매 ①). 관리 값의 xdev에 나쁜 펫네임 줄을 더해요(약속 1-2 꼴).
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  const BAD_XDEV = ['SK', '5G', '삼성', `${BAD}폰`, 'SM-XBAD', 990000, '2026-01-01'];
  const OFFLINE = { status: null, code: 'offline', message: '서버에 닿지 않아요. 인터넷을 확인해 주세요' };
  const salesNow = () => {
    const src = window.__gp_sales;
    if (!src || !src.snap || CASE === 'sales-none') return null;
    const snap = clone(src.snap);
    snap.id = 41;
    // 기준 날짜는 한국 오늘(화면 U4 노란 줄): 'stale-sales'만 어제 자료예요.
    const kstDay = (ms) => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
    snap.v = `${kstDay(Date.now() - (CASE === 'stale-sales' ? 86_400_000 : 0))} 09:15`;
    if (state.salesBumped) {
      // __gp_sales_bump 뒤: 새 판 42, SKT 단말 출고가마다 100,000원 올림(약속 1-1 devs의 [3]).
      snap.id = 42;
      snap.v = '2026-12-17 09:15';
      for (const row of (snap.car && snap.car.SKT && snap.car.SKT.devs) || []) row[3] = Number(row[3]) + 100000;
    }
    const admin = clone(src.admin || {});
    admin.xdev = [...(admin.xdev || []), BAD_XDEV];
    return { id: snap.id, rev: 7, snap, values: admin };
  };
  const salesSync = (haveId, haveRev) => {
    const now = salesNow();
    if (!now) return { id: null, rev: null, error: { status: 404, code: 'sales_no_data', message: '아직 받은 자료가 없어요' } };
    const out = { id: now.id, rev: now.rev, error: CASE === 'sales-offline' ? OFFLINE : null };
    if (haveId !== now.id) out.snap = now.snap;
    if (haveRev !== now.rev) out.values = now.values;
    return out;
  };
  // 판매 ② 접수: 손님 값은 가리지 않고 그대로(사장님 결정 2026-12-19)와 접수 보기 모양(약속 1-2).
  const shapePhone = (t) => { const d = String(t).replace(/\D/g, ''); return d.length === 11 ? `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}` : String(t).trim(); };
  const slipView = (x) => ({
    no: x.no, at: x.at, store: x.store, seller: x.seller, by: x.by,
    cust: { name: String(x.cust.name).trim(), phone: shapePhone(x.cust.phone) },
    goods: x.goods, serial: x.serial, serial_later: x.serial_later, usim_only: x.usim_only,
    ledger: { ...x.ledger }, warn: [], dup_of: null, price: x.price === undefined ? null : clone(x.price),
  });
  const slipFirst = (x) => [['고객명', String(x.cust.name).trim()], ['전화번호', shapePhone(x.cust.phone)], ['주민번호', String(x.cust.rrn).trim()], ['일련번호', x.serial]];
  const slipPost = (body) => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reject({ code: 'bad_request', message: '접수 내용을 확인해 주세요' });
    const same = state.slips.find((x) => x.req === body.req);
    if (same) return { slip: slipView(same) };
    const d = body.deal || {};
    const serial = d.serial_later || d.usim_only ? '' : String(d.serial || '').replace(/[\s-]/g, '').toUpperCase();
    const x = {
      req: body.req, no: `261204-${String(state.slips.length + 1).padStart(4, '0')}`, at: Date.now(),
      store: body.as ? (lists.places.find((p) => p.place_id === body.as.place_id) || {}).name || '' : '창동',
      seller: body.as ? body.as.seller : person.name, by: person.name,
      cust: clone(body.cust || {}), goods: (body.sale && body.sale.dev) || '', serial, serial_later: !!d.serial_later, usim_only: !!d.usim_only,
      ledger: { state: 'sent', row: 41 + state.slips.length, at: Date.now(), missing: [], err: null },
      price: body.price && state.slipPrice ? clone(state.slipPrice) : null,
    };
    state.slips.push(x);
    return { slip: slipView(x) };
  };
  window.__gp_sales_bump = () => {
    state.salesBumped = true;
  };
  const salesDetail = (kind, params) => {
    if (kind === 'plan' && params.id) return { voice: '집·이동전화 무제한', sms: '기본제공', data_text: '110GB + 다 쓰면 5Mbps', video: '', txt: `${BAD}요금제 안내 첫 줄\n둘째 줄` };
    if (kind === 'device' && params.car && params.code) {
      return { name: `${params.code} 시험 단말`, maker: '삼성', net: '5G', spec: [['CPU', '시험 칩'], ['화면', '6.7인치']], colors: [['블랙', 'a'.repeat(64)], ['화이트', '']] };
    }
    if (kind === 'wired' && params.wcar && params.key) return { txt: `${params.key} 안내`, ch: '' };
    return reject({ code: 'bad_request', message: '물어볼 값이 이상해요', retry_after_s: null });
  };

  const attach = (s) => {
    const d = state.draft || draft();
    for (const p of s.phones || []) {
      const old = d.phones.find((q) => q.phone.number === p.number);
      // Rust attach처럼: [붙여넣기]로 넣은 번호(창에서 친 것도)를 박스에서 찍었으면 찍은 것으로 바꾸고 붙인 글은 남겨요.
      if (old && old.phone.pasted && ['붙임', '직접'].includes(old.phone.source) && ['자동', '사진'].includes(p.source)) {
        Object.assign(old, { phone: { ...clone(p), pasted: { ...old.phone.pasted, doubts: [] } }, retyped: null });
      }
      if (old) continue;
      const own = p.self_dist === true && lists.carriers.includes('자급제');
      d.phones.push({ phone: clone(p), carrier: own ? '자급제' : d.carrier || 'unknown', carrier_by: own ? 'label' : d.carrier_by || null, defect: false, retyped: null, shown: null });
    }
    d.label_keys = { ...d.label_keys, ...(s.label_keys || {}) };
    d.scanning = false;
    state.draft = d;
    return d;
  };

  // [찍어서 처리]: Rust(group_rows)가 만든 줄 모양 그대로(번호 0000001~0000011). 펫네임·위치 이름·서버 글에 나쁜 글.
  const SM = 'SM-A175N 그레이';
  const MODEL = `${BAD}갤럭시 A17 그레이 128GB`;
  const actUnit = (number, extra = '') => ({ brand: 'samsung', number, line: `${number} · ${MODEL} · SKT${extra}`, name: SM, model: MODEL });
  const btn = (kind, label, number, o = {}) => ({ kind, label, reason: false, warn: false, units: [{ brand: 'samsung', number, name: SM, model: MODEL }], ...o });
  const actRow = (group, title, number, buttons, note = null) => ({ group, title, count: 1, units: [actUnit(number)], buttons, note });
  // `stock_here` 줄의 `place`는 그 폰들의 지금 위치(여러 곳이면 null, 옛 앱의 답에는 없어요).
  const actRows = () => [
    { place: 3, ...actRow('stock_here', '우리 매장 재고 1대', '0000001', [btn('sell', '판매(개통)', '0000001'), btn('customer_out', '고객분출', '0000001'), btn('send', '다른 매장으로 보내기', '0000001'), btn('defect_on', '불량', '0000001')]) },
    actRow('incoming_here', `우리 매장으로 오는 중 1대(${BAD}왕십리에서)`, '0000002', [btn('receive', '받기', '0000002'), btn('sell', '판매(개통)', '0000002')]),
    actRow('outgoing_here', '우리 매장에서 보낸 박스 1대(→다산)', '0000003', [btn('cancel_send', '보내기 취소', '0000003', { reason: true })]),
    actRow('customer_out_here', '고객분출 1대', '0000004', [btn('sell', '판매(개통)', '0000004'), btn('customer_back', '되돌림', '0000004')]),
    actRow('pending_here', '확인 대기 1대', '0000005', [btn('sell', '판매(개통)', '0000005')], '보내기·고객분출은 개통실 확인 뒤에 할 수 있어요'),
    actRow('elsewhere', `다른 매장 재고·확인 대기 1대(${BAD}다산)`, '0000006', [btn('take_over', '우리 매장으로 옮기기', '0000006', { reason: true, warn: true })]),
    actRow('transit_elsewhere', '다른 곳으로 가는 박스 1대(→다산)', '0000007', [btn('receive_other', '우리 매장으로 받기', '0000007', { reason: true, warn: true })]),
    actRow('customer_out_elsewhere', '다른 매장 고객분출 1대(다산)', '0000008', [], `${BAD}다산이나 개통실에 알려 주세요`),
    actRow('out_revivable', '이미 나간 폰 1대', '0000009', [btn('revive', '철회 재입고', '0000009', { reason: true, warn: true })]),
    actRow('out_returned', '반품으로 나간 폰 1대', '0000010', [], '다시 들어왔으면 입고 화면에서 찍어 주세요'),
    actRow('unknown', '등록 안 됨 1대', '0000011', [], '입고 화면에서 찍어 주세요'),
  ];
  const actView = () => ({ place: { place_id: 3, name: '창동' }, offline: false, shared: false, note: null, rows: actRows() });
  const ACT_LABEL = { sell: '판매(개통)', receive: '받기', customer_out: '고객분출', customer_back: '되돌림', send: '보내기', cancel_send: '보내기 취소', defect_on: '불량', defect_off: '정상', take_over: '이관', receive_other: '수령 변경', revive: '철회 재입고' };
  const same = (a, b) => a.brand === b.brand && a.number === b.number;
  // Rust act_draft_view처럼: 받은 일의 이동 번호는 done, 보내는 중·고칠 것은 wait(이동 번호 차례).
  const actDraftView = () => {
    const exp = state.act.expect;
    if (!exp || !Array.isArray(exp.units)) return state.act;
    const got = [];
    const wait = [];
    for (const id of exp.acts || []) {
      const a = state.acted[id];
      if (!a) continue;
      if (a.state === 'received') got.push(...a.units);
      else if (a.state === 'sending' || a.state === 'needs_fix') wait.push(...a.units);
    }
    const pick = (list) => exp.units.filter((w) => list.some((u) => same(w, u))).map((w) => ({ brand: w.brand, number: w.number }));
    return { ...state.act, expect: { ...exp, done: pick(got), wait: pick(wait.filter((u) => !got.some((g) => same(g, u)))) } };
  };
  const actAnswer = (req, sending) => {
    const n = req.units.length;
    // Rust act()처럼 처리한 번호는 찍기 초안에서 빼요.
    state.act.units = state.act.units.filter((x) => !req.units.some((u) => u.brand === x.brand && u.number === x.number));
    // Rust act()처럼 받을 이동의 번호가 든 받기는 그 일 번호를 expect.acts에 남겨요(받음·보내기 대기는 actDraftView가 세요).
    state.acted[req.action_id] = { units: req.units, state: sending ? 'sending' : 'received' };
    const exp = state.act.expect;
    if (exp && ['receive', 'receive_other'].includes(req.kind) && req.units.some((u) => exp.units.some((w) => same(w, u)))) {
      exp.acts = [...(exp.acts || []), req.action_id];
    }
    const row = {
      batch_id: req.action_id, kind: 'action', action: req.kind, title: `${ACT_LABEL[req.kind] || '일'} ${n}대`, retrying: false, behind: false, late: false,
      state: sending ? 'sending' : 'received', hold: null, fix: null, actions: sending ? ['discard'] : [], maybe_on_pc: !!sending, units: n,
      supplier: null, registered_at: null, at: 0, models: '', received_at: sending ? null : 0, by: '김시험', answer: null,
    };
    return { row, answer: sending ? null : { action_id: req.action_id, receipt: { sig: '1'.repeat(64) }, done_label: '창동 김시험', done_at: 0, to_place: null, move_id: null } };
  };

  // 재고조사 결과: Rust(stocktake_lines)가 만든 모양 그대로(모델 펫네임에 나쁜 글).
  const ST_ID = '00000000-0000-4000-8000-0000000000c1';
  const stocktakeResult = () => ({
    head: `${BAD}창동 재고조사 · 12/4 14:05`,
    counts: '기록 190대 중 찍힘 183 · 없는 것 7 · 남는 것 2',
    pending: '확인 대기 찍힘 4 · 안 찍힘 1',
    changed: '조사 중에 바뀐 폰 1대(찍기를 시작한 뒤 판매·이동됨)',
    groups: [
      { kind: 'missing', title: '없는 것 2', note: null, lines: ['0000008 · 모델 모름 · 재고', `0000009 · ${BAD}갤럭시 A17 그레이 128GB · 재고 · 입고 12/1`], numbers: [{ brand: 'samsung', number: '0000008' }, { brand: 'samsung', number: '0000009' }] },
      { kind: 'customer_out', title: '고객분출 1', note: '고객분출은 매장에 없어도 돼요', lines: [`0000011 · ${BAD}갤럭시 A17 그레이 128GB · 안 찍힘 · 2일째`], numbers: [{ brand: 'samsung', number: '0000011' }] },
      { kind: 'extra', title: '남는 것 1', note: null, lines: [`TESTSN0002 · ${BAD}다산 재고`], numbers: [{ brand: 'apple', number: 'TESTSN0002' }] },
    ],
  });

  const LAST_MISSING = () => [
    { brand: 'samsung', number: '0000009', line: `0000009 · ${BAD}갤럭시 A17 그레이 128GB · 재고 · 입고 12/1` },
    { brand: 'samsung', number: '0000008', line: '0000008 · 모델 모름 · 재고' },
  ];
  // 다시 찾기: 마지막 조사의 없는 것과 맞춰요(Rust stocktake_refind_*와 같은 규칙).
  const sameUnit = (a, b) => a.brand === b.brand && String(a.number).trim().toUpperCase() === String(b.number).trim().toUpperCase();
  const refindView = () => {
    if (!state.lastMissing) return reject({ code: 'no_result', message: '끝낸 재고조사가 없어요', retry_after_s: null });
    const found = [];
    const still = [];
    for (const m of state.lastMissing) {
      const f = state.refound.find((x) => sameUnit(x, m));
      if (f) found.push({ ...m, sent: f.sent });
      else still.push({ ...m });
    }
    return { stocktake_id: ST_ID, found, still, sent: found.length > 0 && found.every((f) => f.sent) };
  };

  const fake = {
    inv_status: () => status(),
    inv_me: () => me,
    inv_lists: () => lists,
    inv_app_opened: () => null,
    inv_pump: () => ({ sent: 0, received: 0, needs_fix: 0, left: 0 }),
    inv_take_warning: () => null,
    inv_draft_get: () => state.draft,
    // Rust draft_new처럼: 만들던 초안이 있으면 그대로, 없으면 새 묶음 번호로 만들어요(첫 묶음은 BATCH).
    inv_draft_new: () => {
      if (!state.draft) {
        state.drafts += 1;
        state.draft = draft(state.drafts > 1 ? { batch_id: `0b6f6f0e-3c1a-4d5e-9a7b-${String(state.drafts).padStart(12, '0')}` } : {});
      }
      return state.draft;
    },
    // Rust draft_save처럼: 이미 [등록]한 묶음이면 거절해요(늦게 온 저장이 초안을 되살리지 않게).
    inv_draft_save: ({ draft: d }) => {
      if (state.registered.includes(d.batch_id)) return reject({ code: 'already_registered', message: '이미 [등록]한 입고예요', retry_after_s: null });
      state.draft = clone(d);
      return null;
    },
    inv_draft_begin_scan: ({ carrier }) => {
      state.draft = { ...(state.draft || draft()), carrier, scanning: true };
      return state.draft;
    },
    inv_draft_attach: ({ scan: s }) => attach(s),
    inv_draft_drop: () => {
      state.draft = null;
      return null;
    },
    inv_check: () => {
      const units = (state.draft ? state.draft.phones : []).map(({ phone: p }) => (p.number === '0000001'
        ? { brand: 'samsung', number: p.number, verdict: 'new', model: { model_name: 'SM-A175N_128G', pet_name: '갤럭시 A17', colour: '블랙', capacity: '128GB' } }
        : { brand: brandCode(p.brand), number: p.number, verdict: 'blocked', message: `${BAD}창동 재고`, where: { state: 'stock', place_name: '창동', in_date: '2026-12-01' }, model: null }));
      // out_before: 예전에 나간 번호(약속 2-6). 판정 줄은 없고 셈만 있어요.
      const counts = { new: 0, blocked: 0, blocked_other_model: 0, rejected_before: 0, out_before: 1, invalid: 0, new_model: 0 };
      for (const u of units) {
        counts[u.verdict] += 1;
        if (!u.model) counts.new_model += 1;
      }
      return { units, counts };
    },
    // Rust register()처럼: 보내기 대기에 넣으면 초안(draft.json)은 바로 지워져요. 서버의 답은 그 뒤에 와요.
    inv_register: () => {
      state.registers += 1;
      const d = state.draft;
      state.draft = null;
      state.registered.push(d.batch_id);
      return { batch_id: d.batch_id, state: 'received', hold: null, fix: null, actions: [], units: d.phones.length, supplier: '시험거래처', registered_at: 0, received_at: 0, by: '김시험', answer: { registered_label: '다산 김시험', registered_at: 0, place: { place_id: 3, name: '창동' }, flags: [] } };
    },
    inv_kakao: () => '[입고] 창동 · 다산 김시험 · 12/4 14:04\n시험거래처 · 택배 · 2대(SKT 2)\n\n갤럭시 0000001',
    inv_outbox: () => [
      { batch_id: 'b-1', state: 'needs_fix', hold: null, fix: { code: 'batch_blocked', message: `${BAD}막힌 번호가 있어요`, units: [], field: null, store: null }, actions: ['drop_blocked', 'back_to_draft', 'discard'], maybe_on_pc: false, units: 2, supplier: '<b>굵게</b>', registered_at: 0, at: 0, models: '', received_at: null, by: '김시험', answer: null },
      { batch_id: 'b-2', state: 'sending', hold: 'login', fix: null, actions: ['discard'], maybe_on_pc: true, units: 1, supplier: null, registered_at: 0, at: 0, models: '', received_at: null, by: '김시험', answer: null },
    ],
    inv_fix: () => null,
    inv_new_id: () => {
      const id = `00000000-0000-4000-8000-${String(state.ids.length + 1).padStart(12, '0')}`;
      state.ids.push(id);
      return id;
    },
    inv_look: () => actView(),
    // state.actSending을 켜면 일이 보내는 중으로 남아요(서버에 못 닿음).
    inv_act: ({ req }) => actAnswer(req, !!state.actSending),
    // 받은 보내기 일의 카톡 글(Rust kakao_move 모양).
    inv_kakao_move: () => `[이동] 창동 → 다산 · 창동 김시험 · 12/4 14:05 · 1대\n\n1. ${SM}\n\n0000001\n\n모델별 대수\n· ${SM} 1대`,
    inv_incoming: () => ({ place: { place_id: 3, name: '창동' }, note: null, moves: [] }),
    // 모델 찾기: Rust(stock_query)처럼 빈칸 뺀 두 글자가 안 되면 거절해요. 줄 글은 stock_lines가 만든 모양 그대로예요.
    inv_stock: ({ q }) => (String(q).replace(/\s/g, '').length < 2
      ? reject({ code: 'bad_query', message: '두 글자에서 40글자까지 넣어 주세요', retry_after_s: null })
      : { place: { place_id: 3, name: '창동' }, more_note: '50줄까지만 보여요. 더 자세히 넣어 주세요',
        rows: [{ title: `${BAD}아이폰 17 블랙 256GB`, places: '창동 3(+1) · 다산 1', extra: '고객분출 1' }, { title: 'SM-A175N 128GB', places: '다산 0(+2)', extra: null }] }),
    inv_stocktake_get: () => state.stocktake,
    inv_stocktake_new: ({ placeId, supplierId }) => {
      if (state.stocktake) return reject({ code: 'stocktake_exists', message: '하던 재고조사가 있어요. [끝내기]하거나 버려 주세요', retry_after_s: null });
      state.stocktake = { stocktake_id: ST_ID, place_id: placeId, supplier_id: supplierId, started_at: 0, units: [] };
      return state.stocktake;
    },
    inv_stocktake_begin_scan: () => {
      state.scanFor = 'stocktake';
      return null;
    },
    inv_stocktake_attach: ({ scan: s }) => {
      state.scanFor = null;
      const st = clone(state.stocktake);
      for (const p of s.phones || []) {
        const u = { brand: brandCode(p.brand), number: p.number };
        const name = typeof p.shown_text === 'string' && p.shown_text.trim() ? p.shown_text.trim() : null;
        // Rust(named_units)와 같은 규칙: 비춰서(자동)·사진으로 읽지 않은 번호는 손으로 넣음(manual). 나중에 진짜로 찍히면 지워요.
        const typed = !['자동', '사진'].includes(p.source);
        const had = st.units.find((x) => x.brand === u.brand && x.number === u.number);
        if (!had) st.units.push({ ...u, ...(name ? { name } : {}), ...(typed ? { manual: true } : {}) });
        else {
          if (name && !had.name) had.name = name;
          if (!typed) delete had.manual;
        }
      }
      // Rust(stocktake.rs의 UNITS_MAX)처럼 합이 2,000을 넘으면 초안은 그대로예요.
      if (st.units.length > 2000) return reject({ code: 'too_many', message: '한 번에 2,000대까지예요', retry_after_s: null });
      state.stocktake = st;
      return st;
    },
    inv_stocktake_remove: ({ brand, number }) => {
      const st = state.stocktake;
      if (!st) return reject({ code: 'no_stocktake', message: '하던 재고조사가 없어요. 다시 시작해 주세요', retry_after_s: null });
      st.units = st.units.filter((x) => !(x.brand === brand && x.number === String(number).trim().toUpperCase()));
      return st;
    },
    inv_stocktake_set_place: ({ placeId, supplierId }) => {
      const st = state.stocktake;
      if (!st) return reject({ code: 'no_stocktake', message: '하던 재고조사가 없어요. 다시 시작해 주세요', retry_after_s: null });
      st.place_id = placeId;
      st.supplier_id = supplierId;
      return st;
    },
    inv_stocktake_finish: () => {
      state.stocktake = null;
      state.lastMissing = LAST_MISSING();
      state.refound = [];
      return stocktakeResult();
    },
    inv_stocktake_drop: () => {
      state.stocktake = null;
      return null;
    },
    inv_stocktake_last: () => null,
    inv_stocktake_refind_begin: () => {
      state.scanFor = 'refind';
      return null;
    },
    inv_stocktake_refind_attach: ({ scan: s }) => {
      state.scanFor = null;
      refindView(); // 끝낸 조사가 없으면 no_result
      for (const p of s.phones || []) {
        const u = { brand: brandCode(p.brand), number: String(p.number).trim().toUpperCase() };
        const m = state.lastMissing.find((x) => sameUnit(x, u));
        if (m && !state.refound.some((x) => sameUnit(x, m))) state.refound.push({ brand: m.brand, number: m.number, sent: false });
      }
      return refindView();
    },
    inv_stocktake_refind_view: () => refindView(),
    inv_stocktake_found_send: () => {
      refindView(); // 끝낸 조사가 없으면 no_result
      if (!state.refound.length) return reject({ code: 'empty', message: '찾은 폰이 없어요', retry_after_s: null });
      const fresh = state.refound.filter((x) => !x.sent);
      const already = state.refound.length - fresh.length;
      for (const x of state.refound) x.sent = true;
      return { stocktake_id: ST_ID, found: fresh.map(({ brand, number }) => ({ brand, number })), already, not_missing: [] };
    },
    // 상담(판매 ①): 자료는 window.__gp_sales({snap, admin}, e2e가 넣어요). 가진 판이 같으면 큰 값을 빼요(Rust sales_sync).
    inv_sales_sync: ({ haveId, haveRev }) => salesSync(haveId, haveRev),
    // 폰에 둔 자료(Rust는 인터넷 없이 파일만 읽어요). 가짜에서는 받을 수 있는 자료가 있으면 늘 폰에도 있어요.
    inv_sales_stored: () => {
      const now = salesNow();
      return now ? { id: now.id, rev: now.rev, snap: now.snap, values: now.values, error: null } : { id: null, rev: null, error: null };
    },
    inv_sales_prefetch: () => null,
    inv_sales_detail: ({ kind, params }) => salesDetail(kind, params || {}),
    // 그림은 늘 1×1 PNG(부른 수는 window.__calls로 세요). 번호 꼴이 아니면 Rust처럼 bad_request.
    inv_sales_img: ({ img }) => (/^[0-9a-f]{64}$/.test(String(img)) ? PNG : reject({ code: 'bad_request', message: '그림 번호가 이상해요', retry_after_s: null })),
    inv_sales_favs: () => state.favs,
    inv_sales_favs_put: ({ list }) => {
      // Rust favs_ok와 같아요: 100개까지, id 0~40자·이름 1~40자 글, o는 객체, 통째로 64KB까지.
      const len = (v) => (typeof v === 'string' ? [...v].length : -1);
      const ok = Array.isArray(list) && list.length <= 100
        && list.every((r) => r && len(r.id) >= 0 && len(r.id) <= 40 && len(r.name) >= 1 && len(r.name) <= 40
          && r.o && typeof r.o === 'object' && !Array.isArray(r.o))
        && new TextEncoder().encode(JSON.stringify(list)).length <= 64 * 1024;
      if (!ok) return reject({ code: 'bad_request', message: '즐겨찾기를 저장하지 못했어요', retry_after_s: null });
      state.favs = clone(list);
      return state.favs;
    },
    // 판매 ② 접수(Rust slip.rs가 서버에 묻는 것을 흉내): 같은 req면 같은 접수, 장부는 바로 들어가요(sent).
    inv_slip_post: ({ body }) => slipPost(body),
    inv_slip_mine: () => ({ rows: state.slips.filter((x) => x.by === person.name).slice().reverse().map(slipView) }),
    inv_slip_get: ({ no }) => {
      const x = state.slips.find((y) => y.no === no);
      if (!/^[0-9-]{1,20}$/.test(String(no))) return reject({ code: 'bad_request', message: '접수번호가 이상해요' });
      return x ? { slip: { ...slipView(x), first: slipFirst(x) } } : reject({ code: 'not_found', message: '찾지 못했어요' });
    },
    inv_slip_serial: ({ n }) => {
      const norm = String(n || '').replace(/[\s-]/g, '').toUpperCase();
      if (!/^[A-Z0-9]{4,20}$/.test(norm)) return reject({ code: 'bad_request', message: '요청 값을 확인해 주세요', field: 'n' });
      const dup = state.slips.filter((x) => x.serial === norm).pop();
      return {
        n: norm,
        stock: norm === '0000777' ? { state: 'stock', place_name: '창동', here: true } : norm === '0000888' ? { state: 'stock', place_name: '다산', here: false } : null,
        dup: dup ? { no: dup.no, at: dup.at, store: dup.store } : null,
      };
    },
    inv_slip_lists: () => ({ agencies: { SK: ['AB'], KT: ['CD'], LG: ['EF'] }, routes: ['기존고객', '지인소개'], as: null }),
    // 판매 ④ 단가표 받기(계획 C): ui.e2e.cjs가 넣은 지어낸 판(window.__gp_price = {book, conf, at}). 서버처럼 같은
    // 표지면 {tag, same, my_region}, 판 내용 칸은 table.book이에요.
    inv_price: ({ have } = {}) => {
      const P = window.__gp_price;
      if (!P || state.price === 'none') return reject({ code: 'price_no_table', message: '단가표가 아직 없어요' });
      if (state.price === 'offline') return reject(OFFLINE);
      const id = state.priceTable;
      const tag = `t${id}c${P.conf.v}`;
      if (have === tag) return { tag, same: true, my_region: state.priceRegion };
      return { tag, table: { table_id: id, at: P.at + id, book: clone(P.book) }, conf: clone(P.conf), my_region: state.priceRegion };
    },
    inv_act_draft: () => actDraftView(),
    inv_act_set: ({ draft: d }) => {
      // Rust act_set처럼 같은 이동이면 폰에 남은 acts를 이어 받아요.
      const old = state.act.expect;
      const next = clone(d);
      if (next.expect && old && next.expect.move_id && next.expect.move_id === old.move_id) {
        next.expect.acts = [...new Set([...(next.expect.acts || []), ...(old.acts || [])])];
      }
      state.act = next;
      return null;
    },
    inv_act_begin_scan: () => {
      state.scanFor = 'act';
      return null;
    },
    // Rust(act.rs의 UNITS_MAX)처럼 합이 500을 넘으면 초안은 그대로예요.
    inv_act_attach: ({ scan: s }) => {
      const units = [...state.act.units];
      for (const p of s.phones || []) {
        const u = { brand: brandCode(p.brand), number: String(p.number).trim().toUpperCase() };
        if (!units.some((x) => x.brand === u.brand && x.number === u.number)) units.push(u);
      }
      state.scanFor = null;
      if (units.length > 500) return reject({ code: 'too_many', message: '한 번에 500대까지예요', retry_after_s: null });
      state.act.units = units;
      return actDraftView();
    },
    inv_lookup: ({ inputs }) => inputs.map((q) => ({
      query: q,
      units: [{ brand: 'samsung', number: q, state: 'pending', place_name: `${BAD}창동`, defect: false, carrier: 'SKT', model: null, in_date: '2026-12-04', supplier_name: '<b>굵게</b>', events: [{ at: 0, kind: 'batch_registered', actor: '다산 김시험 · 창동', place_name: '창동', reason: null }] }],
    })),
    inv_recent: () => ({ place: { place_id: 3, name: '창동' }, batches: [{ batch_id: 'b-1', registered_at: 0, registered_by: '다산 김시험 · 창동', supplier_name: '<b>굵게</b>', unit_count: 2, state: 'rejected', reason: `${BAD}사유`, test: true }] }),
    inv_set_address: ({ input }) => input,
    inv_login: () => ({ state: 'ok', me }),
    inv_login_wait: () => ({ state: 'pending', message: '관리자 승인을 기다리고 있어요' }),
    inv_logout: ({ confirms }) => (confirms === 2
      ? null
      : reject({ code: 'unsent', message: '아직 안 보낸 입고 2건이 있어요', retry_after_s: null, unsent: 2, unreadable: 0 })),
    analyze_live: () => ({ units: [], not_phone: [] }),
    'plugin:boxscan|pending_result': () => ({ live: null, import: null, unreadable: 0 }),
    'plugin:boxscan|ack_result': () => ({ removed: true }),
    // e2e가 window.__fakeState.nextScan에 폰(phone() 모양의 일부)을 넣으면 다음 찍기 한 번은 그 폰들이에요.
    'plugin:boxscan|scan_live': () => {
      const next = state.nextScan;
      state.nextScan = null;
      return next ? scan(next.map((o) => phone(o)), 'tok-next') : scan([galaxy, iphone], 'tok-live');
    },
    'plugin:boxscan|scan_photo': () => ({ reads: [{ raw: 'https://inv2.example.com', format: 'QR_CODE' }] }),
    'plugin:boxscan|models': () => ({ entries: clone(state.book), learned: 0, bad: false, locked: false, text: '' }),
    'plugin:boxscan|set_model': ({ key, model, colour, capacity }) => {
      state.book = state.book.filter((e) => e.key !== key);
      if (model) state.book.push({ key, model, colour, capacity });
      return { entries: clone(state.book), learned: 0, bad: false, locked: false, text: '' };
    },
    'plugin:boxscan|share': () => ({ files: 0 }),
    // 복사해 둔 글(e2e가 window.__fakeState.clip에 넣어요). 없으면 플러그인처럼 빈 글이에요.
    'plugin:boxscan|read_clipboard': () => ({ text: state.clip || '' }),
    // 카톡의 [공유]로 온 글(e2e가 state.shared나 주소의 shared=에 넣어요). 플러그인처럼 한 번만 줘요.
    'plugin:boxscan|take_shared_text': () => {
      const text = state.shared;
      state.shared = '';
      return { text };
    },
    'plugin:boxscan|thumb': () => reject('사진 없음'),
  };

  // 경우마다 바꾸는 답
  if (CASE === 'recover') {
    fake.inv_status = () => status({ signed_in: false, me: null, work_line: '' });
    fake['plugin:boxscan|pending_result'] = () => ({ live: scan([galaxy], 'tok-stage0'), import: null, unreadable: 0 });
  }
  if (CASE === 'codename') {
    // 0.1.0 ⑥ 모델 코드: 라벨 글씨는 못 읽었지만 모델 코드로 앱 표에서 이름을 낸 폰(code_name)과, code_name 칸이 없는 예전 결과의 폰
    fake.inv_status = () => status({ signed_in: false, me: null, work_line: '' });
    const byCode = phone({ number: '0000003', raw: 'SMS942EV00000034', code: 'SMS942EV', code_name: { model: '갤럭시 S26', colour: '코발트 바이올렛', capacity: '256GB' } });
    const old = phone({ number: '0000004', raw: 'SMS942EK00000042', code: 'SMS942EK' });
    fake['plugin:boxscan|pending_result'] = () => ({ live: scan([byCode, old], 'tok-codename'), import: null, unreadable: 0 });
  }
  if (CASE === 'matrix') {
    // 완성본: 짧은 모델 코드(자가유통 박스의 번호 바코드 앞 5자)와 네모 코드(데이터매트릭스) 앞 3자로 낸 이름
    fake.inv_status = () => status({ signed_in: false, me: null, work_line: '' });
    const fold = { model: '갤럭시 Z 폴드8 울트라', colour: '', capacity: '' };
    const plus = { model: '갤럭시 S26+', colour: '', capacity: '' };
    const s26 = { model: '갤럭시 S26', colour: '블랙', capacity: '256GB' };
    const short = (o) => phone({ code_one_colour: true, matrix_name: null, ...o });
    // ⑥ 씨앗이 있는 짧은 모델 코드: 이름이 다 나와요(네모 코드의 모델 ⑦보다 앞)
    const seeded = short({ number: '0000005', raw: 'CTKSM0000005U', code: 'CTKSM', code_name: { model: '갤럭시 Z 폴드8 울트라', colour: '크림', capacity: '256GB' }, matrix_name: fold });
    // ⑦ 네모 코드만 읽힌 박스: 모델만 알아요(이름을 적을 열쇠가 없어요)
    const square = phone({ number: '0000006', raw: 'AYE0000006L', format: 'DATA_MATRIX', code: null, code_name: null, matrix_name: fold });
    // ⑦ + 처음 보는 짧은 모델 코드: 모델만 보이고, 그 코드로 이름을 붙일 수 있어요
    const fresh = short({ number: '0000007', raw: 'CZ01M0000007Y', code: 'CZ01M', code_name: null, matrix_name: plus });
    // ⑤ 같은 모델 코드 박스의 라벨 이름: 상품 바코드 이름을 옮기지 않을 박스(label_doubt)에도 붙어요(모델 코드는 그 박스 자기 번호 바코드의 것)
    const own = short({ number: '0000008', raw: 'CY02M0000008Z', code: 'CY02M', code_name: null, label: { ...s26, key: 'SM-S942NZKE' } });
    const doubted = short({ number: '0000010', raw: 'CY02M0000010S', code: 'CY02M', code_name: null, label_doubt: true });
    const live = scan([seeded, square, fresh, own, doubted], 'tok-matrix');
    live.label_keys = { CY02M: { ...s26, label_key: 'SM-S942NZKE', sources: ['0000008'] } };
    fake['plugin:boxscan|pending_result'] = () => ({ live, import: null, unreadable: 0 });
  }
  if (CASE === 'doubtcolour') {
    // 후속 검토 P1: 색이 둘일 수 있는 이통사 모델 코드(SMS931EB)의 박스 둘. 같은 모델 코드 박스의 라벨에서 옮긴 이름(⑤)에는 색이 없어요.
    // 상품 바코드 이름을 옮기지 않을 박스(label_doubt)도 그 이름뿐이면 처음 보는 상품 바코드 칸에서 색을 적을 수 있어야 해요
    fake.inv_status = () => status({ signed_in: false, me: null, work_line: '' });
    const navy = { model: '갤럭시 S25', colour: '네이비', capacity: '256GB' };
    const own = phone({ number: '0000011', raw: 'SMS931EB0000011W', code: 'SMS931EB', gtin: '8800000000015', label: { ...navy, key: 'SM-S931NDBE' } });
    const doubted = phone({ number: '0000012', raw: 'SMS931EB0000012X', code: 'SMS931EB', gtin: '8800000000022', label_doubt: true });
    const live = scan([own, doubted], 'tok-doubtcolour');
    live.label_keys = {
      SMS931EB: { model: '갤럭시 S25', colour: '', capacity: '256GB', label_key: null, sources: ['0000011'] },
      8800000000015: { ...navy, label_key: 'SM-S931NDBE', sources: ['0000011'] },
    };
    fake['plugin:boxscan|pending_result'] = () => ({ live, import: null, unreadable: 0 });
  }
  if (CASE === 'login') {
    fake.inv_status = () => status({ signed_in: false, me: null, work_line: '' });
    fake.inv_login = () => wait(2000).then(() => reject({ code: 'bad_credentials', message: '이름이나 비밀번호가 맞지 않아요', retry_after_s: null }));
  }
  if (CASE === 'home') {
    fake.inv_status = () => status({ work_line: BAD, outbox: { sending: 1, needs_fix: 1, held: 0, unreadable: 0 } });
  }
  if (CASE === 'too-old') {
    // 서버가 이 앱 판을 더 받지 않아요(app_too_old): 첫 화면에 업데이트 알림, 보내기 대기 줄마다 '앱을 업데이트하면 보내요'(TESTS-6).
    fake.inv_status = () => status({ update_needed: true, outbox: { sending: 1, needs_fix: 0, held: 0, unreadable: 0 } });
    fake.inv_outbox = () => [
      { batch_id: 'b-9', state: 'sending', hold: null, fix: null, actions: ['discard'], maybe_on_pc: true, units: 1, supplier: '시험거래처', registered_at: 0, at: 0, models: '', received_at: null, by: '김시험', answer: null },
    ];
  }
  if (CASE === 'longname') {
    // 화면 U4: 긴 근무 줄(40자) · 보내기 대기 120건(고칠 것 있음) · 받을 이동 12건 · 하던 일 셋
    fake.inv_status = () => status({
      work_line: `${'가나다라마바사아자차'.repeat(3)} 김시험 · 창동창동창동`,
      outbox: { sending: 117, needs_fix: 3, held: 0, unreadable: 0 },
      incoming: 12,
      doing: { intake: 12, act: 3, stocktake: 140 },
    });
  }
  if (CASE === 'checkfail') {
    state.draft = draft({ supplier_id: 4, carrier: 'SKT', declared_count: 2, phones: [galaxy, iphone].map((p) => ({ phone: clone(p), carrier: 'SKT', defect: false, retyped: null, shown: null })) });
    fake.inv_check = () => reject({ code: 'unreachable', message: '서버에 닿지 않아요', retry_after_s: null });
  }
  if (CASE === 'register-fix') {
    // 서버가 입고 묶음을 받지 않았어요(막힌 번호): 3/3이 번호·까닭과 [보내기 대기 열기]를 보여요(APPSTOCK-7).
    state.draft = draft({ supplier_id: 4, carrier: 'SKT', declared_count: 2, phones: [galaxy, iphone].map((p) => ({ phone: clone(p), carrier: 'SKT', defect: false, retyped: null, shown: null })) });
    fake.inv_register = () => {
      state.registers += 1;
      return { batch_id: state.draft.batch_id, state: 'needs_fix', hold: null, fix: { code: 'batch_blocked', message: `${BAD}막힌 번호가 있어요`, units: [{ number: '0000002', message: `${BAD}이미 재고에 있어요` }], field: null, store: null }, actions: ['drop_blocked', 'back_to_draft', 'discard'], maybe_on_pc: false, units: 2, supplier: '시험거래처', registered_at: 0, at: 0, models: '', received_at: null, by: '김시험', answer: null };
    };
  }
  if (CASE === 'crash') {
    state.draft = draft({ supplier_id: 4, carrier: 'SKT', scanning: true });
    fake['plugin:boxscan|pending_result'] = () => ({ live: scan([galaxy, phone({ number: '0000002', raw: 'SMA175AA00000026' })], 'tok-crash'), import: null, unreadable: 0 });
  }
  if (CASE === 'crash-attach-err') {
    // 3차 점검 A2-scan-1: 찍다가 꺼진 입고를 이어 받는데 붙이기가 실패해요(폰 저장 공간이 꽉 참).
    state.draft = draft({ supplier_id: 4, carrier: 'SKT', scanning: true });
    fake['plugin:boxscan|pending_result'] = () => ({ live: scan([galaxy], 'tok-crash'), import: null, unreadable: 0 });
    fake.inv_draft_attach = () => reject({ code: 'storage', message: '폰에 저장하지 못했어요' });
  }
  if (CASE === 'crash-attach-err2') {
    // LEFT-6: 위와 같은데 앞에서 찍은 폰이 있어서 2/3으로 열려요. 초안 저장도 안 되고, 서버 검사(inv_check)의 답은 켤 때부터 붙들어 둬요.
    // 시험이 __roomAgain()으로 폰 저장 공간을 비우고 __letCheck()로 검사 답을 놓아줘요(셈을 넘기면 그 셈으로요).
    // &short-note=1이면 붙이기만 까닭 글 없이 실패해요(알림이 한 줄이고 초안 저장은 돼요).
    // 넣은 대수는 1/3이 꼭 받아요: 찍다가 꺼졌으니 찍은 수가 모자라서 2/3에 '대수가 다른 사유' 칸이 보여요(알림 줄이 그 아래예요).
    state.draft = draft({ supplier_id: 4, declared_count: 2, carrier: 'SKT', scanning: true, phones: [{ phone: clone(galaxy), carrier: 'SKT', defect: false, retyped: null, shown: null }] });
    fake['plugin:boxscan|pending_result'] = () => ({ live: scan([iphone], 'tok-crash'), import: null, unreadable: 0 });
    const { inv_draft_attach: attachReal, inv_draft_save: saveReal, inv_check: checkReal } = fake;
    fake.inv_draft_attach = fake.inv_draft_save = () => reject({ code: 'storage', message: '폰에 저장하지 못했어요' });
    if (new URLSearchParams(location.search).has('short-note')) Object.assign(fake, { inv_draft_attach: () => reject({ code: 'storage', message: '' }), inv_draft_save: saveReal });
    window.__roomAgain = () => Object.assign(fake, { inv_draft_attach: attachReal, inv_draft_save: saveReal });
    const held = [];
    fake.inv_check = () => new Promise((ok) => held.push(ok));
    window.__letCheck = (counts) => {
      fake.inv_check = checkReal;
      held.splice(0).forEach((ok) => ok({ ...checkReal(), ...(counts && { counts }) }));
    };
  }
  if (CASE === 'shared') {
    // 화면 U4: 이 폰에서 로그인한 최근 이름(최근 것부터).
    fake.inv_status = () => status({ me: sharedMe, work_line: '공용 폰', recent_names: ['김시험', `${BAD}이시험`] });
    fake.inv_me = () => sharedMe;
    fake.inv_login = ({ batchId }) => ({ state: 'ok', me: { ...sharedMe, person, session: { ...session, scope: 'batch', batch_id: batchId } } });
    const registered = fake.inv_register;
    fake.inv_register = () => (state.registers++ === 0
      ? reject({ code: 'register_window', message: '입고를 시작한 지 2시간이 지났어요. 이름과 비밀번호를 다시 넣어 주세요', numbers: [], retry_after_s: null })
      : registered());
  }
  if (CASE === 'lookup') {
    fake['plugin:boxscan|scan_live'] = () => scan([phone({ number: '0000007' }), phone({ brand: '아이폰', number: 'TESTSN0007', source: '자동', raw: 'STESTSN0007', format: 'CODE_128', code: null })], 'tok-lookup');
    // 0000007은 판매로 나간 폰(개통실 확인 전). 기록은 서버 app_events 모양(최근 것부터).
    const look = fake.inv_lookup;
    fake.inv_lookup = ({ inputs }) => look({ inputs }).map((a) => (a.query !== '0000007' ? a : {
      query: a.query,
      units: [{ ...a.units[0], state: 'out', out_kind: 'sale', out_date: '2026-12-16', confirmed: false, to_place_name: null,
        events: [{ at: 0, kind: 'unit_sold', actor: '다산 김시험 · 창동', place_name: '창동', reason: null }, ...a.units[0].events] }],
    }));
  }

  if (CASE === 'act-offline') {
    fake.inv_look = ({ units }) => ({
      place: null, offline: true, shared: false, note: null,
      rows: [{ group: 'offline', title: '서버에 못 닿았어요. 판매(개통)만 할 수 있어요', count: units.length,
        units: units.map((u) => ({ ...u, line: u.number, name: null })),
        buttons: [{ kind: 'sell', label: '판매(개통)', reason: false, warn: false, units: units.map((u) => ({ ...u, name: null })) }], note: null }],
    });
    fake.inv_act = ({ req }) => actAnswer(req, true);
  }
  if (CASE === 'act-shared') {
    // 공용 폰: 기기 열쇠의 look은 단추가 없고, [이름 넣고 처리]로 받은 일 열쇠(actionId)의 look은 그 번호의 줄만 단추와 함께 와요.
    fake.inv_status = () => status({ me: sharedMe, work_line: '공용 폰' });
    fake.inv_me = () => sharedMe;
    fake.inv_login = ({ batchId }) => ({ state: 'ok', me: { ...sharedMe, person, session: { ...session, scope: 'batch', batch_id: batchId } } });
    fake.inv_look = ({ units, actionId }) => {
      if (!actionId) {
        return { place: null, offline: false, shared: true, note: '공용 폰이에요. 줄마다 [이름 넣고 처리]를 눌러 주세요', rows: actRows().map((r) => ({ ...r, buttons: [] })) };
      }
      const want = new Set(units.map((u) => u.number));
      return { ...actView(), rows: actRows().filter((r) => r.units.some((u) => want.has(u.number))) };
    };
  }
  if (CASE === 'act-office') {
    // 개통실(오늘 매장 없음): look의 place가 없고 여러 매장의 재고는 위치마다 한 줄이에요(Rust group_rows). 셋째 줄은 place가 없는 옛 앱의 답.
    const office = (title, number) => actRow('stock_here', title, number, [btn('send', '다른 매장으로 보내기', number)]);
    fake.inv_look = () => ({
      place: null, offline: false, shared: false, note: null,
      rows: [{ ...office('본점 재고 1대', '0000001'), place: 1 }, { ...office('창동 재고 1대', '0000002'), place: 3 }, office('우리 매장 재고 1대', '0000003')],
    });
  }
  if (CASE === 'act-resume') {
    // 찍어서 처리를 찍다가 앱이 꺼졌어요: 켜면 남은 찍기 결과를 그 초안에 붙이고 그 화면을 열어요.
    state.scanFor = 'act';
    fake.inv_status = () => status({ scan_for: state.scanFor });
    fake['plugin:boxscan|pending_result'] = () => ({ live: scan([galaxy], 'tok-act'), import: null, unreadable: 0 });
  }
  if (CASE === 'stocktake-resume') {
    // 재고조사를 찍다가 앱이 꺼졌어요: 켜면 남은 찍기 결과를 조사 초안에 붙이고 그 화면을 열어요.
    state.scanFor = 'stocktake';
    state.stocktake = { stocktake_id: ST_ID, place_id: 3, supplier_id: null, started_at: 0, units: [{ brand: 'samsung', number: '0000005' }] };
    fake.inv_status = () => status({ scan_for: state.scanFor });
    fake['plugin:boxscan|pending_result'] = () => ({ live: scan([galaxy], 'tok-st'), import: null, unreadable: 0 });
  }
  if (CASE === 'stocktake-found') {
    // 하던 조사(초안)가 있어 지난 결과는 그려지지 않았는데, 지난 조사에 알리지 않은 '찾음'이 있어요(전체 점검 새 눈 I1).
    state.stocktake = { stocktake_id: ST_ID, place_id: 3, supplier_id: null, started_at: 0, units: [{ brand: 'samsung', number: '0000005' }] };
    state.lastMissing = LAST_MISSING();
    state.refound = [{ brand: 'samsung', number: '0000009', sent: false }];
  }
  if (CASE === 'shared-found') {
    // 공용 폰: 끝낸 조사의 찾은 폰을 알리려면 조사 번호로 이름을 받아야 해요(서버 need_person → Rust no_person).
    state.lastMissing = LAST_MISSING();
    state.refound = [{ brand: 'samsung', number: '0000009', sent: false }];
    fake.inv_stocktake_last = () => stocktakeResult();
    fake.inv_status = () => status({ me: sharedMe, work_line: '공용 폰' });
    fake.inv_me = () => sharedMe;
    fake.inv_login = ({ batchId }) => {
      if (batchId === ST_ID) state.foundLogin = true;
      return { state: 'ok', me: { ...sharedMe, person, session: { ...session, scope: 'batch', batch_id: batchId } } };
    };
    const send = fake.inv_stocktake_found_send;
    fake.inv_stocktake_found_send = () => (state.foundLogin ? send() : reject({ code: 'no_person', message: '이름·비밀번호를 넣어 주세요', retry_after_s: null }));
  }
  if (CASE === 'refind-resume') {
    // 없는 것을 다시 찾다가 앱이 꺼졌어요: 켜면 남은 찍기 결과를 찾음 표시에 붙이고 재고조사 화면을 열어요.
    state.scanFor = 'refind';
    state.lastMissing = LAST_MISSING();
    fake.inv_stocktake_last = () => stocktakeResult();
    fake.inv_status = () => status({ scan_for: state.scanFor });
    fake['plugin:boxscan|pending_result'] = () => ({ live: scan([phone({ number: '0000009' })], 'tok-refind'), import: null, unreadable: 0 });
  }
  if (['stocktake-lost', 'refind-lost', 'act-lost', 'crash-lost'].includes(CASE)) {
    // 2차 점검 SCAN-3: 찍다가 꺼진 뒤 오래돼서 폰이 찍던 목록을 꺼내지 못했어요(stale). 이어 받는 화면이 다시 찍으라고 알려요.
    if (CASE === 'stocktake-lost') {
      state.scanFor = 'stocktake';
      state.stocktake = { stocktake_id: ST_ID, place_id: 3, supplier_id: null, started_at: 0, units: [{ brand: 'samsung', number: '0000005' }] };
    }
    if (CASE === 'refind-lost') {
      state.scanFor = 'refind';
      state.lastMissing = LAST_MISSING();
      fake.inv_stocktake_last = () => stocktakeResult();
    }
    if (CASE === 'act-lost') state.scanFor = 'act';
    if (CASE === 'crash-lost') state.draft = draft({ supplier_id: 4, carrier: 'SKT', scanning: true });
    else fake.inv_status = () => status({ scan_for: state.scanFor });
    fake['plugin:boxscan|pending_result'] = () => ({ live: null, import: null, unreadable: 0, stale: 1 });
  }
  if (new URLSearchParams(location.search).has('hold-lists')) {
    // 이어 받는 화면은 켜자마자 저절로 열려요: 목록(inv_lists)의 답을 켤 때부터 붙들어 두고, 시험이 __letLists()로 놓아줘요(참이면 못 받은 답).
    const real = fake.inv_lists;
    const held = [];
    fake.inv_lists = () => new Promise((ok, no) => held.push([ok, no]));
    window.__letLists = (fail) => held.splice(0).forEach(([ok, no]) => (fail ? no({ code: 'offline', message: '서버에 닿지 않아요' }) : ok(real())));
  }
  if (new URLSearchParams(location.search).has('hold-look')) {
    // [찍어서 처리]의 알아보기(inv_look)도 같아요: 앞에서 찍은 폰이 초안에 한 대 있고, 시험이 __letLook()으로 답을 놓아줘요(참이면 못 받은 답).
    state.act.units = [{ brand: 'samsung', number: '0000001' }];
    const real = fake.inv_look;
    const held = [];
    fake.inv_look = (a) => new Promise((ok, no) => held.push([ok, no, a]));
    window.__letLook = (fail) => held.splice(0).forEach(([ok, no, a]) => (fail ? no({ code: 'internal', message: '서버에 문제가 있어요', retry_after_s: null }) : ok(real(a))));
  }
  if (CASE === 'stocktake-badimport' || CASE === 'act-lost-err') {
    // SCAN-3 다시 보기: 깨진 것이 사진에서 읽기 결과뿐이면(live_unreadable 0) 다시 찍으라고 하지 않아요.
    // 못 꺼낸 목록이 있으면서 붙이기도 실패했으면 두 알림을 같이 보여요(알림이 오류를 가리지 않게).
    if (CASE === 'stocktake-badimport') {
      state.scanFor = 'stocktake';
      state.stocktake = { stocktake_id: ST_ID, place_id: 3, supplier_id: null, started_at: 0, units: [{ brand: 'samsung', number: '0000005' }] };
      fake['plugin:boxscan|pending_result'] = () => ({ live: null, import: null, unreadable: 1, stale: 0, live_unreadable: 0 });
    } else {
      state.scanFor = 'act';
      fake.inv_act_attach = () => reject({ code: 'storage', message: '폰에 저장하지 못했어요' });
      fake['plugin:boxscan|pending_result'] = () => ({ live: null, import: null, unreadable: 1, stale: 0, live_unreadable: 1 });
    }
    fake.inv_status = () => status({ scan_for: state.scanFor });
  }
  if (CASE === 'moves' || CASE === 'move-taken' || CASE === 'moves-shared') {
    // 받을 이동 한 건(보낸 사람·위치 이름에 나쁜 글). 줄 글은 Rust(move_lines)가 만든 모양 그대로예요.
    fake.inv_status = () => status({ incoming: 1 });
    fake.inv_incoming = () => ({
      place: { place_id: 3, name: '창동' }, note: null,
      moves: [{
        move_id: '00000000-0000-4000-8000-0000000000b1', phoneclick: '이동', from: { place_id: 5, name: `${BAD}다산` }, to: { place_id: 3, name: '창동' },
        sent_at: 0, sent_by: `${BAD}다산 이시험`, count: 2, left: 2, days: 0, state: 'open',
        title: `${BAD}다산 → 창동 · 2대 · 0일째 · 이동`, sub: `이동중 · ${BAD}다산 이시험 · 12/4 14:05`,
        units: [{ brand: 'samsung', number: '0000001', line: `0000001 · ${BAD}갤럭시 A17 · 아직`, open: true }, { brand: 'samsung', number: '0000002', line: '0000002 · 모델 모름 · 아직', open: true }],
      }],
    });
  }
  if (CASE === 'moves-shared') {
    // 공용 폰(사람 없는 기기 열쇠): 건수는 모르고, 이동 목록은 이름을 넣은 뒤에만 와요(아래 공용 폰 묶음).
    fake.inv_status = () => status({ me: sharedMe, work_line: '오늘 근무 위치를 아직 못 받았어요', incoming: null });
    fake.inv_me = () => sharedMe;
    fake.inv_login = ({ batchId }) => ({ state: 'ok', me: { ...sharedMe, person, session: { ...session, scope: 'batch', batch_id: batchId } } });
  }
  if (CASE === 'move-taken') {
    // 받을 이동을 찍는 사이 다른 폰이 0000002를 먼저 받았어요: 받기 일은 막힘(고칠 것 있음)으로 와요.
    fake.inv_act = ({ req }) => {
      const out = actAnswer(req, false);
      state.acted[req.action_id].state = 'needs_fix';
      out.row = { ...out.row, state: 'needs_fix', received_at: null, actions: ['drop_blocked', 'discard'],
        fix: { code: 'blocked', message: '이미 받은 폰이 있어요', units: [{ number: '0000002', message: '다른 폰이 먼저 받았어요' }], field: null, store: null } };
      out.answer = null;
      return out;
    };
  }
  if (CASE === 'outbox-actions') {
    const actionRow = (o) => ({
      kind: 'action', retrying: false, behind: false, late: false, hold: null, fix: null, actions: ['discard'], maybe_on_pc: true, units: 1,
      supplier: null, registered_at: null, at: 0, models: '갤럭시 A17 블랙 1', received_at: null, by: '김시험', answer: null, ...o,
    });
    fake.inv_outbox = () => [
      // 12/16 14:30(한국 시각)에 한 판매
      actionRow({ batch_id: 'a-1', action: 'sell', title: '판매(개통) 1대', state: 'sending', retrying: true, late: true, at: Date.UTC(2026, 11, 16, 5, 30),
        fix: { code: 'action_blocked', message: `${BAD}늦게 왔어요`, late: true, units: [], field: null, store: null } }),
      actionRow({ batch_id: 'a-2', action: 'send', title: `보내기 1대 → ${BAD}다산`, state: 'sending', behind: true }),
      actionRow({ batch_id: 'a-3', action: 'customer_out', title: '고객분출 1대', state: 'passed', actions: [], maybe_on_pc: false }),
      actionRow({ batch_id: 'a-4', action: 'sell', title: '판매(개통) 2대', state: 'needs_fix', late: true, units: 2, maybe_on_pc: false,
        actions: ['drop_blocked', 'resend', 'discard'],
        fix: { code: 'action_blocked', message: `${BAD}이미 나간 폰이 있어요`, late: true, units: [{ brand: 'samsung', number: '0000001', message: `${BAD}12/3 판매` }], field: null, store: null } }),
    ];
  }

  if (CASE === 'sales-slow') {
    // 받기가 3초 걸려요(처음 [상담]은 폰에 둔 자료로 먼저 그려야 해요, 마지막 점검 B1).
    const quick = fake.inv_sales_sync;
    fake.inv_sales_sync = (a) => new Promise((ok) => setTimeout(() => ok(quick(a)), 3000));
  }
  // 판매 ② 접수 경우: slip-wait(장부 넣는 중) · slip-dup(같은 일련번호) · slip-offline(접수만 서버에 못 닿음) ·
  // slip-office(개통실 사람: 매장·판매자 고르기). 공용 폰(shared)의 기기 열쇠에는 사람이 없어 서버가 need_person이에요.
  if (CASE === 'slip-wait') {
    const post = fake.inv_slip_post;
    fake.inv_slip_post = (a) => {
      const r = post(a);
      const x = state.slips[state.slips.length - 1];
      if (x && r && r.slip && r.slip.no === x.no) {
        x.ledger = { state: 'wait', row: null, at: null, missing: [], err: null };
        return { slip: slipView(x) };
      }
      return r;
    };
  }
  if (CASE === 'slip-dup') {
    fake.inv_slip_post = () => reject({ code: 'slip_dup', message: '이미 접수된 일련번호예요. 개통실에 카톡으로 알려 주세요', no: '261203-0007', at: 0, store: '다산' });
  }
  if (CASE === 'slip-offline') {
    for (const name of ['inv_slip_post', 'inv_slip_mine', 'inv_slip_get', 'inv_slip_serial', 'inv_slip_lists']) fake[name] = () => reject(OFFLINE);
  }
  if (CASE === 'slip-office') {
    const officeMe = { ...me, person: { ...person, role: 'office', display: '개통실 김시험' } };
    fake.inv_status = () => status({ me: officeMe, work_line: '개통실 김시험' });
    fake.inv_me = () => officeMe;
    fake.inv_slip_lists = () => ({
      agencies: { SK: ['AB'], KT: ['CD'], LG: ['EF'] }, routes: ['기존고객', '지인소개'],
      as: { places: lists.places, sellers: [{ name: '김시험', place_id: 3 }, { name: `${BAD}이시험`, place_id: 1 }] },
    });
    // 개통실 사람에게 서버는 일련번호 재고의 here를 늘 거짓으로 줘요(근무 매장이 없어요, 서버 slip/api.rs serial).
    const serial = fake.inv_slip_serial;
    fake.inv_slip_serial = (a) => {
      const r = serial(a);
      return r && r.stock ? { ...r, stock: { ...r.stock, here: false } } : r;
    };
  }
  if (CASE === 'my-slips') {
    // [내 접수]: 장부 상태 셋(들어감·넣는 중·못 넣음)인 내 접수 셋과 다른 사람 접수 하나. 상품 이름 하나는 나쁜 글.
    const at = Date.UTC(2026, 11, 4, 1, 30);
    const one = (i, by, ledger, o = {}) => ({
      req: `r-${i}`, no: `261204-000${i}`, at: at + i * 60_000, store: '창동', seller: by, by,
      cust: { name: `손님${'일이삼사'[i - 1]}`, phone: '010-1111-2222', rrn: '900101-1000000' },
      goods: '갤럭시 S25 256G', serial: `000077${i}`, serial_later: false, usim_only: false, ledger, ...o,
    });
    state.slips.push(
      one(1, person.name, { state: 'sent', row: 41, at, missing: ['권역'], err: null }),
      one(2, person.name, { state: 'wait', row: null, at: null, missing: [], err: null }, { goods: `${BAD}폰`, serial: '', serial_later: true }),
      one(3, person.name, { state: 'stuck', row: null, at: null, missing: [], err: 'ledger_access' }),
      one(4, '이시험', { state: 'sent', row: 42, at, missing: [], err: null }),
    );
  }
  if (CASE === 'shared' || CASE === 'act-shared' || CASE === 'shared-found' || CASE === 'moves-shared') {
    const np = { code: 'need_person', message: '이름과 비밀번호를 넣어 주세요', retry_after_s: null };
    // 받을 이동(서버 moves.rs `key.person()?`)은 이름을 넣어 로그인한 그 번호(actionId)의 열쇠로만 답해요.
    const signed = new Set();
    const login = fake.inv_login;
    const incoming = fake.inv_incoming;
    fake.inv_login = (a) => {
      signed.add(a.batchId);
      return login(a);
    };
    fake.inv_incoming = (a) => (a && signed.has(a.actionId) ? incoming(a) : reject(np));
    // 단가표 받기도 사람 열쇠만(서버 app_get · t99 app_price_needs_person).
    for (const name of ['inv_slip_post', 'inv_slip_mine', 'inv_slip_get', 'inv_slip_serial', 'inv_slip_lists', 'inv_price']) fake[name] = () => reject(np);
  }
  if (CASE === 'off') {
    // 재고 쪽을 열지 못한 앱(src-tauri가 inv_off로 답해요). 0단계 명령은 그대로예요.
    const off = { code: 'inv_off', message: '재고 앱을 열지 못했어요. 폰 저장 공간을 비우고 앱을 완전히 껐다가(최근 앱 목록에서 밀어서 끄기) 다시 켜 주세요. [그냥 찍기(0단계 시험)]는 쓸 수 있어요', retry_after_s: null };
    for (const name of Object.keys(fake)) if (name.startsWith('inv_')) fake[name] = () => reject(off);
  }
  if (CASE === 'waitretry') {
    // 승인 기다림: 처음 물을 때는 연결이 끊기고, 다음에는 승인돼요.
    let signed = false;
    let waits = 0;
    fake.inv_status = () => (signed ? status() : status({ signed_in: false, me: null, work_line: '' }));
    fake.inv_login = () => ({ state: 'pending', message: '관리자 승인을 기다리고 있어요' });
    fake.inv_login_wait = () => {
      waits += 1;
      if (waits === 1) reject({ code: 'offline', message: '서버에 닿지 않아요. 인터넷을 확인해 주세요', retry_after_s: null });
      signed = true;
      return { state: 'ok', me };
    };
  }
  if (CASE === 'waiting') {
    fake.inv_status = () => status({ signed_in: false, me: null, work_line: '', waiting: true });
  }
  if (CASE === 'no-storage') {
    // 막힌 저장소(사생활 창·꽉 참 같은 것): localStorage·sessionStorage를 만지면 던져요(화면 U4 상담 ②).
    for (const k of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, k, { configurable: true, get() { throw new DOMException('저장소가 막혔어요', 'SecurityError'); } });
    }
  }
  if (CASE === 'wait-rejected') {
    // 다시 켰는데 관리자가 이 기기를 거절했어요: 기다림이 끝나요.
    fake.inv_status = () => status({ signed_in: false, me: null, work_line: '', waiting: true });
    fake.inv_login_wait = () => reject({ code: 'device_rejected', message: '이 기기는 승인되지 않았어요', retry_after_s: null });
  }

  window.__fakeStatus = status;
  window.__fake = fake;
  window.__calls = calls;
  window.__emit = (event, payload) => (listeners[event] || []).forEach((cb) => cb({ event, payload }));
  window.__TAURI__ = {
    core: {
      invoke(name, args) {
        calls.push({ name, args: clone(args || {}) });
        const f = window.__fake[name];
        if (typeof f !== 'function') return Promise.reject({ code: 'unknown', message: `가짜에 없는 명령: ${name}` });
        return Promise.resolve().then(() => f(clone(args || {}))).then(clone);
      },
    },
    event: {
      listen(event, cb) {
        (listeners[event] = listeners[event] || []).push(cb);
        return Promise.resolve(() => {
          listeners[event] = (listeners[event] || []).filter((x) => x !== cb);
        });
      },
    },
  };
})();
