/**
 * KSTL — Backend Google Apps Script (Web App) untuk Google Spreadsheet.
 *
 * Website (index.html) di GitHub memanggil skrip ini. Karena URL Web App tidak dapat dirahasiakan,
 * SELURUH pengamanan ada di sini, bukan di website:
 *   - Kata sandi tidak pernah dikirim/disimpan. Browser menurunkan kunci dengan PBKDF2 (150.000 putaran + salt per pengguna);
 *     skrip ini menyimpan HMAC-SHA256(PEPPER, turunan itu). PEPPER hanya ada di Script Properties (bukan di spreadsheet).
 *   - Sesi = token bertanda tangan HMAC (SESSION_SECRET), berlaku 8 jam; status akun diperiksa ulang tiap permintaan penting.
 *   - Pembatas percobaan login (5 salah / 15 menit per NIM) dan batas pendaftaran disimpan di CacheService.
 *   - BUNDLE_KEY (pembuka modul praktikum terenkripsi di index.html) hanya diberikan kepada akun ACTIVE yang sudah login.
 */

var SHEET_DEF = {
  MAHASISWA: ['ID', 'NIM', 'Nama Lengkap', 'Email', 'Password Hash', 'Status Akun', 'Tanggal Pendaftaran', 'Terakhir Login'],
  ADMINISTRATOR: ['ID', 'Nama Lengkap', 'Jabatan', 'Foto', 'Deskripsi Tugas', 'Parent ID', 'Urutan'],
  PROFIL: ['Nama Laboratorium', 'Deskripsi Laboratorium', 'Visi', 'Misi', 'Peran Akademik'],
  KONTAK: ['Alamat', 'Email', 'Telepon', 'Jam Layanan', 'Tautan Peta'],
  PRAKTIKUM: ['ID Modul', 'Program', 'Judul', 'Deskripsi', 'Status'],
  PROGRES: ['ID', 'NIM', 'ID Modul', 'Jenis', 'Skor', 'Total', 'Tanggal', 'Detail'],
  DAFTAR_NIM: ['NIM', 'Catatan']   // OPSIONAL: bila diisi, hanya NIM di daftar ini yang boleh mendaftar
};
var STATUS_AKUN = ['ACTIVE', 'INACTIVE', 'REJECTED'];
var NIM_RE = /^\d{2}191020\d{4}$/;
var EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
var NAMA_RE = /^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .,'’-]{2,99}$/;
var HEX64 = /^[0-9a-f]{64}$/, HEX32 = /^[0-9a-f]{32}$/;
var LIMIT = { LOGIN_NIM: 5, LOGIN_SEC: 900, REG_ALL: 200, REG_SEC: 3600, SESSION_MS: 8 * 3600 * 1000 };

