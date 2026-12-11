# Website Laboratorium KSTL — Universitas Jember

Satu berkas **`index.html`** yang langsung bisa di-upload ke GitHub (GitHub Pages/Vercel/Netlify), dengan **Google Spreadsheet**
sebagai database dan **Google Apps Script** sebagai backend.

```
Browser (index.html di GitHub) ──▶ Google Apps Script (Web App) ──▶ Google Spreadsheet
```

| Berkas | Fungsi |
|---|---|
| `index.html` | Seluruh website. Berisi modul praktikum **terenkripsi** (tidak terbaca walau repo publik) |
| `apps-script/Code.gs` | Backend: pendaftaran, login, sesi, progres, pengiriman kunci modul |
| `spreadsheet/KSTL-Database-Template.xlsx` | Templat Spreadsheet (opsional; bisa juga dibuat oleh `setupSheets`) |
| `tools/`, `tests/` | Alat enkripsi, server tiruan lokal, dan tes otomatis (opsional) |

## Pasang dalam 3 langkah

### 1. Google Spreadsheet + Apps Script
1. Buat **Google Spreadsheet** baru (opsional: unggah `KSTL-Database-Template.xlsx` ke Drive → *Buka dengan Google Spreadsheet*).
2. **Ekstensi → Apps Script**. Hapus isi `Code.gs`, tempel seluruh isi `apps-script/Code.gs`, simpan.
3. Pilih fungsi **`setupSheets`** → **Jalankan** → izinkan akses. Ini membuat 7 sheet beserta data awal, dan membuat rahasia
   `PEPPER` dan `SESSION_SECRET` otomatis di *Script Properties* (tidak terlihat di spreadsheet/GitHub).
4. **Project Settings (ikon ⚙️) → Script Properties → Add script property**: nama `BUNDLE_KEY`, nilai = kunci dari file
   `KUNCI-RAHASIA.txt` (diberikan terpisah, **jangan di-upload ke GitHub**). Jalankan **`cekKonfigurasi`** → ketiganya harus *TERISI*.
5. **Deploy → Deployment baru → Aplikasi web**: *Jalankan sebagai* **Saya**, *Yang memiliki akses* **Siapa saja** → Deploy →
   salin **URL Web App** (berakhiran `/exec`).
   Setiap mengubah `Code.gs`: **Deploy → Kelola deployment → ✏️ → Versi baru** (URL tetap).

### 2. Upload ke GitHub dan tempel URL
1. Buat repo GitHub, upload **isi folder ini** (`index.html`, `README.md`, `apps-script/`, `spreadsheet/`, `tools/`, `tests/`, dll.). Jangan upload `KUNCI-RAHASIA.txt`.
2. Buka `index.html` di GitHub → ikon ✏️ (Edit) → tekan **Ctrl+F**, cari `apiUrl` → ubah `apiUrl: ''` menjadi
   `apiUrl: 'https://script.google.com/macros/s/XXXX/exec'` (URL dari langkah 1.5) → **Commit changes**.
   *(Anda boleh menunggu sampai URL siap; sebelum diisi, halaman publik tetap jalan dan Masuk/Daftar menampilkan "belum terhubung".)*
3. **Settings → Pages → Branch: `main` / root → Save**. Situs aktif di `https://<akun>.github.io/<repo>/`.
   (Alternatif: Vercel/Netlify → *Import* repo, tanpa build, direktori root.)

### 3. Uji penerimaan (wajib sekali)
Buka situs → **Daftar** dengan NIM mahasiswa → pastikan langsung masuk dan baris baru muncul di sheet `MAHASISWA` (status `ACTIVE`) →
kerjakan satu kuis → cek baris di `PROGRES` → **Keluar** → **Masuk** lagi. Semua mahasiswa yang sudah ada di sheet `MAHASISWA` otomatis dapat masuk begitu URL terisi.

## Mengelola data (semua di Google Spreadsheet, tanpa halaman admin)
| Sheet | Isi | Dikelola |
|---|---|---|
| MAHASISWA | ID, NIM, Nama Lengkap, Email, Password Hash, **Status Akun**, Tanggal Pendaftaran, Terakhir Login | Sistem; Anda hanya mengubah *Status Akun* |
| ADMINISTRATOR | ID, Nama Lengkap, Jabatan, Foto, Deskripsi Tugas, Parent ID, Urutan | **Anda** (Struktur Laboratorium) |
| PROFIL | Nama Laboratorium, Deskripsi, Visi, Misi, Peran Akademik | **Anda** (baris 2) |
| KONTAK | Alamat, Email, Telepon, Jam Layanan, Tautan Peta | **Anda** (baris 2) |
| PRAKTIKUM | ID Modul, Program, Judul, Deskripsi, Status (AKTIF/SEMBUNYI) | **Anda** (opsional) |
| PROGRES | ID, NIM, ID Modul, Jenis, Skor, Total, Tanggal, Detail | Sistem |
| DAFTAR_NIM | NIM, Catatan | **Anda**, **opsional** — bila diisi, hanya NIM di daftar ini yang boleh mendaftar |

