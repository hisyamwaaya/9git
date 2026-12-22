// Stash, gabungkan branch, dan kelola branch dengan Git asli.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), '9git-')));
const hub = path.join(tmp, 'hub').replaceAll('\\', '/');
Object.assign(process.env, {
  NINEGIT_HOME: path.join(tmp, 'home'), GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'),
  GCM_CREDENTIAL_STORE: 'plaintext', GCM_PLAINTEXT_STORE_PATH: path.join(tmp, 'store'), GCM_INTERACTIVE: 'never',
});
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, `[url "file:///${hub}/"]\n\tinsteadOf = https://github.com/\n[core]\n\tautocrlf = false\n`);
const core = await import('../src/core.js');
const { actions: a } = await import('../src/repos.js');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
core.save({ default: 'alice', rules: [{ target: 'kantor', username: 'alice' }], repos: [], accounts: [{ username: 'alice', name: 'Alice', email: 'alice@x.id' }] });

async function repo(name) {
  const path_ = path.join(tmp, name);
  fs.mkdirSync(path_);
  await a.repoInit({ path: path_ });
  const git = async (...args) => (await core.run('git', args, { cwd: path_ })).out;
  const write = (f, t) => fs.writeFileSync(path.join(path_, f), t);
  const read = (f) => { try { return fs.readFileSync(path.join(path_, f), 'utf8'); } catch { return null; } };
  const st = () => a.repoStatus({ path: path_ });
  const commit = async (message) => a.repoCommit({ path: path_, files: (await st()).files.map((f) => f.path), message });
  write('a.txt', 'satu\n'); await commit('awal');
  return { path: path_, git, write, read, st, commit, go: (b, more) => a.repoBranch({ path: path_, name: b, ...more }) };
}

