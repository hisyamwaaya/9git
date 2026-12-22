#!/usr/bin/env node
import * as core from '../src/core.js';
import { createServer, VERSION } from '../src/server.js';
import { openWindow, createShortcut } from '../src/desktop.js';

const HELP = `9git - router multi-akun GitHub

  9git               buka aplikasi
  9git shortcut      buat ikon 9git di Desktop
  9git on | off      aktifkan / matikan routing di Git
  9git list          daftar akun dan aturan
  9git which [url]   akun yang dipakai repo ini (atau URL tertentu)`;

function dashboard() {
  const port = Number(process.env.NINEGIT_PORT) || 9009;
  const url = `http://127.0.0.1:${port}`;
  const server = createServer({ onIdle: () => process.exit(0) });
  server.on('error', async (e) => {
    if (e.code !== 'EADDRINUSE') throw e;
    const running = await fetch(url + '/ping').then((r) => r.json()).catch(() => null);
    if (running?.app === '9git' && running.version !== VERSION) {
      const res = await fetch(url + '/api/quit', { method: 'POST', headers: { 'X-9git': '1' }, body: '{}' }).catch(() => null);
      if (res?.ok) return setTimeout(() => server.listen(port, '127.0.0.1'), 800);
      console.error('9git versi lama masih berjalan. Tutup jendelanya, tunggu 15 detik, lalu buka lagi.');
      process.exitCode = 1;
      return;
    }
    if (running?.app === '9git') {
      console.log(`9git sudah berjalan di ${url}`);
      return openWindow(url);
    }
    console.error(`Port ${port} dipakai aplikasi lain. Atur NINEGIT_PORT ke port lain.`);
    process.exitCode = 1;
  });
  server.on('listening', () => {
    console.log(`9git berjalan di ${url}\nAkan berhenti sendiri setelah jendelanya ditutup.`);
    openWindow(url);
  });
  server.listen(port, '127.0.0.1');
}

const warnOff = async () => {
  if (!(await core.isOn())) console.log('\nRouting belum aktif. Jalankan: 9git on');
};

const commands = {
  async on() { await core.state(); await core.setOn(true); console.log('Routing aktif.'); },
  async off() { await core.setOn(false); console.log('Routing dimatikan. Akun dan aturan tetap tersimpan.'); },
  async list() {
    const s = await core.state();
    console.log('Akun:');
    for (const a of s.accounts) console.log(`  ${a.username}${a.connected ? '' : ' (perlu login)'}${a.username === s.default ? ' (default)' : ''}`);
    if (!s.accounts.length) console.log('  belum ada');
    console.log('Rute:');
    for (const r of s.routes) console.log(`  github.com/${r.target}${r.target.includes('/') ? '' : '/*'} -> ${r.username}`);
    await warnOff();
  },
  async which(arg) {
    const url = arg || (await core.remoteOf(process.cwd()));
    console.log((await core.which(url)) || 'Tidak ada aturan yang cocok; Git akan menanyakan akun.');
    await warnOff();
  },
  async shortcut() { await createShortcut(); console.log('Ikon 9git dibuat di Desktop.'); },
  help() { console.log(HELP); },
};

const [cmd, arg] = process.argv.slice(2);
if (!cmd) dashboard();
else if (!Object.hasOwn(commands, cmd)) {
  console.log(HELP);
  process.exitCode = /^(-h|--help)$/.test(cmd) ? 0 : 1;
} else {
  try {
    await commands[cmd](arg);
  } catch (e) {
    console.error(e instanceof core.UserError ? e.message : e);
    process.exitCode = 1;
  }
}
