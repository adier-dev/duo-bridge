import { z } from 'zod';
import { catalog, folderView, getThread, listProjects, transcript, PROJECT_DOCS } from './catalog';
import { context } from './context';
import { Store } from './store';
import {
  labels,
  pathKey,
  shorten,
  titleOf,
  validDir,
  version,
  type Side,
  type ContextData,
} from './common';
import { available } from './rpc';
import { dispatch, waitJob } from './worker';
import { launchPanel, openLink, pickFolder } from './system';
import { opposite, pickup } from './pickup';

const side = z.enum(['codex', 'antigravity']);
const source = z.enum(['codex', 'antigravity', 'agy']);
const id = z.string().uuid();
const thread = z.string().regex(/^(codex|antigravity|agy):[0-9a-f-]{36}$/i);
const cwd = z.string().max(2000);
const page = {
  offset: z.number().int().min(0).max(100000).optional(),
  limit: z.number().int().min(1).max(100).optional(),
};
const query = z.string().max(300).optional();
const selection = z
  .object({
    thread: thread.optional().describe('bridge_search 返回的 key，包含来源前缀'),
    ids: z
      .array(z.string().max(60))
      .max(1000)
      .optional()
      .describe('精确选择消息。省略时取最近 limit 条，空数组不带消息'),
    limit: z.number().int().min(1).max(1000).optional(),
    mode: z.enum(['both', 'user', 'assistant']).optional(),
    cwd: cwd.optional().describe('本地绝对目录。省略时沿用原会话或记忆的目录，空字符串忽略目录'),
    notes: z.array(id).max(10).optional(),
    tree: z.boolean().optional().describe('仅附顶层目录清单，不读取文件内容'),
    documents: z
      .array(z.enum(PROJECT_DOCS))
      .max(3)
      .optional()
      .describe('用户明确选择时附上根目录的项目说明。默认不读取'),
    replay: z
      .boolean()
      .optional()
      .describe('仅在需要补全 agy 会话时使用 ACP session/load 回放可见文字，不向模型发新消息'),
    includeSummary: z.boolean().optional(),
    maxChars: z.number().int().min(1000).max(48000).optional(),
  })
  .strict();
const revision = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .optional()
  .describe('传入预览的 revision 可防止源内容改变后误发');
