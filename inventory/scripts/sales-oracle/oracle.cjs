#!/usr/bin/env node
'use strict';
// 사본 정답 도구: 사본(Google 시트 + 앱스 스크립트) 코드를 직접 돌려서 상담 계산의 정답 JSON을 만들어요.
// 이 파일에는 우리가 쓴 코드만 있어요. 사본 파일은 저장소 밖에 있고, 돌릴 때 --copy <폴더>로 받아요.
// 쓰는 법은 같은 폴더의 README.md를 봐요.
//
//   node inventory/scripts/sales-oracle/oracle.cjs --copy <사본 폴더> \
//     --fixture inventory/server/pc/test/sales-fixture.json --out inventory/server/pc/test/sales-golden.json
//
// 사본 파일 이름이 다르면 --index(화면) --code(01) --admin(02) --data(03)로 따로 줘요.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const { makeDom } = require('./dom.cjs');

// 1. 사본은 브라우저의 한국 시각으로 날짜를 잡아요. 같은 날짜가 나오게 한국 시간대로 다시 띄워요.
if (process.env.TZ !== 'Asia/Seoul') {
  const r = spawnSync(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, TZ: 'Asia/Seoul' } });
  process.exit(r.status == null ? 1 : r.status);
}

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--(copy|index|code|admin|data|fixture|out)$/.exec(argv[i]);
    if (!m || i + 1 >= argv.length) throw new Error('모르는 인자예요: ' + argv[i]);
    o[m[1]] = argv[++i];
  }
  const dir = o.copy || '';
  const pick = (k, name) => o[k] || (dir ? path.join(dir, name) : '');
  o.index = pick('index', '10_index_html.txt');
  o.code = pick('code', '01_code.txt');
  o.admin = pick('admin', '02_admin.txt');
  o.data = pick('data', '03_data.txt');
  for (const k of ['index', 'code', 'admin', 'data', 'fixture', 'out']) if (!o[k]) throw new Error('--' + k + '(또는 --copy)가 없어요');
  return o;
}

// 2. 사본 화면 파일: 가장 큰 <script>를 꺼내고, 블록을 닫는 마지막 } 앞에 들여다보는 구멍(__ev)을 끼워요.
function screenScript(html) {
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m, best = '';
  while ((m = re.exec(html))) if (m[1].length > best.length) best = m[1];
  const at = best.lastIndexOf('}');
  if (!best || at < 0) throw new Error('사본 화면 파일에서 스크립트를 못 찾았어요');
  return best.slice(0, at) + ';globalThis.__ev=c=>eval(c);' + best.slice(at);
}

// 화면 파일에 처음부터 적혀 있는 고르기 칸(<select id=…>…</select>)과 그 항목(빈 칸도)
function staticSelects(html) {
  const body = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  const out = [];
  const re = /<select\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/select>/gi;
  let m;
  while ((m = re.exec(body))) out.push([m[1], m[2]]); // 항목이 없는 칸도 고르기 칸
  return out;
}

