// Alur commit/push/pull dengan Git asli. "GitHub" diganti folder lokal lewat insteadOf.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), '9git-')));
const hub = path.join(tmp, 'hub').replaceAll('\\', '/');
Object.assign(process.env, {
  NINEGIT_HOME: path.join(tmp, 'home'), GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'),
  GCM_CREDENTIAL_STORE: 'plaintext', GCM_PLAINTEXT_STORE_PATH: path.join(tmp, 'store'), GCM_INTERACTIVE: 'never',
  NINEGIT_TRASH: path.join(tmp, 'sampah'),
});
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, `[url "file:///${hub}/"]\n\tinsteadOf = https://github.com/\n[core]\n\tautocrlf = false\n`);
const core = await import('../src/core.js');
const { actions: a } = await import('../src/repos.js');
const { createShortcut } = await import('../src/desktop.js');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const git = async (cwd, ...args) => (await core.run('git', args, { cwd })).out;

test('alur lengkap', async () => {
  core.save({ default: null, rules: [], repos: [], cloneDir: path.join(tmp, 'klon'), accounts: [
    { username: 'alice', name: 'Alice', email: 'alice@x.id' }, { username: 'bob', name: 'Bob', email: 'bob@x.id' }] });
  const dir = path.join(tmp, 'proyek satu');
  fs.mkdirSync(dir);
  await a.repoInit({ path: dir });
  const write = (f, t) => fs.writeFileSync(path.join(dir, f), t);
  const st = () => a.repoStatus({ path: dir });
  write('a.txt', 'satu\n'); write('é [b].txt', 'dua\n'); write('tunda.txt', 'x\n');
  let s = await st();
  assert.ok(s.unborn && s.branch === 'main' && !s.remote);
  assert.deepEqual(s.files.map((f) => f.path).sort(), ['a.txt', 'tunda.txt', 'é [b].txt'].sort());
  assert.match((await a.repoDiff({ path: dir, file: 'é [b].txt' })).diff, /\+dua/);

  await git(tmp, 'init', '-q', '--bare', '-b', 'main', path.join(hub, 'kantor/web.git'));
  await git(dir, 'remote', 'add', 'origin', 'git@github.com:kantor/web.git');
  assert.ok((await st()).ssh);
  await a.repoHttps({ path: dir });
  await assert.rejects(a.repoPush({ path: dir }), /Pilih akun/);
  await a.repoAccount({ path: dir, username: 'bob' });
  assert.equal((await st()).account, 'bob');

  await a.repoCommit({ path: dir, files: ['a.txt', 'é [b].txt'], message: 'awal' });
  s = await st();
  assert.deepEqual(s.files.map((f) => f.path), ['tunda.txt']);
  assert.equal(await git(dir, 'log', '-1', '--format=%ae|%cn'), 'bob@x.id|Bob');
  await a.repoPush({ path: dir });
  s = await st();
  assert.ok(s.upstream && s.ahead === 0);

  // hapus file, termasuk yang sudah di-stage dari terminal
  await git(dir, 'rm', '-q', 'a.txt');
  assert.equal((await st()).files.find((f) => f.path === 'a.txt').kind, 'hapus');
  await a.repoCommit({ path: dir, files: ['a.txt'], message: 'hapus' });
  assert.equal((await st()).ahead, 1);
  await a.repoPush({ path: dir });

  // clone kedua mendorong perubahan yang bentrok
  const { path: two } = await a.clone({ url: 'kantor/web', username: 'alice' });
  assert.equal((await a.repoStatus({ path: two })).account, 'alice');
  fs.writeFileSync(path.join(two, 'é [b].txt'), 'versi alice\n');
  await a.repoCommit({ path: two, files: ['é [b].txt'], message: 'alice' });
  await a.repoPush({ path: two });
  write('é [b].txt', 'versi bob\n');
  await a.repoCommit({ path: dir, files: ['é [b].txt'], message: 'bob' });
  await assert.rejects(a.repoPush({ path: dir }), /Klik Pull/);
  assert.equal((await st()).behind, 1);
  await assert.rejects(a.repoPull({ path: dir }), /konflik/);
  s = await st();
  assert.ok(s.merging && s.files.some((f) => f.kind === 'konflik'));
  const every = s.files.map((f) => f.path);
  await assert.rejects(a.repoCommit({ path: dir, files: every, message: 'm' }), /tanda konflik/);
  await a.repoAbortMerge({ path: dir });
  assert.ok(!(await st()).merging);
  await assert.rejects(a.repoPull({ path: dir }), /konflik/);
  write('é [b].txt', 'gabungan\n');
  await a.repoCommit({ path: dir, files: every, message: 'gabung' });
  await a.repoPush({ path: dir });
  s = await st();
  assert.ok(!s.merging && !s.ahead && !s.behind);

  await a.repoBranch({ path: dir, name: 'fitur/x', create: true });
  s = await st();
  assert.equal(s.branch, 'fitur/x');
  assert.ok(s.branches.includes('main'));
  await assert.rejects(a.repoBranch({ path: dir, name: '--orphan' }), /tidak valid/);
  assert.equal((await a.repoLog({ path: dir })).commits[0].subject, 'gabung');
  const [last] = (await a.repoLog({ path: dir })).commits;
  assert.match((await a.repoShow({ path: dir, hash: last.hash })).diff, /\+gabungan/);
  await assert.rejects(a.repoShow({ path: dir, hash: '--output=x' }), /tidak valid/);
  await assert.rejects(a.repoStatus({ path: tmp }), /tidak ada di daftar/);
  a.repoForget({ path: dir });
  assert.ok(fs.existsSync(dir));
});

