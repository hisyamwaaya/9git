// Mencari tahu sebuah repo di-deploy di mana. Sumbernya laporan yang dikirim layanan hosting ke GitHub,
// jadi tidak perlu login ke Vercel, Netlify, dan lainnya.
import fs from 'node:fs';
import path from 'node:path';
import { UserError, api, load, save, tokenOf } from './core.js';

const PROVIDERS = [
  { name: 'Vercel', hosts: ['vercel.app', 'vercel.com', 'now.sh'], match: /vercel/i, files: ['vercel.json', '.vercel/project.json'], server: /^vercel/i },
  { name: 'Netlify', hosts: ['netlify.app', 'netlify.com'], match: /netlify/i, files: ['netlify.toml', '.netlify/state.json'], server: /^netlify/i },
  { name: 'Cloudflare', hosts: ['pages.dev', 'workers.dev', 'dash.cloudflare.com'], match: /cloudflare/i, files: ['wrangler.toml', 'wrangler.json', 'wrangler.jsonc'] },
  { name: 'GitHub Pages', hosts: ['github.io'], match: /github-pages/i, files: [], server: /^github\.com/i },
  { name: 'Render', hosts: ['onrender.com', 'render.com'], match: /^render\b/i, files: ['render.yaml'] },
  { name: 'Railway', hosts: ['railway.app', 'railway.com'], match: /railway/i, files: ['railway.json', 'railway.toml'] },
  { name: 'Fly.io', hosts: ['fly.dev', 'fly.io'], match: /^fly\b/i, files: ['fly.toml'] },
  { name: 'Firebase', hosts: ['web.app', 'firebaseapp.com'], match: /firebase/i, files: ['firebase.json'] },
  { name: 'Heroku', hosts: ['herokuapp.com', 'heroku.com'], match: /heroku/i, files: [] },
];

export const safeUrl = (u) => { try { return new URL(u).protocol === 'https:' ? new URL(u).href : null; } catch { return null; } };
export function providerOfUrl(u) {
  if (!safeUrl(u)) return null;
  const host = new URL(u).hostname;
  return PROVIDERS.find((p) => p.hosts.some((h) => host === h || host.endsWith('.' + h)))?.name ?? null;
}
const providerOf = (text, ...urls) => PROVIDERS.find((p) => p.match.test(text || ''))?.name ?? urls.map(providerOfUrl).find(Boolean) ?? null;
/** Dasbor layanan bukan alamat situs. */
const siteUrl = (u) => (safeUrl(u) && !/(^|\.)(vercel|netlify|render|railway|heroku|cloudflare|github)\.com$|(^|\.)fly\.io$/.test(new URL(u).hostname) ? safeUrl(u) : null);

export const STATE = { success: 'ok', neutral: 'ok', skipped: 'ok', pending: 'jalan', queued: 'jalan', in_progress: 'jalan', waiting: 'jalan', failure: 'gagal', error: 'gagal', timed_out: 'gagal', cancelled: 'gagal', action_required: 'gagal', inactive: 'mati' };
export const worst = (list) => ['gagal', 'jalan', 'ok'].find((s) => list.includes(s)) ?? null;