// 3. 사본 서버 파일(01·02·03)은 맨 위에 선언만 있어서 통째로 vm에 올려요. 시트는 2차원 배열 흉내로 바꿔요.
const FAKE_SS = String.raw`
function __mkSS() {
  var tabs = {};
  function mkSheet(name) {
    var data = [];
    var noop = { setFontWeight: function () { return noop; }, setBackground: function () { return noop; }, setNumberFormat: function () { return noop; },
      setNote: function () { return noop; }, setDataValidation: function () { return noop; }, setValues: function () { return noop; }, getValues: function () { return [[]]; } };
    var sh = {
      __data: data,
      getName: function () { return name; },
      setName: function (n) { delete tabs[name]; name = n; tabs[n] = sh; return sh; },
      getLastRow: function () { return data.length; },
      getLastColumn: function () { return data.reduce(function (a, r) { return Math.max(a, r.length); }, 0); },
      setFrozenRows: function () {},
      getRange: function (r, c, nr, nc) {
        if (typeof r === 'string') return noop;
        nr = nr || 1; nc = nc || 1;
        var rg = {
          getValues: function () {
            var out = [];
            for (var i = 0; i < nr; i++) { var row = data[r - 1 + i] || [], o = []; for (var j = 0; j < nc; j++) { var v = row[c - 1 + j]; o.push(v === undefined || v === null ? '' : v); } out.push(o); }
            return out;
          },
          setValues: function (v) {
            for (var i = 0; i < v.length; i++) { var k = r - 1 + i; while (data.length <= k) data.push([]); for (var j = 0; j < v[i].length; j++) data[k][c - 1 + j] = v[i][j]; }
            return rg;
          },
          setFontWeight: function () { return rg; }, setBackground: function () { return rg; }, setNumberFormat: function () { return rg; },
          setNote: function () { return rg; }, setDataValidation: function () { return rg; }
        };
        return rg;
      }
    };
    return sh;
  }
  return { getSheetByName: function (n) { return tabs[n] || null; }, insertSheet: function (n) { var s = mkSheet(n); tabs[n] = s; return s; } };
}
// 관리 값 → 사본 boot_의 보험·부가·결합 (사본 탭을 만들고 사본 함수로 읽어요)
function __boot(carJ, adminJ) {
  var car = JSON.parse(carJ), admin = JSON.parse(adminJ), hide = admin.hide || {};
  ADM_SS = __mkSS();
  SET_ONCE = null;
  newShow_ = function () { return 'Y'; };  // 새 항목 숨기기는 서버가 hide에 넣어 줘요(약속 1-2). 여기서는 hide 그대로.
  var all = {}; CARS.forEach(function (c) { all[c] = car[c] || {}; });
  // 부가: 관리 줄 → 사본 syncTabs_(자료 월요금 맞추기 + 새 부가 붙이기) → hide.부가는 사용 N → 사본 getAdds_
  var ad = ADM_SS.insertSheet(T_ADD);
  ad.getRange(1, 1, 1, ADD_HEAD.length).setValues([ADD_HEAD]);
  var ar = (admin.adds || []).map(function (r) { return [r[0], r[1], r[2], r[3], r[4] ? 'Y' : 'N', r[5] ? 'Y' : 'N']; });
  if (ar.length) ad.getRange(2, 1, ar.length, 6).setValues(ar);
  syncTabs_(all);
  var hb = {}; (hide['부가'] || []).forEach(function (k) { hb[k] = 1; });
  ad.__data.forEach(function (r, i) { if (i && hb[String(r[0]).trim() + '|' + String(r[2]).trim()]) r[5] = 'N'; });
  var adds = getAdds_();
  // 보험: 사본 prodRows_ → 같은 통신사|이름|가입 대상은 첫 줄(사본 PT 보험 key) → insfix의 빈 글 아닌 칸 → hide.보험은 보이기 N → 사본 getIns_
  var seen = {}, fix = admin.insfix || {}, hi = {};
  (hide['보험'] || []).forEach(function (k) { hi[k] = 1; });
  var rows = prodRows_('보험', car).filter(function (r) { var k = r[0] + '|' + r[2] + '|' + r[9]; if (seen[k]) return false; seen[k] = 1; return true; });
  rows.forEach(function (r) {
    var f = fix[r[0] + '|' + r[2]];
    if (f) [1, 3, 4, 5, 6].forEach(function (col, i) { if (f[i] !== '' && f[i] !== null && f[i] !== undefined) r[col] = f[i]; });
    r[8] = hi[r[0] + '|' + r[2]] ? 'N' : 'Y';
  });
  var ins = ADM_SS.insertSheet(T_INS);
  ins.getRange(1, 1, 1, PT['보험'].head.length).setValues([PT['보험'].head]);
  if (rows.length) ins.getRange(2, 1, rows.length, PT['보험'].head.length).setValues(rows);
  var insOut = getIns_();
  // 결합: 결합 탭(머리글 + 줄, 빈 칸은 '', 사용 Y/N) → 사본 getCombos_
  var cb = ADM_SS.insertSheet(T_COMB);
  cb.getRange(1, 1, 1, COMB_HEAD.length).setValues([COMB_HEAD]);
  var cr = (admin.combos || []).map(function (r) { return r.slice(0, 11).map(function (x) { return x === null || x === undefined ? '' : x; }).concat([r[11] ? 'Y' : 'N']); });
  if (cr.length) cb.getRange(2, 1, cr.length, COMB_HEAD.length).setValues(cr);
  var combos = getCombos_();
  return JSON.stringify({ ins: insOut, adds: adds, combos: combos });
}
// 자료 묶음 → 사본 D 꼴(약속 1-1의 '다른 점 둘'을 되돌려요: 카드 [5] 실적 구간, [6] 프로모션 요약)
function __data(snapJ) {
  var s = JSON.parse(snapJ);
  Object.keys(s.car || {}).forEach(function (c) {
    var K = s.car[c].cards || {};
    ['pre', 'post'].forEach(function (t) {
      (K[t] || []).forEach(function (r) { var raw = r[5] || ['', '']; r[5] = cardTiers_(raw[0], raw[1]); r[6] = cardPm_(r[6], raw[1]); });
    });
  });
  delete s.colors;
  return JSON.stringify(s);
}
function __help(name, argsJ) { return JSON.stringify(globalThis[name].apply(null, JSON.parse(argsJ))); }
`;

