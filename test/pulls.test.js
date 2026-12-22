// Pull request dengan Git asli dan API GitHub tiruan.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), '9git-')));
const hub = path.join(tmp, 'hub').replaceAll('\\', '/');
Object.assign(process.env, { NINEGIT_HOME: path.join(tmp, 'home'), GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'), GCM_INTERACTIVE: 'never' });
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, `[url "file:///${hub}/"]\n\tinsteadOf = https://github.com/\n[core]\n\tautocrlf = false\n[user]\n\tname = Tes\n\temail = tes@x.id\n[credential]\n\thelper =\n\thelper = "!f() { echo password=token-palsu; }; f"\n`);
const core = await import('../src/core.js');
const { actions: a } = await import('../src/repos.js');
const { checksOf } = await import('../src/pulls.js');
const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; fs.rmSync(tmp, { recursive: true, force: true }); });
core.save({ default: 'alice', rules: [{ target: 'kantor', username: 'alice' }], repos: [], accounts: [{ username: 'alice', name: 'Alice', email: 'alice@x.id' }] });

const seen = [], routes = {};
globalThis.fetch = async (url, { method, headers, body }) => {
  const at = url.replace('https://api.github.com', '');
  assert.ok(url.startsWith('https://api.github.com/') && headers.Authorization === 'Bearer token-palsu');
  seen.push([method, at, body && JSON.parse(body)]);
  const hit = routes[method + ' ' + at.split('?')[0]];
  const [status, data] = hit ? hit(headers) : [404, { message: 'Not Found' }];
  return new Response(typeof data === 'string' ? data : JSON.stringify(data), { status });
};
const repoJson = (full_name, more) => ({ full_name, default_branch: 'main', fork: false, permissions: { push: true }, allow_merge_commit: true, allow_squash_merge: true, allow_rebase_merge: false, ...more });
const pull = (number, from, ref, sha, more) => ({ number, title: 'PR ' + number, state: 'open', user: { login: 'bob' }, updated_at: '2026-01-01T00:00:00Z', base: { ref: 'main' }, head: { ref, sha, repo: from && { full_name: from } }, mergeable: true, mergeable_state: 'clean', body: null, commits: 1, changed_files: 1, additions: 1, deletions: 0, ...more });
const last = (method, repo) => seen.findLast((s) => s[0] === method && s[1].startsWith('/repos/' + repo));

