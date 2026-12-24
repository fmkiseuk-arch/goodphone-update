// 판매 ③-2: 견적서 · 고객 안내장 · 필수 동의서 · 카드 안내장을 인쇄 층에 그려요(설계 5-4). 모형은 notice-vals.js가
// 만들고, 여기서는 h(글 마디)와 CSSOM으로 장만 만들어요. 장 크기는 서식지 장(.fp-page 960×1390)과 같아요.
import { h } from './dom.js';

/** 넘친 장 물음(설계 5-5-4). */
export const overText = (names) => `${names.join(' · ')} 글이 길어 아래가 잘려요. 그래도 인쇄할까요?`;

const HASH = /^[0-9a-f]{64}$/;
/** 자료 그림(판매 ① 그림 주소). 못 열면 숨겨요. 그림 번호가 아니면 null. */
function img(id, cls, alt) {
  if (!HASH.test(String(id || ''))) return null;
  const el = h('img', { class: cls, alt: alt || '', src: '/pc/sales/img/' + id });
  el.addEventListener('error', () => {
    el.hidden = true;
  });
  return el;
}

/** 꾸민 줄들(notice-kit fill) → 줄마다 div. 빈 줄은 한 줄 높이만큼 비워요. */
function lines(ls, cls) {
  const box = h('div', { class: cls ? 'ep-tx ' + cls : 'ep-tx' });
  for (const l of ls || []) {
    const row = h('div', { class: l.small ? 'ep-l sm' : 'ep-l' });
    if (!l.parts.length) row.classList.add('nil');
    for (const p of l.parts) {
      if (p.blank) {
        row.append(h('span', { class: 'ep-blank' }));
        continue;
      }
      const c = ['red', 'b', 'mark', 'u'].filter((k) => p[k]).map((k) => 'ep-' + k).join(' ');
      row.append(c ? h('span', { class: c }, p.s) : p.s);
    }
    box.append(row);
  }
  return box;
}
const has = (ls) => Array.isArray(ls) && ls.length > 0;
const signLine = (label, tail) => h('div', { class: 'ep-sg' }, label, h('span', { class: 'ep-ln' }), tail || '(인)');

/** 장 하나. 자식은 h로 붙여요(빈 값 · 배열을 받아요, DOM의 append는 배열을 글로 바꿔요). */
function pageEl(p, cls, ...kids) {
  return h('div', { class: `fp-page ep ${cls} car-${p.car}`, 'data-doc': p.key, 'data-title': p.title }, ...kids);
}

function head(hd) {
  return h('header', { class: 'ep-hd' },
    h('div', null, h('div', { class: 'ep-kick' }, hd.kick), h('h1', null, hd.h1)),
    h('div', { class: 'ep-who' }, hd.store ? h('b', null, hd.store) : null, hd.who ? h('span', null, hd.who) : null, h('span', null, hd.date)));
}

const box = (title, ...kids) => h('section', { class: 'ep-box' }, h('h2', null, title), ...kids);
const spec = (rows) => (rows && rows.length
  ? h('table', { class: 'ep-spec' }, h('tbody', null, rows.map(([k, v]) => h('tr', null, h('th', null, k), h('td', null, v)))))
  : null);
function kv(rows) {
  return h('table', { class: 'ep-kv' }, h('tbody', null, rows.map((r) => h('tr', { class: r.sum ? 'sum' : null },
    h('th', null, r.k, r.ks ? h('small', null, ' ' + r.ks) : null),
    h('td', null, r.v, r.vs ? h('small', null, ' ' + r.vs) : null)))));
}
const big = (b) => h('div', { class: 'ep-big' }, h('span', null, b.k, b.ks ? h('small', null, ' ' + b.ks) : null), h('b', null, b.v));