function serverCtx(src) {
  const ctx = vm.createContext({ console });
  vm.runInContext(src, ctx, { filename: 'copy-server' });
  vm.runInContext(FAKE_SS, ctx, { filename: 'oracle-fake-ss' });
  return ctx;
}

// 글 차례 비교는 'ko'로 묶어요(약속 5-4의 3)
const KO = "(function(){var lc=String.prototype.localeCompare;String.prototype.localeCompare=function(t,l,o){return lc.call(this,t,l===undefined?'ko':l,o);};})();";

// 계산 파일 newState와 같은 처음 값(사본은 이 칸을 나중에 붙여요. 사본 동작은 그대로예요: null·''·'-'·[]·{}를 undefined와 같게 다뤄요)
const LATER = {
  supOv: null, supK: '', extOff: false, extMan: false,
  csComb: '', csLines: 2, csCombC: null, csCombMan: null,
  chPlan: '', chBen: '', chPlan2: '', chBen2: '', chPlanD: '', chPlanD2: '', chOff: [], chOffD: {},
  chInet: '-', chTv: '-', chTv2: '-', chComb: '-', chCombC: null, chWx: false, chWxFee: 0,
  chWdI: '', chWdT: '', chWdT2: '', chWdX: '', chWdC: '',
};

// 약속 5-2 choices의 고르기 칸
const CHOICES = ['car', 'typ', 'plan', 'benefit', 'ins', 'a1', 'a2', 'card', 'cardSel', 'cardTier', 'pay', 'mons', 'wcar', 'inet', 'tv', 'stb', 'tv2', 'stb2',
  'comb', 'combC', 'csComb', 'csLines', 'csCombC', 'chPlan', 'chBen', 'chPlan2', 'chBen2', 'chInet', 'chTv', 'chTv2', 'chComb', 'chCombC'];

const SCREEN_HELPERS = new Set(['splitPlan', 'famOf', 'capOf', 'kindOf', 'combPick', 'linesOk', 'inst', 'planMatch', 'benOk', 'badM']);
const SERVER_HELPERS = new Set(['insFam_', 'insCov_', 'insKind_', 'insPrice_', 'cardTxt_', 'cardTiers_', 'cardPm_']);

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const unesc = (s) => String(s).replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ENT[m]);
const money = (t) => {
  const s = String(t).trim().replace(/원$/, '');
  return /^[−-]?\d{1,3}(,\d{3})*$/.test(s) ? Number(s.replace('−', '-').replace(/,/g, '')) : null;
};
const SHORT = { SK: 'SKT', KT: 'KT', LG: 'LGUPLUS' };

// #read: 두 칸 금액, 판정 글, 카드사 할부 줄
function readRead(html) {
  const b = [...html.matchAll(/<b>([−\d,-]+)원<\/b>/g)].map((m) => money(m[1]));
  const v = (/<div class="verdict">([^<]*)<\/div>/.exec(html) || [])[1] || '';
  let bw = '', diff = 0, H = 0, m;
  if ((m = /^(\d+)개월 총액이 거의 같아요$/.exec(v))) { bw = '비슷'; H = +m[1]; }
  else if ((m = /^(\d+)개월 기준 (공시지원금|선택약정)이 ([\d,]+)원 유리$/.exec(v))) { H = +m[1]; bw = m[2] === '공시지원금' ? '공시' : '선약'; diff = money(m[3]); }
  const c = /카드사 할부 월 약 \(24개월\)<\/span><span class="n sub">([\d,]+)</.exec(html);
  return { tA: b[0] == null ? null : b[0], tB: b[1] == null ? null : b[1], bw, diff, H, cardM: c ? money(c[1]) : 0 };
}

