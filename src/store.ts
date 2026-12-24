import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  dataDir,
  inside,
  isWin,
  mask,
  parse,
  pathKey,
  shorten,
  titleOf,
  validDir,
  type Message,
  type Thread,
  type Side,
  type Note,
  type ContextData,
} from './common';

export type JobState =
  | 'queued'
  | 'starting'
  | 'running'
  | 'waiting'
  | 'stopping'
  | 'cancelled'
  | 'completed'
  | 'failed';
export interface PairInfo {
  role: 'lead' | 'review';
  id: string;
  status: JobState;
  target: Side;
}
export interface Job {
  id: string;
  target: Side;
  mode: 'review' | 'work';
  cwd: string;
  prompt: string;
  status: JobState;
  thread: string;
  reply: string;
  error: string;
  progress: string;
  created: number;
  updated: number;
  origin: string;
  resume: string;
  approval: string;
  heartbeat: number;
  pair?: PairInfo;
}
export interface Control {
  seq: number;
  job: string;
  action: 'stop' | 'steer' | 'approve' | 'reject';
  value: string;
}
export interface Handoff {
  id: string;
  target: Side;
  title: string;
  cwd: string;
  origin: string;
  created: number;
  used: number;
  text: string;
}
export const active = (s: string) => ['starting', 'running', 'waiting', 'stopping'].includes(s);
const activeSQL = "('starting','running','waiting','stopping')";
const publicJobColumns =
  'id,target,mode,cwd,substr(prompt,1,110) AS prompt,status,thread,progress,created,updated,origin,resume';
