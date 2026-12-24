import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { existsDir, here, isWin, uid, validDir, type Side } from './common';
import { intakePrompt } from './receipt';
const run = promisify(execFile);
const powershell = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);
const shellArgs = [
  '-NoLogo',
  '-NoProfile',
  '-NonInteractive',
  '-STA',
  '-WindowStyle',
  'Hidden',
  '-Command',
];
export async function pickFolder() {
  if (!isWin) throw Error('请在目录输入框粘贴绝对路径。');
  const code = [
    '$ErrorActionPreference="Stop"',
    '[Console]::OutputEncoding=[Text.UTF8Encoding]::new()',
    'Add-Type -AssemblyName System.Windows.Forms',
    '$picker=New-Object System.Windows.Forms.FolderBrowserDialog',
    '$picker.ShowNewFolderButton=$false',
    '$picker.Description="Codex + Antigravity"',
    'try {if($picker.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK){[Console]::Write($picker.SelectedPath)}} finally {$picker.Dispose()}',
  ].join(';');
  const { stdout } = await run(powershell, [...shellArgs, code], {
    windowsHide: true,
    timeout: 120000,
    encoding: 'utf8',
  });
  return stdout.trim() ? validDir(stdout.trim()) : '';
}
async function openUri(uri: string) {
  if (isWin) {
    await run(
      powershell,
      [...shellArgs, '$ErrorActionPreference="Stop"; Start-Process -FilePath $env:DUO_OPEN_URI'],
      {
        env: { ...process.env, DUO_OPEN_URI: uri },
        windowsHide: true,
        timeout: 12000,
      },
    );
  } else await run(process.platform === 'darwin' ? 'open' : 'xdg-open', [uri], { timeout: 12000 });
}
export function draftUrl(target: Side, id: string, folder: string) {
  if (!uid.test(id)) throw Error('交接编号无效。');
  const message = intakePrompt(target, id);
  const parts = ['prompt=' + encodeURIComponent(message)];
  if (target === 'codex' && existsDir(folder)) {
    try {
      parts.push('path=' + encodeURIComponent(validDir(folder)));
    } catch {}
  }
  return (target === 'codex' ? 'codex://new?' : 'antigravity://open?') + parts.join('&');
}
export function openLink(target: Side, id: string, folder: string) {
  return openUri(draftUrl(target, id, folder));
}
export function openBrowser(uri: string) {
  if (!/^http:\/\/127\.0\.0\.1:\d+\/#[\w-]{32,}$/.test(uri)) throw Error('面板启动地址无效。');
  return openUri(uri);
}
export async function launchPanel() {
  const child = spawn(process.execPath, [path.join(here, 'bridge.mjs'), 'panel', '--launched'], {
    detached: true,
    windowsHide: true,
    cwd: here,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(Error('独立面板启动超时。请双击工作区中的打开脚本。')), 18000);
    child.once('error', (e) => {
      clearTimeout(t);
      reject(e);
    });
    child.once('exit', () => {
      clearTimeout(t);
      reject(Error('面板进程已退出。'));
    });
    child.once('message', (m) => {
      clearTimeout(t);
      if (m === 'ready') resolve();
      else reject(Error('无法打开浏览器。'));
    });
  }).finally(() => {
    if (child.connected) child.disconnect();
    child.unref();
  });
}
