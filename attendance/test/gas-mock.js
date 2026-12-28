// Code.gs를 Node에서 돌리기 위한 구글 Apps Script 흉내(메모리 안의 가짜 시트).
// 시트처럼: 서식이 '@'(텍스트)가 아닌 칸에 '10:03' 같은 글자를 넣으면 시간으로 바뀌고,
// 화면에는 '오전 10:03:00'처럼 보입니다. 텍스트 서식을 빼먹은 버그를 잡으려고 일부러 이렇게 만들었어요.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let sheetIds = 0;
// 시트 작업 수를 세는 도구(perf 확인용)가 '여러 칸 한 번에'(RangeList) 호출을 1번으로 셀 수 있게
const hooks = { listCall: null };
// 'B3:D3' → [줄, 칸, 줄 수, 칸 수]
function parseA1(a1) {
  const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(a1);
  if (!m) throw new Error('bad A1 ' + a1);
  const col = (x) => x.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const r1 = Number(m[2]), c1 = col(m[1]);
  const r2 = m[3] ? Number(m[4]) : r1, c2 = m[3] ? col(m[3]) : c1;
  return [r1, c1, r2 - r1 + 1, c2 - c1 + 1];
}

class Range {
  constructor(sh, r, c, nr = 1, nc = 1) {
    if (r < 1 || c < 1 || nr < 1 || nc < 1) throw new Error(`bad range ${r},${c},${nr},${nc}`);
    if (r + nr - 1 > sh.maxRows || c + nc - 1 > sh.maxCols) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
    Object.assign(this, { sh, r, c, nr, nc });
  }
  each(fn) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) fn(this.r + i, this.c + j, i, j); }
  setValues(vals) {
    if (vals.length !== this.nr || vals.some((row) => row.length !== this.nc)) throw new Error('dimension mismatch');
    (this.sh.writeLog = this.sh.writeLog || []).push({ r: this.r, c: this.c, nr: this.nr, nc: this.nc }); // 테스트용: 어느 칸을 다시 썼는지
    this.each((r, c, i, j) => this.sh.set(r, c, vals[i][j]));
    return this;
  }
  setValue(v) { return this.setValues([[v]]); }
  setFormula(f) { this.each((r, c) => this.sh.set(r, c, f)); return this; }
  getValues() { const out = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(this.sh.get(this.r + i, this.c + j)); out.push(row); } return out; }
  getDisplayValues() {
    return this.getValues().map((row, i) => row.map((v, j) => this.sh.display(v, this.sh.fmt(this.r + i, this.c + j))));
  }
  setNumberFormat(f) { this.each((r, c) => this.sh.setFmt(r, c, f)); return this; }
  setNumberFormats(fs2) { this.each((r, c, i, j) => this.sh.setFmt(r, c, fs2[i][j])); return this; }
  getRow() { return this.r; }
  getColumn() { return this.c; }
  getNumRows() { return this.nr; }
  getNumColumns() { return this.nc; }
  getSheet() { return this.sh; }
  getDisplayValue() { return this.getDisplayValues()[0][0]; }
  getFormulas() { return this.getValues().map((row) => row.map((v) => (typeof v === 'string' && v.startsWith('=') ? v : ''))); }
  // 식을 R1C1 꼴로: 가짜 시트는 식 글을 받은 그대로 두어서 getFormulas와 같은 글을 줘요(판매 장부 넣기가 위 줄 식을 그대로 옮길 때).
  // 진짜 구글처럼 식이 없는 칸은 빈 글이 아니라 null이에요(getFormulas만 빈 글을 줘요)
  getFormulasR1C1() { return this.getFormulas().map((row) => row.map((f) => f || null)); }
  setFormulaR1C1(f) { return this.setFormula(f); }
  // 칸마다 식(빈 글이면 그 칸을 비워요)
  setFormulasR1C1(fs2) {
    if (fs2.length !== this.nr || fs2.some((row) => row.length !== this.nc)) throw new Error('dimension mismatch');
    this.each((r, c, i, j) => this.sh.set(r, c, fs2[i][j]));
    return this;
  }
  getNumberFormats() { const out = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(this.sh.fmt(this.r + i, this.c + j)); out.push(row); } return out; }
  // 진짜 copyTo(대상, 붙여넣기 종류, 바꾸기): PASTE_FORMAT은 서식만, 그 밖에는 값·식과 서식을 같은 꼴로 옮겨요(대상의 왼쪽 위부터)
  copyTo(dest, type, transposed) {
    if (transposed) throw new Error('가짜 시트는 transposed를 몰라요');
    const fmts = this.getNumberFormats(), vals = this.getValues();
    for (let i = 0; i < this.nr; i++) {
      for (let j = 0; j < this.nc; j++) {
        dest.sh.setFmt(dest.r + i, dest.c + j, fmts[i][j]);
        if (type !== 'PASTE_FORMAT') dest.sh.set(dest.r + i, dest.c + j, vals[i][j]);
      }
    }
    return this;
  }
  getValue() { return this.getValues()[0][0]; }
  setFontWeight() { return this; }
  setFontWeights(ws) {
    this.sh.weights = this.sh.weights || {};
    this.each((r, c, i, j) => { this.sh.weights[r + ',' + c] = ws[i][j]; });
    return this;
  }
  // 배경: 칠한 범위를 순서대로 기록해요(테스트에서 주말 음영 확인용)
  setBackground(color) { this.sh.bgs = this.sh.bgs || []; this.sh.bgs.push({ r: this.r, c: this.c, nr: this.nr, nc: this.nc, color }); return this; }
  // 선: 아래쪽 선을 줄마다 기록해요. 모두 false 면 지워요
  setBorder(top, left, bottom, right, vertical, horizontal, color, style) {
    this.sh.borders = this.sh.borders || {};
    if ([top, left, bottom, right, vertical, horizontal].every((x) => x === false)) {
      for (let i = 0; i < this.nr; i++) delete this.sh.borders[this.r + i];
    } else if (bottom === true) {
      this.sh.borders[this.r + this.nr - 1] = style || 'SOLID';
    }
    return this;
  }
  createFilter() { this.sh.filter = { range: [this.r, this.c, this.nr, this.nc], remove: () => { this.sh.filter = null; } }; return this.sh.filter; }
  setFontColor() { return this; }
  setHorizontalAlignment() { return this; }
  setNote(n) { this.sh.notes = this.sh.notes || {}; this.sh.notes[this.r + ',' + this.c] = n; return this; }
  getNotes() { const out = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push((this.sh.notes || {})[(this.r + i) + ',' + (this.c + j)] || ''); out.push(row); } return out; }
  setNotes(ns) {
    if (ns.length !== this.nr || ns.some((row) => row.length !== this.nc)) throw new Error('dimension mismatch');
    this.sh.notes = this.sh.notes || {};
    this.each((r, c, i, j) => { if (ns[i][j]) this.sh.notes[r + ',' + c] = ns[i][j]; else delete this.sh.notes[r + ',' + c]; });
    return this;
  }
  setFontColors(cs) {
    if (cs.length !== this.nr || cs.some((row) => row.length !== this.nc)) throw new Error('dimension mismatch');
    this.sh.colors = this.sh.colors || {};
    this.each((r, c, i, j) => { this.sh.colors[r + ',' + c] = cs[i][j]; });
    return this;
  }
  setDataValidation(v) { this.sh.validations = this.sh.validations || {}; this.sh.validations[this.r + ',' + this.c] = v; return this; }
  getDataValidation() { return (this.sh.validations || {})[this.r + ',' + this.c] || null; }
  insertCheckboxes() { this.each((r, c) => this.sh.set(r, c, false)); return this; }
  setFontSize() { return this; }
  setBackgrounds(bs) {
    this.sh.bgCells = this.sh.bgCells || {};
    this.each((r, c, i, j) => { this.sh.bgCells[r + ',' + c] = bs[i][j]; });
    return this;
  }
  clear() {
    this.each((r, c) => {
      const k = r + ',' + c;
      this.sh.cells.delete(k);
      this.sh.fmts.delete(k);
      if (this.sh.notes) delete this.sh.notes[k];
    });
    return this;
  }
}

