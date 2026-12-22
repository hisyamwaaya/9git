// Memakai Git dan GCM asli, tetapi dengan config dan penyimpanan token sementara.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), '9git-'));
Object.assign(process.env, {
  NINEGIT_HOME: path.join(tmp, 'home dir'),
  GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'),
  GCM_CREDENTIAL_STORE: 'plaintext',
  GCM_PLAINTEXT_STORE_PATH: path.join(tmp, 'store'),
  GCM_INTERACTIVE: 'never',
  GIT_TERMINAL_PROMPT: '0',
});
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[user]\n\tname = Asli\n\temail = asli@x.id\n');
const core = await import('../src/core.js');
const { createServer, VERSION } = await import('../src/server.js');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const fill = async (p) => {
  const r = await core.run('git', ['credential', 'fill'], { cwd: tmp, input: `url=https://github.com/${p}\n\n` });
  return r.out.match(/^password=(.*)$/m)?.[1];
};
const emailFor = async (url) => {
  const dir = fs.mkdtempSync(path.join(tmp, 'repo-'));
  await core.run('git', ['init', '-q'], { cwd: dir });
  await core.run('git', ['remote', 'add', 'origin', url], { cwd: dir });
  return (await core.run('git', ['config', 'user.email'], { cwd: dir })).out;
};

test('routing', async () => {
  for (const u of ['Alice', 'bob', 'carol']) {
    await core.run('git', ['credential-manager', 'store'], { input: `protocol=https\nhost=github.com\nusername=${u}\npassword=tok-${u}\n\n` });
  }
  const s = await core.state();
  assert.deepEqual(s.accounts.map((a) => a.username).sort(), ['Alice', 'bob', 'carol']);
  core.editAccount({ username: 'alice', name: 'A "x" \\ y', email: 'alice@x.id' });
  core.editAccount({ username: 'bob', name: 'Bob', email: 'bob@x.id' });
  core.editAccount({ username: 'carol', name: 'Carol', email: 'carol@x.id' });
  core.setRule({ target: 'https://github.com/Kantor/*', username: 'bob' });
  core.setRule({ target: 'kantor/khusus.git', username: 'alice' });
  core.setDefault('carol');
  await core.setOn(true);
  await core.setOn(true);

  const cases = {
    'Alice/a.git': 'Alice', 'alice/a.git': 'Alice', 'bob/b': 'bob',
    'Kantor/x.git': 'bob', 'kantor/x.git': 'bob',
    'kantor/khusus.git': 'Alice', 'kantor/khusus': 'Alice', 'kantor/khusus2.git': 'bob',
    'bobby/x.git': 'carol',
  };
  await Promise.all(Object.entries(cases).map(async ([p, u]) => {
    assert.equal(await fill(p), 'tok-' + u, p);
    assert.equal(await core.which('https://github.com/' + p), u, 'which ' + p);
    assert.equal(await emailFor('https://github.com/' + p), u.toLowerCase() + '@x.id', 'email ' + p);
  }));
  assert.equal(await core.which('https://bob@github.com/alice/a.git'), 'bob');
  await assert.rejects(core.which('git@github.com:alice/a.git'), /SSH/);
  assert.equal(await emailFor('https://gitlab.com/alice/a.git'), 'asli@x.id');

  await core.removeAccount('bob');
  assert.equal(await core.which('Kantor/x'), 'carol');
  assert.ok(!(await core.state()).accounts.some((a) => a.username === 'bob'));

  await core.setOn(false);
  assert.equal(await emailFor('https://github.com/alice/a.git'), 'asli@x.id');
  assert.doesNotMatch(fs.readFileSync(process.env.GIT_CONFIG_GLOBAL, 'utf8'), /routes/);
  assert.doesNotMatch(fs.readFileSync(path.join(process.env.NINEGIT_HOME, 'config.json'), 'utf8'), /tok-/);
});

test('input berbahaya ditolak', () => {
  for (const t of ['', '-x', 'a/b/c', 'a"]\n[x', 'https://evil.com/a']) assert.throws(() => core.parseTarget(t), core.UserError);
  assert.throws(() => core.checkUsername('--force'), core.UserError);
  assert.throws(() => core.editAccount({ username: 'alice', name: 'a\nb', email: '' }), core.UserError);
});

test('versi tampilan sama dengan server', () => {
  const page = fs.readFileSync(new URL('../src/dashboard.html', import.meta.url), 'utf8');
  assert.equal(page.match(/const VERSION = (\d+);/)[1], String(VERSION));
});

test('server menolak asal lain', async () => {
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (headers) => fetch(url + '/api/state', { method: 'POST', headers }).then((r) => r.status);
  assert.equal(await post({}), 403);
  assert.equal(await post({ 'x-9git': '1', origin: 'http://evil.com' }), 403);
  assert.equal(await post({ 'x-9git': '1', origin: url }), 200);
  server.close();
  server.closeAllConnections();
});
