# Berkontribusi ke 9git

Terima kasih sudah mau membantu. Laporan bug, ide, perbaikan dokumentasi, dan kode semuanya diterima. Boleh dalam bahasa Indonesia atau Inggris (*issues and pull requests in English are welcome*).

## Alur

1. Untuk perubahan besar, buka issue dulu supaya arahnya disepakati. Perbaikan kecil boleh langsung pull request.
2. Fork repo ini, lalu buat branch baru.
3. Kerjakan perubahannya dan jalankan `npm test`.
4. Buka pull request ke `main`. Tes berjalan otomatis di Windows.

## Menjalankan dari kode

Butuh Windows, [Git for Windows](https://git-scm.com/download/win) (dengan Git Credential Manager), dan Node.js 20 atau lebih baru. Tidak ada dependensi, jadi tidak perlu `npm install`.

```powershell
node bin/9git.js
```

Supaya tidak mengganggu 9git dan config Git yang Anda pakai sehari-hari, arahkan ke folder sementara:

```powershell
$env:NINEGIT_HOME = "$env:TEMP\9git-dev"
$env:NINEGIT_PORT = "9010"
$env:GIT_CONFIG_GLOBAL = "$env:TEMP\9git-dev.gitconfig"
node bin/9git.js
```

Akun yang sudah login di Git Credential Manager tetap terlihat, karena GCM dipakai bersama. **Menghapus akun dari sana benar-benar me-logout akun itu.**

`npm test` memakai Git dan GCM asli, tetapi dengan config, penyimpanan token, dan repo sementara. Akun Anda tidak disentuh.

## Isi kode

| File | Isi |
| --- | --- |
| `bin/9git.js` | Perintah terminal dan peluncur |
| `src/server.js` | Server lokal dan daftar aksi |
| `src/core.js` | Akun, aturan, dan config Git yang dihasilkan |
| `src/repos.js` | Operasi repo: status, commit, push, clone |
| `src/deploy.js` | Deteksi deploy dan GitHub Actions |
| `src/pulls.js` | Pull request lewat API GitHub |
| `src/desktop.js` | Bagian Windows: jendela, pemilih folder, Recycle Bin, ikon |
| `src/dashboard.html` | Seluruh tampilan |

## Aturan yang dijaga

- **Token tidak pernah disimpan, dicatat, atau dikirim ke tampilan.** Penyimpanannya selalu lewat Git Credential Manager.
- **Server hanya menerima permintaan dari laptop sendiri.** Jangan melonggarkan pemeriksaan `Host`, `Origin`, dan `X-9git`.
- **Pekerjaan pengguna tidak boleh hilang.** Tidak ada force push, dan file yang dibuang masuk Recycle Bin.
- **Tanpa dependensi npm**, kecuali sudah dibahas di issue.
- Input dari tampilan divalidasi, dan perintah dijalankan tanpa shell.
- Kalau mengubah aksi di server, naikkan `VERSION` di `src/server.js` dan `src/dashboard.html`.
- Perubahan perilaku disertai tes.

Jangan menyertakan token, email pribadi, atau nama repo private di issue, screenshot, maupun kode. Untuk celah keamanan, ikuti [SECURITY.md](SECURITY.md).

Dengan mengirim kontribusi, Anda setuju kontribusi itu dilisensikan di bawah [MIT](LICENSE).