// 세기 도구가 Range 메서드를 감싸기 전에 원래 것을 기억해 둬요(RangeList 가 직접 써요)
const RANGE_IMPL = {};
for (const k of Object.getOwnPropertyNames(Range.prototype)) RANGE_IMPL[k] = Range.prototype[k];

class Sheet {
  constructor(name) { this.name = name; this.cells = new Map(); this.fmts = new Map(); this.maxRows = 1000; this.maxCols = 26; this.id = ++sheetIds; }
  key(r, c) { return r + ',' + c; }
  get(r, c) { const v = this.cells.get(this.key(r, c)); return v === undefined ? '' : v; }
  fmt(r, c) { return this.fmts.get(this.key(r, c)) || ''; }
  setFmt(r, c, f) { this.fmts.set(this.key(r, c), f); }
  set(r, c, v) {
    const f = this.fmt(r, c);
    if (typeof v === 'string' && f !== '@') {
      if (/^\d{1,2}:\d{2}$/.test(v)) { const [h, m] = v.split(':').map(Number); v = { time: h * 60 + m }; }
      else if (/^\d{4}-\d{2}-\d{2}$/.test(v)) v = { date: v };
      else if (/^-?[\d,]+(\.\d+)?$/.test(v) && v !== '') v = Number(v.replace(/,/g, ''));
    }
    if (v === '' || v == null) this.cells.delete(this.key(r, c)); else this.cells.set(this.key(r, c), v);
  }
  display(v, f) {
    if (v === '' || v == null) return '';
    if (typeof v === 'object' && 'time' in v) {
      const h = Math.floor(v.time / 60), m = v.time % 60;
      return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${String(m).padStart(2, '0')}:00`;
    }
    if (typeof v === 'object' && 'date' in v) { const [y, mo, d] = v.date.split('-').map(Number); return `${y}. ${mo}. ${d}`; }
    if (typeof v === 'number') return f === '#,##0' ? Math.round(v).toLocaleString('en-US') : String(v);
    return String(v);
  }
  getName() { return this.name; }
  setName(n) { this.name = String(n); return this; }
  getDataRange() { return this.getRange(1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
  getSheetId() { return this.id; }
  getLastRow() { let n = 0; for (const k of this.cells.keys()) n = Math.max(n, Number(k.split(',')[0])); return n; }
  getLastColumn() { let n = 0; for (const k of this.cells.keys()) n = Math.max(n, Number(k.split(',')[1])); return n; }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxCols; }
  insertColumnsAfter(_after, n) { this.maxCols += n; }
  // c번째 칸 앞에 n칸을 끼워 넣어요(그 칸부터 오른쪽으로 밀려요)
  insertColumnsBefore(c, n) {
    // 진짜 시트처럼 이 탭 칸을 가리키는 수식(J5:AN5 → K5:AO5)도 옮겨요. 다른 탭('이름'!A1)은 그대로
    const num = (l) => [...l].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0);
    const let_ = (k) => { let t = ''; while (k > 0) { const m = (k - 1) % 26; t = String.fromCharCode(65 + m) + t; k = Math.floor((k - 1) / 26); } return t; };
    const fix = (v) => (typeof v === 'string' && v.startsWith('=')
      ? v.replace(/(?<![!A-Za-z'])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\d(])/g, (all, d1, l, d2, r) => (num(l) >= c ? d1 + let_(num(l) + n) + d2 + r : all))
      : v);
    const shift = (m) => {
      if (!m) return m;
      const isMap = m instanceof Map;
      const out = isMap ? new Map() : {};
      for (const [k, v] of isMap ? m : Object.entries(m)) {
        const [rr, cc] = k.split(',').map(Number);
        const nk = rr + ',' + (cc >= c ? cc + n : cc);
        if (isMap) out.set(nk, fix(v)); else out[nk] = v;
      }
      return out;
    };
    this.cells = shift(this.cells);
    this.fmts = shift(this.fmts);
    this.notes = shift(this.notes);
    this.colors = shift(this.colors);
    // 숨긴 칸·칸 너비도 진짜 시트처럼 같이 밀려요
    for (const key of ['hidden', 'widths']) {
      if (!this[key]) continue;
      const moved = {};
      for (const [k, v] of Object.entries(this[key])) moved[Number(k) >= c ? Number(k) + n : k] = v;
      this[key] = moved;
    }
    this.maxCols += n;
    return this;
  }
  // 진짜 시트처럼 after 아래 줄이 n칸씩 내려가요
  insertRowsAfter(after, n) {
    const shift = (m) => {
      if (!m) return m;
      const isMap = m instanceof Map;
      const out = isMap ? new Map() : {};
      for (const [k, v] of isMap ? m : Object.entries(m)) {
        const [rr, cc] = k.split(',').map(Number);
        const nk = (rr > after ? rr + n : rr) + ',' + cc;
        if (isMap) out.set(nk, v); else out[nk] = v;
      }
      return out;
    };
    this.cells = shift(this.cells);
    this.fmts = shift(this.fmts);
    this.notes = shift(this.notes);
    this.colors = shift(this.colors);
    if (this.borders) {
      const b = {};
      for (const [rr, v] of Object.entries(this.borders)) b[Number(rr) > after ? Number(rr) + n : rr] = v;
      this.borders = b;
    }
    // 끼워 넣은 줄은 바로 위 줄 서식을 따라가요
    for (let c = 1; c <= this.maxCols; c++) {
      const f = this.fmts.get(after + ',' + c);
      if (f) for (let i = 1; i <= n; i++) this.fmts.set((after + i) + ',' + c, f);
    }
    this.maxRows += n;
  }
  getFilter() { return this.filter || null; }
  // 보호(경고만)와 탭 색
  protect() {
    const sh = this;
    const pr = { desc: '', warn: false, setDescription(d) { pr.desc = d; return pr; }, getDescription() { return pr.desc; }, setWarningOnly(w) { pr.warn = !!w; return pr; }, isWarningOnly() { return pr.warn; }, remove() { sh.protections = sh.protections.filter((x) => x !== pr); } };
    (this.protections = this.protections || []).push(pr);
    return pr;
  }
  getProtections() { return (this.protections || []).slice(); }
  setTabColor(c) { this.tabColor = c; return this; }
  getRange(r, c, nr, nc) { return new Range(this, r, c, nr, nc); }
  // 여러 칸에 같은 서식을 한 번에(진짜 RangeList 처럼). 세기 도구에는 1번으로 보여요
  getRangeList(list) {
    const ranges = list.map((a) => new Range(this, ...parseA1(a)));
    const proxy = new Proxy({}, {
      get: (_, k) => (...args) => {
        if (hooks.listCall) hooks.listCall(k);
        ranges.forEach((r) => RANGE_IMPL[k].apply(r, args));
        return proxy;
      },
    });
    return proxy;
  }
  setColumnWidths(c, n, w) { this.widths = this.widths || {}; for (let i = 0; i < n; i++) this.widths[c + i] = w; return this; }
  // 진짜 시트처럼 아래 줄이 한 칸씩 올라와요(값·서식·메모·글자색 모두)
  deleteRows(r, n) { for (let k = 0; k < n; k++) this.deleteRow(r); return this; }
  deleteRow(r) {
    const shift = (m) => {
      if (!m) return m;
      const isMap = m instanceof Map;
      const out = isMap ? new Map() : {};
      for (const [k, v] of isMap ? m : Object.entries(m)) {
        const [rr, cc] = k.split(',').map(Number);
        if (rr === r) continue;
        const nk = (rr > r ? rr - 1 : rr) + ',' + cc;
        if (isMap) out.set(nk, v); else out[nk] = v;
      }
      return out;
    };
    this.cells = shift(this.cells);
    this.fmts = shift(this.fmts);
    this.notes = shift(this.notes);
    this.colors = shift(this.colors);
    this.maxRows--;
    return this;
  }
  // 진짜 시트의 moveRows: 고른 줄들을 dest(옮기기 전 번호) 앞으로 옮겨요. 옮긴 줄 수식의 자기 줄 번호도 맞춰요(진짜 시트처럼)
  moveRows(rg, dest) {
    const r0 = rg.r, n = rg.nr || 1, r1 = r0 + n - 1;
    const to = (rr) => {
      if (rr >= r0 && rr <= r1) return dest > r1 ? dest - n + (rr - r0) : dest + (rr - r0);
      if (dest > r1 && rr > r1 && rr < dest) return rr - n;
      if (dest < r0 && rr >= dest && rr < r0) return rr + n;
      return rr;
    };
    const shift = (m) => {
      if (!m) return m;
      const isMap = m instanceof Map;
      const out = isMap ? new Map() : {};
      for (const [k, v] of isMap ? m : Object.entries(m)) {
        const [rr, cc] = k.split(',').map(Number);
        const nr = to(rr);
        let val = v;
        if (nr !== rr && rr >= r0 && rr <= r1 && typeof v === 'string' && v.startsWith('=')) {
          val = v.replace(new RegExp('([A-Z]{1,3})' + rr + '(?!\\d)', 'g'), '$1' + nr);
        }
        if (isMap) out.set(nr + ',' + cc, val); else out[nr + ',' + cc] = val;
      }
      return out;
    };
    this.cells = shift(this.cells);
    this.fmts = shift(this.fmts);
    this.notes = shift(this.notes);
    this.colors = shift(this.colors);
    this.moved = (this.moved || 0) + 1;
    return this;
  }
  hideColumns(c, n) { this.hidden = this.hidden || {}; for (let i = 0; i < (n || 1); i++) this.hidden[c + i] = true; return this; }
  appendRow(vals) { const r = this.getLastRow() + 1; if (r > this.maxRows) this.maxRows = r; this.getRange(r, 1, 1, vals.length).setValues([vals]); return this; }
  clear() {
    this.cells.clear(); this.fmts.clear(); this.borders = {}; this.bgs = [];
    this.bgCells = {}; this.validations = {}; this.colors = {}; this.weights = {}; this.notes = {};
    return this;
  }
  setFrozenRows() {}
  setFrozenColumns() {}
  setColumnWidth(c, w) { this.widths = this.widths || {}; this.widths[c] = w; return this; }
  setConditionalFormatRules(rules) { this.cfRules = rules; }
  // 테스트용: 사람이 보는 그대로 한 줄 읽기
  rowDisplay(r) { const n = this.getLastColumn(); return this.getRange(r, 1, 1, n).getDisplayValues()[0]; }
}

const buf = (v) => (typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(Array.from(v, (b) => b & 0xff)));
const s8 = (b) => Array.from(b, (x) => (x > 127 ? x - 256 : x));
// 진짜 Apps Script의 Utilities는 바이트를 Java byte[](-128~127)로 받아요. 128~255 같은 값은 진짜에서 오류가 날 수 있어서
// 가짜 Utilities도 바이트 배열의 값이 -128~127 정수가 아니면 오류를 내요(글은 그대로 UTF-8로 받아요)
const jbytes = (fn, v) => {
  if (typeof v === 'string') return Buffer.from(v, 'utf8');
  const a = Array.from(v);
  a.forEach((b, i) => {
    if (!Number.isInteger(b) || b < -128 || b > 127) throw new Error('Utilities.' + fn + ': 바이트 [' + i + '] = ' + b + '는 -128~127 정수가 아니에요');
  });
  return Buffer.from(a.map((b) => b & 0xff));
};

// GAS_FILE: 다른 코드 파일로 모든 테스트를 돌려 볼 때(예: 주석을 뺀 붙여넣기용 코드가 원본과 똑같이 도는지)
function createGas({ now, file = process.env.GAS_FILE || path.join(__dirname, '..', 'Code.gs') }) {
  const sessionUser = { active: 'owner@example.com' };
  // 시험용: 구글 서비스를 부른 횟수(재고 입구 시험이 '틀린 키는 시트를 안 읽어요' 같은 것을 봐요)
  //  book: 시트 파일 열기 · propRead·propWrite: 스크립트 속성 읽기·쓰기 · lock: 잠금 얻기(tryLock·waitLock) · drive: 드라이브 함수 · fetch: UrlFetchApp.fetch
  //  driveInLock·fetchInLock: 그 가운데 잠금을 잡은 채 부른 수 · lockWait: 바쁜 잠금을 tryLock(ms)으로 기다린 ms의 합(진짜로 기다리지는 않아요)
  const calls = { book: 0, propRead: 0, propWrite: 0, lock: 0, drive: 0, fetch: 0, driveInLock: 0, fetchInLock: 0, lockWait: 0 };
  // 돌려줄 g를 먼저 만들어 둬요. 잠금을 얻으면 g.lockHeld = true이고 g.onLock()을 불러요(releaseLock이면 false).
  // g.cacheTtl: 캐시 칸 → put의 셋째 값(초)
  // g.serviceUrl: ScriptApp.getService().getUrl()이 돌려주는 웹 앱 주소(기본 /exec)
  const api = { calls, lockHeld: false, onLock: null, onFlush: null, cacheTtl: new Map(), serviceUrl: 'https://script.google.com/macros/s/TEST/exec' };
  const lockGot = () => { api.lockHeld = true; if (api.onLock) api.onLock(); };
  const sheets = [];
  const book = {
    getSheetByName: (n) => sheets.find((s) => s.name === n) || null,
    insertSheet: (n, idx) => { if (sheets.some((x) => x.name === n)) throw new Error('A sheet with the name "' + n + '" already exists.'); const s = new Sheet(n); if (typeof idx === 'number') sheets.splice(idx, 0, s); else sheets.push(s); return s; },
    getSheets: () => sheets.slice(),
    getId: () => 'TEST',
    getUrl: () => 'https://docs.google.com/spreadsheets/d/TEST',
    setSpreadsheetTimeZone: () => {},
    setActiveSheet: () => {},
    toast: () => {},
  };
  const cache = new Map();
  const openedIds = [];
  // 다른 구글 시트 파일 흉내(예전 휴무표 가져오기): addBook(id, {탭이름: [[…], …]}) 으로 넣어 두면 openById(id)가 돌려줘요
  const others = new Map();
  function addBook(id, tabs, title) {
    const list = Object.keys(tabs).map((name) => {
      const sh = new Sheet(name);
      const rows = tabs[name];
      const width = rows.reduce((w, r) => Math.max(w, r.length), 1);
      if (rows.length > sh.maxRows) sh.insertRowsAfter(sh.maxRows, rows.length - sh.maxRows);
      if (width > sh.maxCols) sh.insertColumnsAfter(sh.maxCols, width - sh.maxCols);
      sh.getRange(1, 1, rows.length, width).setNumberFormat('@').setValues(rows.map((r) => { const x = r.slice(); while (x.length < width) x.push(''); return x; }));
      return sh;
    });
    // b.tz: 그 파일의 시간대(파일 → 설정). 바꾸면 날짜 칸이 그 시간대의 날짜로 보여요
    const b = { getSheetByName: (n) => list.find((x) => x.name === n) || null, getSheets: () => list.slice(), getName: () => title || '예전 파일', read: [], tz: 'Asia/Seoul', getSpreadsheetTimeZone: () => b.tz };
    list.forEach((s) => { s.getParent = () => b; });
    others.set(id, b);
    return b;
  }
  let lockBusy = false; // true 로 바꾸면 '줄이 너무 길어서 못 들어감'을 흉내 내요
  const props = new Map();
  const mails = [];
  const triggers = [];
  // 가짜 텔레그램: tg.updates 에 봇이 받은 메시지를 넣고, tg.sent 로 보낸 메시지를 확인해요.
  // tg.blocked: 봇을 차단한 채팅방 번호(403), tg.gone: 없어진 채팅방 번호(400), tg.offline: 인터넷이 안 돼서 보내지도 못함
  const tg = { sent: [], calls: [], updates: [], down: false, bot: 'goodphone_test_bot', blocked: [], gone: [], offline: false };
  // 가짜 공개 주소(재고 서버의 https://inv…): 텔레그램도 드라이브 API도 아닌 주소를 열면 web.calls에 {url, opts}가 쌓이고,
  // web.handler(url, opts)가 돌려준 {code, body}로 답해요(handler가 오류를 내면 그대로 내요). handler가 없으면 unexpected fetch 오류예요
  const web = { handler: null, calls: [] };
  let clock = now;

  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(clock); }
    static now() { return clock; }
  }

  // 가짜 구글 드라이브(매주 백업 확인용). 이 시트 파일 번호는 'TEST'(book.getId()와 같아요).
  // drive.files·drive.folders 에 쌓여요(폴더 안의 것은 parent가 그 폴더 번호, 드라이브 맨 위는 null). drive.fail 에 글자를 넣으면 드라이브 부르기가 그 오류로 실패해요(권한 없음 등).
  // 진짜 DriveApp 처럼 폴더의 getFiles()·getFilesByName()·getFolders()·getFoldersByName()은 휴지통에 있는 것도 돌려줘요.
  // 파일·폴더의 owner에 다른 메일을 넣으면 남의 것, ownerFail = true면 getOwner()가 오류예요. 파일은 받은 바이트를 bytes(Buffer)에 간직해요.
  // meFail: Session.getEffectiveUser()가 오류 · blobReads: 파일 내용을 읽은 횟수(getBlob()의 getBytes()·getDataAsString())
  // used·limit·quotaFail: DriveApp.getStorageUsed()·getStorageLimit()의 값(바이트)과 오류
  // apiDelete: 드라이브 API로 아주 지우기 'ok'(204, 안의 것까지 목록에서 없애요)·'deny'(403)·'throw'(오류) · apiCalls: 그 API로 지우려던 번호들
  const drive = {
    files: [], folders: [], fail: '', seq: 0, meFail: false, blobReads: 0,
    used: 5 * 1024 ** 3, limit: 15 * 1024 ** 3, quotaFail: false, apiDelete: 'ok', apiCalls: [],
  };
  const driveIter = (list) => { let i = 0; return { hasNext: () => i < list.length, next: () => { if (i >= list.length) throw new Error('No more items'); return list[i++]; } }; };
  const driveCheck = () => { if (drive.fail) throw new Error(drive.fail); };
  // DriveApp·가짜 폴더·파일의 함수를 부를 때마다 calls.drive를 하나 올려요(잠금 중이면 driveInLock도).
  // 가짜 안에서 서로 부르는 것은 세지 않아요. 폴더·파일에 새 함수를 더할 때는 아래 Object.assign 안에 넣어야 세져요
  let driveDepth = 0;
  const driveCount = (o) => {
    for (const k of Object.keys(o)) {
      const fn = o[k];
      if (typeof fn !== 'function') continue;
      o[k] = (...a) => {
        if (!driveDepth) { calls.drive++; if (api.lockHeld) calls.driveInLock++; }
        driveDepth++;
        try { return fn(...a); } finally { driveDepth--; }
      };
    }
    return o;
  };
  // owner를 비우면 스크립트 주인 것
  const driveOwner = (x) => {
    if (x.ownerFail) throw new Error('Access denied: DriveApp.');
    return { getEmail: () => x.owner || 'owner@example.com' };
  };
  // content: 글(UTF-8)·바이트 배열·Buffer(그대로 써요)
  const driveFile = (name, parent, desc, content) => {
    const bytes = content == null ? Buffer.alloc(0) : Buffer.isBuffer(content) ? content : buf(content);
    const f = { id: 'file' + (++drive.seq), name, parent: parent || null, desc: desc || '', trashed: false, created: clock, bytes, size: bytes.length };
    Object.assign(f, {
      getId: () => f.id, getName: () => f.name, setName: (n) => { f.name = n; return f; },
      getDescription: () => f.desc || null, setDescription: (d) => { driveCheck(); f.desc = d; return f; },
      getDateCreated: () => new FakeDate(f.created), isTrashed: () => f.trashed,
      getUrl: () => 'https://drive.google.com/file/d/' + f.id + '/view?usp=drivesdk',
      setTrashed: (t) => { driveCheck(); f.trashed = !!t; return f; },
      makeCopy: (n, folder) => { driveCheck(); const c = driveFile(n, folder && folder.getId()); c.source = f.id; drive.files.push(c); return c; },
      getSize: () => f.size,
      getOwner: () => driveOwner(f),
      getBlob: () => {
        driveCheck();
        return {
          getBytes: () => { drive.blobReads++; return s8(f.bytes); },
          getDataAsString: () => { drive.blobReads++; return f.bytes.toString('utf8'); },
          getContentType: () => f.mime || null, getName: () => f.name,
        };
      },
    });
    return driveCount(f);
  };
  const driveFolder = (name, parent) => {
    const d = { id: 'folder' + (++drive.seq), name, parent: parent || null, desc: '', trashed: false, created: clock };
    const files = () => drive.files.filter((f) => f.parent === d.id);
    const kids = () => drive.folders.filter((x) => x.parent === d.id);
    Object.assign(d, {
      getId: () => d.id, getName: () => d.name, isTrashed: () => d.trashed, setTrashed: (t) => { d.trashed = !!t; return d; },
      getOwner: () => driveOwner(d),
      getDescription: () => d.desc || null, setDescription: (t) => { driveCheck(); d.desc = t; return d; },
      getDateCreated: () => new FakeDate(d.created),
      getFiles: () => driveIter(files()),
      getFilesByName: (n) => { driveCheck(); return driveIter(files().filter((f) => f.name === n)); },
      getFolders: () => driveIter(kids()),
      getFoldersByName: (n) => { driveCheck(); return driveIter(kids().filter((x) => x.name === n)); },
      createFolder: (n) => { driveCheck(); const x = driveFolder(n, d.id); drive.folders.push(x); return x; },
      // 사진 올리기(증빙)·백업 조각: blob의 이름·종류·바이트를 간직해요
      createFile: (blob) => {
        driveCheck();
        const f = driveFile(blob.getName() || '이름 없음', d.id, '', blob.getBytes());
        f.mime = blob.getContentType();
        drive.files.push(f);
        return f;
      },
    });
    return driveCount(d);
  };
  // 드라이브 API(v3)로 아주 지우기: 그 파일·폴더와 폴더 안의 것을 모두 목록에서 없애요
  const driveErase = (id) => {
    const gone = new Set([id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const x of drive.folders) if (gone.has(x.parent) && !gone.has(x.id)) { gone.add(x.id); grew = true; }
    }
    for (let i = drive.files.length - 1; i >= 0; i--) if (gone.has(drive.files[i].id) || gone.has(drive.files[i].parent)) drive.files.splice(i, 1);
    for (let i = drive.folders.length - 1; i >= 0; i--) if (gone.has(drive.folders[i].id)) drive.folders.splice(i, 1);
  };
  const sheetFile = driveFile('굳폰 출퇴근', null);
  sheetFile.id = 'TEST';
  /** 시험용: 폴더를 미리 만들어 둬요(parent가 없으면 드라이브 맨 위). */
  drive.addFolder = (name, parent) => { const d = driveFolder(name, parent && parent.id); drive.folders.push(d); return d; };
  /** 시험용: 폴더에 파일을 넣어 둬요(사장님이 넣은 파일·다른 시트의 백업 흉내). folder가 null이면 드라이브 맨 위, content는 내용. */
  drive.addFile = (name, folder, desc, content) => { const f = driveFile(name, folder && folder.id, desc, content); drive.files.push(f); return f; };
  /** 시험용: 그 폴더에서 휴지통에 없는 파일 이름들. */
  drive.namesIn = (folder) => drive.files.filter((f) => f.parent === folder.getId() && !f.trashed).map((f) => f.name);

  const ctx = {
    console,
    Date: FakeDate,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => { calls.book++; return book; },
      getActive: () => { calls.book++; return book; },
      openById: (id) => { calls.book++; openedIds.push(id); if (others.has(id)) return others.get(id); if (id && id !== 'TEST' && ctx.SHEET_ID !== id && /^[A-Za-z0-9_-]{20,}$/.test(id)) throw new Error('Requested entity was not found.'); return book; },
      getUi: () => { throw new Error('Cannot call SpreadsheetApp.getUi() from this context.'); },
      // g.onFlush에 함수를 넣으면 flush 때 불러요(다른 사람이 그 사이 줄을 옮긴 것 흉내)
      flush: () => { if (api.onFlush) api.onFlush(); },
      BorderStyle: { SOLID: 'SOLID', SOLID_MEDIUM: 'SOLID_MEDIUM', SOLID_THICK: 'SOLID_THICK' },
      ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' },
      CopyPasteType: { PASTE_FORMAT: 'PASTE_FORMAT', PASTE_NORMAL: 'PASTE_NORMAL' },
      newDataValidation: () => {
        const rule = { calls: [] };
        const b = new Proxy({}, { get: (_, k) => (k === 'build' ? () => rule : (...a) => { rule.calls.push([k, ...a]); return b; }) });
        return b;
      },
      newConditionalFormatRule: () => {
        const rule = { calls: [] };
        const b = new Proxy({}, { get: (_, k) => (k === 'build' ? () => rule : (...a) => { rule.calls.push([k, ...a]); return b; }) });
        return b;
      },
    },
    CacheService: { getScriptCache: () => ({ get: (k) => (cache.has(k) ? cache.get(k) : null), put: (k, v, ttl) => { api.cacheTtl.set(k, ttl); return cache.set(k, v); }, remove: (k) => cache.delete(k) }) },
    LockService: {
      getScriptLock: () => ({
        waitLock() { calls.lock++; lockGot(); },
        tryLock(ms) {
          calls.lock++;
          if (lockBusy) { calls.lockWait += ms || 0; return false; }
          lockGot();
          return true;
        },
        releaseLock() { api.lockHeld = false; },
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperties: () => { calls.propRead++; return Object.fromEntries(props); },
        getProperty: (k) => { calls.propRead++; return props.has(k) ? props.get(k) : null; },
        setProperty: (k, v) => { calls.propWrite++; return props.set(k, v); },
        deleteProperty: (k) => { calls.propWrite++; return props.delete(k); },
      }),
    },
    MailApp: { sendEmail: (to, subject, body) => mails.push({ to, subject, body }) },
    DriveApp: driveCount({
      getFileById: (id) => {
        driveCheck();
        const f = id === sheetFile.id ? sheetFile : drive.files.find((x) => x.id === id);
        if (!f) throw new Error('No item with the given ID could be found, or you do not have permission to access it.');
        return f;
      },
      getFolderById: (id) => {
        driveCheck();
        const d = drive.folders.find((x) => x.id === id);
        if (!d) throw new Error('No item with the given ID could be found, or you do not have permission to access it.');
        return d;
      },
      getFoldersByName: (n) => { driveCheck(); return driveIter(drive.folders.filter((x) => x.name === n)); },
      // 어느 폴더의 파일이든(휴지통에 있는 것도) 그 이름이면 돌려줘요
      getFilesByName: (n) => { driveCheck(); return driveIter(drive.files.filter((f) => f.name === n)); },
      // "title = '이름' and 'me' in owners and trashed = false" 만 알아들어요. 폴더 owner를 비우면 스크립트 주인 것
      searchFolders: (q) => {
        driveCheck();
        const m = /title = '([^']*)'/.exec(q);
        const mine = /'me' in owners/.test(q), live = /trashed = false/.test(q);
        const ownerIsMe = (x) => !x.owner || x.owner === 'me' || x.owner === 'owner@example.com';
        return driveIter(drive.folders.filter((x) => m && x.name === m[1] && (!mine || ownerIsMe(x)) && (!live || !x.trashed)));
      },
      createFolder: (n) => { driveCheck(); const d = driveFolder(n); drive.folders.push(d); return d; },
      getStorageUsed: () => { driveCheck(); if (drive.quotaFail) throw new Error('Service error: Drive'); return drive.used; },
      getStorageLimit: () => { driveCheck(); if (drive.quotaFail) throw new Error('Service error: Drive'); return drive.limit; },
    }),
    UrlFetchApp: {
      fetch: (url, opts) => {
        calls.fetch++;
        if (api.lockHeld) calls.fetchInLock++;
        // 드라이브 API(v3)로 아주 지우기. 토큰은 ScriptApp.getOAuthToken()의 것이어야 해요(아니면 401)
        const del = /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^/?]+)$/.exec(url);
        if (del) {
          if (!opts || String(opts.method).toLowerCase() !== 'delete') throw new Error('unexpected fetch ' + url);
          drive.apiCalls.push(del[1]);
          if (drive.apiDelete === 'throw') throw new Error('Address unavailable: ' + url);
          let code = 204;
          if ((opts.headers || {}).Authorization !== 'Bearer test-oauth-token') code = 401;
          else if (drive.apiDelete === 'deny') code = 403;
          else if (!drive.files.some((f) => f.id === del[1]) && !drive.folders.some((x) => x.id === del[1])) code = 404;
          else driveErase(del[1]);
          return { getResponseCode: () => code, getContentText: () => '' };
        }
        const m = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(url);
        if (!m) {
          web.calls.push({ url, opts });
          if (!web.handler) throw new Error('unexpected fetch ' + url);
          const r = web.handler(url, opts);
          return { getResponseCode: () => r.code, getContentText: () => r.body };
        }
        const [, token, method] = m;
        const payload = JSON.parse(opts.payload || '{}');
        tg.calls.push({ token, method, payload });
        if (tg.offline) throw new Error('Address unavailable: ' + url); // 진짜 UrlFetchApp 처럼 오류에 주소(토큰 포함)가 들어가요
        const to = (list) => list.map(String).includes(String(payload.chat_id));
        let code = 200, body;
        if (tg.down) { code = 502; body = 'Bad Gateway'; }
        else if (tg.rate > 0) { tg.rate--; code = 429; body = JSON.stringify({ ok: false, error_code: 429, description: 'Too Many Requests: retry after 4', parameters: { retry_after: 4 } }); } // tg.rate: 다음 n번은 '잠깐 기다려'
        else if (!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token) || token.endsWith('BAD')) { code = 401; body = JSON.stringify({ ok: false, description: 'Unauthorized' }); }
        else if (method === 'getMe') body = JSON.stringify({ ok: true, result: { username: tg.bot } });
        else if (method === 'getUpdates') body = JSON.stringify({ ok: true, result: tg.updates });
        else if (method === 'sendMessage' && to(tg.blocked)) { code = 403; body = JSON.stringify({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }); }
        else if (method === 'sendMessage' && to(tg.gone)) { code = 400; body = JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: chat not found' }); }
        else if (method === 'sendMessage') { tg.sent.push(payload); body = JSON.stringify({ ok: true, result: {} }); }
        else body = JSON.stringify({ ok: false, description: 'unknown method' });
        return { getResponseCode: () => code, getContentText: () => body };
      },
    },
    // 편집기·메뉴·트리거로 사장님이 돌리면 두 메일이 같아요. 웹 앱을 다른 사람이 열면 activeUser가 빈칸이에요
    Session: {
      getActiveUser: () => ({ getEmail: () => sessionUser.active }),
      getEffectiveUser: () => {
        if (drive.meFail) throw new Error('Access denied: Session.getEffectiveUser');
        return { getEmail: () => 'owner@example.com' };
      },
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: (fn) => {
        const b = { kind: 'time', timeBased: () => b, everyMinutes: () => b, forSpreadsheet: () => { b.kind = 'sheet'; return b; }, onEdit: () => { b.kind = 'edit'; return b; },
          create: () => { const uid = String(1000 + triggers.length + Math.floor(Math.random() * 1e6)); const t = { getHandlerFunction: () => fn, kind: b.kind, getUniqueId: () => uid, getEventType: () => (t.kind === 'time' ? 'CLOCK' : 'ON_EDIT') }; triggers.push(t); return t; } };
        return b;
      },
      EventType: { CLOCK: 'CLOCK', ON_EDIT: 'ON_EDIT', ON_OPEN: 'ON_OPEN', ON_CHANGE: 'ON_CHANGE', ON_FORM_SUBMIT: 'ON_FORM_SUBMIT' },
      getService: () => ({ getUrl: () => api.serviceUrl }),
      getOAuthToken: () => 'test-oauth-token',
    },
    // 진짜 Apps Script처럼 바이트는 -128~127 숫자 배열이에요(받을 때도 그 밖의 값은 오류, jbytes)
    Utilities: {
      getUuid: () => require('crypto').randomUUID(),
      // 글을 그 시간대의 날짜로(진짜는 자바 SimpleDateFormat). 여기서 쓰는 'yyyy-MM-dd'만 알아요
      parseDate: (text, tz, fmt) => {
        if (fmt !== 'yyyy-MM-dd' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error('Utilities.parseDate: ' + fmt);
        const utc = Date.parse(text + 'T00:00:00Z');
        const wall = (ms) => Date.parse(new Intl.DateTimeFormat('sv-SE', { timeZone: tz, dateStyle: 'short', timeStyle: 'medium' }).format(ms).replace(' ', 'T') + 'Z');
        return new Date(utc - (wall(utc) - utc));
      },
      sleep: (ms) => { tg.slept = (tg.slept || 0) + ms; }, // 진짜로 기다리지 않고 기다린 시간만 적어요
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: (alg, v) => s8(require('crypto').createHash('sha256').update(jbytes('computeDigest', v)).digest()),
      computeHmacSha256Signature: (v, k) => {
        const key = jbytes('computeHmacSha256Signature', k);
        return s8(require('crypto').createHmac('sha256', key).update(jbytes('computeHmacSha256Signature', v)).digest());
      },
      base64Encode: (v) => jbytes('base64Encode', v).toString('base64'),
      base64EncodeWebSafe: (v) => jbytes('base64EncodeWebSafe', v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      base64Decode: (t) => s8(Buffer.from(String(t), 'base64')),
      newBlob: (d, type, name) => {
        const bytes = jbytes('newBlob', d);
        const b = { getBytes: () => s8(bytes), getDataAsString: () => bytes.toString('utf8'), getContentType: () => type || null, getName: () => name || null };
        b.setName = (n) => { name = n; return b; };
        return b;
      },
    },
    ContentService: {
      MimeType: { VCARD: 'VCARD', TEXT: 'TEXT', JSON: 'JSON' },
      createTextOutput: (text) => {
        const o = { text: String(text), mime: 'TEXT', file: '' };
        o.setMimeType = (m) => { o.mime = m; return o; };
        o.downloadAsFile = (f) => { o.file = f; return o; };
        o.getContent = () => o.text;
        return o;
      },
    },
    HtmlService: {
      createHtmlOutputFromFile: (f) => { const o = { file: f, setTitle: (x) => { o.title = x; return o; }, addMetaTag: () => o }; return o; },
      createHtmlOutput: (html) => { const o = { html, setTitle: (x) => { o.title = x; return o; }, addMetaTag: () => o }; return o; },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: path.basename(file) });
  // 진짜 Apps Script는 화면에서 부를 때마다 새로 실행돼요(전역 변수 초기화). 휴무표 기억(GRID_)도 매번 비워요.
  let depth = 0;
  for (const k of Object.keys(ctx)) {
    if (typeof ctx[k] === 'function' && !k.endsWith('_') && /^[a-z]/.test(k)) {
      const fn = ctx[k];
      ctx[k] = function (...a) {
        // 바깥(화면·트리거)에서 부를 때만 새 실행처럼 비워요. 안에서 서로 부를 땐 그대로(진짜 Apps Script와 같게)
        if (depth === 0) { if (ctx.GRID_) ctx.GRID_ = {}; if (ctx.MEMO_) ctx.MEMO_ = {}; }
        depth++;
        try { return fn.apply(this, a); } finally { depth--; }
      };
    }
  }

  return Object.assign(api, {
    gs: ctx,
    book,
    sheet: (n) => book.getSheetByName(n),
    mails,
    triggers,
    tg,
    web,
    openedIds,
    addBook,
    setLockBusy(v) { lockBusy = v; },
    /** 웹 앱을 연 사람(빈칸 = 사장님이 아닌 다른 사람). */
    setActiveUser(email) { sessionUser.active = email; },
    cache,
    props,
    drive,
    /** 'YYYY-MM-DD HH:mm' (한국 시간) 으로 시계를 맞춰요. */
    setKst(s) { clock = Date.parse(s.replace(' ', 'T') + ':00+09:00'); },
    /** 시계를 밀리초로 맞춰요(setKst처럼). */
    setNow(ms) { clock = ms; },
  });
}

module.exports = { createGas, Sheet, hooks };