test('buang perubahan dan tanda repo', async () => {
  fs.mkdirSync(process.env.NINEGIT_TRASH);
  const dir = path.join(tmp, 'buang');
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
  await git(dir, 'init', '-q', '-b', 'main');
  core.save({ default: null, rules: [], accounts: [], repos: [dir, path.join(tmp, 'tidak-ada')] });
  const write = (f, t) => fs.writeFileSync(path.join(dir, f), t);
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  const badge = async () => (await a.repoBadges()).badges[dir];
  for (const f of ['ubah.txt', 'hapus.txt', 'biarkan.txt', 'sub/[x] é.txt', 'lepas.txt']) write(f, 'asli\n');
  await git(dir, 'add', '.');
  await git(dir, '-c', 'user.name=a', '-c', 'user.email=a@a', 'commit', '-qm', 'x');
  assert.deepEqual(await badge(), { dirty: false, ahead: 0, behind: 0, unsent: false });
  write('ubah.txt', 'baru\n'); write('biarkan.txt', 'penting\n'); write('sub/[x] é.txt', 'baru\n');
  fs.rmSync(path.join(dir, 'hapus.txt'));
  write('untracked.txt', 'u\n'); write('staged.txt', 's\n');
  await git(dir, 'add', 'staged.txt', 'ubah.txt');
  await git(dir, 'rm', '-q', '--cached', 'lepas.txt');
  assert.equal((await badge()).dirty, true);
  await a.repoDiscard({ path: dir, files: ['ubah.txt', 'hapus.txt', 'sub/[x] é.txt', 'untracked.txt', 'staged.txt', 'lepas.txt', '../luar.txt'] });
  assert.deepEqual((await a.repoStatus({ path: dir })).files.map((f) => f.path), ['biarkan.txt']);
  for (const f of ['ubah.txt', 'hapus.txt', 'sub/[x] é.txt', 'lepas.txt']) assert.equal(read(f), 'asli\n', f);
  assert.equal(read('biarkan.txt'), 'penting\n');
  assert.deepEqual(fs.readdirSync(process.env.NINEGIT_TRASH).sort(), ['[x] é.txt', 'lepas.txt', 'staged.txt', 'ubah.txt', 'untracked.txt'].sort());
  assert.equal(fs.readFileSync(path.join(process.env.NINEGIT_TRASH, 'ubah.txt'), 'utf8'), 'baru\n');
  fs.mkdirSync(path.join(dir, 'dalam')); await git(path.join(dir, 'dalam'), 'init', '-q');
  fs.writeFileSync(path.join(dir, 'dalam/f'), '1');
  const nested = (await a.repoStatus({ path: dir })).files.find((f) => f.path.startsWith('dalam'));
  await assert.rejects(a.repoDiscard({ path: dir, files: [nested.path] }), /tidak dibuang/);
  await assert.rejects(a.repoDiscard({ path: dir, files: ['ubah.txt'] }), /tidak punya perubahan/);
});

test('batalkan commit terakhir', async () => {
  const dir = path.join(tmp, 'batal');
  fs.mkdirSync(dir);
  await git(dir, 'init', '-q', '-b', 'main');
  await git(dir, 'config', 'user.email', 'a@a'); await git(dir, 'config', 'user.name', 'a');
  core.save({ default: null, rules: [], accounts: [], repos: [dir] });
  const st = () => a.repoStatus({ path: dir });
  const add = async (f, m) => { fs.writeFileSync(path.join(dir, f), f); await a.repoCommit({ path: dir, files: [f], message: m }); };
  await add('a.txt', 'satu');
  await add('b.txt', 'dua\n\nrincian');
  let s = await st();
  assert.equal(s.undo.title, 'dua');
  await assert.rejects(a.repoUndo({ path: dir, hash: '0'.repeat(40) }), /tidak bisa dibatalkan/);
  assert.equal((await a.repoUndo({ path: dir, hash: s.undo.hash })).message, 'dua\n\nrincian');
  s = await st();
  assert.deepEqual(s.files.map((f) => f.path), ['b.txt']);
  await a.repoCommit({ path: dir, files: ['b.txt'], message: 'dua lagi' });
  await a.repoUndo({ path: dir, hash: (await st()).undo.hash });
  await a.repoUndo({ path: dir, hash: (await st()).undo.hash }); // commit pertama
  s = await st();
  assert.ok(s.unborn && !s.undo && s.files.length === 2);
  await a.repoCommit({ path: dir, files: ['a.txt', 'b.txt'], message: 'ulang' });
  await git(tmp, 'init', '-q', '--bare', path.join(tmp, 'batal.git'));
  await git(dir, 'remote', 'add', 'origin', path.join(tmp, 'batal.git'));
  await git(dir, 'push', '-q', '-u', 'origin', 'main');
  assert.equal((await st()).undo, null); // sudah di-push
});

