'use strict';
// 사본 화면 스크립트를 node:vm 안에서 돌리려고 만든 가짜 화면(DOM 흉내).
// 사본이 화면 칸에 넣고 읽는 값만 진짜 브라우저처럼 다뤄요. 그리는 일(모양·위치)은 아무것도 안 해요.
// 고르기 칸(select) 규칙: 화면에 <select>로 적힌 칸·만든 select·<option>이 든 글을 넣은 칸이 고르기 칸이고, 넣는 순간 값은 selected 붙은 마지막 항목(없으면 첫 항목),
// 뒤에 넣는 값이 항목에 없으면 빈 값('')이에요(진짜 브라우저와 같아요).

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const unesc = (s) => String(s).replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ENT[m]);

// <option …>글</option> 목록 → [{ value, text, selected, pm }]
function parseOptions(html) {
  const out = [];
  const re = /<option\b([^>]*)>([^<]*)/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1];
    const vm = /\bvalue="([^"]*)"/.exec(attrs);
    const rest = attrs.replace(/\bvalue="[^"]*"/, '');
    const text = unesc(m[2]);
    out.push({ value: vm ? unesc(vm[1]) : text, text, selected: /\bselected\b/.test(rest), pm: /\bdata-pm=/.test(rest) });
  }
  return out;
}

// selected 붙은 항목이 여럿이면 진짜 브라우저처럼 마지막 항목
const lastSel = (list) => { for (let i = list.length - 1; i >= 0; i--) if (list[i].selected) return list[i]; return null; };