/** Gabungkan semua petunjuk menjadi daftar tempat deploy. Fungsi murni supaya mudah diuji. */
export function summarize({ sha = null, homepage, statuses = [], checks = [], deployments = [], runs = [], files = [], manual }) {
  const items = [];
  const has = (provider) => items.find((i) => i.provider === provider);
  const add = (item) => items.push({ label: item.provider, state: null, site: null, detail: null, at: null, via: 'github', ...item });

  for (const s of statuses) {
    const provider = providerOf(s.context, s.target_url);
    if (provider) add({ provider, label: /^[\w. ]+ [–-] ./.test(s.context) ? s.context : provider, state: STATE[s.state] ?? null, detail: safeUrl(s.target_url), at: s.updated_at, commit: sha });
  }
  // Netlify mengirim beberapa check untuk satu deploy; cukup satu baris per layanan.
  const groups = new Map();
  for (const c of checks) {
    const provider = providerOf(c.app?.slug, c.details_url);
    if (provider && c.app?.slug !== 'github-actions' && !has(provider)) groups.set(provider, [...(groups.get(provider) || []), c]);
  }
  for (const [provider, list] of groups) {
    add({ provider, state: worst(list.map((c) => STATE[c.conclusion || c.status])), detail: safeUrl(list[0].details_url), at: list[0].completed_at || list[0].started_at, commit: sha });
  }
  const direct = [...items];
  for (const d of deployments) {
    const provider = providerOf(d.creator?.login, d.status?.environment_url, d.status?.target_url) ?? providerOf(d.environment);
    if (!provider) continue;
    const site = siteUrl(d.status?.environment_url), old = direct.find((i) => i.provider === provider);
    const several = deployments.filter((x) => x.creator?.login === d.creator?.login).length > 1;
    if (old) old.site ??= site;
    else add({ provider, label: several ? `${provider} – ${d.environment}` : provider, commit: d.sha ?? null, state: STATE[d.status?.state] ?? null, site, detail: safeUrl(d.status?.log_url || d.status?.target_url), at: d.status?.created_at || d.created_at });
  }
  // Deploy ke hosting sendiri biasanya lewat workflow; domainnya sering disebut di nama workflow.
  for (const r of runs) {
    if (!/deploy|hosting|publish/i.test(r.name)) continue;
    const known = providerOf(r.name) ?? PROVIDERS.find((p) => r.name.toLowerCase().includes(p.name.toLowerCase()))?.name;
    if (known && items.some((i) => i.provider === known && i.state !== 'mati')) continue;
    const domain = r.name.match(/(?:[a-z0-9-]+\.)+[a-z]{2,}(?![\w.-])/i)?.[0].toLowerCase();
    const site = domain && !/\.(ya?ml|js|ts|json|sh)$/.test(domain) ? siteUrl('https://' + domain) : null;
    add({ provider: known ?? (site ? domain : 'Hosting via Actions'), label: r.name, state: ['ok', 'jalan', 'gagal'].includes(r.state) ? r.state : null, site, detail: r.url, at: r.at, commit: r.commit, branch: r.branch, via: 'actions' });
  }
  for (const [url, via] of [[manual, 'manual'], [homepage, 'homepage']]) {
    const site = siteUrl(typeof url === 'object' ? url?.url : url);
    if (!site) continue;
    const provider = (typeof url === 'object' ? url?.provider : null) ?? providerOfUrl(site);
    const old = provider ? has(provider) : items.find((i) => i.site && new URL(i.site).hostname === new URL(site).hostname);
    if (old) { if (via === 'manual' || !old.site) old.site = site; } else if (provider || via === 'manual') add({ provider: provider ?? 'Situs', site, via });
  }
  for (const p of PROVIDERS) {
    const file = p.files.find((f) => files.includes(f));
    if (file && !has(p.name)) add({ provider: p.name, via: file });
  }
  return items.sort((a, b) => (a.state === 'mati') - (b.state === 'mati'));
}

const RUN = { success: 'ok', failure: 'gagal', timed_out: 'gagal', startup_failure: 'gagal', cancelled: 'batal', skipped: 'lewat', neutral: 'lewat', stale: 'batal', action_required: 'izin' };

/** Hasil terbaru tiap workflow. Workflow yang filenya sudah dihapus tidak ikut, supaya kegagalan lama tidak menempel terus. */
export function latestRuns(list, exists) {
  const seen = new Set();
  return (list || []).filter((r) => {
    if (seen.has(r.workflow_id)) return false;
    seen.add(r.workflow_id);
    const file = (r.path || '').split('@')[0];
    return !file.startsWith('.github/') || exists(file) || r.head_sha === list[0].head_sha;
  }).slice(0, 8).map((r) => ({
    id: r.id, attempt: r.run_attempt, name: r.name || 'Workflow', title: r.display_title || '', branch: r.head_branch, commit: r.head_sha,
    state: r.status === 'completed' ? RUN[r.conclusion] ?? 'lewat' : r.status === 'waiting' ? 'izin' : 'jalan',
    at: r.run_started_at || r.created_at, url: safeUrl(r.html_url), failed: [],
  }));
}
/** Nama job dan langkah yang gagal. */
export const failedSteps = (jobs) => (jobs || []).filter((j) => RUN[j.conclusion] === 'gagal').slice(0, 3)
  .map((j) => ({ job: j.name, step: j.steps?.find((s) => RUN[s.conclusion] === 'gagal')?.name ?? null, url: safeUrl(j.html_url) }));

