'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const crypto = require('crypto');
const { seal, unseal, sealedOf, embed } = require('../tools/kstl');

test('enkripsi: bolak-balik, kunci salah dan data diubah ditolak, tidak ada teks mentah', () => {
  const key = crypto.randomBytes(32).toString('base64'), o = { html: '<b>materi rahasia</b>', js: 'var x="Economic Dispatch"' }, s = seal(o, key);
  assert.deepStrictEqual(unseal(s, key), o); assert.ok(!Buffer.from(s, 'base64').toString('latin1').includes('rahasia'));
  assert.throws(() => unseal(s, crypto.randomBytes(32).toString('base64')));
  const raw = Buffer.from(s, 'base64'); raw[20] ^= 1; assert.throws(() => unseal(raw.toString('base64'), key)); assert.throws(() => seal(o, 'pendek'));
});
test('kompatibel dengan WebCrypto browser: iv|ciphertext|tag, AES-GCM, AAD, lalu gzip', async () => {
  const key = crypto.randomBytes(32), o = { html: 'h', js: 'j'.repeat(5000) }, raw = Buffer.from(seal(o, key.toString('base64')), 'base64');
  const k = await crypto.webcrypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
  const pt = await crypto.webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: Buffer.from('kstl-bundle-v1') }, k, raw.subarray(12));
  assert.deepStrictEqual(JSON.parse(zlib.gunzipSync(Buffer.from(pt)).toString()), o);
});
test('embed/sealedOf bekerja pada index.html', () => {
  const html = "a /*SEALED*/''/*END*/ b", key = crypto.randomBytes(32).toString('base64'), s = seal({ html: 'x', js: 'y' }, key), out = embed(html, s);
  assert.strictEqual(sealedOf(out), s); assert.ok(out.startsWith('a ') && out.endsWith(' b'));
});
test('index.html asli: modul terenkripsi (terbuka hanya dengan kunci asli bila REAL_BUNDLE_KEY diberikan)', { skip: !process.env.REAL_BUNDLE_KEY && 'set REAL_BUNDLE_KEY' }, () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), o = unseal(sealedOf(html), process.env.REAL_BUNDLE_KEY);
  assert.ok(o.js.length > 100000 && o.html.includes('astview') && o.js.includes('Eliminasi Gauss'));
  assert.throws(() => unseal(sealedOf(html), crypto.randomBytes(32).toString('base64')));
});
