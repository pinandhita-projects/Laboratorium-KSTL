#!/usr/bin/env node
'use strict';
// Server tiruan Google Apps Script untuk uji lokal TANPA akun Google. Menjalankan kode asli apps-script/Code.gs.
//   BUNDLE_KEY=<kunci> node tools/mock-api.js      lalu buka http://127.0.0.1:8787
// Menyajikan index.html dengan apiUrl otomatis diarahkan ke server tiruan ini (hanya untuk lokal).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { MockSheets } = require('./appsscript-stub');

function createMock({ file, bundleKey, port = 0 } = {}) {
  const m = new MockSheets({ file, bundleKey });
  const server = http.createServer((req, res) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (req.method === 'POST') {
      const chunks = []; req.on('data', (c) => chunks.push(c));
      return req.on('end', () => { let out; try { out = m.postRaw(Buffer.concat(chunks).toString('utf8')); } catch (e) { out = JSON.stringify({ ok: false, error: 'SERVER_ERROR' }); } res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.end(out); });
    }
    if (req.url === '/' || req.url === '/index.html') {
      const base = `http://127.0.0.1:${server.address().port}/exec`, f = path.join(__dirname, '..', 'index.html');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(f, 'utf8').replace("apiUrl: ''", `apiUrl: '${base}'`));
    }
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, service: 'kstl-mock' }));
  });
  return { server, sheets: m };
}
module.exports = { createMock };
if (require.main === module) {
  const { server } = createMock({ file: path.join(__dirname, '..', 'data', 'mock-sheets.json'), bundleKey: process.env.BUNDLE_KEY });
  server.listen(Number(process.env.PORT || 8787), '127.0.0.1', () => console.log(`Server tiruan Apps Script + situs: http://127.0.0.1:${server.address().port}\nUbah status akun di data/mock-sheets.json (kolom Status Akun) bila perlu.`));
}