function est(p) {
  const d = p.dev;
  const pic = img(d.img, 'ep-img ep-devimg') || h('div', { class: 'ep-noimg' }, d.maker || '');
  const tips = p.plan.tips.length
    ? h('div', { class: 'ep-tip' }, h('b', null, '꼭 지켜 주세요'),
      p.plan.tips.map(([k, v, s]) => h('div', null, h('span', null, k), v, s ? h('small', null, ' ' + s) : null)))
    : null;
  const extraRow = (r) => h('tr', null, h('th', null, r.k), h('td', null, r.lines
    ? lines(r.lines)
    : r.pairs.map(([t, b], i) => [i ? ' · ' : '', t, b ? h('b', null, ' ' + b) : null])));
  return pageEl(p, 'ep-est',
    head(p.head),
    h('div', { class: 'ep-chips' }, p.chips.map((c) => h('span', null, c))),
    h('div', { class: 'ep-two' },
      box('단말기', h('div', { class: 'ep-dev' }, pic,
        h('div', null, h('div', { class: 'ep-dn' }, d.nm), h('div', { class: 'ep-dm' }, d.sub), spec(d.spec)))),
      box('요금제', h('div', { class: 'ep-pn' }, p.plan.nm), h('div', { class: 'ep-pf' }, p.plan.fee), spec(p.plan.spec), tips)),
    h('div', { class: 'ep-two' },
      box('단말기 할부 정보', kv(p.inst.rows), big(p.inst.big)),
      box('요금 정보', kv(p.fee.rows), big(p.fee.big), p.fee.note ? h('p', { class: 'ep-note' }, p.fee.note) : null)),
    h('section', { class: 'ep-box ep-bill' }, h('h2', null, '청구 요금 정보'),
      h('div', { class: 'ep-bl' },
        h('div', null, h('span', null, p.bill.now.k, h('small', null, ' ' + p.bill.now.ks)), h('b', null, p.bill.now.v), h('em', null, p.bill.now.sub)),
        h('div', { class: 'hi' }, h('span', null, p.bill.mon.k), h('b', null, p.bill.mon.v), h('em', null, p.bill.mon.sub)))),
    h('section', { class: 'ep-box' }, h('h2', null, '별도 청구 금액', h('span', { class: 'ep-h2r' }, p.extra.head)),
      h('table', { class: 'ep-kv ep-k2' }, h('tbody', null, p.extra.rows.map(extraRow)))),
    h('div', { class: 'ep-two ep-foot' },
      h('section', { class: 'ep-box ep-cau' }, h('h2', null, '휴대폰 구매 시 유의사항'), h('ol', null, p.cau.map((c) => h('li', null, lines(c))))),
      h('section', { class: 'ep-box ep-memo' }, h('h2', null, '메모'), h('div', { class: 'ep-rule' }))),
    h('div', { class: 'ep-sign' }, has(p.agree) ? lines(p.agree, 'ep-agree') : null, signLine('신청/가입자(본인)', '(인/서명)')));
}