// #cmp: <tr>마다 한 줄
function readCmp(html) {
  const out = [];
  for (const tr of html.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g)) {
    const td = [...tr[2].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((x) => unesc(x[1]));
    const at = (k) => { const m = new RegExp('\\b' + k + '="([^"]*)"').exec(tr[1]); return m ? unesc(m[1]) : null; };
    if (at('data-c') == null) { out.push({ car: SHORT[td[0]] || td[0], none: true }); continue; }
    const w = /^(\S+)(?: ([\d,]+))?$/.exec(td[6] || '') || [];
    out.push({ car: at('data-c'), dev: at('data-d'), plan: Number(at('data-p')), planName: td[1], price: money(td[2]), sup: money(td[3]),
      mA: money(td[4]), mB: money(td[5]), w: w[1] || '', dd: w[2] ? money(w[2]) : 0 });
  }
  return out;
}

// #csq의 비교 칸(.csCmp): 맨 위 span만 차례로 모아요(안의 작은 글은 이름·날짜 설명)
function gridSpans(html) {
  const re = /<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/gi;
  const spans = [];
  let m, depth = 0, cur = null, sub = null;
  while ((m = re.exec(html))) {
    if (m[4] !== undefined) {
      if (!cur) continue;
      const t = unesc(m[4]);
      if (depth === 1) cur.text += t; else if (sub) cur[sub] = (cur[sub] || '') + t;
      continue;
    }
    const tag = m[2].toLowerCase();
    if (tag !== 'span' && tag !== 'small') continue;
    if (m[1] !== '/') {
      depth++;
      const cls = (/class="([^"]*)"/.exec(m[3]) || [])[1] || '';
      if (depth === 1) { cur = { cls, text: '' }; spans.push(cur); } else sub = tag === 'small' ? 'small' : cls === 'nm' ? 'nm' : 'other';
    } else {
      depth--;
      if (depth === 0) cur = null; else if (depth === 1) sub = null;
    }
  }
  return spans;
}
function readCs(html, tot) {
  const out = { head: [], rows: [], tot: tot ? tot.slice() : null, dates: [] };
  const g = /<div class="csCmp[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(html);
  if (g) {
    const sp = gridSpans(g[1]);
    let i = 0;
    const has = (s, c) => s.cls.split(/\s+/).includes(c);
    for (; i < sp.length; i++) {
      const s = sp[i];
      if (has(s, 'h')) { if (has(s, 'n')) out.head.push(s.text + (s.small ? ' ' + s.small : '')); continue; }
      if (!s.cls && !s.text && s.nm == null && s.small == null) continue;
      break;
    }
    let row = null;
    for (; i < sp.length; i++) {
      const s = sp[i];
      if (has(s, 'ar')) continue;
      if (has(s, 'n')) {
        if (!row) continue;
        const v = money(s.text);
        row[1].push(v == null ? s.text : v);
        row[2].push(s.nm == null ? null : s.nm);
        continue;
      }
      row = [s.text, [], []];
      out.rows.push(row);
    }
  }
  const d = /<div class="csDate">([\s\S]*)$/.exec(html);
  if (d) for (const x of d[1].matchAll(/<div>(?:<b>([^<]*)<\/b>부터)?<span>([^<]*)<\/span><\/div>/g)) out.dates.push([x[1] || '', unesc(x[2]).split(' · ')]);
  return out;
}

const J = (x) => (x === undefined ? null : JSON.parse(JSON.stringify(x)));

