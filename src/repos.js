// Operasi repo untuk tampilan ala GitHub Desktop. Semua memakai Git yang terpasang.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as core from './core.js';
import { deployOf, knownUrl, setSite } from './deploy.js';
import * as pulls from './pulls.js';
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
  if (/would be overwritten/.test(t)) return 'Ada perubahan yang belum di-commit dan akan tertimpa. Commit atau simpan dulu, lalu coba lagi.';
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

const lines = (t) => t.split(/\r?\n/).filter(Boolean);
const exists = async (dir, ref) => (await git(dir, ['show-ref', '--verify', '-q', ref])).code === 0;
const currentBranch = async (dir) => (await git(dir, ['symbolic-ref', '-q', '--short', 'HEAD'])).out;
/** Branch utama: dari GitHub bila diketahui, kalau tidak main atau master. */
async function mainBranch(dir) {
  const r = await git(dir, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']);
  if (!r.code) return r.out.replace(/^origin\//, '');
  for (const n of ['main', 'master']) if (await exists(dir, 'refs/heads/' + n)) return n;
  return null;
}
async function localBranch(dir, name) {
  name = await branchName(dir, name);
  if (!await exists(dir, 'refs/heads/' + name)) throw new UserError('Branch tidak ditemukan di laptop.');
  return name;
}
/** File yang akan bentrok bila digabung, tanpa menyentuh folder. Kosong juga bila Git terlalu lama untuk mengeceknya. */
async function clashes(dir, theirs, base) {
  const r = await git(dir, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', ...(base ? ['--merge-base=' + base] : []), 'HEAD', theirs]);
  return r.code === 1 ? [...new Set(r.out.split('\0').slice(1).filter(Boolean))] : [];
}
async function notMerging(dir) {
  if (await merging(dir)) throw new UserError('Selesaikan atau batalkan merge dulu.');
}

// "git stash -u" membersihkan file baru lewat pathspec khusus, jadi mode pathspec literal harus mati di sini.
const stashGit = (dir, args) => core.run('git', ['stash', ...args], { cwd: dir, env: { ...ENV, GIT_LITERAL_PATHSPECS: '0' } });
async function stashes(dir) {
  const r = await stashGit(dir, ['list', '--format=%H%x1f%cI%x1f%gs']);
  return r.code ? [] : lines(r.out).map((l, i) => {
    const [hash, at, text] = l.split('\x1f'), m = text.match(/^(?:WIP on|On) ([^:]+): (.*)$/);
    return { hash, at, ref: `stash@{${i}}`, branch: m?.[1] ?? '', note: m?.[2] ?? text };
  });
}
/** Nomor stash bisa bergeser, jadi selalu dicari ulang dari hash-nya. */
async function stashOf(dir, hash) {
  const hit = (await stashes(dir)).find((s) => s.hash === hash);
  if (!hit) throw new UserError('Simpanan itu sudah tidak ada.');
  return hit;
}
async function stashSave(dir) {
  await notMerging(dir);
  const s = await status(dir);
  if (s.unborn) throw new UserError('Buat commit pertama dulu, baru bisa menyimpan perubahan.');
  if (!s.files.length) throw new UserError('Tidak ada perubahan untuk disimpan.');
  const nested = s.files.find((f) => f.path.endsWith('/'));
  if (nested) throw new UserError(`${nested.path} adalah repo lain di dalam repo ini, jadi tidak bisa ikut disimpan.`);
  const before = (await stashes(dir))[0]?.hash;
  const r = await stashGit(dir, ['push', '-u', '-m', 'Disimpan dari 9git']);
  const top = (await stashes(dir))[0]?.hash;
  if (r.code || !top || top === before) throw new UserError(explain(r) || 'Perubahan gagal disimpan.');
  return top;
}
async function stashPop(dir, hash) {
  await notMerging(dir);
  const s = await stashOf(dir, hash);
  const fresh = (await git(dir, ['ls-tree', '-r', '--name-only', '-z', hash + '^3'])).out.split('\0').filter(Boolean);
  const taken = fresh.find((f) => fs.lstatSync(path.join(dir, f), { throwIfNoEntry: false }));
  if (taken) throw new UserError(`${taken} sudah ada di folder dan akan tertimpa. Pindahkan dulu file itu, lalu coba lagi.`);
  const bad = await clashes(dir, hash, hash + '^1');
  if (bad.length) throw new UserError(`Simpanan ini bentrok dengan isi branch sekarang di ${bad.slice(0, 3).join(', ')}. Buka di branch baru lewat menu Perubahan tersimpan.`);
  const r = await stashGit(dir, ['pop', s.ref]);
  if (r.code) throw new UserError(explain(r));
}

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

/** Repo untuk API GitHub, atau penjelasan kenapa belum bisa. */
async function onGitHub(p) {
  const t = await deployTarget(p);
  if (!t.target) throw new UserError('Publikasikan repo ini ke GitHub dulu.');
  if (!t.account) throw new UserError('Pilih akun untuk repo ini dulu di bagian atas.');
  return t;
}
/** Branch salinan pull request orang lain: nomornya, dan commit yang terakhir diambil. */
async function prOf(dir, branch) {
  const [number, sha] = (await git(dir, ['config', '--local', '--get', `branch.${branch}.ninegitpr`])).out.split(' ');
  return sha ? { number: +number, sha } : null;
}
const TEMPLATES = ['.github', '', 'docs'].map((d) => path.join(d, 'pull_request_template.md'));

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
    const [i, s, m, refs, last, saved] = await Promise.all([info(dir), status(dir), merging(dir),
      must(dir, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes/origin']), undoable(dir), stashes(dir)]);
    const names = refs.split(/\r?\n/).map((r) => r.replace(/^refs\/(heads|remotes\/origin)\//, '')).filter((n) => n && n !== 'HEAD');
    const [main, pr] = await Promise.all([mainBranch(dir), prOf(dir, s.branch)]);
    return { ...i, ...s, main, pr: pr?.number ?? null, merging: m, stashes: saved.map(({ hash, at, branch }) => ({ hash, at, branch })), undo: m || !last ? null : { hash: last.hash, title: last.message.split('\n')[0] }, branches: [...new Set([s.branch, ...names])] };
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
          const unsent = !s.upstream && !s.unborn && !!(await remoteUrl(dir)) && !(await prOf(dir, s.branch));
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
    if (await prOf(dir, s.branch)) throw new UserError('Branch ini salinan pull request orang lain. Buat branch baru dari sini kalau mau mengirim perubahan sendiri.');
    return s.upstream ? ['push'] : ['push', '-u', 'origin', 'HEAD'];
  }),
  async repoAbortMerge({ path: p }) { await must(known(p), ['merge', '--abort']); },

  /** Pindah branch. Dengan stash, perubahan ditinggal sebagai simpanan di branch lama. */
  async repoBranch({ path: p, name, create, stash }) {
    const dir = known(p);
    name = await branchName(dir, name);
    const saved = stash === true ? await stashSave(dir) : null;
    const r = await git(dir, ['switch', ...(create ? ['-c'] : []), name]);
    if (!r.code) return;
    if (saved) await stashPop(dir, saved);
    throw new UserError(explain(r));
  },
  async repoBranches({ path: p }) {
    const dir = known(p);
    const [current, main, out] = await Promise.all([currentBranch(dir), mainBranch(dir),
      must(dir, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%1f%(upstream)%1f%(upstream:track,nobracket)%1f%(committerdate:iso-strict)', 'refs/heads', 'refs/remotes/origin'])]);
    const local = [], remote = [];
    for (const l of lines(out)) {
      const [ref, upstream, track, at] = l.split('\x1f'), name = ref.replace(/^refs\/(heads|remotes\/origin)\//, '');
      if (name === 'HEAD') continue;
      if (ref.startsWith('refs/heads/')) local.push({ name, at, local: true, current: name === current, main: name === main, upstream: !!upstream && track !== 'gone', gone: track === 'gone', ahead: +(track.match(/ahead (\d+)/)?.[1] ?? 0), behind: +(track.match(/behind (\d+)/)?.[1] ?? 0) });
      else remote.push({ name, at, local: false, main: name === main });
    }
    return { current, branches: [...local, ...remote.filter((r) => !local.some((b) => b.name === r.name))] };
  },
  /** Yang akan terjadi bila branch digabung ke branch sekarang. */
  async repoMergeInfo({ path: p, name }) {
    const dir = known(p), ref = await mergeRef(dir, name);
    return { count: +await must(dir, ['rev-list', '--count', 'HEAD..' + ref]), conflicts: await clashes(dir, ref) };
  },
  async repoMerge({ path: p, name, into }) {
    const dir = known(p), ref = await mergeRef(dir, name);
    await notMerging(dir);
    if (into !== await currentBranch(dir)) throw new UserError('Branch yang dibuka sudah berganti. Cek lagi, lalu ulangi.');
    // Tanpa ini, membatalkan merge bisa ikut menghapus perubahan yang belum di-commit.
    if ((await status(dir)).files.some((f) => f.xy !== '??')) throw new UserError('Commit atau simpan dulu perubahan yang ada, baru gabungkan branch.');
    const id = await identity(dir, (await info(dir)).account || core.load().default);
    const r = await git(dir, [...id, 'merge', '-m', `Merge branch '${ref.replace(/^refs\/(heads|remotes)\//, '')}'`, ref]);
    if (r.code) throw new UserError(explain(r));
  },
  async repoBranchRename({ path: p, name, to }) {
    const dir = known(p);
    name = await localBranch(dir, name);
    to = await branchName(dir, to);
    if (name === to) return { published: false };
    if (await exists(dir, 'refs/heads/' + to) || await exists(dir, 'refs/remotes/origin/' + to)) throw new UserError('Nama itu sudah dipakai branch lain.');
    if (name === await mainBranch(dir) && await remoteUrl(dir)) throw new UserError('Branch utama harus diganti namanya lewat GitHub.');
    const published = !(await git(dir, ['rev-parse', '-q', '--verify', name + '@{upstream}'])).code;
    await must(dir, ['branch', '-m', name, to]);
    if ((await git(dir, ['config', '--get', `branch.${to}.merge`])).out) await must(dir, ['branch', '--unset-upstream', to]);
    if (await prOf(dir, to)) await must(dir, ['config', '--local', '--unset', `branch.${to}.ninegitpr`]);
    return { published };
  },
  /** Berapa commit yang hanya ada di branch ini, sehingga hilang bila branch dihapus. */
  async repoBranchInfo({ path: p, name }) {
    const dir = known(p);
    name = await localBranch(dir, name);
    return { remote: await exists(dir, 'refs/remotes/origin/' + name), lost: await onlyHere(dir, name, false), lostAll: await onlyHere(dir, name, true) };
  },
  async repoBranchDelete({ path: p, name, remote, lost }) {
    const dir = known(p);
    name = await localBranch(dir, name);
    if (name === await currentBranch(dir)) throw new UserError('Pindah ke branch lain dulu sebelum menghapus branch ini.');
    if (name === await mainBranch(dir)) throw new UserError('Branch utama tidak bisa dihapus dari 9git.');
    if (await onlyHere(dir, name, remote === true) > (Number(lost) || 0)) throw new UserError('Branch ini punya commit yang belum ada di tempat lain. Cek lagi sebelum menghapusnya.');
    const hash = await must(dir, ['rev-parse', '--short', 'refs/heads/' + name]);
    if (remote === true) await network(p, () => ['push', 'origin', '--delete', 'refs/heads/' + name]);
    await must(dir, ['branch', '-D', name]);
    return { hash };
  },

  async repoStash({ path: p }) { await stashSave(known(p)); },
  async repoStashes({ path: p }) {
    const dir = known(p);
    return { stashes: await Promise.all((await stashes(dir)).map(async ({ ref, ...s }) =>
      ({ ...s, files: (await stashGit(dir, ['show', '--include-untracked', '--name-only', '-z', ref])).out.split('\0').filter(Boolean) }))) };
  },
  /** Kembalikan simpanan ke branch sekarang, atau ke branch baru dari titik awalnya sehingga tidak mungkin bentrok. */
  async repoStashPop({ path: p, hash, branch }) {
    const dir = known(p);
    if (!branch) return stashPop(dir, hash);
    branch = await branchName(dir, branch);
    await notMerging(dir);
    if ((await status(dir)).files.length) throw new UserError('Commit atau simpan dulu perubahan yang ada.');
    if (await exists(dir, 'refs/heads/' + branch)) throw new UserError('Nama itu sudah dipakai branch lain.');
    const r = await stashGit(dir, ['branch', branch, (await stashOf(dir, hash)).ref]);
    if (r.code) throw new UserError(explain(r));
  },
  async repoStashDrop({ path: p, hash }) {
    const dir = known(p);
    await must(dir, ['stash', 'drop', '-q', (await stashOf(dir, hash)).ref]);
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
    const made = await core.api('/user/repos', await core.tokenOf(username), { name, private: priv !== false })
      .catch((e) => { throw e.status === 422 ? new UserError('GitHub menolak: nama repo sudah dipakai atau tidak valid.') : e; });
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

  pullList: async ({ path: p }) => pulls.list(await onGitHub(p)),
  pullInfo: async ({ path: p, number }) => pulls.detail(await onGitHub(p), number),
  pullDiff: async ({ path: p, number }) => pulls.diff(await onGitHub(p), number),
  async pullOpen({ path: p, number }) {
    const { home } = await pulls.open(await onGitHub(p));
    openWeb(`https://github.com/${home.base}/pull/${pulls.checkNumber(number)}`);
  },
  /** Isian awal untuk pull request baru dari branch sekarang. */
  async pullPrep({ path: p }) {
    const t = await onGitHub(p), { dir } = t;
    const [b, s] = await Promise.all([pulls.branches(t), status(dir)]);
    const from = 'refs/remotes/origin/' + b.main;
    const log = await exists(dir, from) ? (await git(dir, ['log', '-2', '--format=%s%x1f%b%x1e', from + '..HEAD'])).out.split('\x1e').map((x) => x.trim()).filter(Boolean) : [];
    const [title, body] = log.length === 1 ? log[0].split('\x1f') : [s.branch.split('/').pop().replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase()), ''];
    const file = TEMPLATES.map((f) => path.join(dir, f)).find((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile());
    const template = file ? fs.readFileSync(file, 'utf8').slice(0, 20_000) : '';
    return { ...b, title, body: [body?.trim(), template.trim()].filter(Boolean).join('\n\n') };
  },
  async pullCreate({ path: p, title, body, base, draft, branch }) {
    const t = await onGitHub(p), { dir } = t;
    title = String(title ?? '').trim();
    if (!title) throw new UserError('Isi judulnya dulu.');
    base = await branchName(dir, base);
    const s = await status(dir);
    if (s.unborn || s.branch === '(detached)') throw new UserError('Pilih branch yang sudah punya commit dulu.');
    if (s.branch !== branch) throw new UserError('Branch yang dibuka sudah berganti. Cek lagi, lalu ulangi.');
    if (s.behind) throw new UserError('Ada commit baru di GitHub untuk branch ini. Klik Pull dulu.');
    if (s.branch === base && !(await pulls.open(t)).home.fork) throw new UserError('Pull request harus dari branch yang berbeda dengan tujuannya.');
    if (s.ahead || !s.upstream) await actions.repoPush({ path: dir });
    const head = (await must(dir, ['config', '--get', `branch.${s.branch}.merge`])).replace(/^refs\/heads\//, '');
    return pulls.create(t, { title, body: String(body ?? ''), base, draft: draft === true, head });
  },
  async pullMerge({ path: p, number, sha, method }) {
    await pulls.merge(await onGitHub(p), { number, sha: String(sha ?? ''), method });
    // Sudah tergabung di GitHub; gagal mengambil kabar terbaru tidak mengubah itu.
    await actions.repoFetch({ path: p }).catch(() => {});
  },
  /** Buka isi pull request di laptop. Dari luar repo ini, isinya disalin ke branch pr-<nomor>. */
  async pullCheckout({ path: p, number, stash }) {
    const t = await onGitHub(p), { dir } = t, { gh, home } = await pulls.open(t);
    await notMerging(dir);
    const pr = await gh(`/repos/${home.base}/pulls/${pulls.checkNumber(number)}`);
    if (pr.state === 'open' && pr.head.repo?.full_name === home.own) {
      await actions.repoFetch({ path: dir });
      await actions.repoBranch({ path: dir, name: pr.head.ref, stash });
      return { branch: pr.head.ref };
    }
    const name = 'pr-' + number, https = `https://github.com/${home.base}.git`;
    const r = await git(dir, [...asAccount(https, t.account), 'fetch', '--no-tags', https, `refs/pull/${number}/head`]);
    if (r.code) throw new UserError(explain(r, t.account));
    const sha = await must(dir, ['rev-parse', 'FETCH_HEAD']);
    const mark = () => must(dir, ['config', '--local', `branch.${name}.ninegitpr`, `${number} ${sha}`]);
    if (await exists(dir, 'refs/heads/' + name)) {
      const last = await prOf(dir, name), tip = await must(dir, ['rev-parse', 'refs/heads/' + name]);
      if (!last) throw new UserError(`Nama branch ${name} sudah dipakai. Ganti dulu namanya lewat Kelola branch.`);
      // Kontributor bisa menulis ulang commit-nya, jadi branch digeser, bukan di-merge. Commit buatan sendiri tidak boleh ikut hilang.
      if (tip !== last.sha && tip !== sha) throw new UserError(`Branch ${name} berisi commit Anda sendiri, jadi tidak diperbarui. Ganti dulu namanya lewat Kelola branch.`);
      if (name === await currentBranch(dir)) {
        const moved = await git(dir, ['reset', '--keep', sha]);
        if (moved.code) throw new UserError('Perubahan yang belum di-commit akan tertimpa. Commit atau simpan dulu, lalu coba lagi.');
        await mark();
        return { branch: name };
      }
      await must(dir, ['branch', '-f', name, sha]);
    } else await must(dir, ['branch', '--no-track', name, sha]);
    await mark();
    await actions.repoBranch({ path: dir, name, stash });
    return { branch: name };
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
/** Branch di laptop didahulukan; yang hanya ada di GitHub dipakai dari hasil fetch terakhir. */
async function mergeRef(dir, name) {
  name = await branchName(dir, name);
  if (name === await currentBranch(dir)) throw new UserError('Pilih branch lain, bukan yang sedang dibuka.');
  for (const ref of ['refs/heads/' + name, 'refs/remotes/origin/' + name]) if (await exists(dir, ref)) return ref;
  throw new UserError('Branch tidak ditemukan.');
}
async function onlyHere(dir, name, alsoRemote) {
  return +await must(dir, ['rev-list', '--count', 'refs/heads/' + name, '--not', '--exclude=' + name, '--branches', ...(alsoRemote ? ['--exclude=origin/' + name] : []), '--remotes']);
}
