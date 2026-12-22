# 9git

Seperti GitHub Desktop, tapi bisa banyak akun. Setiap akun login sekali, dan setiap repo punya akunnya sendiri.

## Buka

Klik dua kali `9git.cmd`, atau jalankan `9git` di terminal. Untuk ikon di Desktop: **Akun dan pengaturan** > **Buat ikon**.

## Pakai

1. **Akun dan pengaturan** > **Tambah akun** untuk setiap akun GitHub.
2. Klik **+** di kiri atas: **Clone dari GitHub** untuk mengambil repo dari akun mana pun, atau **Tambah folder** untuk proyek yang sudah ada di laptop.
3. Pilih repo, centang file, isi pesan, klik **Commit** (atau Ctrl+Enter).
4. Klik tombol di kanan atas. Warnanya mengikuti akun repo itu. Tulisannya berubah sesuai keadaan: Publikasikan, Push, Pull, atau Cek pembaruan.

Tanda di daftar repo: titik kuning berarti ada perubahan belum di-commit, panah atas belum di-push, panah bawah belum di-pull (menurut pengecekan terakhir).

**Buang perubahan:** klik kanan file, atau centang beberapa file lalu klik ikon panah balik di atas daftar. Isi sebelumnya masuk Recycle Bin.

**Batalkan commit terakhir:** tombol **Batalkan** muncul di bawah daftar file selama commit itu belum di-push. Perubahannya tetap ada.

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
- Belum ada: pull request, stash, dan commit sebagian baris.
- Daftar clone menampilkan 100 repo terbaru per akun; sisanya bisa lewat URL.
- Publikasikan membuat repo di akun pribadi, belum di organisasi.

Perintah terminal: `9git help`. Uji: `npm test`.