function note(p) {
  const block = (b) => h('tr', { class: b.on ? 'on' : null },
    h('td', { class: 'ep-pl' }, b.plans.map((x) => h('div', { class: x.me ? 'me' : null }, x.s))),
    h('td', { class: 'ep-pc' }, h('span', { class: 'ep-tg' }, `${b.tag} 구매 시`), b.on ? h('span', { class: 'ep-you' }, '이 고객') : null,
      lines(b.keep)));
  const plans = p.blocks.length
    ? h('table', { class: 'ep-pt' }, h('thead', null, h('tr', null, h('th', { 'aria-label': '통신사' }, p.carName), h('th', null, ''))),
      h('tbody', null, p.blocks.map(block)))
    : null;
  const off = p.addOff
    ? [h('b', null, p.addOff.date), ' 이후 해지 가능 ', h('small', null, `(D+${p.addOff.d}일)`)]
    : [h('span', { class: 'ep-blank' }), '월 ', h('span', { class: 'ep-blank' }), '일 이후 해지 가능 · D+', h('span', { class: 'ep-blank' }), '일'];
  return pageEl(p, 'ep-n1',
    h('h1', { class: 'ep-nh' }, lines(p.h1)),
    h('div', { class: 'ep-kp' }, h('span', { class: 'ep-lb' }, '휴대폰/워치'), lines(p.phone)),
    h('div', { class: 'ep-kp' }, h('span', { class: 'ep-lb' }, '인터넷 + TV'), lines(p.wired)),
    h('h2', { class: 'ep-tb' }, '▼ 요금제', has(p.planNote) ? lines(p.planNote, 'ep-tbs') : null),
    plans || has(p.guide) || has(p.gl)
      ? h('div', { class: 'ep-frame' }, plans, has(p.guide) ? lines(p.guide, 'ep-guide') : null, has(p.gl) ? lines(p.gl, 'ep-gl') : null)
      : null,
    has(p.addNote) ? lines(p.addNote, 'ep-sm') : null,
    h('h2', { class: 'ep-tb' }, '▼ 부가서비스', h('span', { class: 'ep-off' }, off)),
    h('div', { class: 'ep-frame ep-adds' }, h('span', { class: 'ep-cb' }, p.carName),
      h('div', null, lines(p.adds), p.mine.length ? h('div', { class: 'ep-mine' }, '이 고객 가입: ', h('b', null, p.mine.join(' · '))) : null)),
    has(p.warn) ? lines(p.warn, 'ep-wn') : null,
    h('h2', { class: 'ep-tb' }, h('span', { class: 'ep-lb sm' }, '안내사항')),
    h('ol', { class: 'ep-tips' }, p.tips.map((t) => h('li', null, lines(t)))),
    signLine('구매자(대리인) : ', '(서명/인)'),
    has(p.foot) ? lines(p.foot, 'ep-ft') : null);
}

function agree(p) {
  const yn = () => h('div', { class: 'ep-yn' }, h('span', null, '□ 동의'), h('span', null, '□ 미동의'));
  const who = (w) => h('tr', null, h('td', null, `${w} 휴대폰 번호:`), h('td', null, `${w} 생년월일:`),
    h('td', null, `${w} 성함:`, h('span', { class: 'ep-in' }, '(인)')));
  return pageEl(p, 'ep-n3',
    h('h1', { class: 'ep-ah' }, lines(p.h1)),
    has(p.lead) ? lines(p.lead, 'ep-lead') : null,
    p.qs.map((q) => h('div', { class: 'ep-q' }, lines(q), yn())),
    has(p.law) ? lines(p.law, 'ep-law') : null,
    has(p.ok) ? lines(p.ok, 'ep-ok') : null,
    h('p', { class: 'ep-dt' }, p.date),
    h('table', { class: 'ep-whot' }, h('tbody', null, who('명의자'), who('대리인'))));
}

const signs = (names) => h('div', { class: 'ep-csg' }, names.map((n) => signLine(`${n} : `)));

function card(p) {
  if (p.kind === 'dc') {
    const c = p.card;
    return pageEl(p, 'ep-card ep-dc',
      h('h1', { class: 'ep-ch' }, p.title),
      h('div', { class: 'ep-cn' }, c.nm ? ['카드 : ', h('b', null, c.nm)] : null, c.tier ? [' · 전월 실적 ', h('b', null, `${c.tier}만 원`)] : null,
        c.disc ? [' · 월 할인 ', h('b', null, `${c.disc}원`)] : null),
      lines(p.body, 'ep-lg'),
      signs(['명의자', '대리인', '판매자']),
      h('h2', { class: 'ep-cl' }, '<인정 조건>'), h('ul', { class: 'ep-cu' }, p.ok.map((x) => h('li', null, lines(x)))),
      h('h2', { class: 'ep-cl' }, '▶ 미 인정 조건 ◀'), h('ul', { class: 'ep-cu' }, p.no.map((x) => h('li', null, lines(x)))),
      h('div', { class: 'ep-cbx' }, lines(p.agree), signLine('명의자 : '), signLine('대리인 : ')));
  }
  return pageEl(p, 'ep-card ep-pa',
    h('h1', { class: 'ep-ch2' }, p.title),
    lines(p.head, 'ep-cq'),
    h('ul', { class: 'ep-cb2' }, p.conds.map((x) => h('li', null, lines(x)))),
    p.mine ? h('div', { class: 'ep-mine' }, '이 고객 : 카드 할부 원금 ', h('b', null, `${p.mine.amt}원`), ' · 월 약 ', h('b', null, `${p.mine.m}원`), ' × 24개월') : null,
    h('h2', { class: 'ep-cl2' }, '✔ 안내사항'),
    h('ol', { class: 'ep-co' }, p.tips.map((x) => h('li', null, lines(x)))),
    has(p.support) ? lines(p.support, 'ep-cq2') : null,
    has(p.agree) ? lines(p.agree, 'ep-ok') : null,
    signs(['개통자', '대리인', '판매자']));
}