function makeDom(todayIso) {
  const NOW = Date.parse(todayIso + 'T12:00:00+09:00');
  if (Number.isNaN(NOW)) throw new Error('날짜가 이상해요: ' + todayIso);
  const els = new Map();

  function makeEl(id, tag) {
    const cls = new Set();
    let opts = String(tag || '').toLowerCase() === 'select' ? [] : null; // null = 고르기 칸 아님
    let sel = ''; // 고르기 칸의 지금 값
    const st = {
      id: id || '', tagName: (tag || 'div').toUpperCase(), value: '', textContent: '', innerHTML: '', hidden: false, disabled: false,
      readOnly: false, checked: false, placeholder: '', className: '', title: '', type: '', label: '', dataset: {}, files: [],
      style: { cssText: '', setProperty() {}, removeProperty() {} }, offsetParent: null, scrollTop: 0, rows: 0,
      onclick: null, onchange: null, oninput: null, onblur: null, onkeydown: null, onmousedown: null, onsubmit: null,
    };
    st.classList = {
      add: (...a) => a.forEach((c) => cls.add(c)),
      remove: (...a) => a.forEach((c) => cls.delete(c)),
      toggle: (c, f) => { const on = f === undefined ? !cls.has(c) : !!f; if (on) cls.add(c); else cls.delete(c); return on; },
      contains: (c) => cls.has(c),
    };
    const setOpts = (list, keep) => {
      opts = list;
      if (keep) return;
      const s = lastSel(opts) || opts[0];
      sel = s ? s.value : '';
    };
    const optObj = (o) => ({ value: o.value, text: o.text, label: o.text, disabled: false, selected: o.value === sel, dataset: o.pm ? { pm: '1' } : {} });
    let p;
    const fn = {
      click() { if (typeof st.onclick === 'function') st.onclick({ target: p, preventDefault() {}, stopPropagation() {} }); },
      dispatchEvent(ev) { const h = st['on' + (ev && ev.type)]; if (typeof h === 'function') h({ target: p, preventDefault() {} }); return true; },
      insertAdjacentHTML(where, html) {
        st.innerHTML += String(html);
        if (!/<option\b/i.test(html)) return;
        // 진짜 브라우저: 붙인 항목에 selected가 있으면 그 항목(여럿이면 마지막), 아니면 고른 항목이 없을 때만 첫 항목
        const add = parseOptions(html);
        const had = !!opts && opts.some((o) => o.value === sel);
        setOpts((opts || []).concat(add), true);
        const s = lastSel(add) || (had ? null : lastSel(opts) || opts[0]);
        if (s) sel = s.value;
      },
      __asSelect() { if (!opts) setOpts([], false); },
      closest() { return makeEl(); },
      querySelector() { return makeEl(); },
      querySelectorAll() { return []; },
      getAttribute(k) { return k === 'id' ? st.id : null; },
      contains() { return false; },
      remove() {}, focus() {}, blur() {}, select() {}, after() {}, before() {}, prepend() {}, append() {}, appendChild(c) { return c; },
      setAttribute() {}, removeAttribute() {}, addEventListener() {}, removeEventListener() {}, scrollIntoView() {},
      getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
    };
    p = new Proxy(st, {
      get(t, k) {
        if (typeof k === 'symbol' || k === 'then' || k === 'toJSON') return undefined;
        if (k === 'value') return opts ? sel : t.value;
        if (k === 'options') return opts ? opts.map(optObj) : [];
        if (k === 'selectedOptions') { const o = opts && opts.find((x) => x.value === sel); return o ? [optObj(o)] : []; }
        if (k === 'selectedIndex') return opts ? opts.findIndex((x) => x.value === sel) : -1;
        if (k === 'children' || k === 'childNodes') return [];
        if (k === 'firstChild' || k === 'parentElement' || k === 'parentNode' || k === 'nextElementSibling') return makeEl();
        if (k in fn) return fn[k];
        if (k in t) return t[k];
        return function () { return p; };
      },
      set(t, k, v) {
        if (k === 'value') {
          const s = v == null ? '' : String(v);
          if (opts) sel = opts.some((o) => o.value === s) ? s : '';
          else t.value = s;
          return true;
        }
        if (k === 'innerHTML') {
          t.innerHTML = v == null ? '' : String(v);
          if (opts || /<option\b/i.test(t.innerHTML)) setOpts(parseOptions(t.innerHTML), false);
          return true;
        }
        if (k === 'textContent') { t.textContent = v == null ? '' : String(v); return true; }
        if (k === 'checked') { t.checked = !!v; return true; }
        t[k] = v;
        return true;
      },
    });
    return p;
  }

  const document = {
    getElementById(id) {
      if (!els.has(id)) els.set(id, makeEl(id));
      return els.get(id);
    },
    querySelector() { return makeEl(); },
    querySelectorAll() { return []; },
    createElement(tag) { return makeEl('', tag); },
    createTextNode() { return makeEl(); },
    addEventListener() {}, removeEventListener() {},
    execCommand() { return false; },
    activeElement: null, hidden: false, title: '',
  };
  document.body = makeEl('', 'body');
  document.documentElement = makeEl('', 'html');

  const store = () => {
    const m = new Map();
    return {
      getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null),
      setItem: (k, v) => { m.set(String(k), String(v)); },
      removeItem: (k) => { m.delete(String(k)); },
      key: (i) => [...m.keys()][i] ?? null,
      clear: () => m.clear(),
      get length() { return m.size; },
    };
  };

  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(NOW); }
    static now() { return NOW; }
  }

  const chain = new Proxy({}, {
    get(t, k) {
      if (typeof k === 'symbol' || k === 'then') return undefined;
      if (/^with/.test(k)) return () => chain;
      return () => undefined;
    },
  });

  class Event { constructor(type, o) { this.type = type; Object.assign(this, o || {}); } preventDefault() {} }
  const noop = () => 0;
  const globals = {
    document, Event, Date: FakeDate, console,
    localStorage: store(), sessionStorage: store(),
    setTimeout: noop, setInterval: noop, clearTimeout: noop, clearInterval: noop, requestAnimationFrame: noop,
    navigator: { clipboard: { writeText: () => Promise.resolve() }, userAgent: 'oracle' },
    location: { href: '', hash: '', search: '', pathname: '/', reload() {} },
    history: { replaceState() {}, pushState() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    addEventListener() {}, removeEventListener() {}, scrollTo() {}, alert() {}, confirm: () => false, prompt: () => null, open: () => null,
    google: { script: { run: chain, host: { close() {}, setHeight() {} } } },
    URL, URLSearchParams, TextEncoder, TextDecoder, structuredClone, atob, btoa,
  };
  globals.window = globals;
  globals.self = globals;
  // 화면 파일에 <select id=…>로 적힌 칸: 항목이 없어도 고르기 칸으로 시작해요
  const seedSelect = (id, html) => {
    const el = document.getElementById(id);
    el.__asSelect();
    el.innerHTML = html;
    return el;
  };
  return { document, window: globals, els, globals, seedSelect };
}

module.exports = { makeDom, parseOptions, unesc };
