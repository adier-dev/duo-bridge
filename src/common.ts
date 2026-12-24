import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export type Side = 'codex' | 'antigravity';
export type Source = Side | 'agy';
export const labels = { codex: 'Codex', antigravity: 'Antigravity 桌面', agy: 'Antigravity CLI' };
export interface Thread {
  key: string;
  id: string;
  source: Source;
  title: string;
  cwd: string;
  updated: number;
  archived: boolean;
  projectId?: string;
  busy?: boolean;
}
export interface Project {
  path: string;
  name: string;
  sources: string[];
  projects: string[];
  updated: number;
  count: number;
  pinned: boolean;
  available?: boolean;
}
export interface Message {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  at?: number;
}
export interface Note {
  id: string;
  title: string;
  body: string;
  cwd: string;
  origin: string;
  updated: number;
  archived: number;
}
export interface Selection {
  thread?: string;
  cwd?: string;
  ids?: string[];
  limit?: number;
  notes?: string[];
  tree?: boolean;
  includeSummary?: boolean;
  documents?: string[];
  replay?: boolean;
  mode?: 'both' | 'user' | 'assistant';
  maxChars?: number;
}
export interface ContextData {
  title: string;
  cwd: string;
  text: string;
  count: number;
  clipped: boolean;
  source?: Source;
  thread?: string;
  warnings: string[];
  chars: number;
  revision?: string;
}
export const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '..');
const home = os.homedir();
export const dataDir = path.resolve(process.env.DUO_HOME || path.join(home, '.duo-bridge'));
export const codexDir = path.resolve(process.env.CODEX_HOME || path.join(home, '.codex'));
export const geminiDir = path.resolve(process.env.DUO_GEMINI_HOME || path.join(home, '.gemini'));
export const agDir = (source: 'antigravity' | 'agy') =>
  path.join(geminiDir, source === 'agy' ? 'antigravity-cli' : 'antigravity');