test('ikon Desktop', async () => {
  await createShortcut(tmp);
  assert.ok(fs.existsSync(path.join(tmp, '9git.lnk')));
});

test('folder tanpa Git', async () => {
  core.save({ ...core.load(), accounts: [{ username: 'bob', name: 'Bob', email: 'bob@x.id' }] });
  const root = path.join(tmp, 'polos'), dir = path.join(root, 'app'), zip = path.join(root, 'zip');
  for (const d of [dir, zip, path.join(root, 'a/b/dalam'), path.join(root, 'node_modules/x/.git')]) fs.mkdirSync(d, { recursive: true });
  await git(path.join(root, 'a/b/dalam'), 'init', '-q');
  const plan = await a.repoCheck({ path: root });
  assert.deepEqual(plan.inside, [path.join(root, 'a', 'b', 'dalam')]);
  assert.ok(!plan.tooBroad && plan.noIgnore);
  await a.repoAdd({ paths: plan.inside });
  assert.deepEqual((await a.repoCheck({ path: root })).inside, []);
  assert.throws(() => a.repoAdd({ paths: [dir] }), /tidak ditemukan/);

  // folder umum ditolak
  for (const d of [os.homedir(), path.dirname(os.homedir()), path.parse(tmp).root, path.join(os.homedir(), 'Downloads')]) {
    if (fs.existsSync(d)) await assert.rejects(a.repoInit({ path: d }), /terlalu umum|sudah memakai/);
  }

  // repo baru: .gitignore dibuat, yang sudah ada tidak ditimpa
  fs.writeFileSync(path.join(dir, '.env'), 'RAHASIA=1'); fs.writeFileSync(path.join(dir, 'x.js'), '1');
  await a.repoInit({ path: dir, ignore: true });
  assert.deepEqual((await a.repoStatus({ path: dir })).files.map((f) => f.path).sort(), ['.gitignore', 'x.js']);
  await assert.rejects(a.repoInit({ path: dir }), /sudah memakai Git/);

  // .git hilang: ditandai, dan Git tidak naik ke repo induk
  await git(root, 'init', '-q');
  fs.rmSync(path.join(dir, '.git'), { recursive: true, force: true });
  assert.ok((await a.repoList()).repos.find((r) => r.path === dir).noGit);
  await assert.rejects(a.repoStatus({ path: dir }), /tidak memakai Git/);
  fs.writeFileSync(path.join(dir, '.gitignore'), 'punyaku');
  await a.repoInit({ path: dir, ignore: true });
  assert.equal(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), 'punyaku');

  // sambungkan ke repo yang sudah ada tanpa mengubah file
  await git(tmp, 'init', '-q', '--bare', '-b', 'utama', path.join(hub, 'kantor/lama.git'));
  const src = path.join(tmp, 'sumber');
  await git(tmp, 'clone', '-q', 'https://github.com/kantor/lama.git', src);
  fs.writeFileSync(path.join(src, 'sama.txt'), 's\n'); fs.writeFileSync(path.join(src, 'beda.txt'), 'asli\n');
  await git(src, 'add', '-A'); await git(src, '-c', 'user.name=x', '-c', 'user.email=x@x.id', 'commit', '-qm', 'awal'); await git(src, 'push', '-q', 'origin', 'HEAD:utama');
  fs.writeFileSync(path.join(zip, 'sama.txt'), 's\n'); fs.writeFileSync(path.join(zip, 'beda.txt'), 'punyaku\n');
  await assert.rejects(a.repoConnect({ path: zip, url: 'kantor/tidak-ada', username: 'bob' }));
  assert.ok(!fs.existsSync(path.join(zip, '.git')));
  await a.repoConnect({ path: zip, url: 'https://github.com/kantor/lama', username: 'bob' });
  const s = await a.repoStatus({ path: zip });
  assert.deepEqual([s.branch, s.upstream, s.ahead, s.account, s.files.map((f) => f.path)], ['utama', true, 0, 'bob', ['beda.txt']]);
  assert.equal(fs.readFileSync(path.join(zip, 'beda.txt'), 'utf8'), 'punyaku\n');
});
