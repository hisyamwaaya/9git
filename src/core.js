// 9git tidak menyimpan token. Token dipegang Git Credential Manager (GCM);
// di sini hanya aturan "pemilik repo -> akun" yang ditulis sebagai config Git biasa.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HOME = process.env.NINEGIT_HOME || path.join(os.homedir(), '.9git');
const DATA = path.join(HOME, 'config.json');
const ROUTES = path.join(HOME, 'routes.gitconfig');
const slash = (p) => p.replaceAll('\\', '/');

export class UserError extends Error {}

export function run(cmd, args, { input = '', cwd, signal, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, signal, env: { ...process.env, ...env }, windowsHide: true });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    let out = '', err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
const git = (args, opts) => run('git', args, opts);
const gcm = (args, opts) => git(['credential-manager', ...args], opts);

// ---------- data ----------
export function load() {
  let raw;
  try {
    raw = fs.readFileSync(DATA, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    return { accounts: [], rules: [], default: null, repos: [] };
  }
  return { repos: [], ...JSON.parse(raw) };
}

function writeAtomic(file, text) {
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(file + '.tmp', text);
  fs.renameSync(file + '.tmp', file);
}

export function save(data) {
  writeAtomic(DATA, JSON.stringify(data, null, 2) + '\n');
  writeRoutes(data);
}

// ---------- validasi ----------
const USERNAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

export function checkUsername(u) {
  u = String(u ?? '').trim();
  if (!USERNAME.test(u)) throw new UserError('Username GitHub tidak valid.');
  return u;
}

/** Terima "owner", "owner/repo", atau URL GitHub; hasilkan "owner" atau "owner/repo". */
export function parseTarget(text) {
  const t = String(text ?? '').trim()
    .replace(/^(https?:\/\/([^@/]+@)?github\.com\/|(ssh:\/\/)?git@github\.com[:/])/i, '')
    .replace(/\/(\*+)?$/, '').replace(/\.git$/i, '');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*(\/[A-Za-z0-9._-]+)?$/.test(t)) {
    throw new UserError('Isi dengan "owner", "owner/repo", atau URL repo GitHub.');
  }
  return t;
}

function cleanText(v, label) {
  v = String(v ?? '').trim();
  if (/[\x00-\x1f\x7f]/.test(v) || v.length > 200) throw new UserError(`${label} tidak valid.`);
  return v;
}

// ---------- pembuatan config Git ----------
const quote = (v) => '"' + v.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

/** Semua rute, dari yang umum ke yang spesifik. Aturan buatan pengguna menang atas rute otomatis. */
export function routesOf(data) {
  const map = new Map();
  for (const a of data.accounts) map.set(a.username.toLowerCase(), { target: a.username, username: a.username, auto: true });
  for (const r of data.rules) map.set(r.target.toLowerCase(), { ...r, auto: false });
  return [...map.values()].sort((a, b) => a.target.split('/').length - b.target.split('/').length);
}

export function render(data) {
  const blocks = ['# Dibuat oleh 9git. Jangan diedit manual, akan ditimpa.'];
  const account = (u) => data.accounts.find((a) => same(a.username, u));
  const identity = (globs, username) => {
    const a = account(username);
    if (!a?.email) return;
    const file = quote(slash(path.join(HOME, `id-${a.username}.gitconfig`)));
    for (const g of globs) for (const at of ['', '*@']) {
      blocks.push(`[includeIf "hasconfig:remote.*.url:https://${at}github.com/${g}"]\n\tpath = ${file}`);
    }
  };
  if (data.default) {
    blocks.push(`[credential "https://github.com"]\n\tusername = ${data.default}`);
    identity(['**'], data.default);
  }
  for (const r of routesOf(data)) {
    // Git membedakan huruf besar/kecil pada path, GitHub tidak.
    const names = [...new Set([r.target, r.target.toLowerCase()])];
    const repo = r.target.includes('/');
    const paths = repo ? names.flatMap((n) => [n, n + '.git']) : names;
    for (const p of paths) blocks.push(`[credential "https://github.com/${p}"]\n\tusername = ${r.username}`);
    identity(repo ? paths : paths.map((p) => p + '/**'), r.username);
  }
  return blocks.join('\n') + '\n';
}

