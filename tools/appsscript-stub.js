'use strict';
// Spreadsheet/Apps Script tiruan (dalam memori) yang menjalankan KODE ASLI apps-script/Code.gs di dalam VM.
// Dipakai untuk pengujian dan server tiruan lokal (tools/mock-api.js) tanpa akun Google.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

class Range {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
  getValues() { const out = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) { const v = (this.sheet.data[this.r - 1 + i] || [])[this.c - 1 + j]; row.push(v === undefined ? '' : v); } out.push(row); } return out; }
  setValues(v) { v.forEach((row, i) => row.forEach((x, j) => this.sheet._set(this.r + i, this.c + j, x))); return this; }
  setValue(x) { this.sheet._set(this.r, this.c, x); return this; }
  getRow() { return this.r; } getNumRows() { return this.nr; }
  setNumberFormat() { return this; } setFontWeight() { return this; } setBackground() { return this; } setFontColor() { return this; } setDataValidation() { return this; }
}
class Sheet {
  constructor(name) { this.name = name; this.data = []; }
  _set(r, c, v) { while (this.data.length < r) this.data.push([]); const row = this.data[r - 1]; while (row.length < c) row.push(''); row[c - 1] = v; }
  getName() { return this.name; }
  getLastRow() { let n = 0; this.data.forEach((row, i) => { if (row.some((x) => x !== '' && x !== undefined)) n = i + 1; }); return n; }
  getRange(r, c, nr = 1, nc = 1) { return new Range(this, r, c, nr, nc); }
  appendRow(a) { this.data.splice(this.getLastRow(), 0, a.slice()); }
  setFrozenRows() {} setColumnWidth() {}
}
const signed = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));          // Apps Script mengembalikan byte bertanda
const unsigned = (a) => Buffer.from(a.map((b) => (b < 0 ? b + 256 : b)));
class MockSheets {
  constructor({ file, bundleKey } = {}) {
    this.file = file; this.sheets = new Map(); this.cache = new Map(); this.props = {};
    this._reload();
    const self = this;
    const ss = { getSheetByName: (n) => self.sheets.get(n) || null, insertSheet: (n) => { const s = new Sheet(n); self.sheets.set(n, s); return s; } };
    const dv = { requireValueInList() { return this; }, setAllowInvalid() { return this; }, build() { return {}; } };
    const ctx = {
      console: { log() {}, error: console.error }, JSON, Date, Math, Object, String, Number, Array, Error, RegExp,
      SpreadsheetApp: { getActiveSpreadsheet: () => ss, newDataValidation: () => Object.create(dv), getUi: () => ({ createMenu: () => ({ addItem() { return this; }, addToUi() {} }), alert() {} }) },
      LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
      PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in self.props ? self.props[k] : null), setProperty: (k, v) => { self.props[k] = v; } }) },
      ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ s, setMimeType() { return this; } }) },
      CacheService: { getScriptCache: () => ({ get: (k) => { const e = self.cache.get(k); if (!e || e.x < Date.now()) { self.cache.delete(k); return null; } return e.v; }, put: (k, v, sec) => { self.cache.set(k, { v: String(v), x: Date.now() + sec * 1000 }); }, remove: (k) => { self.cache.delete(k); } }) },
      Utilities: {
        getUuid: () => crypto.randomUUID(),
        computeHmacSha256Signature: (msg, key) => signed(crypto.createHmac('sha256', Buffer.from(String(key), 'utf8')).update(Buffer.from(String(msg), 'utf8')).digest()),
        base64EncodeWebSafe: (v) => Buffer.from(typeof v === 'string' ? Buffer.from(v, 'utf8') : unsigned(v)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
        base64DecodeWebSafe: (s) => signed(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
        newBlob: (bytes) => ({ getDataAsString: () => unsigned(bytes).toString('utf8') })
      }
    };
    this.ctx = vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8'), this.ctx, { filename: 'Code.gs' });
    if (bundleKey) this.props.BUNDLE_KEY = bundleKey;
    if (!this.sheets.size) vm.runInContext('setupSheets()', this.ctx); else if (!this.props.PEPPER) this._loadProps();
    this._persist();
  }
  _reload() {
    if (!this.file || !fs.existsSync(this.file)) return;
    const m = fs.statSync(this.file).mtimeMs; if (m === this.mtime) return; this.mtime = m;
    const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    Object.entries(j.sheets).forEach(([n, d]) => { const sh = this.sheets.get(n) || new Sheet(n); sh.data = d; this.sheets.set(n, sh); });
    Object.assign(this.props, j.props || {});
  }
  _loadProps() { /* properti dibaca dari berkas pada _reload */ }
  _persist() { if (!this.file) return; const o = { sheets: {}, props: this.props }; this.sheets.forEach((s, n) => { o.sheets[n] = s.data; }); fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(o, null, 1)); this.mtime = fs.statSync(this.file).mtimeMs; }
  // meniru POST ke Web App: menerima objek, mengembalikan objek
  async post(req) { this._reload(); this.ctx.__req = JSON.stringify(req); const out = vm.runInContext('doPost({ postData: { contents: __req } }).s', this.ctx); this._persist(); return JSON.parse(out); }
  postRaw(text) { this._reload(); this.ctx.__req = text; const out = vm.runInContext('doPost({ postData: { contents: __req } }).s', this.ctx); this._persist(); return out; }
  setStatus(nim, status) { const s = this.sheets.get('MAHASISWA'); const i = s.data.findIndex((r, k) => k > 0 && String(r[1]) === String(nim)); if (i < 0) return false; s._set(i + 1, 6, status); this.cache.delete('st:' + nim); this._persist(); return true; }
  setCell(sheet, row, col, v) { this.sheets.get(sheet)._set(row, col, v); this._persist(); }
}
module.exports = { MockSheets };