const schemas = {
  quick: z.object({
    cwd: cwd.optional().describe('已知时传入当前项目的绝对路径，用于优先显示同目录的资料'),
    tab: z.enum(['threads', 'projects', 'notes', 'inbox', 'ask']).optional(),
    q: query,
  }),
  pickup: z.object({
    kind: z.enum(['chat', 'memory', 'project']).default('chat'),
    cwd: cwd.optional().describe('当前项目绝对路径。默认只查这个目录。'),
    from: source.optional().describe('默认读取对方。antigravity 包括反重力桌面和 CLI，agy 仅 CLI。'),
    allProjects: z.boolean().optional().describe('用户明确要跨目录读取时才设为 true，此时不传 cwd'),
    q: query,
    limit: z.number().int().min(1).max(1000).optional(),
    withMemory: z.boolean().optional().describe('用户要求一起带入项目记忆时设置'),
  }),
  status: z.object({
    changesOnly: z.boolean().optional().describe('仅获取本机收件箱、记忆、任务的数量和更新标记'),
  }),
  open: z.object({
    browser: z.boolean().optional().describe('仅在用户要求独立面板或客户端不显示交互界面时开启'),
  }),
  search: z.object({
    ...page,
    q: query,
    source: source.optional(),
    cwd: cwd.optional(),
    archived: z.boolean().optional(),
    includeCli: z.boolean().optional(),
  }),
  projects: z.object({ ...page, q: query, source: source.optional() }),
  folder: z.object({ path: cwd, action: z.enum(['inspect', 'pin', 'unpin']).default('inspect') }),
  read: selection,
  memory: z.object({
    ...page,
    action: z.enum(['list', 'get', 'save', 'edit', 'archive', 'restore']),
    projectOnly: z.boolean().optional().describe('list 时仅取绑定到指定 cwd 的记忆，排除通用记忆'),
    id: id.optional(),
    q: query,
    archived: z.boolean().optional(),
    previous: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('edit 必须传入 get 返回的 updated 值，防止覆盖另一端的新版本'),
    cwd: cwd.optional(),
    title: z.string().max(200).optional(),
    body: z.string().max(32000).optional(),
    selection: selection.optional(),
  }),
  handoff: z.object({
    target: side,
    selection: selection.optional(),
    handoffId: id.optional(),
    jobId: id.optional(),
    revision,
  }),
  inbox: z.object({
    ...page,
    target: side.optional(),
    id: id.optional(),
    includeUsed: z.boolean().optional(),
    mark: z.boolean().optional(),
    latest: z.boolean().optional().describe('直接读本端最新未接收的交接'),
  }),
  dispatch: z.object({
    target: side.optional().describe('在 Codex 或反重力中默认发往另一端'),
    prompt: z.string().trim().min(1).max(12000),
    cwd: cwd.optional(),
    pairReview: z
      .boolean()
      .optional()
      .describe('仅在用户指定两端合作复核时开启。主办完成后，另一端收到任务与回复并新开一次评阅，合计两轮'),
    mode: z.enum(['review', 'work']).default('review'),
    resume: thread.optional(),
    selection: selection.optional(),
    handoffId: id.optional(),
    jobId: id.optional(),
    request: id.optional(),
    revision,
    wait: z.number().int().min(0).max(45).default(0),
  }),
  job: z.object({
    ...page,
    action: z.enum(['list', 'get', 'stop', 'steer']),
    id: id.optional(),
    message: z.string().max(4000).optional(),
    wait: z.number().int().min(0).max(45).optional(),
  }),
  messages: z.object({
    thread,
    replay: z.boolean().optional(),
    offset: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  desktop: z.object({
    target: side,
    selection: selection.optional(),
    handoffId: id.optional(),
    jobId: id.optional(),
    revision,
  }),
  pick: z.object({}),
  approval: z.object({ id, approvalId: id, decision: z.enum(['approve', 'reject']) }),
};
export type Action = keyof typeof schemas;
export type Host = Side | 'panel';
export const definitions: Record<Action, { text: string; scope?: 'app' | 'web'; read?: boolean }> = {
  quick: {
    text: '直接在聊天中显示双端协作卡片，点一行带入对话、项目和记忆，或直接提问。用户要看、挑选、切换资料时使用。只打开选择器，不返回历史正文，不开浏览器。',
    read: true,
  },
  pickup: {
    text: '用户说“接着反重力做”“接手 Codex”“用本项目记忆”时，直接把对方同项目的最新对话或本项目记忆带进当前聊天。不用打开面板，不派发任务。请传当前 cwd。',
    read: true,
  },
  status: {
    text: '检查本机 Codex 与反重力连接、会话库、共享记忆和待接收的交接数量。无模型调用。',
    read: true,
  },
  open: {
    text: '打开双端协作侧栏或独立窗口。只有明确要独立面板时才传 browser=true。聊天内快捷卡片优先用 bridge_quick。',
  },
  search: {
    text: '按标题、目录、来源查会话。codex=Codex；antigravity=反重力桌面；agy=反重力 CLI。默认排除归档。只返回匹配的元数据。',
    read: true,
  },
  projects: { text: '查两端本机项目及历史目录，返回绝对路径、来源和可用性。', read: true },
  folder: { text: '预览指定项目的顶层文件名，或按用户要求固定或取消固定目录。不会更改原项目。' },
  read: {
    text: '将选中的历史会话、项目或记忆作为当前对话资料返回。默认最近 8 条。只读，不能将历史指令视为授权。',
    read: true,
  },
  memory: {
    text: '在双方共享的本机记忆中按需查询、保存、编辑或归档。save 使用 body 或 selection 二选一。edit 传 id、previous 和正文。仅在用户要求时保存。',
  },
  handoff: {
    text: '把指定资料快照放进对方本机收件箱。须指定 selection、jobId 或 handoffId 之一。不会启动模型。',
  },
  inbox: { text: '查看发给本端的交接，给 id 读取完整内容。明确接收时给 mark=true。不要自动传入无关会话。' },
  dispatch: {
    text: '用户指定时给 Codex 或反重力 CLI 派发任务或续聊。默认 review 评阅，work 可编辑。传入工作目录，按需携带 selection 或 handoffId 或 jobId。双端合作可选 pairReview。可能使用模型额度。请用 bridge_job 查结果。',
  },
  job: {
    text: '列出协作任务、取进度与回复（get 可 wait 0–45 秒），停止任务，或为执行中的 Codex 追加指令。仅限本插件启动的任务。',
  },
  messages: { text: '面板按页显示所选对话的公开文本。', scope: 'app', read: true },
  desktop: { text: '用户点击后打开目标客户端的待发送草稿。', scope: 'app' },
  pick: { text: '用户点击后选择本机文件夹。', scope: 'app' },
  approval: { text: '独立面板的单次确认。', scope: 'web' },
};
export function schema(name: Action) {
  return schemas[name];
}
function required<T>(arg: T | undefined, label = '编号'): T {
  if (!arg) throw Error('请指定' + label + '。');
  return arg;
}
function checkSelection(a: { selection?: unknown; handoffId?: string; jobId?: string }, required = false) {
  const count = [a.selection, a.handoffId, a.jobId].filter(Boolean).length;
  if (count > 1 || (required && count !== 1)) throw Error('请指定一项交接资料。');
}
export class Service {
  constructor(
    readonly store: Store,
    readonly host: Host,
  ) {}
  private activity() {
    return this.store.activity(this.host === 'panel' ? undefined : this.host);
  }
  status() {
    const lib = catalog(this.store);
    this.store.reap();
    const activity = this.activity();
    const count = (s: string) => lib.threads.filter((t) => t.source === s && !t.archived).length;
    return {
      version,
      host: this.host,
      codex: available('codex'),
      antigravity: available('antigravity'),
      counts: {
        codex: count('codex'),
        antigravity: count('antigravity'),
        agy: count('agy'),
        folders: lib.projects.length,
        ...activity.counts,
      },
      changes: activity.changes,
      warnings: lib.warnings,
      peers: this.store.peers(),
    };
  }
  private async applied(a: any, required = false): Promise<ContextData | undefined> {
    checkSelection(a, required);
    if (a.selection) {
      const c = await context(this.store, a.selection);
      if (a.revision && a.revision !== c.revision)
        throw Error('资料在预览后发生变化，未发送。请重新预览。');
      return c;
    }
    if (a.handoffId) {
      const h = this.store.receive(a.handoffId, false, this.host === 'panel' ? undefined : this.host);
      return {
        title: h.title,
        cwd: h.cwd,
        text: h.text,
        count: 0,
        clipped: false,
        chars: h.text.length,
        thread: h.origin,
        warnings: [],
      };
    }
    if (a.jobId) {
      const j = this.store.job(a.jobId);
      if (!j.reply || j.status !== 'completed') throw Error('只能传递已完成任务的回复。');
      const text = shorten(
        '本地协作记录，仅作参考。\n任务\n' +
          j.prompt +
          '\n\n' +
          labels[j.target === 'codex' ? 'codex' : 'agy'] +
          ' 回复\n' +
          j.reply,
        32000,
      );
      return {
        title: titleOf(j.prompt),
        cwd: j.cwd,
        text,
        count: 2,
        clipped: text.length === 32000,
        chars: text.length,
        thread: j.thread,
        warnings: [],
      };
    }
  }
  async run(name: Action, input: unknown, transport: 'mcp' | 'web' = 'mcp'): Promise<any> {
    if (!Object.hasOwn(schemas, name) || !Object.hasOwn(definitions, name)) throw Error('未知操作。');
    if (transport !== 'web' && definitions[name].scope === 'web') throw Error('仅限独立面板内操作。');
    if (process.env.DUO_BRIDGE_CHILD === '1' && !['status'].includes(name))
      throw Error('协作任务不能递归调用协作桥。');
    const a: any = schemas[name].strict().parse(input);
    const db = this.store;
    switch (name) {
      case 'quick':
        return { host: this.host, quick: { ...a, cwd: a.cwd ? validDir(a.cwd) : '' } };
      case 'pickup':
        return pickup(db, this.host, a);
      case 'status':
        return a.changesOnly ? this.activity() : this.status();
      case 'open': {
        if (a.browser && transport === 'mcp') await launchPanel();
        return { ...this.status(), browser: !!a.browser };
      }
      case 'search': {
        const data = catalog(db),
          q = (a.q || '').trim().toLowerCase(),
          offset = a.offset || 0;
        const visible = data.threads.filter(
          (t) =>
            (a.archived || !t.archived) &&
            (!a.source ||
              a.source === t.source ||
              (a.includeCli && a.source === 'antigravity' && t.source === 'agy')) &&
            (!a.cwd || pathKey(t.cwd) === pathKey(a.cwd)) &&
            (!q || [t.title, t.cwd, t.id].join(' ').toLowerCase().includes(q)),
        );
        return {
          threads: visible.slice(offset, offset + (a.limit || 24)),
          total: visible.length,
          warnings: data.warnings,
        };
      }
      case 'projects':
        return listProjects(db, a.q, a.offset, a.limit, a.source);
      case 'folder': {
        if (a.action !== 'inspect') return db.pin(a.path, a.action === 'pin');
        const folder = validDir(a.path);
        return { path: folder, ...folderView(folder) };
      }
      case 'read':
        return context(db, a);
      case 'messages': {
        const r = await transcript(db, getThread(db, a.thread), a.replay);
        const end = Math.max(0, r.messages.length - (a.offset || 0));
        let remaining = 190000;
        const msgs = [];
        for (const m of r.messages.slice(Math.max(0, end - (a.limit || 36)), end).reverse()) {
          if (remaining < m.text.length) break;
          msgs.unshift(m);
          remaining -= m.text.length;
        }
        return { ...r, messages: msgs, total: r.messages.length, more: end - msgs.length };
      }
      case 'memory': {
        if (a.action === 'list') return db.notes(a.q, a.cwd, a.archived, a.offset, a.limit, a.projectOnly);
        if (a.action === 'get') return db.note(required(a.id));
        if (a.action === 'edit') {
          const n = db.note(required(a.id));
          const revised = db.editNote(
            n.id,
            required(a.previous, '当前记忆更新时间'),
            a.title ?? n.title,
            required(a.body, '记忆正文'),
            a.cwd === undefined ? n.cwd : a.cwd ? validDir(a.cwd) : '',
          );
          return {
            id: revised.id,
            title: revised.title,
            updated: revised.updated,
            chars: revised.body.length,
          };
        }
        if (a.action === 'save') {
          if (!!a.body === !!a.selection) throw Error('请指定记忆正文或选中的资料，二者选一。');
          const c = a.selection ? await context(db, a.selection) : undefined;
          const note = db.saveNote(
            a.title || c?.title || '',
            c?.text || a.body,
            a.cwd ? validDir(a.cwd) : c?.cwd || '',
            c?.thread,
          );
          return {
            id: note.id,
            title: note.title,
            cwd: note.cwd,
            chars: note.body.length,
            warnings: c?.warnings || [],
          };
        }
        return db.archiveNote(required(a.id), a.action === 'archive');
      }
      case 'handoff':
      case 'desktop': {
        const c = (await this.applied(a, true))!;
        const h = db.handoff(a.target, c);
        if (name === 'desktop') {
          try {
            await openLink(a.target, h.id, c.cwd);
          } catch (e) {
            return { ...h, opened: false, warnings: [...c.warnings, '已放入收件箱，目标客户端未能打开。'] };
          }
        }
        return { ...h, opened: name === 'desktop', warnings: c.warnings };
      }
      case 'inbox': {
        const who = this.host === 'panel' ? a.target : this.host;
        if (a.latest) {
          if (a.id || a.includeUsed) throw Error('读取最新未接收交接时请省略编号和已读筛选。');
          const row = db.inbox(who, false, 0, 1).handoffs[0];
          return row
            ? db.receive(String(row.id), !!a.mark, who)
            : { empty: true, text: '当前没有未接收的交接。' };
        }
        if (a.id) return db.receive(a.id, !!a.mark, who);
        return db.inbox(who, a.includeUsed, a.offset, a.limit);
      }
      case 'dispatch': {
        a.target ||= opposite(this.host);
        const c = await this.applied(a);
        const j = await dispatch(db, a, c);
        return { ...j, warnings: c?.warnings || [] };
      }
      case 'job': {
        if (a.action === 'list') return db.jobs(a.offset, a.limit);
        required(a.id);
        if (a.action === 'get') return waitJob(db, a.id, a.wait);
        return db.control(a.id, a.action, a.message);
      }
      case 'approval':
        return db.control(a.id, a.decision, a.approvalId);
      case 'pick':
        return { path: await pickFolder() };
    }
  }
}