function writeRoutes(data) {
  for (const a of data.accounts) {
    if (!a.email) continue;
    const name = a.name ? `\tname = ${quote(a.name)}\n` : '';
    writeAtomic(path.join(HOME, `id-${a.username}.gitconfig`), `[user]\n${name}\temail = ${quote(a.email)}\n`);
  }
  writeAtomic(ROUTES, render(data));
}

// ---------- aktif / nonaktif ----------
const fixed = ['--fixed-value'];
export async function isOn() {
  const r = await git(['config', '--global', '--get-all', 'include.path']);
  return r.out.split(/\r?\n/).includes(slash(ROUTES));
}

export async function setOn(on) {
  if (on === (await isOn())) return;
  if (on) writeRoutes(load());
  const r = on
    ? await git(['config', '--global', '--add', 'include.path', slash(ROUTES)])
    : await git(['config', '--global', ...fixed, '--unset-all', 'include.path', slash(ROUTES)]);
  if (r.code) throw new UserError('Gagal mengubah config Git: ' + r.err);
}

// ---------- akun ----------
async function connected() {
  const r = await gcm(['github', 'list']);
  if (r.code) throw new UserError('Git Credential Manager tidak bisa dibaca: ' + (r.err || r.out));
  // GCM menulis daftar ini ke stderr; baris lain (peringatan) disaring lewat bentuk username.
  return (r.out + '\n' + r.err).split(/\r?\n/).map((s) => s.trim()).filter((s) => USERNAME.test(s));
}

export async function state() {
  const [online, on] = await Promise.all([connected(), isOn()]);
  const data = load();
  // Akun yang sudah pernah login di GCM langsung ikut terdaftar.
  const fresh = online.filter((u) => !data.accounts.some((a) => same(a.username, u)));
  if (fresh.length) {
    for (const username of fresh) data.accounts.push({ username, name: '', email: '' });
    save(data);
  }
  return {
    on,
    default: data.default,
    accounts: data.accounts.map((a) => ({ ...a, connected: online.some((u) => same(u, a.username)) })),
    routes: routesOf(data),
  };
}