const failures = new Map(); // hasil run yang sudah selesai tidak berubah lagi
async function runsOf(base, branch, dir, soft) {
  const get = async (q) => (await soft(`${base}/actions/runs?per_page=50${q}`))?.workflow_runs || [];
  let list = branch ? await get('&branch=' + encodeURIComponent(branch)) : [];
  if (!list.length) list = await get('');
  const runs = latestRuns(list, (f) => fs.existsSync(path.join(dir, f)));
  await Promise.all(runs.filter((r) => r.state === 'gagal').map(async (r) => {
    const key = r.id + '/' + r.attempt;
    if (!failures.has(key)) {
      const jobs = await soft(`${base}/actions/runs/${r.id}/jobs?per_page=100`);
      if (jobs) failures.set(key, failedSteps(jobs.jobs));
    }
    r.failed = failures.get(key) || [];
  }));
  return runs;
}

const cache = new Map();

/** Hasil disimpan sebentar supaya kuota API GitHub tidak terbuang. */
export async function deployOf({ target, account, dir, current = '', fresh }) {
  const key = target + '\n' + current, old = cache.get(key);
  if (old && old.account === account && Date.now() - old.time < (fresh ? 3_000 : 60_000)) return old.result;
  const token = await tokenOf(account), base = '/repos/' + target;
  // Tidak ada data atau tidak ada izin berarti kosong; gangguan lain tetap dilaporkan.
  const soft = (url) => api(url, token).catch((e) => { if ([403, 404, 409].includes(e.status)) return null; throw e; });
  const repo = await api(base, token), ref = encodeURIComponent(repo.default_branch);
  const [combined, checks, list, runs] = await Promise.all([
    soft(`${base}/commits/${ref}/status?per_page=100`), soft(`${base}/commits/${ref}/check-runs?per_page=100`), soft(`${base}/deployments?per_page=20`), runsOf(base, current, dir, soft)]);
  const seen = new Set();
  const production = (list || []).filter((d) => {
    const key = d.creator?.login + d.environment;
    return (d.production_environment || /prod|github-pages/i.test(d.environment)) && !seen.has(key) && seen.add(key);
  }).slice(0, 4);
  await Promise.all(production.map(async (d) => { d.status = (await soft(`${base}/deployments/${d.id}/statuses?per_page=1`))?.[0]; }));
  const result = {
    branch: repo.default_branch, sha: combined?.sha ?? null, runs, current,
    manual: load().sites?.[target.toLowerCase()]?.url ?? '',
    items: summarize({
      sha: combined?.sha,
      homepage: repo.homepage, statuses: combined?.statuses, checks: checks?.check_runs, deployments: production, runs,
      files: PROVIDERS.flatMap((p) => p.files).filter((f) => fs.existsSync(path.join(dir, f))),
      manual: load().sites?.[target.toLowerCase()],
    }),
  };
  cache.set(key, { target, account, time: Date.now(), result });
  return result;
}

/** Alamat yang diisi sendiri, untuk layanan yang tidak melapor ke GitHub. */
export async function setSite(target, url) {
  url = String(url ?? '').trim();
  let site = null;
  if (url) {
    const full = siteUrl(/^https?:\/\//i.test(url) ? url.replace(/^http:/i, 'https:') : 'https://' + url);
    if (!full || !new URL(full).hostname.includes('.')) throw new UserError('Isi dengan alamat situsnya, misalnya https://nama.netlify.app.');
    let provider = providerOfUrl(full);
    if (!provider) { // domain sendiri: header server sering menyebut layanannya
      const server = await fetch(full, { method: 'HEAD', signal: AbortSignal.timeout(8000) }).then((r) => r.headers.get('server') || '').catch(() => '');
      provider = PROVIDERS.find((p) => p.server?.test(server))?.name ?? null;
    }
    site = { url: full, provider };
  }
  const data = load(), sites = { ...data.sites }, key = target.toLowerCase();
  if (site) sites[key] = site; else delete sites[key];
  save({ ...data, sites });
  for (const [k, v] of cache) if (v.target === target) cache.delete(k);
}

/** Hanya alamat yang memang pernah ditampilkan untuk repo ini yang boleh dibuka. */
export const knownUrl = (target, url) => !!url && [...cache.values()].some((c) => c.target === target
  && (c.result.items.some((i) => i.site === url || i.detail === url) || c.result.runs.some((r) => r.url === url || r.failed.some((f) => f.url === url))));
