'use strict';
// Pemeriksaan statis index.html yang akan di-upload ke GitHub.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const nonSealed = html.replace(/\/\*SEALED\*\/'[^']*'\/\*END\*\//, "''");

test('tidak ada materi praktikum di luar bagian terenkripsi', () => {
  for (const k of ['Eliminasi Gauss', 'function gsLin', 'Economic Dispatch', 'Buck Converter', 'const EXN', 'const QZ', 'Penyearah Terkendali']) assert.ok(!nonSealed.includes(k), k);
  assert.ok(!nonSealed.replace(/<style[\s\S]*?<\/style>/g, '').includes('astview'), 'markup modul tidak ada di luar bagian terenkripsi');
});
test('tidak ada angka/nama program yang disembunyikan dan tidak ada contoh NIM', () => {
  const text = nonSealed.replace(/<style[\s\S]*?<\/style>/g, '').replace(/const LG = \{[\s\S]*?\};/, '');
  for (const k of ['21 modul', '19 skema', '161 soal', 'XXXX', '23191020', 'Analisis Sistem Tenaga', 'Dasar Sistem Tenaga', 'Elektronika Daya']) assert.ok(!text.includes(k), k);
  assert.ok(!/placeholder="[^"]*\d{6}/.test(text));
});
test('tidak ada rahasia: kunci API, URL Apps Script, kunci modul, token', () => {
  assert.ok(/apiUrl: ''/.test(html), 'apiUrl kosong sampai diisi pemilik');
  for (const re of [/script\.google\.com\/macros\/s\/[\w-]{15,}/, /AKfycb/, /API_KEY|PEPPER|SESSION_SECRET|BUNDLE_KEY\s*[:=]\s*['"]\w/]) assert.ok(!re.test(nonSealed), String(re));
});
test('fitur yang diminta ada: lihat sandi, meter kekuatan, animasi salah sandi, pendaftaran langsung aktif', () => {
  for (const k of ['s-eye', 's-meter', 'shake', 'Daftar dan masuk', 'Sisa percobaan', 'PBKDF2', 'iterations: 150000']) assert.ok(html.includes(k), k);
  assert.ok(!/sedang menunggu persetujuan|PENDING/.test(nonSealed));
});
test('menu sesuai: tanpa Fasilitas, Dokumentasi, atau Login Administrator', () => {
  const nav = html.match(/<nav class="s-links"[\s\S]*?<\/nav>/)[0]; assert.deepStrictEqual([...nav.matchAll(/>([^<]+)<\/a>/g)].map((m) => m[1]), ['Beranda', 'Profil', 'Struktur Laboratorium', 'Praktikum', 'Kontak']);
  assert.ok(!/Fasilitas|Dokumentasi|Login Administrator|Admin/.test(nonSealed.replace(/<style[\s\S]*?<\/style>/g, '')));
});
test('Content-Security-Policy membatasi koneksi ke Google Apps Script', () => {
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1]; assert.match(csp, /object-src 'none'/); assert.match(csp, /connect-src[^;]*script\.google\.com/); assert.ok(!/connect-src[^;]*\*\s*;/.test(csp.replace(/:\*/g, '')));
});