async function repo(name) {
  const p = path.join(tmp, name), bare = path.join(hub, 'kantor', name + '.git');
  fs.mkdirSync(p);
  await a.repoInit({ path: p });
  await core.run('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  const git = async (...args) => { const r = await core.run('git', args, { cwd: p }); assert.equal(r.code, 0, r.err); return r.out; };
  const st = () => a.repoStatus({ path: p });
  const commit = async (f, t, message) => { fs.writeFileSync(path.join(p, f), t); await a.repoCommit({ path: p, files: (await st()).files.map((x) => x.path), message }); };
  await commit('a.txt', 'satu\n', 'awal');
  await git('remote', 'add', 'origin', `https://github.com/kantor/${name}.git`);
  await a.repoPush({ path: p });
  return { p, git, st, commit, read: (f) => fs.readFileSync(path.join(p, f), 'utf8') };
}

// Tiap tes memakai repo sendiri, jadi aman berjalan bersamaan.
describe('pull request', { concurrency: true }, () => {
test('buat dan gabungkan pull request', async () => {
  const { p, git, st, commit } = await repo('web');
  routes['GET /repos/kantor/web'] = () => [200, repoJson('kantor/web')];
  routes['GET /repos/kantor/web/branches'] = () => [200, [{ name: 'dev' }, { name: 'main' }]];
  routes['POST /repos/kantor/web/pulls'] = () => [201, { number: 7 }];
  const make = (more) => a.pullCreate({ path: p, title: 'Judul', body: 'Isi', base: 'main', branch: 'perbaiki-login', ...more });
  await assert.rejects(make({ branch: 'main' }), /branch yang berbeda/);
  await a.repoBranch({ path: p, name: 'perbaiki-login', create: true });
  let d = await a.pullPrep({ path: p });
  assert.deepEqual([d.base, d.main, d.branches, d.title, d.body], ['kantor/web', 'main', ['main', 'dev'], 'Perbaiki login', '']);
  await git('commit', '-q', '--allow-empty', '-m', 'Tambah b', '-m', 'Alasannya');
  fs.mkdirSync(path.join(p, '.github')); fs.writeFileSync(path.join(p, '.github/pull_request_template.md'), '## Cek\n');
  d = await a.pullPrep({ path: p });
  assert.deepEqual([d.title, d.body], ['Tambah b', 'Alasannya\n\n## Cek']);
  await assert.rejects(make({ title: ' ' }), /judul/);
  await assert.rejects(make({ branch: 'main' }), /sudah berganti/);
  assert.equal(last('POST', 'kantor/web'), undefined);

  // commit yang belum di-push ikut terkirim
  assert.deepEqual(await make(), { number: 7 });
  assert.deepEqual(last('POST', 'kantor/web')[2], { title: 'Judul', body: 'Isi', base: 'main', draft: false, head: 'perbaiki-login' });
  const s = await st();
  assert.deepEqual([s.upstream, s.ahead, s.main, s.pr], [true, 0, 'main', null]);
  routes['POST /repos/kantor/web/pulls'] = () => [422, { message: 'Validation Failed', errors: [{ message: 'A pull request already exists for kantor:x.' }] }];
  await assert.rejects(make(), /sudah punya pull request/);
  routes['POST /repos/kantor/web/pulls'] = () => [403, { message: 'Resource protected' }];
  await assert.rejects(make(), /alice tidak punya izin.*Resource protected/);

  // daftar, detail, dan penggabungan
  routes['GET /repos/kantor/web/pulls'] = () => [200, [pull(7, 'kantor/web', 'perbaiki-login', 'abc'), pull(8, null, 'x', 'def', { user: null, draft: true })]];
  const { pulls } = await a.pullList({ path: p });
  assert.deepEqual(pulls.map((x) => [x.number, x.own, x.outside, x.draft, x.by]), [[7, true, false, false, 'bob'], [8, false, true, true, 'akun terhapus']]);
  let asked = 0;
  routes['GET /repos/kantor/web/pulls/7'] = (h) => h.Accept.endsWith('.diff') ? [200, 'diff --git a/b b/b\n'] : [200, pull(7, 'kantor/web', 'perbaiki-login', 'abc', { mergeable: asked++ ? false : null })];
  routes['GET /repos/kantor/web/commits/abc/check-runs'] = () => [200, { check_runs: [{ name: 'tes', status: 'completed', conclusion: 'failure' }] }];
  const info = await a.pullInfo({ path: p, number: 7 });
  assert.deepEqual([asked, info.conflict, info.push, info.methods, info.checks], [2, true, true, ['merge', 'squash'], { state: 'gagal', total: 1, bad: ['tes'], running: 0 }]);
  assert.match((await a.pullDiff({ path: p, number: 7 })).diff, /^diff/);
  await assert.rejects(a.pullInfo({ path: p, number: '7/../8' }), /tidak valid/);
  await assert.rejects(a.pullMerge({ path: p, number: 7, sha: 'abc', method: 'rebase' }), /tidak diizinkan/);
  routes['PUT /repos/kantor/web/pulls/7/merge'] = () => [409, { message: 'Head branch was modified. Review and try the merge again.' }];
  await assert.rejects(a.pullMerge({ path: p, number: 7, sha: 'abc', method: 'squash' }), /Ada commit baru/);
  routes['PUT /repos/kantor/web/pulls/7/merge'] = () => [200, { merged: true }];
  await a.pullMerge({ path: p, number: 7, sha: 'abc', method: 'squash' });
  assert.deepEqual(last('PUT', 'kantor/web')[2], { sha: 'abc', merge_method: 'squash' });
});

test('coba pull request di laptop', async () => {
  const { p, git, st, commit, read } = await repo('app');
  routes['GET /repos/kantor/app'] = () => [200, repoJson('kantor/app')];
  const send = async (text, base = 'main') => { // kontributor mengirim (atau menulis ulang) isi PR
    await git('switch', '-q', '--detach', base);
    fs.writeFileSync(path.join(p, 'b.txt'), text); await git('add', 'b.txt'); await git('-c', 'user.name=B', '-c', 'user.email=b@x.id', 'commit', '-q', '-m', text);
    await git('push', '-q', '-f', 'origin', 'HEAD:refs/pull/5/head'); await git('switch', '-q', 'main');
  };
  await send('v1');
  routes['GET /repos/kantor/app/pulls/5'] = () => [200, pull(5, 'bob/app', 'main', 'x')];
  assert.deepEqual(await a.pullCheckout({ path: p, number: 5 }), { branch: 'pr-5' });
  let s = await st();
  assert.deepEqual([s.branch, s.pr, s.upstream, read('b.txt')], ['pr-5', 5, false, 'v1']);
  assert.equal((await a.repoBadges()).badges[p].unsent, false);
  await assert.rejects(a.repoPush({ path: p }), /salinan pull request/);

  // versi yang ditulis ulang tetap bisa diambil, dari dalam maupun luar branch-nya
  await send('v2'); await a.pullCheckout({ path: p, number: 5 }); assert.equal(read('b.txt'), 'v2');
  const v2 = await git('rev-parse', 'HEAD');
  await send('v3'); await git('switch', '-q', 'pr-5'); assert.equal(await git('rev-parse', 'HEAD'), v2);
  fs.writeFileSync(path.join(p, 'b.txt'), 'belum di-commit');
  await assert.rejects(a.pullCheckout({ path: p, number: 5 }), /akan tertimpa/);
  assert.equal(read('b.txt'), 'belum di-commit');
  await git('restore', 'b.txt');
  await a.pullCheckout({ path: p, number: 5 }); assert.equal(read('b.txt'), 'v3');

  // commit sendiri tidak hilang
  await commit('c.txt', 'c\n', 'punya saya');
  await assert.rejects(a.pullCheckout({ path: p, number: 5 }), /commit Anda sendiri/);
  await a.repoBranchRename({ path: p, name: 'pr-5', to: 'lanjutan' });
  assert.equal((await st()).pr, null);
  await a.repoPush({ path: p });
  await git('branch', 'pr-5', 'main');
  await assert.rejects(a.pullCheckout({ path: p, number: 5 }), /sudah dipakai/);

  // PR dari repo yang sama membuka branch aslinya
  await git('switch', '-q', 'main'); await git('branch', '-D', 'lanjutan');
  routes['GET /repos/kantor/app/pulls/6'] = () => [200, pull(6, 'kantor/app', 'lanjutan', 'x')];
  assert.deepEqual(await a.pullCheckout({ path: p, number: 6 }), { branch: 'lanjutan' });
  s = await st();
  assert.deepEqual([s.branch, s.upstream, s.pr], ['lanjutan', true, null]);
});

test('fork mengirim ke repo asal', async () => {
  const { p, commit } = await repo('forkku');
  routes['GET /repos/kantor/forkku'] = () => [200, repoJson('kantor/forkku', { fork: true, parent: { full_name: 'asal/proyek' } })];
  routes['GET /repos/asal/proyek'] = () => [200, repoJson('asal/proyek', { permissions: { push: false } })];
  routes['POST /repos/asal/proyek/pulls'] = () => [201, { number: 1 }];
  await commit('b.txt', 'b\n', 'b');
  await a.pullCreate({ path: p, title: 'x', base: 'main', branch: 'main', draft: true });
  assert.deepEqual(last('POST', 'asal/proyek').slice(1), ['/repos/asal/proyek/pulls', { title: 'x', body: '', base: 'main', draft: true, head: 'kantor:main' }]);
});

test('ringkasan pemeriksaan', () => {
  assert.deepEqual(checksOf(undefined, undefined), { state: null, total: 0, bad: [], running: 0 });
  assert.deepEqual(checksOf([{ name: 'a', status: 'in_progress', conclusion: null }, { name: 'b', status: 'completed', conclusion: 'success' }], [{ context: 'c', state: 'success' }]), { state: 'jalan', total: 3, bad: [], running: 1 });
});
});
