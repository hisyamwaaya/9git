import http from 'node:http';
import fs from 'node:fs';
import * as core from './core.js';
import * as repos from './repos.js';
import * as desktop from './desktop.js';

const PAGE = new URL('./dashboard.html', import.meta.url);
export const VERSION = 10; // naikkan bila API berubah, samakan dengan dashboard.html
let pendingLogin = null;
let running = 0;

const actions = {
  ...repos.actions,
  // Dipanggil 9git versi baru untuk menggantikan yang lama; ditolak bila ada pekerjaan berjalan.
  quit: () => {
    if (running > 1) throw new core.UserError('9git sedang bekerja. Coba lagi sebentar.');
    setTimeout(() => process.exit(0), 100);
  },
  shortcut: () => desktop.createShortcut(),
  state: () => core.state(),
  toggle: (b) => core.setOn(b.on === true),
  token: (b) => core.addToken(b.token),
  edit: (b) => core.editAccount(b),
  remove: (b) => core.removeAccount(b.username),
  rule: (b) => core.setRule(b),
  unrule: (b) => core.removeRule(b.target),
  default: (b) => core.setDefault(b.username),
  which: async (b) => ({ username: await core.which(b.url) }),
  cancel: () => pendingLogin?.abort(),
  login: async (b) => {
    if (pendingLogin) throw new core.UserError('Masih ada login lain yang berjalan.');
    pendingLogin = new AbortController();
    const timer = setTimeout(() => pendingLogin?.abort(), 5 * 60_000);
    try {
      await core.login(b, pendingLogin.signal);
    } finally {
      clearTimeout(timer);
      pendingLogin = null;
    }
  },
};

async function readJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 5_000_000) throw new core.UserError('Data terlalu besar.');
  }
  try {
    return Object(JSON.parse(body || '{}'));
  } catch {
    throw new core.UserError('Data tidak valid.');
  }
}

/** onIdle dipanggil saat semua jendela sudah ditutup dan tidak ada pekerjaan berjalan. */
export function createServer({ onIdle } = {}) {
  const windows = new Set();
  let idle;
  const checkIdle = (ms = 15_000) => {
    clearTimeout(idle);
    if (onIdle) idle = setTimeout(() => { if (!windows.size) running ? checkIdle() : onIdle(); }, ms);
  };
  checkIdle(60_000); // jendela tidak pernah terbuka
  return http.createServer(async (req, res) => {
    const send = (code, body, type = 'application/json') => {
      res.writeHead(code, {
        'Content-Type': type + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
      });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    // Situs lain di browser tidak boleh mengendalikan 9git (DNS rebinding dan CSRF).
    const { port } = req.socket.address();
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    if (!hosts.includes(req.headers.host)) return send(403, { error: 'Host ditolak.' });

    if (req.method === 'GET' && req.url === '/') return send(200, fs.readFileSync(PAGE), 'text/html');
    if (req.method === 'GET' && req.url === '/ping') return send(200, { app: '9git', version: VERSION });
    if (req.method === 'GET' && req.url === '/alive') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      res.write(':\n\n');
      windows.add(res);
      return req.on('close', () => { windows.delete(res); checkIdle(); });
    }

    const name = req.url.replace(/^\/api\//, '');
    if (req.method !== 'POST' || !req.url.startsWith('/api/') || !Object.hasOwn(actions, name)) {
      return send(404, { error: 'Tidak ditemukan.' });
    }
    if (req.headers['x-9git'] !== '1' || (req.headers.origin && !hosts.includes(req.headers.origin.replace('http://', '')))) {
      return send(403, { error: 'Permintaan ditolak.' });
    }
    running++;
    try {
      send(200, (await actions[name](await readJson(req))) ?? { ok: true });
    } catch (e) {
      if (!(e instanceof core.UserError)) console.error(e);
      send(e instanceof core.UserError ? 400 : 500, { error: e.message });
    } finally {
      running--;
    }
  });
}