function issue(p) {
  const qr = img(p.qr, 'ep-img ep-qr', '발급 QR');
  const qe = img(p.qe, 'ep-img ep-qe', '이벤트 응모 QR');
  return pageEl(p, 'ep-ci',
    head(p.head),
    h('div', { class: 'ep-cih' }, img(p.img, 'ep-img ep-cimg'),
      h('div', null, h('div', { class: 'ep-cin' }, p.nm), p.line ? h('div', { class: 'ep-cid' }, p.line) : null)),
    h('div', { class: 'ep-cig' },
      h('div', { class: 'ep-ciq' }, qr ? [qr, h('div', null, '발급 QR · 휴대폰 카메라로 찍어 신청')] : h('div', { class: 'ep-noq' }, '발급 QR 없음'),
        qe ? h('div', { class: 'ep-ciq2' }, qe, h('div', null, '이벤트 응모 QR')) : null),
      h('table', { class: 'ep-cit' }, h('tbody', null, p.rows.map(([k, v, b]) => h('tr', null, h('th', null, k), h('td', { class: b ? 'big' : null }, v)))))),
    h('h2', { class: 'ep-cbt' }, '발급 순서'),
    h('ol', { class: 'ep-cist' }, p.steps.map((s) => h('li', null, s))),
    // 아래 두 상자는 글이 길면 잘려요: '일부예요' 한 줄을 상자 위에 그려요. 상자 안에 넣으면 같이 잘리고, 상자 아래에
    // 두면 장이 가득 찰 때(이벤트 QR + 두 상자 가득) 장 밖으로 밀려 찍히지 않아요.
    p.cut ? h('p', { class: 'ep-note ep-cut' }, p.cut) : null,
    p.ben ? [h('h2', { class: 'ep-cbt' }, '카드 혜택'), h('div', { class: 'ep-cbx2' }, p.ben)] : null,
    p.more ? [h('h2', { class: 'ep-cbt' }, '상세 내용 (실적 포함·제외)'), h('div', { class: 'ep-cbx2 ep-cbx3' }, p.more)] : null);
}

const DRAW = { est, n1: note, n3: agree, card, 'card-issue': issue };

/** 넘친 장 이름들(장 높이보다 글이 길면). root가 화면에 없으면(숨은 인쇄 층) 잠깐 화면 밖에 펼쳐 재요. */
function overOf(root, els) {
  const hidden = root.hidden;
  if (hidden) {
    root.classList.add('ep-measure');
    root.hidden = false;
  }
  try {
    return [...new Set(els.filter((el) => el.scrollHeight > el.clientHeight + 2).map((el) => el.dataset.title))];
  } finally {
    // 재다가 오류가 나도 인쇄 층은 다시 숨겨요.
    if (hidden) {
      root.hidden = true;
      root.classList.remove('ep-measure');
    }
  }
}

/**
 * 장 모형들(noticeModel)을 root 끝에 더해 그려요(서식지 장 뒤). → {pages: 그린 장 수, over: [넘친 장 이름]}
 */
export function drawNotice(root, model) {
  const els = [];
  for (const p of model || []) {
    const f = DRAW[p.key];
    if (!f) continue;
    const el = f(p);
    root.appendChild(el);
    els.push(el);
  }
  return { pages: els.length, over: els.length ? overOf(root, els) : [] };
}