// Tiap tes memakai repo sendiri, jadi aman berjalan bersamaan.
describe('branch', { concurrency: true }, () => {
test('stash', async () => {
  const r = await repo('stash'), { path: p } = r;
  await assert.rejects(a.repoStash({ path: p }), /Tidak ada perubahan/);
  await r.go('fitur', { create: true }); await r.go('main');
  r.write('a.txt', 'ubah\n'); r.write('baru [1].txt', 'baru\n');
  await r.go('fitur', { stash: true });
  let s = await r.st();
  assert.deepEqual([s.branch, s.files.length, s.stashes.map((x) => x.branch)], ['fitur', 0, ['main']]);
  assert.equal(r.read('baru [1].txt'), null);
  const [{ hash, files }] = (await a.repoStashes({ path: p })).stashes;
  assert.deepEqual(files.sort(), ['a.txt', 'baru [1].txt']);

  // file baru yang sudah ada lagi tidak ditimpa, dan tidak ada yang berubah sebagian
  r.write('baru [1].txt', 'lain\n');
  await assert.rejects(a.repoStashPop({ path: p, hash }), /akan tertimpa/);
  assert.deepEqual([r.read('a.txt'), r.read('baru [1].txt')], ['satu\n', 'lain\n']);
  fs.rmSync(path.join(p, 'baru [1].txt'));

  // bentrok dengan branch sekarang: ditolak utuh, lalu dibuka di branch baru
  r.write('a.txt', 'bentrok\n'); await r.commit('bentrok');
  await assert.rejects(a.repoStashPop({ path: p, hash }), /bentrok .* a\.txt/);
  s = await r.st();
  assert.deepEqual([s.files.length, s.stashes.length, r.read('a.txt')], [0, 1, 'bentrok\n']);
  await a.repoStashPop({ path: p, hash, branch: 'dari-simpanan' });
  s = await r.st();
  assert.deepEqual([s.branch, s.stashes.length, r.read('a.txt'), r.read('baru [1].txt')], ['dari-simpanan', 0, 'ubah\n', 'baru\n']);

  // gagal pindah: simpanan otomatis dikembalikan
  await assert.rejects(r.go('tidak-ada', { stash: true }));
  s = await r.st();
  assert.deepEqual([s.branch, s.stashes.length, r.read('a.txt'), r.read('baru [1].txt')], ['dari-simpanan', 0, 'ubah\n', 'baru\n']);

  await a.repoStash({ path: p });
  await a.repoStashPop({ path: p, hash: (await r.st()).stashes[0].hash });
  assert.equal(r.read('a.txt'), 'ubah\n');
  await a.repoStash({ path: p });
  await a.repoStashDrop({ path: p, hash: (await r.st()).stashes[0].hash });
  assert.equal((await r.st()).stashes.length, 0);
  await assert.rejects(a.repoStashDrop({ path: p, hash }), /sudah tidak ada/);
});

test('gabungkan branch', async () => {
  const r = await repo('merge'), { path: p } = r;
  await r.go('fitur', { create: true }); r.write('b.txt', 'b\n'); await r.commit('b');
  await r.go('bentrok', { create: true }); r.write('a.txt', 'versi bentrok\n'); await r.commit('c');
  await r.go('main'); r.write('c.txt', 'c\n'); await r.commit('d');
  assert.deepEqual(await a.repoMergeInfo({ path: p, name: 'fitur' }), { count: 1, conflicts: [] });
  r.write('a.txt', 'belum\n');
  await assert.rejects(a.repoMerge({ path: p, name: 'fitur', into: 'main' }), /Commit atau simpan/);
  await r.commit('versi main');
  await assert.rejects(a.repoMerge({ path: p, name: 'fitur', into: 'bentrok' }), /sudah berganti/);
  await a.repoMerge({ path: p, name: 'fitur', into: 'main' });
  assert.equal(r.read('b.txt'), 'b\n');
  assert.equal(await r.git('log', '-1', '--format=%ae|%s'), "alice@x.id|Merge branch 'fitur'");
  assert.deepEqual(await a.repoMergeInfo({ path: p, name: 'bentrok' }), { count: 1, conflicts: ['a.txt'] });
  await assert.rejects(a.repoMerge({ path: p, name: 'bentrok', into: 'main' }), /konflik/);
  assert.ok((await r.st()).merging);
  await assert.rejects(a.repoStash({ path: p }), /merge dulu/);
  await a.repoAbortMerge({ path: p });
  assert.equal(r.read('a.txt'), 'belum\n');
  await assert.rejects(a.repoMerge({ path: p, name: 'main', into: 'main' }), /branch lain/);
});

test('kelola branch', async () => {
  const r = await repo('kelola'), { path: p } = r;
  await core.run('git', ['init', '-q', '--bare', '-b', 'main', path.join(hub, 'kantor/kelola.git')]);
  await r.git('remote', 'add', 'origin', 'https://github.com/kantor/kelola.git');
  await a.repoPush({ path: p });
  await r.go('fitur', { create: true }); r.write('b.txt', 'b\n'); await r.commit('b'); await a.repoPush({ path: p });
  r.write('b.txt', 'c\n'); await r.commit('c');
  await assert.rejects(a.repoBranchDelete({ path: p, name: 'fitur', lost: 9 }), /Pindah ke branch lain/);
  await r.go('main');
  const list = (await a.repoBranches({ path: p })).branches;
  assert.deepEqual(list.map((b) => [b.name, b.current, b.main, b.upstream, b.ahead]).sort(), [['fitur', false, false, true, 1], ['main', true, true, true, 0]]);
  assert.deepEqual(await a.repoBranchInfo({ path: p, name: 'fitur' }), { remote: true, lost: 1, lostAll: 2 });
  await assert.rejects(a.repoBranchDelete({ path: p, name: 'fitur' }), /belum ada di tempat lain/);
  await assert.rejects(a.repoBranchDelete({ path: p, name: 'main', lost: 9 }), /branch/i);
  await assert.rejects(a.repoBranchRename({ path: p, name: 'main', to: 'x' }), /lewat GitHub/);
  await assert.rejects(a.repoBranchRename({ path: p, name: 'fitur', to: 'main' }), /sudah dipakai/);
  await assert.rejects(a.repoBranchRename({ path: p, name: 'fitur', to: '-x' }), /tidak valid/);

  // ganti nama melepas hubungan lama; push berikutnya membuat branch baru di GitHub
  assert.deepEqual(await a.repoBranchRename({ path: p, name: 'fitur', to: 'fitur-baru' }), { published: true });
  await r.go('fitur-baru'); assert.equal((await r.st()).upstream, false);
  await a.repoPush({ path: p }); await r.go('main');
  const onHub = async () => (await core.run('git', ['for-each-ref', '--format=%(refname:short)'], { cwd: path.join(hub, 'kantor/kelola.git') })).out.split(/\r?\n/);
  assert.deepEqual(await onHub(), ['fitur', 'fitur-baru', 'main']);
  await a.repoBranchDelete({ path: p, name: 'fitur-baru', remote: true, lost: 1 });
  assert.deepEqual(await onHub(), ['fitur', 'main']);
  assert.deepEqual((await a.repoBranches({ path: p })).branches.map((b) => [b.name, b.local]).sort(), [['fitur', false], ['main', true]]);
  await r.go('fitur'); assert.equal((await r.st()).upstream, true);
});
});
