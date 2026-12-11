'use strict';
// Menguji KODE ASLI apps-script/Code.gs (dijalankan di VM dengan Spreadsheet tiruan).
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { MockSheets } = require('../tools/appsscript-stub');

const KEY = 'kunci-bundle-uji';
const mk = () => new MockSheets({ bundleKey: KEY });
const derive = (pw, saltHex) => crypto.pbkdf2Sync(pw, Buffer.from(saltHex, 'hex'), 1000, 32, 'sha256').toString('hex');   // di browser: 150.000 putaran
const NIM = '231910200001';
async function register(m, o = {}) { const salt = crypto.randomBytes(16).toString('hex'), pwd = o.password || 'Rahasia123'; return { salt, r: await m.post({ action: 'register', nim: NIM, nama: 'Budi Santoso', email: 'budi@example.com', salt, pw: derive(pwd, salt), ...o.over }) }; }
async function login(m, nim = NIM, password = 'Rahasia123') { const s = await m.post({ action: 'salt', nim }); return m.post({ action: 'login', nim, pw: derive(password, s.salt) }); }

test('rahasia dibuat otomatis oleh setup dan tidak ada di sheet; tanpa PEPPER semua ditolak', async () => {
  const m = mk(); assert.ok(m.props.PEPPER.length >= 60 && m.props.SESSION_SECRET.length >= 60 && m.props.PEPPER !== m.props.SESSION_SECRET);
  const dump = JSON.stringify([...m.sheets.values()].map((s) => s.data)); assert.ok(!dump.includes(m.props.PEPPER) && !dump.includes(m.props.SESSION_SECRET) && !dump.includes(KEY));
  delete m.props.PEPPER; assert.strictEqual((await m.post({ action: 'public' })).error, 'NOT_CONFIGURED');
});
test('data awal: profil, 3 posisi administrator, 21 modul, semua sheet ada', async () => {
  const m = mk(); assert.deepStrictEqual([...m.sheets.keys()].sort(), ['ADMINISTRATOR', 'DAFTAR_NIM', 'KONTAK', 'MAHASISWA', 'PRAKTIKUM', 'PROFIL', 'PROGRES']);
  const p = await m.post({ action: 'public' }); assert.match(p.profil.visi, /unggul/); assert.strictEqual(p.administrator.length, 3); assert.ok(!JSON.stringify(p).includes('Hash'));
});
test('pendaftaran: langsung ACTIVE + token; sandi tidak tersimpan; hash ber-salt; duplikat ditolak', async () => {
  const m = mk(); const { salt, r } = await register(m);
  assert.ok(r.ok && r.token && r.user.nim === NIM);
  const row = m.sheets.get('MAHASISWA').data[1]; assert.strictEqual(row[5], 'ACTIVE'); assert.match(row[4], new RegExp(`^v1\\$${salt}\\$[0-9a-f]{64}$`));
  assert.ok(!JSON.stringify(row).includes('Rahasia123') && !JSON.stringify(row).includes(derive('Rahasia123', salt)), 'hanya HMAC ber-pepper yang disimpan');
  assert.strictEqual((await register(m)).r.error, 'DUPLICATE');
  const m2 = mk(); const a = await register(m2, { over: { nim: '241910200002' } }), b = await register(m2, { over: { nim: '241910200003' } });
  assert.notStrictEqual(m2.sheets.get('MAHASISWA').data[1][4], m2.sheets.get('MAHASISWA').data[2][4]);
});
test('validasi pendaftaran di server: NIM, nama, email, salt, verifier, rumus spreadsheet', async () => {
  const m = mk(), ok = { nim: NIM, nama: 'Budi Santoso', email: 'b@x.id', salt: 'a'.repeat(32), pw: 'b'.repeat(64) };
  for (const nim of ['231910210001', '2319102000', '231910200001x', '23-191020-0001', '']) assert.strictEqual((await m.post({ action: 'register', ...ok, nim })).error, 'INVALID_NIM', nim);
  assert.strictEqual((await m.post({ action: 'register', ...ok, nama: '=HYPERLINK("x")' })).error, 'INVALID_NAME');
  assert.strictEqual((await m.post({ action: 'register', ...ok, nama: 'Bu' })).error, 'INVALID_NAME');
  assert.strictEqual((await m.post({ action: 'register', ...ok, email: 'bukan-email' })).error, 'INVALID_EMAIL');
  assert.strictEqual((await m.post({ action: 'register', ...ok, salt: 'zz' })).error, 'INVALID_CREDENTIAL');
  assert.strictEqual((await m.post({ action: 'register', ...ok, pw: 'sandi-asli-123' })).error, 'INVALID_CREDENTIAL', 'kata sandi mentah ditolak: harus berupa turunan PBKDF2');
  assert.strictEqual(m.sheets.get('MAHASISWA').getLastRow(), 1);
});
test('semua angkatan dapat mendaftar', async () => {
  const m = mk(); for (const y of ['19', '21', '23', '24', '25', '30']) assert.ok((await register(m, { over: { nim: y + '1910200007' } })).r.ok, y);
});
test('login: benar, salah (sisa percobaan), dan terkunci setelah 5 salah', async () => {
  const m = mk(); await register(m);
  assert.ok((await login(m)).ok);
  const lefts = []; for (let i = 0; i < 5; i++) { const r = await login(m, NIM, 'Salah' + i); assert.strictEqual(r.error, 'BAD_CREDENTIALS'); lefts.push(r.left); }
  assert.deepStrictEqual(lefts, [4, 3, 2, 1, 0]);
  assert.strictEqual((await login(m)).error, 'LOCKED', 'sandi benar pun ditolak saat terkunci');
  assert.ok((await login(m, '241910200009')).error === 'BAD_CREDENTIALS', 'NIM lain tidak terkunci');
  const m2 = mk(); await register(m2); for (let i = 0; i < 3; i++) await login(m2, NIM, 'x' + i); assert.ok((await login(m2)).ok, 'login berhasil menghapus hitungan');
  assert.strictEqual((await login(m2, NIM, 'salah')).left, 4);
});
test('NIM tidak dikenal: salt palsu konsisten, tidak membocorkan keberadaan akun', async () => {
  const m = mk(); const a = await m.post({ action: 'salt', nim: '241910209999' }), b = await m.post({ action: 'salt', nim: '241910209999' });
  assert.strictEqual(a.salt, b.salt); assert.match(a.salt, /^[0-9a-f]{32}$/);
  assert.strictEqual((await login(m, '241910209999')).error, 'BAD_CREDENTIALS');
  assert.strictEqual((await m.post({ action: 'salt', nim: '231910210001' })).error, 'INVALID_NIM');
});
test('status akun: INACTIVE/REJECTED ditolak, PENDING lama dianggap aktif, perubahan di sheet berlaku', async () => {
  const m = mk(); await register(m);
  m.setStatus(NIM, 'INACTIVE'); let r = await login(m); assert.deepStrictEqual([r.error, r.code], ['STATUS', 'INACTIVE']);
  m.setStatus(NIM, 'REJECTED'); assert.strictEqual((await login(m)).code, 'REJECTED');
  m.setStatus(NIM, 'aneh'); assert.strictEqual((await login(m)).code, 'INACTIVE');
  m.setStatus(NIM, 'PENDING'); assert.ok((await login(m)).ok, 'PENDING lama boleh masuk');
  m.setStatus(NIM, 'ACTIVE'); assert.ok((await login(m)).ok);
});
test('token sesi: pemalsuan, kedaluwarsa, logout; kunci modul hanya untuk akun aktif yang login', async () => {
  const m = mk(); const { r } = await register(m); const t = r.token;
  const b = await m.post({ action: 'bootstrap', token: t }); assert.ok(b.ok); assert.strictEqual(b.key, KEY); assert.strictEqual(b.modul.length, 21);
  for (const bad of [t.slice(0, -3) + 'abc', 'x.y', '', null, t.split('.')[0] + '.' + '0'.repeat(64)]) assert.strictEqual((await m.post({ action: 'bootstrap', token: bad })).error, 'AUTH', String(bad).slice(0, 12));
  const [body, sig] = t.split('.'), p = JSON.parse(Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()); p.nim = '241910200002';
  const forged = Buffer.from(JSON.stringify(p)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_') + '.' + sig; assert.strictEqual((await m.post({ action: 'bootstrap', token: forged })).error, 'AUTH', 'payload dipalsukan');
  assert.ok(!JSON.stringify(await m.post({ action: 'bootstrap' })).includes(KEY), 'tanpa token tidak ada kunci');
  m.setStatus(NIM, 'INACTIVE'); assert.strictEqual((await m.post({ action: 'bootstrap', token: t })).error, 'AUTH', 'penonaktifan langsung mencabut akses');
  m.setStatus(NIM, 'ACTIVE'); assert.ok((await m.post({ action: 'bootstrap', token: t })).ok);
  await m.post({ action: 'logout', token: t }); assert.strictEqual((await m.post({ action: 'bootstrap', token: t })).error, 'AUTH', 'logout mencabut token');
  const m2 = mk(); const r2 = (await register(m2)).r; const p2 = readExp(r2.token); assert.ok(p2.exp - p2.iat === 8 * 3600 * 1000);
  function readExp(tk) { return JSON.parse(Buffer.from(tk.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()); }
});
test('bootstrap tanpa BUNDLE_KEY: NOT_CONFIGURED (kunci tidak pernah bocor)', async () => {
  const m = new MockSheets({}); const { r } = await register(m); assert.strictEqual((await m.post({ action: 'bootstrap', token: r.token })).error, 'NOT_CONFIGURED');
});
test('progres: validasi, nilai kuis terbaik, terpisah per NIM, butuh token', async () => {
  const m = mk(); const a = (await register(m)).r.token, b = (await register(m, { over: { nim: '241910200002' } })).r.token;
  const save = (t, o) => m.post({ action: 'progress.save', token: t, modul: 5, jenis: 'kuis', skor: 3, total: 4, ...o });
  assert.ok((await save(a, {})).ok); assert.ok((await save(a, { skor: 2 })).ok); assert.ok((await save(a, { modul: 12, jenis: 'latihan', skor: 2, total: 4, detail: '{"0":1,"2":1}' })).ok);
  assert.strictEqual((await save('', {})).error, 'AUTH'); assert.strictEqual((await save(a, { modul: 99 })).error, 'INVALID_MODUL'); assert.strictEqual((await save(a, { jenis: 'x' })).error, 'INVALID_JENIS');
  assert.strictEqual((await save(a, { skor: 9 })).error, 'INVALID_SCORE'); assert.strictEqual((await save(a, { modul: '5;x' })).error, 'INVALID_MODUL');
  await save(b, { skor: 1, nim: NIM });
  const pa = (await m.post({ action: 'bootstrap', token: a })).progress, pb = (await m.post({ action: 'bootstrap', token: b })).progress;
  assert.strictEqual(pa.kuis[5].s, 3, 'terbaik'); assert.strictEqual(pa.latihan[12].detail, '{"0":1,"2":1}'); assert.strictEqual(pb.kuis[5].s, 1, 'NIM dari body diabaikan'); assert.ok(!pb.latihan[12]);
  assert.ok(m.sheets.get('PROGRES').data.slice(1).every((r) => [NIM, '241910200002'].includes(r[1])));
});
test('daftar NIM opsional: bila diisi, hanya NIM di daftar yang boleh mendaftar', async () => {
  const m = mk(); m.setCell('DAFTAR_NIM', 2, 1, '231910200001');
  assert.strictEqual((await register(m, { over: { nim: '241910200002' } })).r.error, 'NOT_ELIGIBLE'); assert.ok((await register(m)).r.ok);
});
test('data Struktur dan Profil dibaca dari spreadsheet', async () => {
  const m = mk(); m.setCell('ADMINISTRATOR', 2, 2, 'Dr. Contoh Kepala'); m.setCell('PROFIL', 2, 3, 'Visi baru dari sheet');
  const p = await m.post({ action: 'public' }); assert.strictEqual(p.administrator[0].nama, 'Dr. Contoh Kepala'); assert.strictEqual(p.profil.visi, 'Visi baru dari sheet');
});
test('permintaan rusak/tidak dikenal tidak membuat server error', async () => {
  const m = mk(); for (const raw of ['bukan json', '{}', '{"action":"hapus_semua"}', 'null']) assert.ok(JSON.parse(m.postRaw(raw)).ok === false, raw);
});