- **Struktur Laboratorium**: isi sheet ADMINISTRATOR. `Jabatan` = *Kepala Laboratorium* / *Teknisi* / *Asisten Laboratorium (Aslab)*;
  `Parent ID` = ID atasan (kosong = teratas); `Foto` = tautan `https://…` atau tautan berbagi Google Drive. Perubahan tampil ≤ 5 menit.
- **Pendaftaran tanpa persetujuan**: akun langsung `ACTIVE`. Untuk memblokir, ubah *Status Akun* ke `INACTIVE` atau `REJECTED`
  (berlaku ≤ 1 menit). Menu **KSTL** di Spreadsheet menyediakan tombol cepat. Baris lama berstatus `PENDING` dianggap aktif.
- **Lupa kata sandi**: belum ada reset otomatis — hapus baris mahasiswa tersebut agar bisa mendaftar ulang.

## Keamanan — apa yang publik dan apa yang rahasia
`index.html` dan URL Apps Script **bersifat publik** (itu sifat situs statis). Karena itu tidak ada kunci rahasia di GitHub; seluruh pengamanan ada di Apps Script:

- **Kata sandi tidak pernah dikirim maupun disimpan.** Browser menurunkan kunci dengan PBKDF2-SHA256 (150.000 putaran, salt acak per pengguna);
  Apps Script menyimpan `HMAC-SHA256(PEPPER, turunan)`. `PEPPER` hanya di Script Properties, jadi spreadsheet yang bocor tidak bisa dipakai menebak sandi.
- **Sesi**: token bertanda tangan HMAC (8 jam), disimpan di `sessionStorage` (hilang saat tab ditutup); status akun diperiksa ulang; logout mencabut token.
- **Pembatas**: 5 sandi salah per NIM / 15 menit (sisa percobaan ditampilkan); batas pendaftaran global per jam. Apps Script tidak melihat IP pengunjung, sehingga pembatasan per-IP tidak tersedia.
- **Modul praktikum** ada di `index.html` dalam bentuk terenkripsi (AES-256-GCM). **Kunci pembukanya (`BUNDLE_KEY`) hanya diberikan Apps Script kepada akun aktif yang sudah login.**
  Repo publik pun hanya memuat teks acak. Sebagai konsekuensi: mahasiswa yang sudah login *dapat* menyalin materi yang ia lihat — itu tidak mungkin dicegah pada situs mana pun.
- **Header**: GitHub Pages tidak mengizinkan header kustom, sehingga CSP dipasang lewat `<meta>` (membatasi koneksi hanya ke Google Apps Script).
- Pola NIM hanya diperiksa di server; antarmuka tidak menampilkan contoh/pola NIM, dan tidak ada statistik jumlah praktikum/modul di halaman publik.

### Memutar kunci
- **BUNDLE_KEY** (mis. bila kunci bocor): `node tools/kstl.js unpack <KUNCI_LAMA>` → `node tools/kstl.js newkey` → `node tools/kstl.js pack <KUNCI_BARU>` → commit `index.html` → ubah Script Property `BUNDLE_KEY`. (Folder `private-src/` hasil unpack **jangan di-upload**.)
- **SESSION_SECRET**: ubah nilainya di Script Properties → semua pengguna harus login ulang.
- **PEPPER**: jangan diubah — semua kata sandi mahasiswa akan tidak berlaku.

## Uji lokal (opsional, tanpa akun Google)
Node 18+, tanpa `npm install`:
```bash
BUNDLE_KEY=<kunci> npm run dev     # http://127.0.0.1:8787  (menjalankan kode asli Code.gs di server tiruan)
REAL_BUNDLE_KEY=<kunci> npm test   # 24 tes otomatis
```

## Batasan yang jujur
- `Code.gs` diuji lewat Spreadsheet tiruan yang menjalankan **kode yang sama**, dan alur browser diuji terhadap server tiruan dengan pola permintaan yang sama dengan Apps Script
  (`POST` bertipe `text/plain`, tanpa preflight CORS). **Belum diuji di akun Google sungguhan** — jalankan uji penerimaan di atas.
- Apps Script punya latensi ±1–3 detik per panggilan (lebih lama saat "cold start") dan kuota harian; data publik di-cache 5 menit di browser.
- Pendaftaran terbuka untuk NIM berformat benar (sesuai permintaan: tanpa persetujuan). Isi `DAFTAR_NIM` bila ingin membatasi hanya NIM terdaftar.
- Penguncian per-NIM dapat dipakai pihak lain untuk mengunci akun seseorang selama 15 menit (kompromi umum pembatas percobaan).
- Visi, misi, dan deskripsi bawaan adalah **usulan** yang perlu ditinjau pihak laboratorium; nama, foto, alamat, email, telepon dikosongkan.
