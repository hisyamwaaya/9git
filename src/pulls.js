// Pull request lewat API GitHub, memakai akun milik repo itu.
import { UserError, api, tokenOf } from './core.js';
import { STATE, worst } from './deploy.js';

/** Terjemahkan penolakan GitHub yang sering muncul. */
function explain(e, account) {
  const t = e.reason || '';
  if (!e.status) return e;
  const text = /rate limit/i.test(t) ? 'Kuota API GitHub untuk akun ini habis. Coba lagi beberapa menit lagi.'
    : /pull request already exists/i.test(t) ? 'Branch ini sudah punya pull request yang terbuka.'
    : /no commits between/i.test(t) ? 'Belum ada commit yang berbeda dengan branch tujuan.'
    : /no history in common/i.test(t) ? 'Branch ini tidak punya riwayat yang sama dengan branch tujuan.'
    : /draft pull requests are not supported/i.test(t) ? 'Repo ini tidak mendukung draft. Hilangkan centangnya, lalu coba lagi.'
    : e.status === 409 && /head branch was modified/i.test(t) ? 'Ada commit baru di pull request ini. Lihat lagi perubahannya, lalu ulangi.'
    : e.status === 405 ? 'GitHub belum mengizinkan pull request ini digabung' + (t ? ': ' + t : '.')
    : e.status === 403 || e.status === 404 ? `Akun ${account} tidak punya izin untuk ini, atau datanya tidak ditemukan.` + (e.status === 403 && t ? ' GitHub: ' + t : '')
    : e.message;
  return Object.assign(new UserError(text), { status: e.status });
}
async function connect(account) {
  const token = await tokenOf(account);
  return (url, body, opts) => api(url, token, body, opts).catch((e) => { throw explain(e, account); });
}

const homes = new Map();
/** Repo tempat pull request berada: untuk fork, repo asalnya. */
async function homeOf(gh, target, account) {
  const key = (account + '\n' + target).toLowerCase(), old = homes.get(key);
  if (old && Date.now() - old.time < 300_000) return old;
  const own = await gh('/repos/' + target);
  const base = own.fork && own.parent
    ? await gh('/repos/' + own.parent.full_name).catch((e) => { if (e.status === 404 || e.status === 403) return own; throw e; }) : own;
  const home = {
    time: Date.now(), own: own.full_name, base: base.full_name, main: base.default_branch, fork: base !== own, push: !!base.permissions?.push,
    methods: [['merge', base.allow_merge_commit], ['squash', base.allow_squash_merge], ['rebase', base.allow_rebase_merge]].filter(([, ok]) => ok !== false).map(([m]) => m),
  };
  homes.set(key, home);
  return home;
}
export async function open({ target, account }) {
  const gh = await connect(account);
  return { gh, home: await homeOf(gh, target, account) };
}

export function checkNumber(n) {
  if (!Number.isSafeInteger(n) || n < 1) throw new UserError('Nomor pull request tidak valid.');
  return n;
}
const brief = (p, home) => ({
  number: p.number, title: p.title, by: p.user?.login ?? 'akun terhapus', at: p.updated_at, draft: !!p.draft, base: p.base.ref, head: p.head.ref, sha: p.head.sha,
  from: p.head.repo?.full_name ?? null, own: p.head.repo?.full_name === home.own, outside: p.head.repo?.full_name !== home.base,
});

export async function list(repo) {
  const { gh, home } = await open(repo);
  const all = await gh(`/repos/${home.base}/pulls?state=open&sort=updated&direction=desc&per_page=100`);
  return { base: home.base, fork: home.fork, pulls: all.map((p) => brief(p, home)) };
}

/** Hasil pemeriksaan otomatis, yang gagal lebih dulu. */
export function checksOf(runs, statuses) {
  const all = [
    ...(runs || []).map((c) => ({ name: c.name, state: STATE[c.conclusion || c.status] ?? 'jalan' })),
    ...(statuses || []).map((s) => ({ name: s.context, state: STATE[s.state] ?? 'jalan' })),
  ];
  return { state: worst(all.map((c) => c.state)), total: all.length, bad: all.filter((c) => c.state === 'gagal').map((c) => c.name), running: all.filter((c) => c.state === 'jalan').length };
}

export async function detail(repo, number) {
  const { gh, home } = await open(repo), url = `/repos/${home.base}/pulls/${checkNumber(number)}`;
  let p = await gh(url);
  // GitHub menghitung konflik di belakang layar; jawabannya kosong sampai selesai.
  for (let i = 0; i < 2 && p.state === 'open' && p.mergeable === null; i++) {
    await new Promise((r) => setTimeout(r, 1200));
    p = await gh(url);
  }
  const soft = (u) => gh(u).catch((e) => { if (e.status === 403 || e.status === 404) return null; throw e; });
  const at = `/repos/${home.base}/commits/${p.head.sha}`;
  const [runs, combined] = await Promise.all([soft(at + '/check-runs?per_page=100'), soft(at + '/status?per_page=100')]);
  return {
    ...brief(p, home), open: p.state === 'open', body: (p.body || '').slice(0, 20_000), commits: p.commits, files: p.changed_files, add: p.additions, del: p.deletions,
    conflict: p.mergeable === false, unknown: p.mergeable === null, blocked: p.mergeable_state === 'blocked', push: home.push, methods: home.methods,
    checks: checksOf(runs?.check_runs, combined?.statuses),
  };
}

export async function diff(repo, number) {
  const { gh, home } = await open(repo);
  try {
    const text = await gh(`/repos/${home.base}/pulls/${checkNumber(number)}`, null, { accept: 'application/vnd.github.diff' });
    return { diff: text.slice(0, 300_000), note: text.length > 300_000 ? 'Hanya bagian awal yang ditampilkan.' : '' };
  } catch (e) {
    if (e.status === 406) return { diff: '', note: 'Perubahannya terlalu besar untuk ditampilkan di sini. Buka di GitHub.' };
    throw e;
  }
}

export async function branches(repo) {
  const { gh, home } = await open(repo);
  const names = (await gh(`/repos/${home.base}/branches?per_page=100`)).map((b) => b.name);
  return { base: home.base, fork: home.fork, main: home.main, branches: [...new Set([home.main, ...names])] };
}

export async function create(repo, { title, body, base, draft, head }) {
  const { gh, home } = await open(repo);
  const p = await gh(`/repos/${home.base}/pulls`, { title, body, base, draft, head: home.fork ? home.own.split('/')[0] + ':' + head : head });
  return { number: p.number };
}

export async function merge(repo, { number, sha, method }) {
  const { gh, home } = await open(repo);
  if (!home.methods.includes(method)) throw new UserError('Cara menggabungkan itu tidak diizinkan di repo ini.');
  // sha memastikan yang digabung persis yang tadi dilihat.
  await gh(`/repos/${home.base}/pulls/${checkNumber(number)}/merge`, { sha, merge_method: method }, { method: 'PUT' });
}
