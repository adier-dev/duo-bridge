import { catalog } from './catalog';
import { context } from './context';
import { pathKey, side, validDir, type Side, type Source } from './common';
import type { Store } from './store';

export type Host = Side | 'panel';
export const opposite = (host: Host): Side => {
  if (host === 'panel') throw Error('请指定要使用的一端。');
  return host === 'codex' ? 'antigravity' : 'codex';
};

export interface Pickup {
  kind?: 'chat' | 'memory' | 'project';
  from?: Source;
  cwd?: string;
  q?: string;
  allProjects?: boolean;
  limit?: number;
  withMemory?: boolean;
}

// The current project always wins. Widening the search requires an explicit choice.
export async function pickup(db: Store, host: Host, args: Pickup) {
  const kind = args.kind || 'chat';
  const q = args.q?.trim().toLowerCase() || '';
  const cwd = args.cwd ? validDir(args.cwd) : '';
  if (cwd && args.allProjects) throw Error('请在当前目录和跨项目查找中选择一个范围。');
  if (kind === 'memory' || kind === 'project') {
    if (!cwd || args.allProjects) throw Error('需要指定当前项目的绝对路径。');
    if (kind === 'project') return { ...(await context(db, { cwd, tree: true })), found: true };
    const matches = db.notes(q, cwd, false, 0, 10, true);
    if (!matches.total) return { found: false, text: '当前目录没有匹配的项目记忆。', cwd, warnings: [] };
    const c = await context(db, { cwd, notes: matches.notes.map((n) => String(n.id)) });
    if (matches.total > 10) c.warnings.push('仅包含最新 10 条项目记忆。');
    return { ...c, found: true, memoryCount: matches.notes.length };
  }
  if (!cwd && !args.allProjects)
    throw Error('请传入当前项目目录。用户明确要求跨项目查找时才使用 allProjects=true。');
  const from = args.from || opposite(host);
  const data = catalog(db);
  const hits = data.threads.filter(
    (t) =>
      !t.archived &&
      (from === 'agy' ? t.source === 'agy' : side(t.source) === from) &&
      (!cwd || pathKey(t.cwd) === pathKey(cwd)) &&
      (!q || [t.title, t.cwd].join(' ').toLowerCase().includes(q)),
  );
  if (!hits.length)
    return {
      found: false,
      text: (cwd ? '当前目录' : '所选范围') + '没有匹配的对话。可以在协作卡片中选择其他项目。',
      cwd,
      warnings: data.warnings,
    };
  const first = hits[0];
  // Don't import a different project's history through an ambiguous title.
  if (q && !cwd && hits.some((t) => pathKey(t.cwd) !== pathKey(first.cwd))) {
    return {
      found: false,
      text: '多个项目有同名或相近的对话，请选择所在项目。',
      choices: hits.slice(0, 5).map((t) => ({ key: t.key, title: t.title, cwd: t.cwd })),
      warnings: [],
    };
  }
  const memories = args.withMemory && first.cwd ? db.notes('', first.cwd, false, 0, 10, true) : null;
  const c = await context(db, {
    thread: first.key,
    limit: args.limit || 8,
    notes: memories?.notes.map((n) => String(n.id)),
  });
  if (memories && memories.total > 10) c.warnings.push('仅包含最新 10 条项目记忆。');
  if (first.busy) c.warnings.push('原会话还在进行中，最后一条回复可能不完整。');
  return { ...c, found: true, memoryCount: memories?.notes.length || 0, updated: first.updated };
}
