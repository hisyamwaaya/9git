import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, providerOfUrl, latestRuns, failedSteps } from '../src/deploy.js';

const brief = (x) => summarize(x).map((i) => [i.label, i.state, i.site, i.via]);

test('tempat deploy', () => {
  assert.deepEqual(brief({ homepage: 'https://toko.vercel.app', statuses: [{ context: 'Vercel', state: 'success', target_url: 'https://vercel.com/x/y/z' }] }), [['Vercel', 'ok', 'https://toko.vercel.app/', 'github']]);
  assert.deepEqual(brief({ statuses: [{ context: 'Vercel – web', state: 'pending' }, { context: 'Vercel – admin', state: 'failure' }, { context: 'ci/lint', state: 'failure' }] }), [['Vercel – web', 'jalan', null, 'github'], ['Vercel – admin', 'gagal', null, 'github']]);
  // beberapa check Netlify menjadi satu; layanan kedua dari homepage tetap terlihat
  assert.deepEqual(brief({ homepage: 'https://a.vercel.app', checks: [{ app: { slug: 'netlify' }, status: 'completed', conclusion: 'neutral' }, { app: { slug: 'netlify' }, status: 'in_progress', conclusion: null }, { app: { slug: 'github-actions' }, conclusion: 'failure' }] }), [['Netlify', 'jalan', null, 'github'], ['Vercel', null, 'https://a.vercel.app/', 'homepage']]);
  assert.deepEqual(brief({ statuses: [{ context: 'netlify/situs/deploy-preview', state: 'success', target_url: 'https://app.netlify.com/x' }] }), [['Netlify', 'ok', null, 'github']]);
  assert.deepEqual(brief({ deployments: [{ creator: { login: 'github-pages[bot]' }, environment: 'github-pages', status: { state: 'success', environment_url: 'https://a.github.io/b/' } }] }), [['GitHub Pages', 'ok', 'https://a.github.io/b/', 'github']]);
  const rail = (env, state, sha) => ({ creator: { login: 'railway-app[bot]' }, environment: env, sha, status: { state, environment_url: 'https://railway.com/project/x', log_url: 'https://railway.com/project/x' } });
  assert.deepEqual(summarize({ sha: 'baru', deployments: [rail('a / production', 'inactive', 'lama')] }).map((i) => [i.label, i.state, i.site, i.detail, i.commit]), [['Railway', 'mati', null, 'https://railway.com/project/x', 'lama']]);
  assert.deepEqual(brief({ deployments: [rail('web / production', 'success'), rail('api / production', 'failure')] }).map((x) => x.slice(0, 2)), [['Railway – web / production', 'ok'], ['Railway – api / production', 'gagal']]);
  const wf = (name, state = 'ok') => ({ name, state, url: 'https://github.com/a/b/actions/runs/1', commit: 'baru', branch: 'main' });
  assert.deepEqual(summarize({ runs: [wf('Deploy ke hosting (toko.contoh.com)'), wf('Tes')], deployments: [rail('a / production', 'inactive', 'lama')] }).map((i) => [i.provider, i.state, i.site]), [['toko.contoh.com', 'ok', 'https://toko.contoh.com/'], ['Railway', 'mati', null]]);
  assert.deepEqual(brief({ runs: [wf('deploy.yml', 'gagal')] }), [['deploy.yml', 'gagal', null, 'actions']]);
  assert.deepEqual(brief({ runs: [wf('Deploy to Netlify')], statuses: [{ context: 'netlify/x', state: 'success' }] }), [['Netlify', 'ok', null, 'github']]);
  assert.equal(brief({ runs: [wf('Deploy (toko.id)')], manual: { url: 'https://toko.id/', provider: null } }).length, 1);
  assert.deepEqual(brief({ files: ['netlify.toml'] }), [['Netlify', null, null, 'netlify.toml']]);
  assert.deepEqual(brief({ manual: { url: 'https://toko.id/', provider: 'Netlify' }, files: ['netlify.toml'] }), [['Netlify', null, 'https://toko.id/', 'manual']]);
  assert.deepEqual(brief({ manual: { url: 'https://toko.id/', provider: null } }), [['Situs', null, 'https://toko.id/', 'manual']]);
  assert.deepEqual(brief({ homepage: 'https://dokumentasi.id' }), []);
  assert.deepEqual(brief({ homepage: 'javascript:alert(1)' }), []);
  assert.equal(providerOfUrl('https://evilvercel.app'), null);
});

test('hasil GitHub Actions', () => {
  const run = (id, workflow_id, status, conclusion, head_sha, file) => ({ id, workflow_id, status, conclusion, head_sha, path: file, name: 'W' + workflow_id, html_url: 'https://github.com/a/b/actions/runs/' + id });
  const runs = latestRuns([
    run(9, 1, 'in_progress', null, 'baru', '.github/workflows/tes.yml'), run(8, 1, 'completed', 'failure', 'lama', '.github/workflows/tes.yml'),
    run(7, 2, 'completed', 'failure', 'lama', '.github/workflows/ada.yml@refs/heads/main'), run(6, 3, 'completed', 'failure', 'lama', '.github/workflows/dihapus.yml'),
    run(5, 4, 'completed', 'success', 'lama', 'dynamic/pages/pages-build-deployment'), run(4, 5, 'completed', 'skipped', 'baru', '.github/workflows/belum-di-pull.yml'),
  ], (f) => f === '.github/workflows/ada.yml');
  assert.deepEqual(runs.map((r) => [r.id, r.state]), [[9, 'jalan'], [7, 'gagal'], [5, 'ok'], [4, 'lewat']]);
  assert.deepEqual(latestRuns(undefined, () => true), []);
  assert.deepEqual(failedSteps([{ name: 'lint', conclusion: 'success' }, { name: 'tes', conclusion: 'failure', html_url: 'https://github.com/x', steps: [{ name: 'Pasang', conclusion: 'success' }, { name: 'npm test', conclusion: 'failure' }] }]), [{ job: 'tes', step: 'npm test', url: 'https://github.com/x' }]);
});
