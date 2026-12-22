# 9git

Seperti GitHub Desktop, tapi bisa banyak akun. Setiap akun login sekali, dan setiap repo punya akunnya sendiri.

*A lightweight GitHub Desktop alternative for Windows with multiple accounts: each repo pushes as the right account. The interface is in Indonesian.*

[![Tes](https://github.com/hisyamwaaya/9git/actions/workflows/test.yml/badge.svg)](https://github.com/hisyamwaaya/9git/actions/workflows/test.yml)

## Pasang

Butuh Windows, [Git for Windows](https://git-scm.com/download/win), dan [Node.js](https://nodejs.org) 20 atau lebih baru.

```powershell
git clone https://github.com/hisyamwaaya/9git.git
cd 9git
.\9git.cmd
```

Supaya perintah `9git` bisa dipanggil dari folder mana pun, jalankan `npm install -g .` di folder itu.

## Buka

Klik dua kali `9git.cmd`, atau jalankan `9git` di terminal. Untuk ikon di Desktop: **Akun dan pengaturan** > **Buat ikon**.

## Pakai

1. **Akun dan pengaturan** > **Tambah akun** untuk setiap akun GitHub.
2. Klik **+** di kiri atas: **Clone dari GitHub** untuk mengambil repo dari akun mana pun, atau **Tambah folder** untuk proyek yang sudah ada di laptop.
3. Pilih repo, centang file, isi pesan, klik **Commit** (atau Ctrl+Enter).
4. Klik tombol di kanan atas. Warnanya mengikuti akun repo itu. Tulisannya berubah sesuai keadaan: Publikasikan, Push, Pull, atau Cek pembaruan.

**Folder tanpa Git:** 9git memberi peringatan dan pilihan: mulai repo baru, sambungkan ke repo yang sudah ada di GitHub (file di laptop tidak diubah), atau tambahkan repo yang ada di dalam folder itu. Folder umum seperti Downloads tidak bisa dijadikan repo.

Tanda di daftar repo: titik kuning berarti ada perubahan belum di-commit, panah atas belum di-push, panah bawah belum di-pull (menurut pengecekan terakhir).

**Buang perubahan:** klik kanan file, atau centang beberapa file lalu klik ikon panah balik di atas daftar. Isi sebelumnya masuk Recycle Bin.

**Batalkan commit terakhir:** tombol **Batalkan** muncul di bawah daftar file selama commit itu belum di-push. Perubahannya tetap ada.

**Simpan perubahan dulu (stash):** ada di menu **⋯**. Saat pindah branch dengan perubahan yang belum di-commit, 9git juga bertanya: simpan di branch lama, atau bawa ke branch tujuan.

**Kelola branch:** pilihan terakhir di menu **Branch**. Di sana Anda bisa menggabungkan, mengganti nama, dan menghapus branch. Sebelum menggabungkan, 9git memberi tahu kalau akan ada konflik. Sebelum menghapus, 9git memberi tahu kalau ada commit yang akan hilang.

**Pull request:** ada di tab **Pull request**, memakai akun repo itu. Di sana Anda bisa melihat isi dan hasil pemeriksaannya, membuat yang baru (branch otomatis di-push), menggabungkan, dan mencobanya dulu di laptop. Untuk fork, pull request dikirim ke repo asalnya. Pull request dari luar repo dibuka di branch `pr-<nomor>`, yang tidak bisa di-push. Komentar, review, dan menutup pull request dilakukan di GitHub.

**Deploy:** menu **Deploy** menunjukkan repo ini di-deploy di mana (Vercel, Netlify, Cloudflare, GitHub Pages, Render, dan lainnya), statusnya, dan link situsnya. Datanya dari laporan layanan itu ke GitHub untuk branch utama. Workflow GitHub Actions yang namanya mengandung deploy, hosting, atau publish juga dihitung. Kalau tidak terdeteksi, isi alamat situsnya di menu yang sama.

**Actions:** kalau repo memakai GitHub Actions, menu **Actions** menampilkan hasil terbaru tiap workflow di branch yang sedang dibuka, termasuk job dan langkah yang gagal. Tanda silang merah di daftar repo berarti ada yang gagal.

Repo milik akun sendiri otomatis memakai akun itu. Untuk repo lain, pilih di menu **Akun** bagian atas; pilihannya diingat.

**Pakai juga di terminal dan VS Code** membuat `git push` di luar 9git mengikuti aturan yang sama.

## Urutan pemilihan akun

1. Username di dalam URL remote (`https://akun@github.com/...`)
2. Rute `owner/repo`
3. Rute `owner`
4. Akun default

## Cara kerja

Aturan ada di `~/.9git`. Opsi terminal dan VS Code hanya menambah satu baris `include.path` di config Git global. Token disimpan Git Credential Manager di Windows Credential Manager, tidak pernah di file 9git. Aplikasi hanya bisa diakses dari laptop ini dan berhenti sendiri setelah jendelanya ditutup.

## Batasan

- Hanya `github.com` lewat HTTPS. Remote SSH bisa diubah dengan satu klik.
- Belum ada: revert dan commit sebagian baris.
- Daftar clone menampilkan 100 repo terbaru per akun; sisanya bisa lewat URL. Daftar pull request juga dibatasi 100.
- Publikasikan membuat repo di akun pribadi, belum di organisasi.

Perintah terminal: `9git help`. Uji: `npm test`.

## Kontribusi

Kontribusi terbuka untuk siapa saja. Bagian **Belum ada** di atas bisa jadi titik awal. Baca [CONTRIBUTING.md](CONTRIBUTING.md) untuk memulai, dan [SECURITY.md](SECURITY.md) untuk melaporkan celah keamanan.

9git adalah proyek independen dan tidak berafiliasi dengan GitHub.

Lisensi: [MIT](LICENSE)