/* ------------------------------------------------------------------ */
/* Titik masuk Web App                                                  */
/* ------------------------------------------------------------------ */
function doPost(e) {
  var out;
  try { out = route_(JSON.parse(e.postData.contents)); }
  catch (err) { console.error(err); out = { ok: false, error: 'SERVER_ERROR' }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
function doGet() { // tanpa data: hanya penanda layanan hidup
  return ContentService.createTextOutput(JSON.stringify({ ok: true, service: 'kstl' })).setMimeType(ContentService.MimeType.JSON);
}
function route_(req) {
  if (!req || typeof req.action !== 'string') return { ok: false, error: 'BAD_REQUEST' };
  if (!secret_('PEPPER') || !secret_('SESSION_SECRET')) return { ok: false, error: 'NOT_CONFIGURED' };
  switch (req.action) {
    case 'public': return publicGet_();
    case 'salt': return saltGet_(req);
    case 'register': return withLock_(function () { return register_(req); });
    case 'login': return login_(req);
    case 'bootstrap': return bootstrap_(req);
    case 'progress.save': return withLock_(function () { return progressSave_(req); });
    case 'logout': return logout_(req);
    default: return { ok: false, error: 'UNKNOWN_ACTION' };
  }
}

/* ------------------------------------------------------------------ */
/* Pembantu                                                             */
/* ------------------------------------------------------------------ */
function secret_(k) { return PropertiesService.getScriptProperties().getProperty(k) || ''; }
function hex_(bytes) { return bytes.map(function (b) { b = b < 0 ? b + 256 : b; return ('0' + b.toString(16)).slice(-2); }).join(''); }
function hmac_(msg, key) { return hex_(Utilities.computeHmacSha256Signature(msg, key)); }
function safeEq_(a, b) { a = String(a); b = String(b); if (a.length !== b.length) return false; var r = 0; for (var i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
function withLock_(fn) { var l = LockService.getScriptLock(); l.waitLock(10000); try { return fn(); } finally { l.releaseLock(); } }
function sheet_(name) {
  var s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!s) throw new Error('Sheet tidak ditemukan: ' + name + ' (jalankan setupSheets)');
  return s;
}
function rows_(name) {
  var s = sheet_(name), n = s.getLastRow(), h = SHEET_DEF[name];
  if (n < 2) return [];
  return s.getRange(2, 1, n - 1, h.length).getValues().map(function (r, i) {
    var o = { _row: i + 2 };
    h.forEach(function (k, j) { o[k] = r[j] === null || r[j] === undefined ? '' : r[j]; });
    return o;
  });
}
function str_(v, max) { return String(v === null || v === undefined ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, max || 500); }
function noFormula_(v) { return /^[=+\-@]/.test(v); }
function nowIso_() { return new Date().toISOString(); }
function ck_(p, v) { return p + ':' + str_(v, 64).replace(/[^A-Za-z0-9_-]/g, ''); }
function cnt_(k) { var v = CacheService.getScriptCache().get(k); return v ? Number(v) : 0; }
function bump_(k, sec) { CacheService.getScriptCache().put(k, String(cnt_(k) + 1), sec); }
function findUser_(nim) { return rows_('MAHASISWA').filter(function (x) { return String(x['NIM']) === nim; })[0] || null; }
// PENDING = data lama sebelum persetujuan dihapus -> dianggap ACTIVE
function normStatus_(s) { s = String(s || '').toUpperCase(); return s === 'ACTIVE' || s === 'PENDING' ? 'ACTIVE' : s === 'REJECTED' ? 'REJECTED' : 'INACTIVE'; }
function verifierOf_(nim, pw) { return 'v1|' + nim + '|' + pw; }

/* ------------------------------------------------------------------ */
/* Sesi: token bertanda tangan HMAC                                     */
/* ------------------------------------------------------------------ */
function makeToken_(user) {
  var now = Date.now(), p = { nim: user.nim, nama: user.nama, iat: now, exp: now + LIMIT.SESSION_MS, jti: Utilities.getUuid() };
  var body = Utilities.base64EncodeWebSafe(JSON.stringify(p));
  return body + '.' + hmac_(body, secret_('SESSION_SECRET'));
}
function readToken_(token) {
  token = String(token || ''); var i = token.lastIndexOf('.');
  if (i < 1) return null;
  var body = token.slice(0, i), sig = token.slice(i + 1);
  if (!safeEq_(sig, hmac_(body, secret_('SESSION_SECRET')))) return null;
  var p; try { p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(body)).getDataAsString()); } catch (e) { return null; }
  if (!p || !(p.exp > Date.now()) || !NIM_RE.test(String(p.nim))) return null;
  if (CacheService.getScriptCache().get('rv:' + String(p.jti).slice(0, 40))) return null;   // sudah logout
  return p;
}
// akun harus masih aktif (cache 60 dtk agar tidak membaca spreadsheet tiap kali)
function stillActive_(nim) {
  var c = CacheService.getScriptCache(), k = 'st:' + nim, v = c.get(k);
  if (v === null || v === undefined) { var u = findUser_(nim); v = u && normStatus_(u['Status Akun']) === 'ACTIVE' ? '1' : '0'; c.put(k, v, 60); }
  return v === '1';
}
function auth_(req) {
  var p = readToken_(req.token);
  if (!p) return { err: { ok: false, error: 'AUTH' } };
  if (!stillActive_(p.nim)) return { err: { ok: false, error: 'AUTH' } };
  return { p: p };
}

/* ------------------------------------------------------------------ */
/* Data publik                                                          */
/* ------------------------------------------------------------------ */
function publicGet_() {
  var p = rows_('PROFIL')[0] || {}, k = rows_('KONTAK')[0] || {};
  var adm = rows_('ADMINISTRATOR').filter(function (r) { return String(r['Jabatan']).trim() !== ''; }).map(function (r) {
    return { id: str_(r['ID'], 40), nama: str_(r['Nama Lengkap'], 100), jabatan: str_(r['Jabatan'], 100), foto: str_(r['Foto'], 500), tugas: str_(r['Deskripsi Tugas'], 400), parent: str_(r['Parent ID'], 40), urutan: Number(r['Urutan']) || 0 };
  }).sort(function (a, b) { return a.urutan - b.urutan; });
  return {
    ok: true,
    profil: { nama: str_(p['Nama Laboratorium'], 200), deskripsi: str_(p['Deskripsi Laboratorium'], 4000), visi: str_(p['Visi'], 1000), misi: str_(p['Misi'], 3000), peran: str_(p['Peran Akademik'], 3000) },
    kontak: { alamat: str_(k['Alamat'], 300), email: str_(k['Email'], 120), telepon: str_(k['Telepon'], 40), jam: str_(k['Jam Layanan'], 120), peta: str_(k['Tautan Peta'], 500) },
    administrator: adm
  };
}

/* ------------------------------------------------------------------ */
/* Pendaftaran dan masuk                                                */
/* ------------------------------------------------------------------ */
// Salt untuk NIM terdaftar; NIM tak dikenal mendapat salt palsu yang konsisten (mencegah penelusuran NIM terdaftar)
function saltGet_(req) {
  var nim = str_(req.nim, 20);
  if (!NIM_RE.test(nim)) return { ok: false, error: 'INVALID_NIM' };
  var u = findUser_(nim), parts = u ? String(u['Password Hash']).split('$') : [];
  var salt = parts.length === 3 && HEX32.test(parts[1]) ? parts[1] : hmac_('salt|' + nim, secret_('PEPPER')).slice(0, 32);
  return { ok: true, salt: salt };
}
function register_(req) {
  var nim = str_(req.nim, 20), nama = str_(req.nama, 100).trim().replace(/\s+/g, ' '), email = str_(req.email, 120).trim(), salt = str_(req.salt, 40), pw = str_(req.pw, 80);
  if (!NIM_RE.test(nim)) return { ok: false, error: 'INVALID_NIM' };
  if (!NAMA_RE.test(nama) || noFormula_(nama)) return { ok: false, error: 'INVALID_NAME' };
  if (!EMAIL_RE.test(email) || noFormula_(email)) return { ok: false, error: 'INVALID_EMAIL' };
  if (!HEX32.test(salt) || !HEX64.test(pw)) return { ok: false, error: 'INVALID_CREDENTIAL' };
  if (cnt_('reg:all') >= LIMIT.REG_ALL) return { ok: false, error: 'RATE_LIMIT' };
  var allow = rows_('DAFTAR_NIM').map(function (r) { return String(r['NIM']); }).filter(function (x) { return x; });
  if (allow.length && allow.indexOf(nim) < 0) return { ok: false, error: 'NOT_ELIGIBLE' };
  if (findUser_(nim)) return { ok: false, error: 'DUPLICATE' };
  var stored = 'v1$' + salt + '$' + hmac_(verifierOf_(nim, pw), secret_('PEPPER'));
  sheet_('MAHASISWA').appendRow([Utilities.getUuid(), nim, nama, email, stored, 'ACTIVE', nowIso_(), nowIso_()]);
  bump_('reg:all', LIMIT.REG_SEC);
  CacheService.getScriptCache().remove('st:' + nim);
  return { ok: true, token: makeToken_({ nim: nim, nama: nama }), user: { nim: nim, nama: nama } };
}
function login_(req) {
  var nim = str_(req.nim, 20), pw = str_(req.pw, 80);
  if (!NIM_RE.test(nim) || !HEX64.test(pw)) return { ok: false, error: 'BAD_CREDENTIALS' };
  var nk = ck_('lnim', nim);
  if (cnt_(nk) >= LIMIT.LOGIN_NIM) return { ok: false, error: 'LOCKED' };
  var u = findUser_(nim), parts = u ? String(u['Password Hash']).split('$') : [];
  var calc = hmac_(verifierOf_(nim, pw), secret_('PEPPER'));                      // selalu dihitung (waktu seragam)
  var good = parts.length === 3 && parts[0] === 'v1' && safeEq_(parts[2], calc);
  if (!good) {
    withLock_(function () { bump_(nk, LIMIT.LOGIN_SEC); });
    return { ok: false, error: 'BAD_CREDENTIALS', left: Math.max(0, LIMIT.LOGIN_NIM - cnt_(nk)) };
  }
  var st = normStatus_(u['Status Akun']);
  if (st !== 'ACTIVE') return { ok: false, error: 'STATUS', code: st };
  withLock_(function () { CacheService.getScriptCache().remove(nk); sheet_('MAHASISWA').getRange(u._row, 8).setValue(nowIso_()); });
  CacheService.getScriptCache().put('st:' + nim, '1', 60);
  var nama = str_(u['Nama Lengkap'], 100);
  return { ok: true, token: makeToken_({ nim: nim, nama: nama }), user: { nim: nim, nama: nama } };
}
function logout_(req) {
  var p = readToken_(req.token);
  if (p) CacheService.getScriptCache().put('rv:' + String(p.jti).slice(0, 40), '1', 21600);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Modul praktikum (hanya akun aktif yang login)                        */
/* ------------------------------------------------------------------ */
function bootstrap_(req) {
  var a = auth_(req); if (a.err) return a.err;
  var key = secret_('BUNDLE_KEY');
  if (!key) return { ok: false, error: 'NOT_CONFIGURED' };
  var kuis = {}, latihan = {}, nim = a.p.nim;
  rows_('PROGRES').forEach(function (r) {
    if (String(r['NIM']) !== nim) return;
    var m = Number(r['ID Modul']), sk = Number(r['Skor']), t = Number(r['Total']);
    if (r['Jenis'] === 'kuis') { if (!kuis[m] || sk / t >= kuis[m].s / kuis[m].t) kuis[m] = { s: sk, t: t, d: Date.parse(r['Tanggal']) || 0 }; }
    else if (r['Jenis'] === 'latihan') latihan[m] = { s: sk, t: t, detail: str_(r['Detail'], 500) };
  });
  var modul = rows_('PRAKTIKUM').filter(function (r) { return String(r['ID Modul']).trim() !== ''; }).map(function (r) {
    return { id: str_(r['ID Modul'], 10), judul: str_(r['Judul'], 200), deskripsi: str_(r['Deskripsi'], 600), status: str_(r['Status'], 20).toUpperCase() };
  });
  return { ok: true, user: { nim: nim, nama: a.p.nama }, key: key, progress: { kuis: kuis, latihan: latihan }, modul: modul };
}
function progressSave_(req) {
  var a = auth_(req); if (a.err) return a.err;
  var modul = Number(req.modul), jenis = str_(req.jenis, 10), skor = Number(req.skor), total = Number(req.total), detail = str_(req.detail, 500);
  var ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 21, 22, 23, 24, 25, 26];
  if (ids.indexOf(modul) < 0) return { ok: false, error: 'INVALID_MODUL' };
  if (jenis !== 'kuis' && jenis !== 'latihan') return { ok: false, error: 'INVALID_JENIS' };
  if (!(skor >= 0 && total >= 1 && skor <= total && total <= 1000 && Math.floor(skor) === skor && Math.floor(total) === total)) return { ok: false, error: 'INVALID_SCORE' };
  if (detail && !/^\{[0-9":,{} a-z]*\}$/.test(detail)) detail = '';
  var pk = ck_('prog', a.p.nim);
  if (cnt_(pk) >= 120) return { ok: false, error: 'RATE_LIMIT' };
  bump_(pk, 60);
  sheet_('PROGRES').appendRow([Utilities.getUuid(), a.p.nim, modul, jenis, skor, total, nowIso_(), detail]);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Penyiapan awal (jalankan SEKALI dari editor Apps Script)             */
/* ------------------------------------------------------------------ */
var PROFIL_AWAL = [
  'Laboratorium Konversi dan Sistem Tenaga Listrik (KSTL)',
  'Laboratorium Konversi dan Sistem Tenaga Listrik (KSTL) adalah laboratorium akademik di lingkungan Program Studi Teknik Elektro, Fakultas Teknik, Universitas Jember. Laboratorium ini berfungsi sebagai tempat mahasiswa mempelajari konversi energi listrik dan sistem tenaga listrik melalui praktikum, simulasi, dan analisis data.\nMelalui kegiatan di laboratorium, mahasiswa menghubungkan teori yang diperoleh di kelas dengan pengamatan langsung, melatih ketelitian dalam pengukuran, serta membangun kemampuan menganalisis dan menyajikan hasil percobaan secara sistematis.\nSelain menunjang pembelajaran dan praktikum, laboratorium menjadi sarana pengembangan kompetensi, penelitian, serta pemahaman mahasiswa mengenai konversi energi dan sistem tenaga listrik.',
  'Menjadi laboratorium yang unggul dalam mendukung pendidikan, penelitian, serta pengembangan ilmu pengetahuan dan teknologi di bidang konversi energi dan sistem tenaga listrik.',
  'Menyelenggarakan praktikum yang berkualitas, terstruktur, dan sesuai perkembangan kurikulum Program Studi Teknik Elektro.\nMengembangkan kompetensi teknis dan analitis mahasiswa melalui eksperimen, simulasi, dan pelaporan.\nMendukung kegiatan penelitian dan inovasi di bidang konversi energi dan sistem tenaga listrik.\nMengembangkan pemanfaatan teknologi, perangkat lunak, dan peralatan laboratorium untuk pembelajaran dan penelitian.\nMenumbuhkan budaya keselamatan kerja, disiplin, dan profesionalisme dalam setiap kegiatan laboratorium.',
  'Laboratorium KSTL berperan sebagai bagian dari proses pembelajaran Program Studi Teknik Elektro. Perannya meliputi:\n- Mendukung kegiatan pembelajaran mahasiswa Teknik Elektro.\n- Menjadi tempat pelaksanaan praktikum.\n- Membantu mahasiswa memahami teori melalui eksperimen dan simulasi.\n- Mendukung kegiatan penelitian dan pengembangan.\n- Meningkatkan kemampuan teknis dan analitis mahasiswa.'
];
var MODUL_AWAL = [
  [1, 'Analisis Sistem Tenaga', 'Bilangan Kompleks Menggunakan MATLAB'], [2, 'Analisis Sistem Tenaga', 'Metode Eliminasi Gauss'],
  [3, 'Analisis Sistem Tenaga', 'Gauss-Seidel Menggunakan MATLAB'], [4, 'Analisis Sistem Tenaga', 'Studi Aliran Daya Metode Gauss-Seidel'],
  [5, 'Analisis Sistem Tenaga', 'Studi Aliran Daya dengan Power World Simulator'], [6, 'Analisis Sistem Tenaga', 'Sistem dengan Transformator'],
  [7, 'Analisis Sistem Tenaga', 'Perbandingan Software Analisa Aliran Daya'], [8, 'Analisis Sistem Tenaga', 'Gangguan 1 Fasa ke Tanah'],
  [9, 'Analisis Sistem Tenaga', 'Analisa Hubung Singkat Tiga Fasa Simetris'], [10, 'Analisis Sistem Tenaga', 'Economic Dispatch dengan Power World Simulator'],
  [11, 'Dasar Sistem Tenaga Listrik', 'Medan Magnet'], [12, 'Dasar Sistem Tenaga Listrik', 'Elektromagnetik'],
  [13, 'Dasar Sistem Tenaga Listrik', 'Transformator 1 Fasa (Open Circuit)'], [14, 'Dasar Sistem Tenaga Listrik', 'Transformator 1 Fasa (Load Test)'],
  [15, 'Dasar Sistem Tenaga Listrik', 'Generator Induksi'], [21, 'Elektronika Daya', 'Penyearah Terkendali 1 Fasa'],
  [22, 'Elektronika Daya', 'Penyearah Terkendali 3 Fasa'], [23, 'Elektronika Daya', 'Buck Converter'], [24, 'Elektronika Daya', 'Boost Converter'],
  [25, 'Elektronika Daya', 'Buck-Boost Converter'], [26, 'Elektronika Daya', 'Inverter 1 Fasa']
];

function setupSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), props = PropertiesService.getScriptProperties();
  Object.keys(SHEET_DEF).forEach(function (name) {
    var s = ss.getSheetByName(name) || ss.insertSheet(name), h = SHEET_DEF[name];
    s.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold').setBackground('#0b1a3a').setFontColor('#ffffff');
    s.setFrozenRows(1);
    for (var c = 1; c <= h.length; c++) s.setColumnWidth(c, 170);
  });
  sheet_('MAHASISWA').getRange(2, 2, 2000, 1).setNumberFormat('@');
  sheet_('PROGRES').getRange(2, 2, 20000, 1).setNumberFormat('@');
  sheet_('DAFTAR_NIM').getRange(2, 1, 5000, 1).setNumberFormat('@');
  sheet_('MAHASISWA').getRange(2, 6, 2000, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUS_AKUN, true).setAllowInvalid(true).build());
  sheet_('PRAKTIKUM').getRange(2, 5, 200, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['AKTIF', 'SEMBUNYI'], true).setAllowInvalid(false).build());
  if (sheet_('PROFIL').getLastRow() < 2) sheet_('PROFIL').appendRow(PROFIL_AWAL);
  if (sheet_('KONTAK').getLastRow() < 2) sheet_('KONTAK').appendRow(['', '', '', '', '']);
  if (sheet_('ADMINISTRATOR').getLastRow() < 2) {
    sheet_('ADMINISTRATOR').appendRow(['a1', '', 'Kepala Laboratorium', '', 'Penanggung jawab laboratorium, kurikulum, dan mutu praktikum.', '', 1]);
    sheet_('ADMINISTRATOR').appendRow(['a2', '', 'Teknisi', '', 'Merawat peralatan, perangkat lunak, dan ruang laboratorium.', 'a1', 2]);
    sheet_('ADMINISTRATOR').appendRow(['a3', '', 'Asisten Laboratorium (Aslab)', '', 'Membimbing praktikum, asistensi, dan penilaian laporan.', 'a1', 3]);
  }
  if (sheet_('PRAKTIKUM').getLastRow() < 2) MODUL_AWAL.forEach(function (m) { sheet_('PRAKTIKUM').appendRow([m[0], m[1], m[2], '', 'AKTIF']); });
  // rahasia dibuat otomatis dan HANYA disimpan di Script Properties (tidak terlihat di spreadsheet maupun GitHub)
  if (!props.getProperty('PEPPER')) props.setProperty('PEPPER', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  if (!props.getProperty('SESSION_SECRET')) props.setProperty('SESSION_SECRET', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  cekKonfigurasi();
}
/** Memeriksa kelengkapan pengaturan. Hasil tampil di Execution log. */
function cekKonfigurasi() {
  var p = PropertiesService.getScriptProperties();
  ['PEPPER', 'SESSION_SECRET', 'BUNDLE_KEY'].forEach(function (k) { console.log(k + ': ' + (p.getProperty(k) ? 'TERISI' : 'KOSONG')); });
  if (!p.getProperty('BUNDLE_KEY')) console.log('>> Isi BUNDLE_KEY: Project Settings (ikon roda gigi) > Script Properties > Add script property. Nilainya diberikan bersama paket website.');
}
/* Menu bantu untuk mengelola status akun langsung dari spreadsheet */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('KSTL')
    .addItem('Aktifkan akun terpilih', 'aktifkanTerpilih')
    .addItem('Nonaktifkan akun terpilih', 'nonaktifkanTerpilih')
    .addItem('Tolak akun terpilih', 'tolakTerpilih')
    .addToUi();
}
function setStatusTerpilih_(status) {
  var s = SpreadsheetApp.getActiveSheet();
  if (s.getName() !== 'MAHASISWA') { SpreadsheetApp.getUi().alert('Buka sheet MAHASISWA dan pilih baris akun.'); return; }
  var rng = s.getActiveRange();
  for (var r = rng.getRow(); r < rng.getRow() + rng.getNumRows(); r++) if (r >= 2) s.getRange(r, 6).setValue(status);
}
function aktifkanTerpilih() { setStatusTerpilih_('ACTIVE'); }
function nonaktifkanTerpilih() { setStatusTerpilih_('INACTIVE'); }
function tolakTerpilih() { setStatusTerpilih_('REJECTED'); }
