import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const release = path.join(root, 'release');
const home = os.homedir();
const data = path.resolve(process.env.DUO_HOME || path.join(home, '.duo-bridge'));
const gemini = path.resolve(process.env.DUO_GEMINI_HOME || path.join(home, '.gemini'));
const codex = path.resolve(process.env.CODEX_HOME || path.join(home, '.codex'));
const app = path.join(gemini, 'config', 'plugins', 'duo-bridge');
const market = path.join(data, 'marketplace');
const srcCodex = path.join(release, 'codex');
const srcAg = path.join(release, 'antigravity', 'plugins', 'duo-bridge');
const marker = path.join(data, 'installed.json');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const prev = fs.existsSync(marker) ? JSON.parse(fs.readFileSync(marker, 'utf8')) : {};
function run(bin, args, options = {}) {
  const r = spawnSync(bin, args, {
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    timeout: 90000,
    ...options,
  });
  if (r.status !== 0)
    throw Error(bin + ' ' + args[0] + ' 执行失败。' + (r.error?.message || r.stderr || '').slice(0, 240));
  return r.stdout.trim();
}
const sourceHash = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function installedCodexMatches(entry) {
  const script = entry?.transport?.args?.[0];
  if (!entry?.enabled || !script || !path.isAbsolute(script) || !fs.existsSync(script)) return false;
  const dir = path.dirname(path.dirname(script));
  const source = path.join(srcCodex, 'plugins', 'duo-bridge');
  return files(source).every((key) => {
    const candidate = path.join(dir, key);
    return fs.existsSync(candidate) && sourceHash(candidate) === sourceHash(path.join(source, key));
  });
}
function files(dir) {
  const paths = fs.readdirSync(dir, { recursive: true, withFileTypes: true });
  if (paths.some((d) => d.isSymbolicLink())) throw Error('拒绝安装带符号链接的插件。');
  return paths.filter((d) => d.isFile()).map((d) => path.relative(dir, path.join(d.parentPath, d.name)));
}
function preflight(from, to) {
  const entries = files(from),
    hashes = {};
  if (fs.existsSync(to)) {
    if (fs.lstatSync(to).isSymbolicLink()) throw Error('不覆盖链接目录。' + to);
    if (!prev.packages?.[to]) throw Error('同名目录已存在，将保留不动。' + to);
    const exists = files(to);
    if (exists.some((p) => p.split(path.sep).some((x) => x === '..'))) throw Error('插件路径无效。');
  }
  for (const p of entries) {
    const dest = path.join(to, p);
    const digest = sourceHash(path.join(from, p));
    if (fs.existsSync(dest)) {
      const current = sourceHash(dest);
      if (current !== digest && prev.packages?.[to]?.[p] !== current)
        throw Error('插件文件有手动修改，已保留。' + dest);
    }
    hashes[p] = digest;
  }
  return { from, to, hashes };
}
function stage({ from, to, hashes }) {
  fs.mkdirSync(to, { recursive: true });
  for (const p of Object.keys(hashes).sort(
    (a, b) => Number(a.endsWith('plugin.json')) - Number(b.endsWith('plugin.json')),
  )) {
    const src = path.join(from, p),
      dest = path.join(to, p);
    if (fs.existsSync(dest) && sourceHash(dest) === hashes[p]) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (fs.existsSync(dest)) {
      const backup = path.join(data, 'backups', stamp, path.basename(to), p);
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      fs.copyFileSync(dest, backup, fs.constants.COPYFILE_EXCL);
    }
    fs.copyFileSync(src, dest);
    if (sourceHash(dest) !== hashes[p]) throw Error('复制校验失败。' + p);
  }
}
function nativeCodex() {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const candidate = path.join(
    process.env.APPDATA || '',
    'npm',
    'node_modules',
    '@openai',
    'codex',
    'node_modules',
    '@openai',
    'codex-win32-' + arch,
    'vendor',
    (arch === 'arm64' ? 'aarch64' : 'x86_64') + '-pc-windows-msvc',
    'bin',
    'codex.exe',
  );
  if (process.env.DUO_CODEX_PATH) return process.env.DUO_CODEX_PATH;
  if (fs.existsSync(candidate)) return candidate;
  const paths = run('where.exe', ['codex.exe']).split(/\r?\n/);
  return paths.find((v) => path.isAbsolute(v) && fs.existsSync(v)) || 'codex.exe';
}
function main() {
  if (process.platform !== 'win32') throw Error('此安装工具适用于 Windows。');
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 13)) throw Error('请安装 Node.js 24 或更高版本。');
  const plans = [preflight(srcAg, app), preflight(srcCodex, market)];
  const codexExe = nativeCodex();
  const manifest = JSON.parse(fs.readFileSync(path.join(srcAg, 'plugin.json'), 'utf8'));
  const config = path.join(codex, 'config.toml');
  const hasMarket =
    fs.existsSync(config) &&
    /^\s*\[marketplaces\.["']?duo-local["']?\]/m.test(fs.readFileSync(config, 'utf8'));
  if (hasMarket && !prev.packages?.[market]) throw Error('Codex 已有同名插件市场，未改动。');
  const inventory = JSON.parse(run(codexExe, ['mcp', 'list', '--json']));
  const old = inventory.find((i) => i.name === 'duo');
  if (old && !String(old.transport?.args?.[0] || '').includes('duo-bridge'))
    throw Error('Codex 已有名为 duo 的其他服务，未覆盖。');
  const ps = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const agy =
    process.env.DUO_AGY_PATH ||
    run(
      ps,
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-File',
        path.join(root, 'scripts', 'ensure-agy.ps1'),
        '-DataRoot',
        data,
      ],
      { timeout: 600000 },
    )
      .split(/\r?\n/)
      .at(-1);
  console.log(
    '已验证运行环境',
    process.version,
    run(codexExe, ['--version']),
    'agy ' + run(agy, ['--version']),
  );
  run(agy, ['plugin', 'validate', srcAg, '--strict', '--json']);
  fs.mkdirSync(data, { recursive: true, mode: 0o700 });
  const packages = Object.fromEntries(plans.map((p) => [p.to, p.hashes]));
  if (fs.existsSync(marker)) fs.copyFileSync(marker, marker + '.' + stamp + '.bak');
  fs.writeFileSync(
    marker,
    JSON.stringify({ version: manifest.version, packages, installedAt: stamp }, null, 2),
  );
  for (const plan of plans) stage(plan);
  if (!hasMarket) run(codexExe, ['plugin', 'marketplace', 'add', market, '--json']);
  // Do not replace an active Codex cache directory when the installed build already matches.
  const r = installedCodexMatches(old)
    ? { pluginId: 'duo-bridge@duo-local', version: manifest.version }
    : JSON.parse(run(codexExe, ['plugin', 'add', 'duo-bridge@duo-local', '--json']));
  const args = JSON.parse(run(codexExe, ['mcp', 'list', '--json'])).find((x) => x.name === 'duo');
  if (!installedCodexMatches(args)) throw Error('Codex 未加载最新的双端协作版本。');
  console.log('Codex 已安装', r.pluginId, r.version);
  console.log('反重力插件目录', app);
  console.log('独立面板入口', path.join(root, '打开双端协作.cmd'));
}
try {
  main();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