/** Error dari GitHub membawa status dan reason, supaya pemanggil bisa menjelaskannya sesuai konteks. */
export async function api(url, token, body, { method = body ? 'POST' : 'GET', accept } = {}) {
  const headers = { 'User-Agent': '9git', Accept: accept || 'application/vnd.github+json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch('https://api.github.com' + url, {
      headers, signal: AbortSignal.timeout(15000), method, ...(body && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new UserError('Tidak bisa menghubungi GitHub. Cek koneksi internet.');
  }
  if (res.status === 401) throw new UserError('Token ditolak GitHub (salah, kedaluwarsa, atau dicabut).');
  if (!res.ok) {
    const info = await res.json().catch(() => null);
    const reason = [...(Array.isArray(info?.errors) ? info.errors : []).map((e) => e?.message), info?.message].find((t) => typeof t === 'string' && t) || '';
    throw Object.assign(new UserError(res.status === 422 ? `GitHub menolak: ${reason || 'data tidak valid'}` : `GitHub menjawab ${res.status}.`), { status: res.status, reason });
  }
  return accept ? res.text() : res.json();
}

function upsert(username, profile) {
  const data = load();
  let a = data.accounts.find((x) => same(x.username, username));
  if (!a) data.accounts.push((a = { username, name: '', email: '' }));
  if (profile) {
    a.name ||= profile.name || profile.login;
    // Alamat noreply resmi GitHub: commit tetap tercatat ke akun tanpa membuka email asli.
    a.email ||= `${profile.id}+${profile.login}@users.noreply.github.com`;
  }
  save(data);
}

export async function login({ username, device }, signal) {
  username = checkUsername(username);
  const args = ['github', 'login', '--username', username, '--force', device ? '--device' : '--browser'];
  let r;
  try {
    r = await gcm(args, { signal });
  } catch (e) {
    if (e.name === 'AbortError') throw new UserError('Login dibatalkan atau melewati batas waktu 5 menit.');
    throw e;
  }
  if (r.code) throw new UserError('Login gagal: ' + (r.err || r.out || 'dibatalkan'));
  if (!(await connected()).some((u) => same(u, username))) {
    throw new UserError(`Login selesai, tapi bukan sebagai ${username}. Browser mungkin sedang masuk dengan akun lain; ganti akun di github.com atau pakai cara "Kode perangkat".`);
  }
  // Profil publik hanya untuk mengisi identitas commit; login tetap sah bila ini gagal.
  const profile = await api('/users/' + username).catch(() => null);
  upsert(profile?.login || username, profile);
}

export async function addToken(token) {
  token = String(token ?? '').trim();
  if (!/^[\w-]{10,}$/.test(token)) throw new UserError('Format token tidak valid.');
  const profile = await api('/user', token);
  const r = await gcm(['store'], {
    input: `protocol=https\nhost=github.com\nusername=${profile.login}\npassword=${token}\n\n`,
  });
  if (r.code) throw new UserError('Token gagal disimpan: ' + r.err);
  upsert(profile.login, profile);
}

/** Token hanya lewat di memori untuk memanggil API GitHub; tidak pernah dikirim ke tampilan. */
export async function tokenOf(username) {
  const a = find(load(), username);
  const r = await git(['credential', 'fill'], {
    input: `protocol=https\nhost=github.com\nusername=${a.username}\n\n`,
    env: { GCM_INTERACTIVE: 'never', GIT_TERMINAL_PROMPT: '0' },
  });
  const token = r.out.match(/^password=(.+)$/m)?.[1];
  if (!token) throw new UserError(`Akun ${a.username} perlu login ulang lewat menu Akun.`);
  return token;
}

/** Identitas commit akun; dilengkapi dari profil publik bila masih kosong. */
export async function identityOf(username) {
  let a = find(load(), username);
  if (!a.email) {
    const profile = await api('/users/' + a.username).catch(() => null);
    if (profile) { upsert(a.username, profile); a = find(load(), username); }
  }
  return a.email ? { name: a.name || a.username, email: a.email } : null;
}

function find(data, username) {
  const a = data.accounts.find((x) => same(x.username, String(username ?? '')));
  if (!a) throw new UserError('Akun tidak ditemukan.');
  return a;
}

export function editAccount({ username, name, email }) {
  const data = load();
  const a = find(data, username);
  a.name = cleanText(name, 'Nama');
  a.email = cleanText(email, 'Email');
  if (a.email && !/^[^\s@<>]+@[^\s@<>]+$/.test(a.email)) throw new UserError('Email tidak valid.');
  save(data);
}

export async function removeAccount(username) {
  const a = find(load(), username);
  if ((await connected()).some((u) => same(u, a.username))) {
    const r = await gcm(['github', 'logout', a.username]);
    if (r.code) throw new UserError('Logout gagal: ' + (r.err || r.out));
  }
  const data = load();
  data.accounts = data.accounts.filter((x) => !same(x.username, a.username));
  data.rules = data.rules.filter((x) => !same(x.username, a.username));
  if (data.default && same(data.default, a.username)) data.default = null;
  save(data);
  fs.rmSync(path.join(HOME, `id-${a.username}.gitconfig`), { force: true });
}

// ---------- aturan ----------
export function setRule({ target, username }) {
  const data = load();
  target = parseTarget(target);
  const a = find(data, username);
  data.rules = data.rules.filter((r) => !same(r.target, target));
  data.rules.push({ target, username: a.username });
  save(data);
}

export function removeRule(target) {
  const data = load();
  data.rules = data.rules.filter((r) => !same(r.target, String(target ?? '')));
  save(data);
}

export function setDefault(username) {
  const data = load();
  data.default = username ? find(data, username).username : null;
  save(data);
}

/** Akun yang akan dipakai untuk sebuah URL, ditanyakan langsung ke pencocokan milik Git. */
export async function which(url) {
  url = String(url ?? '').trim();
  if (/^(ssh:\/\/)?git@github\.com/i.test(url)) {
    throw new UserError(`Remote ini memakai SSH, jadi tidak lewat 9git. Ubah dulu ke HTTPS: git remote set-url origin https://github.com/${parseTarget(url)}.git`);
  }
  const embedded = url.match(/^https:\/\/([^@/:]+)(:[^@/]*)?@github\.com\//i);
  if (embedded) return decodeURIComponent(embedded[1]);
  const target = parseTarget(url);
  if (!fs.existsSync(ROUTES)) return null;
  const r = await git(['config', '--file', ROUTES, '--get-urlmatch', 'credential.username', `https://github.com/${target}`]);
  return r.out || null;
}

export async function remoteOf(cwd) {
  const r = await git(['remote', 'get-url', '--push', 'origin'], { cwd });
  if (r.code) throw new UserError('Folder ini bukan repo Git, atau belum punya remote "origin".');
  return r.out;
}
