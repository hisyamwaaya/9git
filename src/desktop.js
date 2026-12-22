// Bagian yang menyentuh Windows: jendela aplikasi, pemilih folder, ikon Desktop.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, UserError } from './core.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function launch(cmd, args) {
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
export const openWeb = (url) => launch('rundll32', ['url.dll,FileProtocolHandler', url]);
export const openFolder = (dir) => launch('explorer', [dir]);

/** Buka sebagai jendela sendiri lewat mode aplikasi Edge; bila tidak ada, pakai browser biasa. */
export function openWindow(url) {
  if (process.env.NINEGIT_NO_OPEN) return;
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean)
    .map((d) => path.join(d, 'Microsoft/Edge/Application/msedge.exe')).find((f) => fs.existsSync(f));
  if (edge) launch(edge, [`--app=${url}`, '--window-size=1180,760']);
  else openWeb(url);
}

// Nilai dikirim lewat environment supaya tidak pernah menjadi bagian dari skrip.
async function powershell(script, env, input) {
  const r = await run('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command',
    `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=New-Object Text.UTF8Encoding $false; ${script}`], { env, input });
  if (r.code) throw new UserError('Windows menolak permintaan: ' + r.err.split('\n')[0]);
  return r.out;
}

export const pickFolder = (title) => powershell(`
  [void][Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms')
  $top = New-Object Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }
  $d = New-Object Windows.Forms.FolderBrowserDialog -Property @{ Description = $env:NG_TITLE; ShowNewFolderButton = $true }
  if ($d.ShowDialog($top) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }`, { NG_TITLE: title });

/** Pindahkan file ke Recycle Bin. Ditolak bila drive tidak punya, karena Windows akan menghapusnya permanen. */
export async function recycle(files) {
  if (process.env.NINEGIT_TRASH) { // khusus tes
    for (const f of files) fs.renameSync(f, path.join(process.env.NINEGIT_TRASH, path.basename(f)));
    return;
  }
  const out = await powershell(`
    $files = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())).Split([char]0)
    foreach ($f in $files) {
      $root = [IO.Path]::GetPathRoot($f)
      if ($root.StartsWith('\\\\') -or (New-Object IO.DriveInfo $root).DriveType -ne 'Fixed') { [Console]::Out.Write('NOBIN'); exit 0 }
    }
    [void][Reflection.Assembly]::LoadWithPartialName('Microsoft.VisualBasic')
    foreach ($f in $files) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($f, 'OnlyErrorDialogs', 'SendToRecycleBin') }`,
  {}, Buffer.from(files.join('\0')).toString('base64'));
  if (out === 'NOBIN') throw new UserError('Drive ini tidak punya Recycle Bin, jadi perubahan tidak dibuang.');
}

/** conhost --headless menjalankan Node tanpa jendela terminal. */
export const createShortcut = (dir = '') => powershell(`
  $sh = New-Object -ComObject WScript.Shell
  $dir = $env:NG_DIR; if (-not $dir) { $dir = $sh.SpecialFolders.Item('Desktop') }
  $s = $sh.CreateShortcut([IO.Path]::Combine($dir, '9git.lnk'))
  $s.TargetPath = [IO.Path]::Combine($env:SystemRoot, 'System32\\conhost.exe')
  $s.Arguments = '--headless "' + $env:NG_NODE + '" "' + $env:NG_APP + '"'
  $s.WorkingDirectory = $env:NG_ROOT
  $s.IconLocation = $env:NG_ICON
  $s.Description = '9git'
  $s.Save()`, {
  NG_DIR: dir, NG_NODE: process.execPath, NG_ROOT: ROOT,
  NG_APP: path.join(ROOT, 'bin', '9git.js'), NG_ICON: path.join(ROOT, 'src', '9git.ico'),
}).then(() => {});
