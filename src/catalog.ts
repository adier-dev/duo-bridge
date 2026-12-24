import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import {
  agDir,
  cleanPath,
  codexDir,
  dbColumns,
  errorText,
  existsDir,
  geminiDir,
  inside,
  labels,
  validDir,
  mask,
  newest,
  parse,
  pathKey,
  readonly,
  safeUserText,
  shorten,
  smallJson,
  titleOf,
  uid,
  type Thread,
  type Message,
  type Project,
  type Source,
} from './common';
import type { Store } from './store';
import { Rpc, type RpcEvent } from './rpc';

type CodexLabels = Record<string, { label?: string; note?: string }>;
const labelsFile = () =>
  path.join(agDir('antigravity'), 'plugin_data', 'codex-controller', 'thread-notes.json');
const str = (x: unknown) => (typeof x === 'string' ? x : '');
const fromTime = (x: unknown) =>
  typeof x === 'number'
    ? x < 1e11
      ? x * 1000
      : x
    : Date.parse(
        str(x)
          .replace(' ', 'T')
          .replace(/(\.\d{3})\d+/, '$1'),
      ) || 0;
const agDB = (s: 'antigravity' | 'agy') => path.join(agDir(s), 'conversation_summaries.db');
const agProjectDir = path.join(geminiDir, 'config', 'projects');
const codexDB = () => newest(codexDir, 'state');
export function findAgProjects() {
  const projects = new Map<string, { name: string; dirs: string[] }>();
  if (!fs.existsSync(agProjectDir)) return projects;
  for (const f of fs.readdirSync(agProjectDir)) {
    if (!f.endsWith('.json') || !uid.test(f.slice(0, -5))) continue;
    const p = smallJson<any>(path.join(agProjectDir, f), {});
    const resources = p?.projectResources?.resources;
    const dirs: string[] = Array.isArray(resources)
      ? resources.map((r: any) => cleanPath(str(r?.folderUri || r?.gitFolder?.folderUri))).filter(Boolean)
      : [];
    if (uid.test(p?.id)) projects.set(p.id, { name: titleOf(str(p.name)), dirs });
  }
  return projects;
}
function loadCodex(threads: Thread[], root: (folder: string, name: string) => void) {
  const notes = smallJson<CodexLabels>(labelsFile(), {});
  readonly(codexDB(), (db) => {
    const cols = dbColumns(db, 'threads');
    const col = (k: string, fallback = "''") => (cols.has(k) ? k : fallback);
    const sql =
      'SELECT id,cwd,title,' +
      col('name') +
      ' as label,' +
      col('archived', '0') +
      ' as archived,' +
      col('project_id') +
      ' AS projectId,' +
      col('updated_at_ms', 'NULL') +
      ' as ms,updated_at FROM threads WHERE ' +
      (cols.has('source') ? "source NOT LIKE '%subagent%' AND source NOT LIKE '%subAgent%'" : '1') +
      (cols.has('attached_thread_parent_id') ? " AND coalesce(attached_thread_parent_id,'')=''" : '') +
      ' ORDER BY updated_at DESC LIMIT 10000';
    for (const r of db.prepare(sql).iterate()) {
      const id = str(r.id);
      if (!uid.test(id)) continue;
      const title = titleOf(str(r.label) || str(notes?.[id]?.label) || safeUserText(str(r.title)));
      threads.push({
        key: 'codex:' + id,
        id,
        source: 'codex',
        title,
        cwd: cleanPath(str(r.cwd)),
        archived: !!r.archived,
        projectId: str(r.projectId),
        updated: fromTime(r.ms || r.updated_at),
      });
    }
    if (dbColumns(db, 'project_roots').has('path') && dbColumns(db, 'projects').has('name')) {
      for (const r of db
        .prepare(
          'SELECT path,name FROM project_roots JOIN projects ON project_roots.project_id=projects.id',
        )
        .all())
        root(cleanPath(str(r.path)), str(r.name));
    }
  });
}
function loadAg(
  source: 'antigravity' | 'agy',
  threads: Thread[],
  projects: ReturnType<typeof findAgProjects>,
) {
  if (!fs.existsSync(agDB(source)) && source === 'agy') return;
  readonly(agDB(source), (db) => {
    const cols = dbColumns(db, 'conversation_summaries');
    const archived = new Set<string>();
    if (dbColumns(db, 'conversations_fts').has('archived')) {
      for (const r of db
        .prepare('SELECT conversation_id FROM conversations_fts WHERE chunk_index=-1 AND archived=1')
        .all())
        archived.add(str(r.conversation_id));
    }
    const fields = [
      'conversation_id',
      'title',
      'workspace_uris',
      'project_id',
      'last_modified_time',
      'status',
      'not_fully_idle',
      'app_data_dir',
      'step_count',
    ].filter((c) => cols.has(c));
    const sql =
      'SELECT ' +
      fields.join(',') +
      ' FROM conversation_summaries ' +
      (cols.has('parent_conversation_id') ? "WHERE coalesce(parent_conversation_id,'')='' " : '') +
      'ORDER BY last_modified_time DESC LIMIT 10000';
    for (const r of db.prepare(sql).iterate()) {
      const id = str(r.conversation_id);
      if (!uid.test(id)) continue;
      if (r.step_count === 0 && !r.title) continue;
      // The CLI also indexes desktop conversations in its "Other" tab.
      const owner = str(r.app_data_dir).split(/[\\/]/).pop();
      if (
        owner &&
        ['antigravity', 'antigravity-cli'].includes(owner) &&
        owner !== path.basename(agDir(source))
      )
        continue;
      if (source === 'agy' && threads.some((t) => t.source === 'antigravity' && t.id === id)) continue;
      const projectId = str(r.project_id);
      const uris = parse<unknown>(str(r.workspace_uris), []);
      const cwd =
        (Array.isArray(uris) ? uris.map((x) => cleanPath(str(x))).find(Boolean) : '') ||
        projects.get(projectId)?.dirs[0] ||
        '';
      threads.push({
        key: source + ':' + id,
        id,
        source,
        title: titleOf(str(r.title)),
        cwd,
        projectId,
        updated: fromTime(r.last_modified_time),
        archived: archived.has(id),
        busy: !!r.not_fully_idle || /RUNNING|CANCELLING/.test(str(r.status)),
      });
    }
  });
}
export function catalog(store: Store) {
  const threads: Thread[] = [],
    map = new Map<string, Project>(),
    warnings: string[] = [];
  const root = (folder: string, source: string, alias = '', stamp = 0, pinned = false, add = false) => {
    if (!folder) return;
    const key = pathKey(folder);
    const p = map.get(key) || {
      path: folder,
      name: path.basename(folder) || folder,
      sources: [] as string[],
      projects: [] as string[],
      updated: 0,
      count: 0,
      pinned: false,
    };
    if (!p.sources.includes(source)) p.sources.push(source);
    if (alias && !p.projects.includes(alias)) p.projects.push(titleOf(alias, 72));
    p.updated = Math.max(p.updated, stamp);
    p.pinned ||= pinned;
    if (add) p.count++;
    map.set(key, p);
  };
  let projects: ReturnType<typeof findAgProjects> = new Map();
  try {
    projects = findAgProjects();
    for (const p of projects.values()) for (const f of p.dirs) root(f, 'antigravity', p.name);
  } catch (e) {
    warnings.push('反重力项目配置不可读。' + errorText(e));
  }
  try {
    loadCodex(threads, (p, n) => root(p, 'codex', n));
  } catch (e) {
    warnings.push('Codex 索引暂不可用。' + errorText(e));
  }
  for (const s of ['antigravity', 'agy'] as const) {
    try {
      loadAg(s, threads, projects);
    } catch (e) {
      warnings.push(labels[s] + ' 索引暂不可用。' + errorText(e));
    }
  }
  const byKey = new Map(threads.map((x) => [x.key, x]));
  for (const t of store.extraThreads()) {
    const existing = byKey.get(t.key);
    if (existing) {
      if (!existing.cwd) existing.cwd = t.cwd;
      if (existing.title === '未命名对话' || existing.title.startsWith('这是经用户指定的双端协作任务。'))
        existing.title = t.title;
      existing.updated = Math.max(existing.updated, t.updated);
    } else {
      byKey.set(t.key, t);
      threads.push(t);
    }
  }
  for (const t of threads) if (t.cwd && !t.archived) root(t.cwd, t.source, '', t.updated, false, true);
  for (const p of store.folders()) root(p.path, 'local', '', p.updated, true);
  return {
    threads: threads.sort((a, b) => b.updated - a.updated),
    projects: Array.from(map.values()).sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) || b.updated - a.updated || a.name.localeCompare(b.name, 'zh'),
    ),
    warnings,
  };
}
export function getThread(store: Store, key: string) {
  const data = catalog(store);
  const t = data.threads.find((x) => x.key === key);
  if (!t) throw Error('未找到会话。请刷新列表。' + data.warnings.join(' '));
  return t;
}
export function loadSummary(t: Thread) {
  if (t.source !== 'codex') return '';
  const notes = smallJson<CodexLabels>(labelsFile(), {});
  const note = str(notes?.[t.id]?.note);
  let summary = '';
  try {
    summary = readonly(newest(codexDir, 'memories'), (db) =>
      str(
        db.prepare('SELECT rollout_summary FROM stage1_outputs WHERE thread_id=?').get(t.id)
          ?.rollout_summary,
      ),
    );
  } catch {
    /* Memory is optional and varies by Codex version. */
  }
  return shorten(mask([note, summary].filter(Boolean).join('\n')), 8000);
}
async function readRollout(t: Thread, warnings: string[]) {
  const file = readonly(codexDB(), (db) =>
    str(db.prepare('SELECT rollout_path FROM threads WHERE id=?').get(t.id)?.rollout_path),
  );
  if (!file || !fs.existsSync(file)) return [];
  const real = fs.realpathSync.native(file);
  if (
    !['sessions', 'archived_sessions'].some((dir) => inside(path.join(codexDir, dir), real)) ||
    !path.basename(real).endsWith(t.id + '.jsonl')
  )
    throw Error('已拒绝读取会话库外的文件。');
  const messages: Message[] = [],
    events: Message[] = [];
  const stream = fs.createReadStream(real, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  let line = 0,
    partial = false;
  try {
    for await (const raw of lines) {
      line++;
      if (raw.length > 3 * 1024 * 1024) {
        partial = true;
        continue;
      }
      const row = parse<any>(raw, null),
        p = row?.payload;
      if (!p) continue;
      if (row.type === 'response_item' && p.type === 'message' && ['user', 'assistant'].includes(p.role)) {
        if (p.role === 'assistant' && p.phase === 'commentary') continue;
        if (!Array.isArray(p.content)) continue;
        const texts = p.content
          .filter(
            (v: any) =>
              ['input_text', 'output_text', 'text'].includes(v?.type) && typeof v.text === 'string',
          )
          .map((v: any) => (p.role === 'user' ? safeUserText(v.text) : mask(v.text)))
          .filter(Boolean);
        if (texts.length)
          messages.push({
            id: 'm' + line,
            role: p.role,
            text: shorten(texts.join('\n'), 64000),
            at: fromTime(row.timestamp),
          });
      } else if (
        row.type === 'event_msg' &&
        ['user_message', 'agent_message'].includes(p.type) &&
        p.phase !== 'commentary'
      ) {
        const user = p.type === 'user_message',
          text = user ? safeUserText(str(p.message)) : mask(str(p.message));
        if (text)
          events.push({
            id: 'e' + line,
            role: user ? 'user' : 'assistant',
            text: shorten(text, 64000),
            at: fromTime(row.timestamp),
          });
      }
    }
  } finally {
    lines.close();
    stream.destroy();
  }
  if (partial) warnings.push('已跳过超大记录。');
  return messages.length ? messages : events;
}
export function unpackBody(
  role: Message['role'],
  body: string,
  raw: unknown,
  chunk: number,
  first: number,
) {
  const buf = Buffer.from(body, 'utf8');
  const json = raw instanceof Uint8Array ? Buffer.from(raw).toString('utf8') : str(raw);
  const offsets = parse<unknown>(json, []);
  const pairs = [...(Array.isArray(offsets) ? offsets : [])].filter(
    (x) =>
      Array.isArray(x) &&
      Number.isSafeInteger(x[0]) &&
      Number.isSafeInteger(x[1]) &&
      x[1] >= 0 &&
      x[1] < buf.length,
  );
  if (!pairs.length && buf.length) pairs.push([first + (role === 'assistant' ? 1 : 0), 0]);
  const result: { step: number; message: Message }[] = [];
  for (const [i, [step, pos]] of pairs.entries()) {
    const end = pairs[i + 1]?.[1] ?? buf.length;
    if (end <= pos) continue;
    const segment = buf.subarray(pos, end).toString('utf8');
    const text = role === 'user' ? safeUserText(segment) : mask(segment);
    if (text)
      result.push({
        step,
        message: {
          id: (role === 'user' ? 'u' : 'a') + chunk + '-' + step,
          role,
          text: shorten(text, 64000),
        },
      });
  }
  return result;
}
function readAg(t: Thread, warnings: string[], store: Store) {
  if (t.source === 'codex' || !fs.existsSync(agDB(t.source))) return [];
  return readonly(agDB(t.source), (db) => {
    const messages: Message[] = [];
    if (dbColumns(db, 'conversations_fts').has('user_body')) {
      const sql =
        'SELECT chunk_index,chunk_first_step,user_step_byte_offsets,agent_step_byte_offsets,user_body,agent_body FROM conversations_fts WHERE conversation_id=? AND chunk_index>=0 ORDER BY chunk_index';
      for (const r of db.prepare(sql).iterate(t.id)) {
        const chunk = Number(r.chunk_index),
          first = Number(r.chunk_first_step);
        const steps = [
          ...unpackBody('user', str(r.user_body), r.user_step_byte_offsets, chunk, first),
          ...unpackBody('assistant', str(r.agent_body), r.agent_step_byte_offsets, chunk, first),
        ];
        messages.push(...steps.sort((a, b) => a.step - b.step).map((x) => x.message));
      }
    }
    if (messages.length) return messages;
    if (store.jobMessages(t.key).length) return [];
    const preview = safeUserText(
      str(
        db.prepare('SELECT preview FROM conversation_summaries WHERE conversation_id=?').get(t.id)?.preview,
      ),
    );
    if (preview) {
      warnings.push('此会话没有可用的正文索引，仅显示摘要。');
      messages.push({ id: 'preview', role: 'user', text: shorten(preview, 3000) });
    }
    return messages;
  });
}
export function replayParser() {
  const lines: Message[] = [];
  let lastId = '';
  const onMessage = (u: any) => {
    if (u?.content?.type !== 'text' || typeof u.content.text !== 'string') return;
    const role =
      u.sessionUpdate === 'agent_message_chunk'
        ? 'assistant'
        : u.sessionUpdate === 'user_message_chunk'
          ? 'user'
          : undefined;
    if (!role) return;
    const text = u.content.text;
    if (role === 'user' && /^\/(plan|default|accept-edits)$/.test(text.trim())) return;
    const group = str(u.messageId);
    const prev = lines.at(-1);
    if (group && prev?.role === role && group === lastId) prev.text += text;
    else lines.push({ role, id: 'p' + lines.length, text });
    lastId = group;
  };
  return {
    onMessage,
    result: () =>
      lines
        .map((m) => ({
          ...m,
          text: shorten(m.role === 'user' ? safeUserText(m.text) : mask(m.text), 64000),
        }))
        .filter((m) => m.text),
  };
}
async function replayCLI(t: Thread, store: Store) {
  if (t.busy || t.archived) throw Error('当前会话正在运行或已归档，无法回放。');
  if (
    store.db
      .prepare(
        "SELECT 1 FROM jobs WHERE thread=? AND status IN ('starting','running','waiting','stopping')",
      )
      .get(t.key)
  )
    throw Error('请等待当前任务结束后再读取完整记录。');
  const cwd = validDir(t.cwd);
  const rpc = new Rpc('antigravity', cwd);
  const parser = replayParser();
  rpc.on('event', (e: RpcEvent) => {
    if (e.id !== undefined) {
      if (e.method === 'session/request_permission')
        rpc.respond(e.id, { outcome: { outcome: 'cancelled' } });
      else rpc.unsupported(e.id);
      return;
    }
    if (e.method === 'session/update' && e.params.sessionId === t.id) parser.onMessage(e.params.update);
  });
  try {
    const init = await rpc.init();
    if (!init.agentCapabilities?.loadSession) throw Error('当前 CLI 不支持读取会话。');
    const state = await rpc.call('session/load', { sessionId: t.id, cwd, mcpServers: [] }, 30000);
    if (state?.sessionId && state.sessionId !== t.id) throw Error('反重力返回了不同的会话。');
    if (init.agentCapabilities?.sessionCapabilities?.close)
      await rpc.call('session/close', { sessionId: t.id }, 5000).catch(() => {});
    return parser.result();
  } finally {
    await rpc.close();
  }
}
export async function transcript(store: Store, t: Thread, replay = false) {
  const warnings: string[] = [];
  let messages: Message[] = [];
  if (replay && t.source === 'agy') {
    messages = await replayCLI(t, store);
    if (!messages.length) throw Error('反重力 CLI 没有返回可读正文。');
    return { thread: t, messages, warnings };
  }
  try {
    messages = t.source === 'codex' ? await readRollout(t, warnings) : readAg(t, warnings, store);
  } catch (e) {
    warnings.push('部分内容不可读。' + errorText(e));
  }
  if (!messages.length) {
    messages = store.jobMessages(t.key);
    warnings.push(
      messages.length ? '当前仅显示经协作桥发送的轮次。' : '没有可读的消息，可能仍在生成或尚未建立索引。',
    );
  }
  return { thread: t, messages, warnings };
}
export const PROJECT_DOCS = ['README.md', 'AGENTS.md', 'GEMINI.md'] as const;
function documentNames(folder: string) {
  return PROJECT_DOCS.filter((name) => {
    try {
      const entry = fs.lstatSync(path.join(folder, name));
      return entry.isFile() && !entry.isSymbolicLink() && entry.nlink === 1;
    } catch {
      return false;
    }
  });
}
export function projectDocument(folder: string, name: string) {
  if (!PROJECT_DOCS.some((x) => x === name)) throw Error('只可读取选中的项目说明文件。');
  const file = path.join(folder, name);
  if (
    !documentNames(folder).some((x) => x === name) ||
    pathKey(fs.realpathSync.native(file)) !== pathKey(file)
  )
    throw Error(name + ' 不是可用的项目说明文件。');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const stat = fs.fstatSync(fd),
      found = fs.lstatSync(file);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.ino !== found.ino ||
      stat.dev !== found.dev ||
      stat.size > 256 * 1024
    )
      throw Error(name + ' 不是普通文件或超过 256 KiB。');
    const buf = Buffer.alloc(Math.min(stat.size + 1, 256 * 1024 + 1));
    const size = fs.readSync(fd, buf, 0, buf.length, 0);
    if (size !== stat.size || buf.subarray(0, size).includes(0)) throw Error('文件有变化或不是文本。');
    const text = mask(new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, size)));
    return { name, text: shorten(text, 8000), clipped: text.length > 8000 };
  } finally {
    fs.closeSync(fd);
  }
}
export function folderView(folder: string) {
  const skip =
    /^(?:\.|node_modules$|vendor$|build$|coverage$|dist$|target$|__pycache__$|venv$|env$|private$|secrets?$|credentials?$)|(?:secret|credential|password|token|id_rsa|id_ed25519|keyfile)|\.(?:pem|key|p12|pfx|sqlite\d*|db|kdbx|env|jks|keystore|log)$/i;
  const entries = fs
    .readdirSync(folder, { withFileTypes: true })
    .filter(
      (x) =>
        !skip.test(x.name) &&
        (x.isFile() || x.isDirectory()) &&
        !x.isSymbolicLink() &&
        !/[\u0000-\u001f]/.test(x.name),
    )
    .sort(
      (a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name, 'zh'),
    );
  return {
    items: entries.slice(0, 120).map((e) => ({ name: e.name, dir: e.isDirectory() })),
    more: Math.max(0, entries.length - 120),
    documents: documentNames(folder),
  };
}
export function listProjects(store: Store, q = '', offset = 0, limit = 60, source?: Source) {
  const { projects, warnings } = catalog(store);
  const visible = projects.filter(
    (p) =>
      (!source || p.sources.includes(source)) &&
      [p.path, ...p.projects].join(' ').toLowerCase().includes(q.toLowerCase()),
  );
  return {
    projects: visible.slice(offset, offset + limit).map((p) => ({ ...p, available: existsDir(p.path) })),
    total: visible.length,
    warnings,
  };
}