function runCase(c, fx, P) {
  const today = c.today || fx.today;
  const admin = Object.assign({}, fx.admin, c.adminPatch || {});
  const snap = JSON.parse(JSON.stringify(fx.snap));
  for (const k of c.drop || []) delete snap.car[k];
  // 서버 쪽: 보험·부가·결합과 D
  const sv = serverCtx(P.server);
  const bootPart = JSON.parse(sv.__boot(JSON.stringify(snap.car), JSON.stringify(admin)));
  const DJ = sv.__data(JSON.stringify(snap));
  const colors = {};
  for (const [k, v] of Object.entries(snap.colors || {})) colors[k] = v.map((x) => x[0]);
  const hide = Object.assign({}, admin.hide || {});
  delete hide['부가'];
  const boot = {
    lists: {}, combos: bootPart.combos, form: [], set: admin.set || {}, ags: [], adds: bootPart.adds, colors, hide,
    xdev: admin.xdev || [], xsup: admin.xsup || [], ins: bootPart.ins, notice: admin.note || {}, shops: [],
    cardx: Object.fromEntries(Object.entries(admin.cardx || {}).map(([k, v]) => [k, [v[0] || '', '']])),
  };
  // 화면 쪽: 예시마다 새 vm
  const dom = makeDom(today);
  for (const [id, h] of P.selects) dom.seedSelect(id, h);
  const ctx = vm.createContext(dom.globals);
  vm.runInContext(KO, ctx);
  vm.runInContext(P.screen, ctx, { filename: 'copy-screen' });
  const ev = ctx.__ev;
  if (typeof ev !== 'function') throw new Error('사본 화면 스크립트에 구멍(__ev)을 못 넣었어요');
  ctx.__IN = JSON.stringify({ boot, D: DJ, LATER, S: c.S || {}, dom: c.dom || {}, mob: c.mob == null ? '' : c.mob, mobFee: c.mobFee == null ? 0 : c.mobFee, cs: !!c.cs });
  ev(`globalThis.__S0=JSON.stringify(S);
    {const I=JSON.parse(__IN);applyBoot(I.boot);D=JSON.parse(I.D);index();
     Object.assign(S,I.LATER,I.S);for(const k in I.dom)$(k).value=I.dom[k];MOB=I.mob;MOBFEE=I.mobFee;CS=I.cs;
     if(!D.car[S.car])S.car='SKT';if(!MODE_NAME[S.mode])S.mode='m';showAsof();syncTools();fillAll();render();}`);
  const out = { name: c.name, today };
  let error = null;
  if (c.steps) {
    out.says = [];
    for (const [id, v] of c.steps) {
      ctx.__STEP = JSON.stringify([id, v]);
      try {
        out.says.push(ev(`(()=>{const [id,v]=JSON.parse(__STEP);$('devNote').textContent='';$('preNote').textContent='';
          if(id=='chOff'||id=='chOffD'){const k=v[0],t=id=='chOff'?{dataset:{ch:k},checked:!!v[1]}:{dataset:{chd:k},value:v[1]};
            t.closest=s=>(id=='chOff'?s=='[data-ch]':s=='[data-chd]')?t:null;$('chAdd').onchange({target:t});}
          else if(id=='extOn'||id=='csClr')$(id).onclick();
          else if(id=='onestop'||id=='chWx'){const e=$(id);e.checked=!!v;e.onchange({target:e});}
          else{const e=$(id);e.value=v;if(typeof e.onchange=='function')e.onchange({target:e});else if(typeof e.oninput=='function')e.oninput({target:e});else throw new Error('처리기가 없어요: '+id);}
          return $('devNote').textContent||$('preNote').textContent;})()`));
      } catch (e) {
        error = error || `${id}: ${e && e.message}`;
        out.says.push(null);
      }
    }
  }
  // 답 읽기
  const st = JSON.parse(ev(`JSON.stringify({S,MOB,MOBFEE,CUR,mode:S.mode,read:$('read').innerHTML,cmp:$('cmp').innerHTML,csq:$('csq').innerHTML,CS_T})`));
  const S = Object.assign({}, st.S);
  delete S.stkRow; delete S.stkSer;
  S.mob = st.MOB; S.mobFee = st.MOBFEE;
  out.S = S;
  out.cur = st.CUR;
  const ms = st.mode === 'm' || st.mode === 's';
  out.read = ms && st.CUR ? readRead(st.read) : null;
  out.cmp = st.mode === 'm' && st.CUR ? readCmp(st.cmp) : null;
  out.copy = null;
  if (st.CUR) {
    ev(`copyText=function(L){globalThis.__copy=JSON.stringify(L);};globalThis.__copy=null;`);
    try { ev(`$('copy').onclick()`); out.copy = ctx.__copy ? JSON.parse(ctx.__copy) : null; } catch (e) { error = error || `copy: ${e && e.message}`; }
  }
  if (c.cs) out.cs = readCs(st.csq, st.CS_T);
  if (c.find) out.find = c.find.map((q) => { ctx.__Q = q; return [q, JSON.parse(ev(`JSON.stringify(devSrc(__Q))`))]; });
  ctx.__IDS = JSON.stringify(CHOICES);
  out.opts = JSON.parse(ev(`(()=>{const o={};for(const id of JSON.parse(__IDS))o[id]=$(id).options.map(x=>[x.value,x.text]);
    try{o.a3=a3Src('').map(x=>[x.v,x.g+' · '+x.s]);}catch(e){o.a3=null;}return JSON.stringify(o);})()`));
  if (c.fav) {
    out.fav = JSON.parse(ev(`(()=>{const o={};FAV_KEYS.forEach(k=>o[k]=S[k]);const label=prodLabel();
      for(const k of Object.keys(S))delete S[k];Object.assign(S,JSON.parse(__S0));saleDefaults();S.onestop='OFF';Object.assign(S,JSON.parse(__IN).LATER);
      applyLoaded(JSON.parse(JSON.stringify(o)),false);syncTools();applyMode();if(S.mode=='w'){syncComb();syncWired();}render();
      const s=JSON.parse(JSON.stringify(S));delete s.stkRow;delete s.stkSer;s.mob=MOB;s.mobFee=MOBFEE;return JSON.stringify({o,label,S:s});})()`));
  }
  if (error) out.error = error;
  return { out, boot: bootPart };
}

