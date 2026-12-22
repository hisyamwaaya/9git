// Operasi repo untuk tampilan ala GitHub Desktop. Semua memakai Git yang terpasang.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as core from './core.js';
import { deployOf, knownUrl, setSite } from './deploy.js';
import { openFolder, openWeb, pickFolder, recycle } from './desktop.js';

const { UserError } = core;
const ENV = { GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1', GIT_OPTIONAL_LOCKS: '0', GIT_EDITOR: 'true', LC_ALL: 'C' };
const git = (cwd, args, input) => core.run('git', args, { cwd, input, env: ENV });
async function must(cwd, args, input) {
  const r = await git(cwd, args, input);
  if (r.code) throw new UserError(r.err || r.out || 'Git gagal.');
  return r.out;
}
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** Hanya folder yang sudah didaftarkan yang boleh disentuh. */
function known(p) {
  const hit = core.load().repos.find((r) => samePath(r, String(p ?? '')));
  if (!hit) throw new UserError('Repo tidak ada di daftar.');
  if (!fs.existsSync(hit)) throw new UserError('Folder repo tidak ditemukan. Mungkin sudah dipindah atau dihapus.');
  if (!hasGit(hit)) throw new UserError('Folder ini tidak memakai Git lagi. Klik namanya di daftar untuk memilih langkah berikutnya.');
  return hit;
}
/** Diperiksa langsung di foldernya, supaya repo di folder induk tidak ikut terpakai. */
const hasGit = (dir) => fs.existsSync(path.join(dir, '.git'));
function remember(dir) {
  const data = core.load();
  if (!data.repos.some((r) => samePath(r, dir))) data.repos.push(dir);
  core.save(data);
  return { path: dir };
}

async function remoteUrl(dir) {
  return (await git(dir, ['config', '--get', 'remote.origin.url'])).out;
}
const isSsh = (url) => /^(ssh:\/\/)?git@github\.com/i.test(url);
const isHttps = (url) => /^https:\/\/([^@/]+@)?github\.com\//i.test(url);

async function info(dir) {
  const base = { path: dir, name: path.basename(dir), target: null, account: null, remote: false, ssh: false };
  if (!fs.existsSync(dir)) return { ...base, missing: true };
  if (!hasGit(dir)) return { ...base, noGit: true };
  const url = await remoteUrl(dir);
  if (!url) return base;
  const github = isSsh(url) || isHttps(url);
  let target = null;
  try { if (github) target = core.parseTarget(url); } catch { /* URL tidak lazim: tetap tampil tanpa rute */ }
  return { ...base, remote: true, ssh: isSsh(url), target, account: isHttps(url) && target ? await core.which(url) : null };
}

/** Argumen git yang memaksa akun tertentu, sehingga tidak bergantung pada routing global. */
function asAccount(url, username) {
  if (!username || !isHttps(url)) return [];
  const p = new URL(url).pathname.replace(/\/+$/, '');
  return ['-c', `credential.https://github.com${p}.username=${username}`];
}
async function identity(dir, username) {
  if (!username || (await git(dir, ['config', '--local', 'user.email'])).out) return [];
  const id = await core.identityOf(username);
  return id ? ['-c', `user.name=${id.name}`, '-c', `user.email=${id.email}`] : [];
}

function explain(r, username) {
  const t = r.err || r.out;
  const who = username || 'yang dipakai';
  if (/fetch first|non-fast-forward/.test(t)) return 'Ada commit baru di GitHub. Klik Pull dulu, lalu Push lagi.';
  if (/Permission to .* denied|error: 403/.test(t)) return `Akun ${who} tidak punya izin tulis ke repo ini. Ganti akun di bagian atas.`;
  if (/Repository not found|repository .* not found/.test(t)) return `Repo tidak ditemukan, atau akun ${who} tidak punya akses. Coba ganti akun di bagian atas.`;
  if (/Authentication failed|could not read (Username|Password)/i.test(t)) return `Login akun ${who} gagal. Login ulang lewat menu Akun.`;
  if (/Could not resolve host|Failed to connect|Connection (timed out|was reset)/.test(t)) return 'Tidak bisa menghubungi GitHub. Cek koneksi internet.';
  if (/would be overwritten/.test(t)) return 'Ada perubahan yang belum di-commit dan akan tertimpa. Commit dulu, lalu coba lagi.';
  if (/Automatic merge failed|CONFLICT/.test(t)) return 'Ada konflik. Perbaiki file yang bertanda "konflik", lalu commit. Atau klik Batalkan merge.';
  if (/empty ident|tell me who you are|unable to auto-detect email/i.test(t)) return 'Nama dan email commit belum ada. Pilih akun untuk repo ini, atau isi lewat menu Akun > Identitas.';
  return t;
}

async function network(p, build) {
  const dir = known(p);
  const url = await remoteUrl(dir);
  if (!url) throw new UserError('Repo ini belum ada di GitHub.');
  if (isSsh(url)) throw new UserError('Repo ini memakai SSH. Klik "Ubah ke HTTPS" dulu supaya bisa memilih akun.');
  const username = (await info(dir)).account;
  if (isHttps(url) && !username) throw new UserError('Pilih akun untuk repo ini dulu di bagian atas.');
  const args = await build(dir, username);
  const r = await git(dir, [...asAccount(url, username), ...args]);
  if (r.code) {
    const rejected = /fetch first|non-fast-forward/.test(r.err);
    // Ambil info terbaru supaya tombol langsung berubah menjadi Pull.
    if (rejected) await git(dir, [...asAccount(url, username), 'fetch', 'origin']);
    throw new UserError(explain(r, username));
  }
}

const merging = async (dir) => (await git(dir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).code === 0;

async function status(dir, untracked = 'all') {
  const out = await must(dir, ['status', '--porcelain=v2', '--branch', '--no-renames', `--untracked-files=${untracked}`, '-z']);
  const s = { branch: '', head: null, upstream: false, ahead: 0, behind: 0, unborn: false, files: [] };
  for (const line of out.split('\0')) {
    const f = line.split(' ');
    if (line.startsWith('# branch.head ')) s.branch = line.slice(14);
    else if (line === '# branch.oid (initial)') s.unborn = true;
    else if (line.startsWith('# branch.oid ')) s.head = f[2];
    else if (line.startsWith('# branch.ab ')) { s.upstream = true; s.ahead = +f[2]; s.behind = -f[3]; }
    else if (f[0] === '1') s.files.push({ path: f.slice(8).join(' '), xy: f[1], kind: f[1].includes('D') ? 'hapus' : f[1].includes('A') ? 'baru' : 'ubah' });
    else if (f[0] === 'u') s.files.push({ path: f.slice(10).join(' '), xy: f[1], kind: 'konflik' });
    else if (f[0] === '?') s.files.push({ path: line.slice(2), xy: '??', kind: 'baru' });
  }
  return s;
}

const branchName = async (dir, name) => {
  name = String(name ?? '').trim();
  if (name.startsWith('-') || (await git(dir, ['check-ref-format', '--branch', name])).code) throw new UserError('Nama branch tidak valid.');
  return name;
};

/** Commit terakhir bila masih aman dibatalkan: belum ada di GitHub dan bukan hasil merge. */
async function undoable(dir) {
  const [log, remote] = await Promise.all([git(dir, ['log', '-1', '--format=%H%x00%P%x00%B']), git(dir, ['branch', '-r', '--contains', 'HEAD'])]);
  if (log.code || remote.code || remote.out) return null;
  const [hash, parents, message] = log.out.split('\0');
  return parents.includes(' ') ? null : { hash, root: !parents, message: message.trim() };
}
async function deployTarget(p) {
  const dir = known(p), { target, account } = await info(dir);
  return { dir, target, account };
}

/** Folder umum yang tidak boleh dijadikan repo, karena seluruh isinya akan ikut terbaca. */
function tooBroad(dir) {
  const home = os.homedir(), inside = path.relative(dir, home);
  return !inside || (!inside.startsWith('..') && !path.isAbsolute(inside))
    || ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos', 'OneDrive', 'AppData'].some((n) => samePath(dir, path.join(home, n)))
    || [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData].some((p) => p && samePath(dir, p))
    || samePath(dir, path.parse(path.resolve(dir)).root);
}
/** Repo di dalam folder, melebar dulu. Dibatasi supaya folder besar tidak membuat 9git menunggu. */
function reposInside(root) {
  const found = [], end = Date.now() + 1500;
  let level = [root];
  for (let depth = 0; depth < 6 && level.length; depth++) {
    const next = [];
    for (const dir of level) {
      if (Date.now() > end || found.length >= 100) return found;
      let list;
      try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      if (dir !== root && list.some((e) => e.name === '.git')) { found.push(dir); continue; }
      for (const e of list) if (e.isDirectory() && !/^(\.|\$|node_modules$|vendor$|AppData$)/i.test(e.name)) next.push(path.join(dir, e.name));
    }
    level = next;
  }
  return found;
}
function withoutGit(dir) {
  const inside = reposInside(dir), listed = core.load().repos;
  return { path: dir, needsInit: true, tooBroad: tooBroad(dir), noIgnore: !fs.existsSync(path.join(dir, '.gitignore')),
    hasRepos: inside.length > 0, inside: inside.filter((d) => !listed.some((r) => samePath(r, d))) };
}
function folder(p) {
  const dir = path.resolve(String(p ?? ''));
  if (!p || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new UserError('Folder tidak ditemukan.');
  return dir;
}
function newRepoDir(p) {
  const dir = folder(p);
  if (hasGit(dir)) throw new UserError('Folder ini sudah memakai Git.');
  if (tooBroad(dir)) throw new UserError('Folder ini terlalu umum untuk dijadikan repo. Pilih folder proyeknya.');
  return dir;
}
const IGNORE = '# Dibuat 9git: file yang tidak ikut di-commit\nnode_modules/\n.env\n.env.*\n!.env.example\n*.pem\n*.key\n*.log\n';

export const actions = {
  repoList: async () => ({ repos: await Promise.all(core.load().repos.map(info)) }),

  async repoPick() {
    const dir = await pickFolder('Pilih folder proyek');
    if (!dir) return { path: null };
    const top = await git(dir, ['rev-parse', '--show-toplevel']);
    if (top.code && /dubious ownership/.test(top.err)) throw new UserError(top.err);
    return top.code ? withoutGit(dir) : remember(path.resolve(top.out));
  },
  repoCheck: ({ path: p }) => withoutGit(folder(p)),
  async repoInit({ path: p, ignore }) {
    const dir = newRepoDir(p);
    await must(dir, ['init', '-b', 'main']);
    if (ignore === true && !fs.existsSync(path.join(dir, '.gitignore'))) fs.writeFileSync(path.join(dir, '.gitignore'), IGNORE, { flag: 'wx' });
    return remember(dir);
  },
  /** Menyambungkan folder tanpa Git ke repo yang sudah ada. File di folder tidak diubah; bedanya tampil sebagai perubahan. */
  async repoConnect({ path: p, url, username }) {
    const dir = newRepoDir(p), target = core.parseTarget(url);
    if (!target.includes('/')) throw new UserError('Isi dengan owner/repo atau URL repo.');
    if (!username) throw new UserError('Pilih akun dulu.');
    const https = `https://github.com/${target}.git`, as = asAccount(https, username);
    const head = await git(dir, [...as, 'ls-remote', '--symref', https, 'HEAD']);
    if (head.code) throw new UserError(explain(head, username));
    const main = head.out.match(/^ref: refs\/heads\/(\S+)\s+HEAD$/m)?.[1];
    try {
      await must(dir, ['init', '-b', main || 'main']);
      await must(dir, ['remote', 'add', 'origin', https]);
      if (main) {
        const r = await git(dir, [...as, 'fetch', 'origin']);
        if (r.code) throw new UserError(explain(r, username));
        await must(dir, ['reset', '-q', '--mixed', 'refs/remotes/origin/' + main]);
        await must(dir, ['branch', '-q', '--set-upstream-to', 'origin/' + main]);
      }
      await route(target, username);
    } catch (e) {
      fs.rmSync(path.join(dir, '.git'), { recursive: true, force: true }); // dibuat barusan di sini, jadi aman dibersihkan
      throw e;
    }
    return remember(dir);
  },
  repoAdd({ paths }) {
    const dirs = (Array.isArray(paths) ? paths : []).map(folder);
    if (!dirs.length || !dirs.every(hasGit)) throw new UserError('Repo tidak ditemukan.');
    dirs.forEach(remember);
  },
  repoForget({ path: p }) {
    const data = core.load();
    data.repos = data.repos.filter((r) => !samePath(r, String(p ?? '')));
    core.save(data);
  },

  async repoStatus({ path: p }) {
    const dir = known(p);
    const [i, s, m, refs, last] = await Promise.all([info(dir), status(dir), merging(dir),
      must(dir, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes/origin']), undoable(dir)]);
    const names = refs.split(/\r?\n/).map((r) => r.replace(/^refs\/(heads|remotes\/origin)\//, '')).filter((n) => n && n !== 'HEAD');
    return { ...i, ...s, merging: m, undo: m || !last ? null : { hash: last.hash, title: last.message.split('\n')[0] }, branches: [...new Set([s.branch, ...names])] };
  },

  async repoDiff({ path: p, file }) {
    const dir = known(p);
    const f = (await status(dir)).files.find((x) => x.path === file);
    if (!f) return { diff: '' };
    const full = path.join(dir, f.path);
    if (fs.existsSync(full) && fs.statSync(full).size > 2_000_000) return { diff: '', note: 'File terlalu besar untuk ditampilkan.' };
    const flags = ['diff', '--no-ext-diff', '--no-color'];
    const r = f.kind === 'baru' ? await git(dir, [...flags, '--no-index', '--', '/dev/null', f.path]) : await git(dir, [...flags, 'HEAD', '--', f.path]);
    if (/^Binary files/m.test(r.out)) return { diff: '', note: 'File biner, isinya tidak bisa ditampilkan.' };
    return { diff: r.out.slice(0, 300_000), note: r.out.length > 300_000 ? 'Hanya bagian awal yang ditampilkan.' : '' };
  },

  async repoCommit({ path: p, files, message }) {
    const dir = known(p);
    message = String(message ?? '').trim();
    if (!message) throw new UserError('Isi pesan commit dulu.');
    if (message.length > 10_000) throw new UserError('Pesan commit terlalu panjang.');
    const wanted = new Set(Array.isArray(files) ? files : []);
    const all = (await status(dir)).files;
    const chosen = all.filter((f) => wanted.has(f.path));
    const merge = await merging(dir);
    if (!chosen.length && !(merge && !all.length)) throw new UserError('Pilih minimal satu file.');
    if (merge && chosen.length !== all.length) throw new UserError('Saat menyelesaikan merge, semua file harus ikut di-commit.');
    for (const f of chosen.filter((x) => x.kind === 'konflik')) {
      const full = path.join(dir, f.path);
      if (fs.existsSync(full) && /^(<{7}|>{7}) /m.test(fs.readFileSync(full, 'utf8'))) throw new UserError(`${f.path} masih berisi tanda konflik.`);
    }
    const spec = ['--pathspec-from-file=-', '--pathspec-file-nul'];
    // File yang sudah di-stage penuh dilewati: yang sudah dihapus tidak lagi dikenali "git add".
    const toAdd = chosen.filter((f) => f.xy[1] !== '.');
    if (toAdd.length) await must(dir, ['add', '-A', ...spec], toAdd.map((f) => f.path).join('\0'));
    const id = await identity(dir, (await info(dir)).account || core.load().default);
    const r = merge
      ? await git(dir, [...id, 'commit', '-m', message])
      : await git(dir, [...id, 'commit', '--only', '-m', message, ...spec], chosen.map((f) => f.path).join('\0'));
    if (r.code) throw new UserError(explain(r));
  },

  async repoUndo({ path: p, hash }) {
    const dir = known(p);
    if (await merging(dir)) throw new UserError('Selesaikan atau batalkan merge dulu.');
    const last = await undoable(dir);
    if (!last || last.hash !== hash) throw new UserError('Commit ini sudah tidak bisa dibatalkan.');
    await must(dir, last.root ? ['update-ref', '-d', 'HEAD', hash] : ['reset', '--soft', 'HEAD~1']);
    return { message: last.message };
  },

  async deployInfo({ path: p, fresh }) {
    const t = await deployTarget(p);
    if (!t.target || !t.account) return { items: [], runs: [] };
    const branch = (await git(t.dir, ['symbolic-ref', '-q', '--short', 'HEAD'])).out;
    return deployOf({ ...t, current: branch, fresh: fresh === true });
  },
  async deploySite({ path: p, url }) {
    const { target } = await deployTarget(p);
    if (!target) throw new UserError('Publikasikan repo ini ke GitHub dulu.');
    await setSite(target, url);
  },
  async deployOpen({ path: p, url }) {
    const { target } = await deployTarget(p);
    if (!knownUrl(target, url)) throw new UserError('Alamat tidak dikenal. Muat ulang info deploy.');
    openWeb(url);
  },

  async repoDiscard({ path: p, files }) {
    const dir = known(p);
    if (await merging(dir)) throw new UserError('Selesaikan atau batalkan merge dulu.');
    const wanted = new Set(Array.isArray(files) ? files : []);
    const chosen = (await status(dir)).files.filter((f) => wanted.has(f.path));
    if (!chosen.length) throw new UserError('File itu sudah tidak punya perubahan.');
    const onDisk = [...new Set(chosen.map((f) => f.path))].filter((f) => fs.lstatSync(path.join(dir, f), { throwIfNoEntry: false }));
    const folder = onDisk.find((f) => fs.lstatSync(path.join(dir, f)).isDirectory());
    if (folder) throw new UserError(`${folder} adalah folder atau repo lain di dalam repo ini, jadi tidak dibuang.`);
    // Salinan sekarang diamankan dulu; versi terakhir baru dikembalikan setelah itu berhasil.
    if (onDisk.length) await recycle(onDisk.map((f) => path.join(dir, f)));
    const spec = ['--pathspec-from-file=-', '--pathspec-file-nul'];
    const list = (fn) => chosen.filter(fn).map((f) => f.path).join('\0');
    const isNew = (f) => f.xy.includes('A');
    const added = list(isNew), tracked = list((f) => f.xy !== '??' && !isNew(f));
    if (added) await must(dir, ['rm', '-q', '-f', '--cached', ...spec], added);
    if (tracked) await must(dir, ['restore', '--source=HEAD', '--staged', '--worktree', ...spec], tracked);
  },

  /** Ringkasan semua repo untuk tanda di daftar; empat sekaligus supaya laptop tidak berat. */
  async repoBadges() {
    const queue = [...core.load().repos], badges = {};
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let dir; (dir = queue.shift());) {
        try {
          const s = await status(dir, 'normal');
          const unsent = !s.upstream && !s.unborn && !!(await remoteUrl(dir));
          badges[dir] = { dirty: s.files.length > 0, ahead: s.ahead, behind: s.behind, unsent };
        } catch { /* folder hilang atau bukan repo lagi */ }
      }
    }));
    return { badges };
  },

  repoFetch: ({ path: p }) => network(p, () => ['fetch', '--prune', 'origin']),
  repoPull: ({ path: p }) => network(p, async (dir, u) => [...await identity(dir, u), 'pull', '--no-rebase', '--no-edit']),
  repoPush: ({ path: p }) => network(p, async (dir) => {
    const s = await status(dir);
    if (s.unborn) throw new UserError('Belum ada commit untuk di-push.');
    if (s.branch === '(detached)') throw new UserError('Pilih branch dulu sebelum push.');
    return s.upstream ? ['push'] : ['push', '-u', 'origin', 'HEAD'];
  }),
  async repoAbortMerge({ path: p }) { await must(known(p), ['merge', '--abort']); },

  async repoBranch({ path: p, name, create }) {
    const dir = known(p);
    name = await branchName(dir, name);
    const r = await git(dir, ['switch', ...(create ? ['-c'] : []), name]);
    if (r.code) throw new UserError(explain(r));
  },

  async repoLog({ path: p }) {
    const r = await git(known(p), ['log', '-100', '--format=%h%x1f%an%x1f%ae%x1f%cI%x1f%s']);
    return { commits: r.code ? [] : r.out.split(/\r?\n/).filter(Boolean).map((l) => {
      const [hash, name, email, date, subject] = l.split('\x1f');
      return { hash, name, email, date, subject };
    }) };
  },

  async repoShow({ path: p, hash }) {
    if (!/^[0-9a-f]{4,64}$/.test(hash)) throw new UserError('Commit tidak valid.');
    const out = await must(known(p), ['show', '--format=', '-m', '--first-parent', '--no-ext-diff', '--no-color', hash]);
    return { diff: out.slice(0, 300_000), note: out.length > 300_000 ? 'Hanya bagian awal yang ditampilkan.' : '' };
  },

  async repoAccount({ path: p, username }) {
    const dir = known(p);
    const i = await info(dir);
    if (!i.target || i.ssh) throw new UserError('Repo ini belum tersambung ke GitHub lewat HTTPS.');
    // Username yang tertanam di URL selalu menang di Git, jadi harus dilepas dulu.
    if (/^https:\/\/[^/]*@/i.test(await remoteUrl(dir))) await must(dir, ['remote', 'set-url', 'origin', `https://github.com/${i.target}.git`]);
    core.setRule({ target: i.target, username });
  },
  async repoHttps({ path: p }) {
    const dir = known(p);
    const i = await info(dir);
    if (i.ssh && i.target) await must(dir, ['remote', 'set-url', 'origin', `https://github.com/${i.target}.git`]);
  },

  async repoPublish({ path: p, name, username, private: priv }) {
    const dir = known(p);
    if (await remoteUrl(dir)) throw new UserError('Repo ini sudah punya remote.');
    if ((await status(dir)).unborn) throw new UserError('Buat commit pertama dulu, baru publikasikan.');
    name = String(name ?? '').trim();
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) throw new UserError('Nama repo hanya boleh huruf, angka, titik, strip, dan garis bawah.');
    const made = await core.api('/user/repos', await core.tokenOf(username), { name, private: priv !== false });
    await must(dir, ['remote', 'add', 'origin', `https://github.com/${made.full_name}.git`]);
    await route(made.full_name, username);
    await actions.repoPush({ path: dir });
  },

  async remoteList({ username }) {
    const list = await core.api('/user/repos?per_page=100&sort=pushed', await core.tokenOf(username));
    return { repos: list.map((r) => ({ name: r.full_name, private: r.private, push: !!r.permissions?.push })) };
  },
  cloneDir: () => ({ dir: core.load().cloneDir || path.join(os.homedir(), 'Documents', 'GitHub') }),
  async clonePick() {
    const dir = await pickFolder('Simpan hasil clone di folder');
    if (dir) core.save({ ...core.load(), cloneDir: dir });
    return actions.cloneDir();
  },
  async clone({ url, username }) {
    const target = core.parseTarget(url);
    if (!target.includes('/')) throw new UserError('Isi dengan owner/repo atau URL repo.');
    const parent = actions.cloneDir().dir;
    const dir = path.join(parent, target.split('/')[1]);
    if (fs.existsSync(dir)) throw new UserError(`Folder ${dir} sudah ada.`);
    fs.mkdirSync(parent, { recursive: true });
    const https = `https://github.com/${target}.git`;
    const r = await git(parent, [...asAccount(https, username), 'clone', '--', https, dir]);
    if (r.code) throw new UserError(explain(r, username));
    await route(target, username);
    return remember(dir);
  },

  repoReveal: ({ path: p }) => openFolder(known(p)),
  async repoWeb({ path: p }) {
    const { target } = await info(known(p));
    if (target) openWeb('https://github.com/' + target);
  },
};

/** Tambah rute khusus hanya bila aturan yang ada akan memilih akun lain. */
async function route(target, username) {
  if (((await core.which(`https://github.com/${target}.git`)) || '').toLowerCase() !== username.toLowerCase()) core.setRule({ target, username });
}