const patchColumns = new Set(['status', 'thread', 'progress', 'reply', 'error', 'approval']);
export class Store {
  db: DatabaseSync;
  constructor(dir = dataDir) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path.join(dir, 'bridge.sqlite'));
    this.db.exec(
      'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;',
    );
    this.db.exec(
      [
        'CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY,title TEXT NOT NULL,body TEXT NOT NULL,cwd TEXT NOT NULL,origin TEXT NOT NULL,updated INTEGER NOT NULL,archived INTEGER NOT NULL DEFAULT 0)',
        'CREATE TABLE IF NOT EXISTS folders (key TEXT PRIMARY KEY,path TEXT NOT NULL,updated INTEGER NOT NULL)',
        'CREATE TABLE IF NOT EXISTS handoffs (id TEXT PRIMARY KEY,target TEXT NOT NULL,title TEXT NOT NULL,cwd TEXT NOT NULL,origin TEXT NOT NULL,text TEXT NOT NULL,created INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0)',
        "CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY,target TEXT NOT NULL,mode TEXT NOT NULL,cwd TEXT NOT NULL,prompt TEXT NOT NULL,status TEXT NOT NULL,thread TEXT NOT NULL DEFAULT '',reply TEXT NOT NULL DEFAULT '',error TEXT NOT NULL DEFAULT '',progress TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL,updated INTEGER NOT NULL,origin TEXT NOT NULL,resume TEXT NOT NULL,approval TEXT NOT NULL DEFAULT '',heartbeat INTEGER NOT NULL,request TEXT UNIQUE)",
        'CREATE TABLE IF NOT EXISTS controls (seq INTEGER PRIMARY KEY AUTOINCREMENT,job TEXT NOT NULL REFERENCES jobs(id),action TEXT NOT NULL,value TEXT NOT NULL,handled INTEGER NOT NULL DEFAULT 0)',
        'CREATE INDEX IF NOT EXISTS controls_queue ON controls(job,handled,seq)',
        'CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status,updated)',
        'CREATE INDEX IF NOT EXISTS jobs_thread ON jobs(thread,created)',
        'CREATE TABLE IF NOT EXISTS pairs (lead TEXT PRIMARY KEY REFERENCES jobs(id), review TEXT UNIQUE NOT NULL REFERENCES jobs(id))',
        'CREATE TABLE IF NOT EXISTS submissions (job TEXT PRIMARY KEY REFERENCES jobs(id), fingerprint TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS peers (id TEXT PRIMARY KEY,host TEXT NOT NULL,seen INTEGER NOT NULL,info TEXT NOT NULL)',
      ].join(';'),
    );
  }
  close() {
    this.db.close();
  }
  transaction<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  folders() {
    return this.db.prepare('SELECT path,updated FROM folders ORDER BY updated DESC').all() as unknown as {
      path: string;
      updated: number;
    }[];
  }
  // Small change counters keep an open panel in sync. No message/receipt bodies or project paths.
  activity(target?: Side) {
    const box = this.db
      .prepare(
        'SELECT count(*) AS n, coalesce(max(rowid),0) AS stamp FROM handoffs WHERE used=0' +
          (target ? ' AND target=?' : ''),
      )
      .get(...(target ? [target] : []))!;
    const jobs = this.db
      .prepare(
        'SELECT (SELECT count(*) FROM jobs WHERE status IN ' +
          activeSQL +
          ') AS n, coalesce(max(rowid),0) AS stamp FROM jobs',
      )
      .get()!;
    const notes = this.db
      .prepare('SELECT count(*) AS n, coalesce(max(updated),0) AS stamp FROM notes WHERE archived=0')
      .get()!;
    return {
      counts: { inbox: Number(box.n), notes: Number(notes.n), active: Number(jobs.n) },
      changes: { inbox: Number(box.stamp), notes: Number(notes.stamp), jobs: Number(jobs.stamp) },
    };
  }
  pin(input: string, pin = true) {
    const folder = pin ? validDir(input) : input;
    if (pin)
      this.db
        .prepare('INSERT OR REPLACE INTO folders VALUES (?,?,?)')
        .run(pathKey(folder), folder, Date.now());
    else this.db.prepare('DELETE FROM folders WHERE key=?').run(pathKey(folder));
    return { path: folder, pinned: pin };
  }
  notes(q = '', cwd?: string, archived = false, offset = 0, limit = 100, projectOnly = false) {
    if (projectOnly && !cwd) throw Error('读取项目记忆时请指定目录。');
    const params: (string | number)[] = [Number(archived), q.toLowerCase()];
    const matches = 'cwd=?' + (isWin ? ' COLLATE NOCASE' : '');
    const filter =
      ' WHERE archived=? AND instr(lower(title||char(10)||body),?)>0' +
      (cwd ? ' AND (' + matches + (projectOnly ? '' : " OR cwd=''") + ')' : '');
    if (cwd) params.push(cwd);
    const total = Number(this.db.prepare('SELECT count(*) n FROM notes' + filter).get(...params)?.n);
    const rows = this.db
      .prepare(
        'SELECT id,title,substr(body,1,160) AS preview,cwd,origin,updated,archived FROM notes' +
          filter +
          ' ORDER BY updated DESC,rowid DESC LIMIT ? OFFSET ?',
      )
      .all(...params, limit, offset);
    return { notes: rows, total };
  }
  note(id: string): Note {
    const n = this.db.prepare('SELECT * FROM notes WHERE id=?').get(id) as unknown as Note | undefined;
    if (!n) throw Error('记忆不存在。');
    return n;
  }
  saveNote(title: string, body: string, cwd = '', origin = '') {
    const text = mask(body);
    if (!text) throw Error('不能保存空记忆。');
    if (text.length > 32000) throw Error('共享记忆最长 32,000 字符，请缩小选择范围。');
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO notes(id,title,body,cwd,origin,updated) VALUES (?,?,?,?,?,?)')
      .run(id, titleOf(title || text, 80), text, cwd, origin, Date.now());
    return this.note(id);
  }
  editNote(id: string, previous: number, title: string, body: string, cwd: string) {
    const text = mask(body);
    if (!text || text.length > 32000) throw Error('请填写不超过 32,000 字符的记忆。');
    return this.transaction(() => {
      const n = this.note(id);
      if (n.archived || n.updated !== previous)
        throw Error('这条记忆已在另一端更新或归档，请刷新后再编辑。');
      this.db
        .prepare('UPDATE notes SET title=?,body=?,cwd=?,updated=? WHERE id=?')
        .run(titleOf(title || text, 80), text, cwd, Math.max(previous + 1, Date.now()), id);
      return this.note(id);
    });
  }
  archiveNote(id: string, archive: boolean) {
    this.db
      .prepare('UPDATE notes SET archived=?,updated=max(updated+1,?) WHERE id=?')
      .run(Number(archive), Date.now(), id);
    return { id, archived: !!this.note(id).archived };
  }
  handoff(target: Side, c: ContextData) {
    const id = randomUUID(),
      now = Date.now();
    this.db
      .prepare('INSERT INTO handoffs(id,target,title,cwd,origin,text,created) VALUES(?,?,?,?,?,?,?)')
      .run(id, target, c.title, c.cwd, c.thread || '', c.text, now);
    return { id, target, title: c.title, chars: c.chars, cwd: c.cwd, created: now };
  }
  inbox(target?: Side, all = false, offset = 0, limit = 50) {
    const filter = ' WHERE 1=1' + (target ? ' AND target=?' : '') + (all ? '' : ' AND used=0');
    const args = target ? [target] : [];
    const rows = this.db
      .prepare(
        'SELECT id,target,title,cwd,origin,created,used FROM handoffs' +
          filter +
          ' ORDER BY created DESC,rowid DESC LIMIT ? OFFSET ?',
      )
      .all(...args, limit, offset);
    return {
      handoffs: rows,
      total: Number(this.db.prepare('SELECT count(*) AS n FROM handoffs' + filter).get(...args)?.n),
    };
  }
  receive(id: string, mark = false, target?: Side) {
    return this.transaction(() => {
      const h = this.db.prepare('SELECT * FROM handoffs WHERE id=?').get(id) as unknown as
        | Handoff
        | undefined;
      if (!h || (target && h.target !== target)) throw Error('未找到发给此端的交接。');
      if (mark && !h.used) {
        h.used = Date.now();
        this.db.prepare('UPDATE handoffs SET used=? WHERE id=?').run(h.used, id);
      }
      return h;
    });
  }
  newJob(j: {
    target: Side;
    mode: 'work' | 'review';
    cwd: string;
    prompt: string;
    origin?: string;
    resume?: string;
    request?: string;
    pairReview?: boolean;
    fingerprint?: string;
  }) {
    return this.transaction(() => {
      this.reap();
      const prior =
        j.request &&
        (this.db.prepare('SELECT * FROM jobs WHERE request=?').get(j.request) as unknown as
          | Job
          | undefined);
      if (prior) {
        if (
          prior.target !== j.target ||
          prior.mode !== j.mode ||
          prior.cwd !== j.cwd ||
          prior.prompt !== mask(j.prompt) ||
          prior.resume !== (j.resume || '') ||
          prior.origin !== (j.origin || '')
        )
          throw Error('请求编号已用于另一项任务。');
        const full = this.job(prior.id);
        const fp = this.db
          .prepare('SELECT fingerprint FROM submissions WHERE job=?')
          .get(prior.id)?.fingerprint;
        if (!!full.pair !== !!j.pairReview || (fp && fp !== j.fingerprint))
          throw Error('请求编号已用于其他协作资料。');
        return { job: full, created: false };
      }
      const running = this.db
        .prepare('SELECT * FROM jobs WHERE status IN ' + activeSQL)
        .all() as unknown as Job[];
      if (running.length >= 6) throw Error('已有 6 个任务运行中，请等待某个任务结束。');
      for (const x of running) {
        if (j.resume && (x.resume === j.resume || x.thread === j.resume))
          throw Error('该会话已在处理任务。请到任务页查看。');
        if (j.mode === 'work' && x.mode === 'work' && (inside(x.cwd, j.cwd) || inside(j.cwd, x.cwd)))
          throw Error('该目录或其子目录已有可写任务。请先完成它，或改用评阅。');
      }
      const id = randomUUID(),
        now = Date.now();
      this.db
        .prepare(
          'INSERT INTO jobs (id,target,mode,cwd,prompt,status,created,updated,origin,resume,heartbeat,request) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        )
        .run(
          id,
          j.target,
          j.mode,
          j.cwd,
          mask(j.prompt),
          'starting',
          now,
          now,
          j.origin || '',
          j.resume || '',
          now,
          j.request || null,
        );
      if (j.fingerprint) this.db.prepare('INSERT INTO submissions VALUES(?,?)').run(id, j.fingerprint);
      if (j.pairReview) {
        const review = randomUUID(),
          other = j.target === 'codex' ? 'antigravity' : 'codex';
        this.db
          .prepare(
            'INSERT INTO jobs (id,target,mode,cwd,prompt,status,created,updated,origin,resume,heartbeat,progress) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
          )
          .run(
            review,
            other,
            'review',
            j.cwd,
            '复核 · ' + mask(j.prompt),
            'queued',
            now,
            now,
            '',
            '',
            now,
            '等待主办方完成',
          );
        this.db.prepare('INSERT INTO pairs VALUES(?,?)').run(id, review);
      }
      return { job: this.job(id), created: true };
    });
  }
  reap() {
    const now = Date.now();
    this.db
      .prepare(
        "UPDATE jobs SET status='failed',error='本地执行进程已断开。请先核实目标会话的实际状态。',approval='',updated=? WHERE status IN " +
          activeSQL +
          ' AND heartbeat<?',
      )
      .run(now, now - 120000);
    this.db
      .prepare(
        "UPDATE jobs SET status='cancelled',progress='主任务未能交接，复核已取消',updated=? WHERE status='queued' AND id IN (SELECT review FROM pairs JOIN jobs main ON main.id=pairs.lead WHERE main.status IN ('failed','cancelled') OR (main.status='completed' AND main.updated<?))",
      )
      .run(now, now - 120000);
  }
  beginReview(lead: string) {
    return this.transaction(() => {
      const first = this.job(lead);
      if (first.pair?.role !== 'lead' || first.pair.status !== 'queued') return;
      const id = first.pair.id;
      if (first.status !== 'completed' || !first.reply.trim()) {
        this.db
          .prepare(
            "UPDATE jobs SET status='cancelled',updated=?,progress='主任务没有可复核的结果，已取消' WHERE id=? AND status='queued'",
          )
          .run(Date.now(), id);
        return;
      }
      const time = Date.now();
      const changed = this.db
        .prepare(
          "UPDATE jobs SET status='starting',progress='正在启动复核',updated=?,heartbeat=?,origin=? WHERE id=? AND status='queued'",
        )
        .run(time, time, first.thread, id);
      if (!changed.changes) return;
      return this.job(id);
    });
  }
  jobs(offset = 0, limit = 50) {
    this.reap();
    return {
      jobs: this.db
        .prepare(
          'SELECT ' + publicJobColumns + ' FROM jobs ORDER BY created DESC,rowid ASC LIMIT ? OFFSET ?',
        )
        .all(limit, offset),
      total: Number(this.db.prepare('SELECT count(*) n FROM jobs').get()?.n),
      active: Number(this.db.prepare('SELECT count(*) n FROM jobs WHERE status IN ' + activeSQL).get()?.n),
    };
  }
  job(id: string): Job {
    const j = this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id);
    if (!j) throw Error('找不到该任务。');
    const pair = this.db
      .prepare(
        "SELECT CASE WHEN p.lead=? THEN 'lead' ELSE 'review' END AS role, other.id, other.target, other.status FROM pairs p JOIN jobs other ON other.id=CASE WHEN p.lead=? THEN p.review ELSE p.lead END WHERE p.lead=? OR p.review=?",
      )
      .get(id, id, id, id);
    return { ...j, ...(pair ? { pair } : {}) } as unknown as Job;
  }
  patch(id: string, fields: Partial<Job>) {
    const pairs = Object.entries(fields).filter(
      (item): item is [string, string] => patchColumns.has(item[0]) && typeof item[1] === 'string',
    );
    if (!pairs.length) return;
    const now = Date.now();
    // A late progress event must not undo a stop accepted by another host.
    // A final reply can arrive before the worker polls for the stop request.
    const terminal = fields.status && !active(fields.status);
    const terminalColumns: Record<string, string> = {
      status: "status=CASE WHEN status='stopping' THEN 'cancelled' ELSE ? END",
      progress: "progress=CASE WHEN status='stopping' THEN '已停止' ELSE ? END",
      error: "error=CASE WHEN status='stopping' THEN '' ELSE ? END",
    };
    const assigned = pairs.map(([k]) => (terminal && terminalColumns[k]) || k + '=?');
    this.db
      .prepare(
        'UPDATE jobs SET ' +
          assigned.join(',') +
          ',updated=?,heartbeat=? WHERE id=? AND status IN ' +
          activeSQL +
          (terminal ? '' : " AND status<>'stopping'"),
      )
      .run(...pairs.map(([, v]) => v), now, now, id);
  }
  tick(id: string) {
    return !!this.db
      .prepare('UPDATE jobs SET heartbeat=? WHERE id=? AND status IN ' + activeSQL)
      .run(Date.now(), id).changes;
  }
  control(id: string, action: Control['action'], value = '') {
    return this.transaction(() => {
      this.reap();
      const j = this.job(id);
      if (j.status === 'queued' && action === 'stop') {
        this.db
          .prepare("UPDATE jobs SET status='cancelled',updated=?,progress='已取消后续复核' WHERE id=?")
          .run(Date.now(), id);
        return { id, action, queued: false, cancelled: true };
      }
      if (!active(j.status) || j.status === 'stopping') throw Error('任务已经结束或正在停止。');
      if (action === 'steer' && (j.status !== 'running' || j.target !== 'codex' || !value.trim()))
        throw Error('运行中的 Codex 任务才可以追加指令。');
      if (
        (action === 'approve' || action === 'reject') &&
        (!value || parse<any>(j.approval, {}).id !== value || j.status !== 'waiting')
      )
        throw Error('审批已经失效，请刷新。');
      if (action === 'approve' && (!parse<any>(j.approval, {}).canAllow || j.mode !== 'work'))
        throw Error('当前请求不能从协作桥授权。');
      if (action === 'stop') {
        this.patch(id, { status: 'stopping', approval: '', progress: '正在停止' });
        if (j.pair?.role === 'lead')
          this.db
            .prepare(
              "UPDATE jobs SET status='cancelled',updated=?,progress='主办方已停止' WHERE id=? AND status='queued'",
            )
            .run(Date.now(), j.pair.id);
      }
      if (action === 'approve' || action === 'reject')
        this.patch(id, { approval: '', progress: '正在返回审批结果' });
      this.db.prepare('INSERT INTO controls(job,action,value) VALUES(?,?,?)').run(id, action, mask(value));
      return { id, action, queued: true };
    });
  }
  next(id: string) {
    return this.transaction(() => {
      const c = this.db
        .prepare(
          "SELECT seq,job,action,value FROM controls WHERE job=? AND handled=0 ORDER BY (action='stop') DESC,seq LIMIT 1",
        )
        .get(id) as unknown as Control | undefined;
      if (c) this.db.prepare("UPDATE controls SET handled=1,value='' WHERE seq=?").run(c.seq);
      return c;
    });
  }
  extraThreads(): Thread[] {
    const rows = this.db
      .prepare(
        "SELECT thread,cwd,substr(prompt,1,100) AS prompt,min(created),max(updated) AS stamp FROM jobs WHERE thread<>'' GROUP BY thread",
      )
      .all();
    return rows.map((r) => {
      const [source, id] = String(r.thread).split(':');
      return {
        key: String(r.thread),
        source: source as Thread['source'],
        id,
        title: titleOf(String(r.prompt)),
        cwd: String(r.cwd),
        updated: Number(r.stamp),
        archived: false,
      };
    });
  }
  jobMessages(thread: string): Message[] {
    const messages: Message[] = [];
    for (const r of this.db
      .prepare('SELECT id,prompt,reply,created,updated FROM jobs WHERE thread=? ORDER BY created')
      .all(thread)) {
      messages.push({ id: 'q' + r.id, role: 'user', text: String(r.prompt), at: Number(r.created) });
      if (r.reply)
        messages.push({
          id: 'r' + r.id,
          role: 'assistant',
          text: shorten(String(r.reply), 64000),
          at: Number(r.updated),
        });
    }
    return messages;
  }
  recordHost(host: string, info: Record<string, unknown>) {
    this.db
      .prepare('INSERT OR REPLACE INTO peers VALUES(?,?,?,?)')
      .run(host + '-' + process.pid, host, Date.now(), JSON.stringify(info));
    this.db.prepare('DELETE FROM peers WHERE seen<?').run(Date.now() - 86400000);
  }
  peers() {
    return this.db
      .prepare('SELECT host,seen,info FROM peers WHERE seen>? ORDER BY seen DESC')
      .all(Date.now() - 90000)
      .map((r) => ({ host: r.host, seen: r.seen, ...parse<Record<string, boolean>>(String(r.info), {}) }));
  }
}