function helpers(fx, P) {
  const sv = serverCtx(P.server);
  const dom = makeDom(fx.today);
  for (const [id, h] of P.selects) dom.seedSelect(id, h);
  const ctx = vm.createContext(dom.globals);
  vm.runInContext(KO, ctx);
  vm.runInContext(P.screen, ctx, { filename: 'copy-screen' });
  const out = {};
  for (const [name, list] of Object.entries(fx.helpers)) {
    out[name] = list.map((a) => {
      const aj = JSON.stringify(a);
      let r;
      if (SERVER_HELPERS.has(name)) r = sv.__help(name, aj);
      else if (SCREEN_HELPERS.has(name)) { ctx.__A = aj; r = ctx.__ev(`JSON.stringify(${name}.apply(null,JSON.parse(__A)))`); }
      else throw new Error('모르는 도우미예요: ' + name);
      return [a.length === 1 ? a[0] : a, r === undefined ? null : JSON.parse(r)];
    });
  }
  return out;
}

function main() {
  const o = args(process.argv.slice(2));
  const html = fs.readFileSync(o.index, 'utf8');
  const P = {
    screen: screenScript(html),
    selects: staticSelects(html),
    server: [o.code, o.admin, o.data].map((f) => fs.readFileSync(f, 'utf8')).join('\n'),
  };
  const fx = JSON.parse(fs.readFileSync(o.fixture, 'utf8'));
  const names = new Set();
  for (const c of fx.cases) { if (names.has(c.name)) throw new Error('예시 이름이 겹쳐요: ' + c.name); names.add(c.name); }
  const base = serverCtx(P.server);
  const boot = JSON.parse(base.__boot(JSON.stringify(fx.snap.car), JSON.stringify(fx.admin)));
  const golden = { today: fx.today, helpers: helpers(fx, P), boot, cases: [] };
  let bad = 0;
  for (const c of fx.cases) {
    const { out } = runCase(c, fx, P);
    if (out.error) { bad++; process.stderr.write(`[알림] ${c.name}: 사본이 멈췄어요 → ${out.error}\n`); }
    golden.cases.push(out);
  }
  // 사본 안내 글의 '시트 메뉴 <메뉴 이름> ›'에서 메뉴(제품) 이름은 빼요 — 공개 저장소(계산 비교에는 안 쓰는 글)
  const text = JSON.stringify(golden, null, 2).replace(/시트 메뉴 [^ ›"]+ ›/g, '시트 메뉴 ›');
  fs.writeFileSync(o.out, text + '\n');
  process.stdout.write(`정답 ${golden.cases.length}개 예시를 썼어요${bad ? ` (사본이 멈춘 예시 ${bad}개, error 칸에 적음)` : ''}: ${o.out}\n`);
}

if (require.main === module) {
  try { main(); } catch (e) { process.stderr.write(String(e && e.stack || e) + '\n'); process.exit(1); }
}

module.exports = { screenScript, staticSelects, readRead, readCmp, readCs, gridSpans };