export { version } from './version';
export const isWin = process.platform === 'win32';
export const uid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const side = (source: Source): Side => (source === 'codex' ? 'codex' : 'antigravity');
export function cleanPath(s: string) {
  if (!s) return '';
  try {
    if (s.startsWith('file://')) {
      const url = new URL(s);
      if (url.hostname && url.hostname !== 'localhost') return '';
      s = fileURLToPath(url);
    }
    if (isWin) {
      s = s.replace(/^\\\\\?\\(?=[A-Z]:[\\/])/i, '');
      if (!/^[a-z]:[\\/]/i.test(s) || /[<>:"|?*]/.test(s.slice(2))) return '';
    }
    if (!path.isAbsolute(s) || /[\u0000-\u001f]/.test(s)) return '';
    const folder = path.resolve(s);
    return isWin ? folder.charAt(0).toUpperCase() + folder.slice(1) : folder;
  } catch {
    return '';
  }
}
export const pathKey = (s: string) => (isWin ? cleanPath(s).toLowerCase() : cleanPath(s));
export function inside(parent: string, child: string) {
  const p = path.relative(parent, child);
  return !p || (!path.isAbsolute(p) && p !== '..' && !p.startsWith('..' + path.sep));
}
export function existsDir(p: string) {
  try {
    return !!cleanPath(p) && fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
export function validDir(input: string) {
  const folder = cleanPath(input);
  if (!existsDir(folder)) throw Error('目录不可用，请选择本机已存在的绝对路径。');
  const real = cleanPath(fs.realpathSync.native(folder));
  const isProject = [
    path.join(agDir('antigravity'), 'scratch'),
    path.join(agDir('agy'), 'scratch'),
    path.join(codexDir, 'worktrees'),
  ].some((base) => inside(base, real) && pathKey(base) !== pathKey(real));
  if (
    !real ||
    path.parse(real).root === real ||
    pathKey(real) === pathKey(home) ||
    (!isProject && [codexDir, geminiDir].some((p) => inside(p, real))) ||
    [
      dataDir,
      path.join(home, '.ssh'),
      path.join(home, '.aws'),
      path.join(home, '.gnupg'),
      path.join(home, '.azure'),
    ].some((p) => inside(p, real)) ||
    (isWin && [process.env.SystemRoot, process.env.ProgramFiles].some((p) => p && inside(p, real)))
  )
    throw Error('请选择具体项目文件夹，不能使用磁盘根目录、个人主目录或应用数据目录。');
  return real;
}
export const parse = <T>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
};
export function smallJson<T>(file: string, fallback: T): T {
  try {
    if (fs.statSync(file).size > 4 * 1024 * 1024) return fallback;
    return parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''), fallback);
  } catch {
    return fallback;
  }
}
export function readonly<T>(file: string, fn: (db: DatabaseSync) => T) {
  if (!fs.existsSync(file)) throw Error(path.basename(file) + ' 不存在');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=800; PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
    return fn(db);
  } finally {
    db.close();
  }
}
export function newest(dir: string, prefix: string) {
  const items = fs
    .readdirSync(dir)
    .filter((s) => s.startsWith(prefix + '_') && /^\d+\.sqlite$/.test(s.slice(prefix.length + 1)));
  const name = items.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
  if (!name) throw Error('找不到 ' + prefix + ' 索引');
  return path.join(dir, name);
}
export function mask(input: string) {
  // Best-effort only. Avoid copying tool outputs, instructions, or account files at the source.
  return String(input ?? '')
    .replace(
      /-----BEGIN [^-]{0,80}PRIVATE KEY-----[\s\S]*?(?:-----END [^-]{0,80}PRIVATE KEY-----|$)/gi,
      '[私钥已隐藏]',
    )
    .replace(
      /((?:authorization|proxy-authorization)\s*[:=]\s*["']?(?:bearer|basic)?\s*)[^\s"',;]+/gi,
      '$1[已隐藏]',
    )
    .replace(/\b(Bearer)\s+[\w.~+/=-]{8,}/gi, '$1 [已隐藏]')
    .replace(/((?:set-)?cookie["']?\s*[:=]\s*["']?)[^\r\n"']+/gi, '$1[已隐藏]')
    .replace(
      /((?:api[_ -]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|auth[_-]?token|password|passwd|csrf[_-]?token|secret|token|密码|密钥|令牌)["']?\s*[:=：]\s*)(["'])([^\r\n]{1,4096}?)\2/gi,
      '$1$2[已隐藏]$2',
    )
    .replace(
      /((?:api[_ -]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|auth[_-]?token|password|passwd|csrf[_-]?token|secret|token|密码|密钥|令牌)["']?\s*[:=：]\s*)([^"'\r\n,;\s&]{3,})/gi,
      '$1[已隐藏]',
    )
    .replace(
      /(?:\bsk-(?:proj-|svcacct-)?[a-z\d_-]{12,}|\bAIza[0-9A-Za-z_-]{25,}|\bgh[pousr]_[A-Za-z0-9_]{15,}|\bgithub_pat_[\w]{18,}|\bAKIA[A-Z0-9]{16}|\beyJ[\w-]{8,}\.[\w-]{6,}\.[\w-]{6,})/gi,
      '[密钥已隐藏]',
    )
    .replace(/(https?:\/\/)[^/\s:@]+:[^@\s/]+@/gi, '$1[已隐藏]@')
    .replace(/\u0000/g, '')
    .trim();
}
export function shorten(s: string, n: number) {
  return s.length > n ? s.slice(0, Math.max(0, n - 1)).replace(/[\uD800-\uDBFF]$/, '') + '…' : s;
}
export function errorText(e: unknown) {
  return shorten(mask(e instanceof Error ? e.message : String(e)), 600);
}
export const titleOf = (s: string, n = 96) => shorten(mask(s).replace(/\s+/g, ' '), n) || '未命名对话';
export function safeUserText(text: string) {
  const v = text.trim();
  if (v.startsWith('这是经用户指定的双端协作任务。') && v.includes('\n\n本次任务\n'))
    return mask(v.slice(v.indexOf('\n\n本次任务\n') + '\n\n本次任务\n'.length));
  if (
    /^(?:# AGENTS\.md instructions\b|<(?:environment_context|turn_aborted|permissions instructions|collaboration_mode|user_instructions|system_reminder|app-context|subagent_notification|developer_instructions|instructions|skills_instructions)\b)/i.test(
      v,
    )
  )
    return '';
  return mask(v);
}
export function dbColumns(db: DatabaseSync, table: string) {
  return new Set(
    db
      .prepare('PRAGMA table_info("' + table + '")')
      .all()
      .map((c) => String(c.name)),
  );
}
