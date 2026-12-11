#!/usr/bin/env node
'use strict';
// Alat bantu modul praktikum terenkripsi di index.html.
//   node tools/kstl.js newkey                         -> membuat BUNDLE_KEY baru
//   node tools/kstl.js unpack <BUNDLE_KEY> [index.html] -> membuka modul ke folder private-src/ (JANGAN di-upload)
//   node tools/kstl.js pack   <BUNDLE_KEY> [index.html] -> mengenkripsi private-src/ lalu menulisnya ke index.html
// Setelah pack dengan kunci BARU, perbarui Script Property BUNDLE_KEY di Apps Script.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const AAD = Buffer.from('kstl-bundle-v1');
const RE = /\/\*SEALED\*\/'([^']*)'\/\*END\*\//;
const keyBuf = (k) => { const b = Buffer.from(String(k || ''), 'base64'); if (b.length !== 32) throw new Error('BUNDLE_KEY harus 32 byte (base64). Buat dengan: node tools/kstl.js newkey'); return b; };

// format: base64( iv[12] | ciphertext | tag[16] ) dari gzip(JSON) dengan AES-256-GCM; kompatibel dengan WebCrypto di browser
function seal(obj, key) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', keyBuf(key), iv); c.setAAD(AAD);
  const ct = Buffer.concat([c.update(zlib.gzipSync(Buffer.from(JSON.stringify(obj), 'utf8'))), c.final()]);
  return Buffer.concat([iv, ct, c.getAuthTag()]).toString('base64');
}
function unseal(b64, key) {
  const raw = Buffer.from(b64, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', keyBuf(key), raw.subarray(0, 12));
  d.setAAD(AAD); d.setAuthTag(raw.subarray(raw.length - 16));
  return JSON.parse(zlib.gunzipSync(Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()])).toString('utf8'));
}
const sealedOf = (html) => { const m = RE.exec(html); if (!m) throw new Error('Penanda SEALED tidak ditemukan di index.html'); return m[1]; };
const embed = (html, b64) => html.replace(RE, () => `/*SEALED*/'${b64}'/*END*/`);
module.exports = { seal, unseal, sealedOf, embed, RE };

if (require.main === module) {
  const [cmd, key, file = 'index.html'] = process.argv.slice(2), src = path.resolve('private-src');
  try {
    if (cmd === 'newkey') console.log(crypto.randomBytes(32).toString('base64'));
    else if (cmd === 'unpack') {
      const o = unseal(sealedOf(fs.readFileSync(file, 'utf8')), key); fs.mkdirSync(src, { recursive: true });
      fs.writeFileSync(path.join(src, 'bundle.html'), o.html); fs.writeFileSync(path.join(src, 'bundle.js'), o.js);
      console.log('Modul dibuka ke private-src/ (jangan di-upload ke GitHub).');
    } else if (cmd === 'pack') {
      const o = { html: fs.readFileSync(path.join(src, 'bundle.html'), 'utf8'), js: fs.readFileSync(path.join(src, 'bundle.js'), 'utf8') };
      fs.writeFileSync(file, embed(fs.readFileSync(file, 'utf8'), seal(o, key)));
      console.log('index.html diperbarui dengan modul terenkripsi.');
    } else { console.log('Perintah: newkey | unpack <KEY> [index.html] | pack <KEY> [index.html]'); process.exit(1); }
  } catch (e) { console.error('Gagal: ' + e.message); process.exit(1); }
}
