import { spawn } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { available, childEnv, Rpc, type RpcEvent } from './rpc';
import { Store, active, type Job } from './store';
import {
  errorText,
  here,
  mask,
  pathKey,
  shorten,
  uid,
  validDir,
  type ContextData,
  type Side,
} from './common';
import { taskPrompt } from './context';
import { getThread } from './catalog';

type Req = { id: string; detail: string; canAllow: boolean; answer: (allow: boolean) => void };
const input = (text: string) => [{ type: 'text', text, text_elements: [] }];
const safeDetail = (s: string) => shorten(mask(s), 2800);
export class Runner {
  private id: string;
  private session = '';
  private turn = '';
  private reply = '';
  private current = '';
  private started = false;
  private stopped = false;
  private ended = false;
  private requests: Req[] = [];
  private poll?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;
  private lastFrame = 0;
  private lastBeat = 0;
  private polling = false;
  private result!: (status: 'completed' | 'cancelled' | 'failed') => void;
  private readonly done = new Promise<'completed' | 'cancelled' | 'failed'>((ok) => {
    this.result = ok;
  });
  constructor(
    private store: Store,
    private job: Job,
    private rpc: Rpc,
  ) {
    this.id = job.id;
    rpc.on('event', (e: RpcEvent) => {
      try {
        this.onEvent(e);
      } catch (err) {
        this.finish('failed', errorText(err));
      }
    });
    rpc.on('closed', (err: Error) => {
      if (!this.ended) this.finish(this.stopped ? 'cancelled' : 'failed', errorText(err));
    });
  }
  private finish(status: 'completed' | 'cancelled' | 'failed', error = '') {
    if (this.ended) return;
    this.ended = true;
    if (this.stopped) status = 'cancelled';
    this.store.patch(this.id, {
      status,
      reply: shorten(mask(this.reply || this.current), 64000),
      error: status === 'failed' ? error : '',
      approval: '',
      progress: status === 'completed' ? '已完成' : status === 'cancelled' ? '已停止' : '任务未完成',
    });
    this.result(this.store.job(this.id).status === 'cancelled' ? 'cancelled' : status);
  }
  private frame(progress: string, immediate = false) {
    if (this.ended || this.stopped || this.requests.length) return;
    if (!immediate && Date.now() - this.lastFrame < 350) return;
    this.lastFrame = Date.now();
    this.store.patch(this.id, {
      progress: shorten(mask(progress), 128),
      reply: shorten(mask(this.current || this.reply), 64000),
    });
  }
  private nextRequest() {
    if (this.stopped || this.ended) return;
    const req = this.requests[0];
    this.store.patch(
      this.id,
      req
        ? {
            status: 'waiting',
            approval: JSON.stringify({ id: req.id, detail: req.detail, canAllow: req.canAllow }),
            progress: '请在协作面板确认操作',
          }
        : { status: 'running', approval: '', progress: '正在处理' },
    );
  }
  private ask(detail: string, canAllow: boolean, answer: (allow: boolean) => void) {
    if (this.job.mode !== 'work' || this.stopped || this.ended) {
      answer(false);
      return;
    }
    const clean = safeDetail(detail);
    this.requests.push({
      id: randomUUID(),
      detail: clean,
      canAllow: canAllow && !!clean && clean === detail.trim(),
      answer,
    });
    if (this.requests.length === 1) this.nextRequest();
  }
  private onEvent(e: RpcEvent) {
    if (this.ended) return;
    const { id, method, params: p } = e;
    if (id != null) {
      const answer = (obj: unknown) => this.rpc.respond(id, obj);
      if (method === 'session/request_permission') {
        const choices = Array.isArray(p.options) ? p.options : [];
        const accept = choices.find((v: any) => v.kind === 'allow_once');
        const reject = choices.find((v: any) => v.kind === 'reject_once');
        const call = p.toolCall || {};
        const detail = [
          call.title || '反重力工具请求',
          JSON.stringify(call.rawInput || call.locations || {}, null, 2),
        ].join('\n');
        this.ask(detail, !!accept && !!call.rawInput, (allow) => {
          const opt = allow ? accept : reject;
          answer({
            outcome: opt ? { outcome: 'selected', optionId: opt.optionId } : { outcome: 'cancelled' },
          });
        });
      } else if (
        method === 'item/commandExecution/requestApproval' ||
        method === 'item/fileChange/requestApproval'
      ) {
        const detail = [p.reason, p.cwd, p.command || p.grantRoot || '文件修改申请，缺少具体命令']
          .filter(Boolean)
          .join('\n');
        this.ask(detail, !!p.command && !p.grantRoot, (allow) =>
          answer({ decision: allow ? 'accept' : 'decline' }),
        );
      } else if (method === 'item/permissions/requestApproval') answer({ permissions: {}, scope: 'turn' });
      else if (method === 'item/tool/requestUserInput') answer({ answers: {} });
      else if (method === 'mcpServer/elicitation/request') answer({ action: 'decline', content: null });
      else if (method === 'item/tool/call') answer({ success: false, contentItems: [] });
      else this.rpc.unsupported(id);
      return;
    }
    if (!this.started) return; // Ignore session/load replay.
    if (p.threadId && p.threadId !== this.session) return;
    if (p.sessionId && p.sessionId !== this.session) return;
    if (p.turnId && this.turn && p.turnId !== this.turn) return;
    if (method === 'session/update') {
      const u = p.update || {};
      if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') {
        this.current = shorten(this.current + u.content.text, 64000);
        this.frame('正在回答');
      } else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
        this.frame('正在使用工具 · ' + (u.kind || u.status || '处理中'), true);
      }
    } else if (method === 'turn/started') this.turn = p.turn?.id || this.turn;
    else if (method === 'item/started') {
      if (p.item?.type === 'agentMessage') this.current = '';
      if (p.item?.type === 'commandExecution') this.frame('正在执行命令', true);
      if (p.item?.type === 'fileChange') this.frame('正在编辑文件', true);
    } else if (method === 'item/agentMessage/delta') {
      this.current = shorten(this.current + String(p.delta || ''), 64000);
      this.frame('正在回答');
    } else if (method === 'item/completed' && p.item?.type === 'agentMessage') {
      this.current = String(p.item.text || this.current);
      if (p.item.phase !== 'commentary') this.reply = this.current;
      this.frame('正在整理结果', true);
    } else if (method === 'turn/completed') {
      if (this.turn && p.turn?.id && p.turn.id !== this.turn) return;
      const s = p.turn?.status;
      if (s === 'completed') this.finish('completed');
      else if (s === 'interrupted') this.finish('cancelled');
      else this.finish('failed', errorText(p.turn?.error?.message || 'Codex 本轮未成功完成。'));
    }
  }
  private async control() {
    if (this.polling || this.ended) return;
    this.polling = true;
    try {
      if (Date.now() - this.lastBeat > 5000) {
        this.lastBeat = Date.now();
        if (!this.store.tick(this.id)) {
          this.stop();
          return;
        }
      }
      const c = this.store.next(this.id);
      if (!c) return;
      if (c.action === 'stop') {
        this.stop();
        return;
      }
      if (c.action === 'steer') {
        if (this.turn && this.session && this.job.target === 'codex') {
          await this.rpc.call(
            'turn/steer',
            { threadId: this.session, expectedTurnId: this.turn, input: input(c.value) },
            10000,
          );
          this.frame('已追加指令', true);
        } else this.frame('本轮尚未就绪，未能追加指令', true);
      } else if (this.requests[0]?.id === c.value) {
        const r = this.requests.shift()!;
        r.answer(c.action === 'approve' && r.canAllow);
        this.nextRequest();
      }
    } catch (e) {
      this.frame('操作未执行。' + errorText(e), true);
    } finally {
      this.polling = false;
    }
  }
  stop() {
    if (this.ended || this.stopped) return;
    this.stopped = true;
    for (const r of this.requests.splice(0)) {
      try {
        r.answer(false);
      } catch {}
    }
    if (this.started && this.session) {
      try {
        if (this.job.target === 'antigravity')
          this.rpc.notify('session/cancel', { sessionId: this.session });
        else if (this.turn)
          void this.rpc
            .call('turn/interrupt', { threadId: this.session, turnId: this.turn }, 5000)
            .catch(() => {});
      } catch {}
      setTimeout(() => this.finish('cancelled'), 6500).unref();
    } else this.finish('cancelled');
  }
  private async execute(prompt: string) {
    const j = this.job;
    const resume = j.resume.split(':')[1] || '';
    const init = await this.rpc.init();
    if (this.stopped || this.ended) return;
    const codex = j.target === 'codex';
    if (codex) {
      const params = {
        cwd: j.cwd,
        approvalPolicy: 'on-request',
        approvalsReviewer: 'user',
        sandbox: j.mode === 'review' ? 'read-only' : 'workspace-write',
      };
      const res = resume
        ? await this.rpc.call('thread/resume', { ...params, threadId: resume, excludeTurns: true })
        : await this.rpc.call('thread/start', params);
      if (res.thread?.status?.type === 'active')
        throw Error('目标会话正在执行其他任务，请在原端完成后重试。');
      if (res.cwd && pathKey(res.cwd) !== pathKey(j.cwd)) throw Error('目标工作目录与选择不一致，已中止。');
      if (
        res.sandbox?.type &&
        (j.mode === 'review'
          ? res.sandbox.type !== 'readOnly'
          : !['workspaceWrite', 'readOnly'].includes(res.sandbox.type))
      )
        throw Error('Codex 没有采用所选沙箱。未发送任务。');
      this.session = res.thread?.id;
    } else {
      if (resume && !init?.agentCapabilities?.loadSession) throw Error('此版反重力不支持恢复旧会话。');
      const args = { cwd: j.cwd, mcpServers: [] };
      const res = resume
        ? await this.rpc.call('session/load', { ...args, sessionId: resume })
        : await this.rpc.call('session/new', args);
      this.session = res?.sessionId || resume;
      const mode = j.mode === 'review' ? 'plan' : 'default';
      if (res?.modes?.currentModeId !== mode)
        await this.rpc.call('session/set_mode', { sessionId: this.session, modeId: mode });
    }
    if (!uid.test(this.session) || (resume && this.session !== resume))
      throw Error('目标程序没有返回预期的会话 ID。');
    if (this.stopped || this.ended || this.store.job(this.id).status === 'stopping') {
      this.stop();
      return;
    }
    this.store.patch(this.id, {
      status: 'running',
      progress: '正在处理',
      thread: (codex ? 'codex:' : 'agy:') + this.session,
    });
    this.started = true;
    if (codex) {
      const result = await this.rpc.call('turn/start', {
        threadId: this.session,
        input: input(prompt),
      });
      this.turn = result?.turn?.id || this.turn;
      if (!this.turn && !this.ended) throw Error('没有收到 Codex 轮次编号。');
      if (this.stopped && this.turn)
        await this.rpc.call('turn/interrupt', { threadId: this.session, turnId: this.turn }, 5000);
    } else {
      const result = await this.rpc.call(
        'session/prompt',
        { sessionId: this.session, prompt: [{ type: 'text', text: prompt }] },
        7200000,
      );
      const stop = result?.stopReason;
      if (stop === 'end_turn') this.finish('completed');
      else if (stop === 'cancelled') this.finish('cancelled');
      else this.finish('failed', '反重力停止原因 ' + String(stop || '未知'));
    }
  }
  async run(prompt: string) {
    this.poll = setInterval(() => void this.control(), 350);
    this.timer = setTimeout(
      () => this.finish('failed', '协作任务已达 2 小时时限，请核实结果后续聊。'),
      7200000,
    );
    try {
      if (this.store.job(this.id).status === 'stopping') this.stop();
      else void this.execute(prompt).catch((e) => this.finish('failed', errorText(e)));
      return await this.done;
    } finally {
      clearInterval(this.poll);
      clearTimeout(this.timer);
      await this.rpc.close();
    }
  }
}

export interface Dispatch {
  target: Side;
  cwd?: string;
  mode: 'review' | 'work';
  prompt: string;
  resume?: string;
  request?: string;
  wait?: number;
  pairReview?: boolean;
}
export async function dispatch(store: Store, a: Dispatch, c?: ContextData) {
  if (process.env.DUO_BRIDGE_CHILD === '1') throw Error('协作子任务不能再次转派。');
  const prior = a.resume ? getThread(store, a.resume) : undefined;
  if (prior) {
    if (prior.archived || prior.busy) throw Error('目标会话正在运行或已归档。请另开新对话。');
    if (prior.id === process.env.CODEX_THREAD_ID || prior.id === process.env.ANTIGRAVITY_CONVERSATION_ID)
      throw Error('不能把任务发回当前执行中的会话。');
    if (prior.source !== (a.target === 'codex' ? 'codex' : 'agy'))
      throw Error('仅支持续聊目标端的 Codex 或 Antigravity CLI 会话。桌面历史可选中后带入新会话。');
  }
  const cwd = validDir(a.cwd || prior?.cwd || c?.cwd || '');
  if (prior?.cwd && pathKey(validDir(prior.cwd)) !== pathKey(cwd)) throw Error('续聊时不能切换项目目录。');
  if (!available(a.target)) throw Error('目标端尚未安装可用的命令行工具。请检查连接状态。');
  if (a.pairReview && !available(a.target === 'codex' ? 'antigravity' : 'codex'))
    throw Error('复核端的命令行工具不可用。');
  if (!mask(a.prompt)) throw Error('任务不能为空。');
  const prompt = taskPrompt(a.prompt, c, a.mode === 'review');
  const fingerprint = createHash('sha256').update(prompt).digest('hex');
  const { job, created } = store.newJob({ ...a, cwd, origin: c?.thread || '', fingerprint });
  if (created) {
    const child = spawn(process.execPath, [path.join(here, 'bridge.mjs'), 'worker', job.id], {
      stdio: ['pipe', 'ignore', 'ignore'],
      shell: false,
      windowsHide: true,
      detached: true,
      cwd: here,
      env: childEnv(),
    });
    try {
      await new Promise<void>((ok, fail) => {
        child.on('error', fail);
        child.stdin!.on('error', fail);
        child.stdin!.end(JSON.stringify({ prompt }), 'utf8', ok);
      });
      child.unref();
    } catch (e) {
      store.patch(job.id, { status: 'failed', error: errorText(e) });
      store.beginReview(job.id);
    }
  }
  return waitJob(store, job.id, a.wait || 0);
}
export async function waitJob(store: Store, id: string, seconds = 0) {
  const deadline = Date.now() + seconds * 1000;
  store.reap();
  let j = store.job(id);
  while ((active(j.status) || j.status === 'queued') && j.status !== 'waiting' && Date.now() < deadline) {
    await delay(Math.min(400, deadline - Date.now()));
    j = store.job(id);
  }
  return j;
}
export async function runChain(
  store: Store,
  job: Job,
  prompt: string,
  create = (j: Job) => new Rpc(j.target, j.cwd),
) {
  const run = async (j: Job, input: string) => {
    if (pathKey(validDir(j.cwd)) !== pathKey(j.cwd)) throw Error('执行前工作目录发生变化。');
    const runner = new Runner(store, j, create(j));
    const stop = () => runner.stop();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
      await runner.run(input);
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  };
  try {
    await run(job, prompt);
  } catch (e) {
    store.patch(job.id, { status: 'failed', error: errorText(e) });
  }
  if (job.pair?.role !== 'lead') return;
  const review = store.beginReview(job.id);
  if (!review) return;
  try {
    const completed = store.job(job.id);
    const text = '原任务\n' + completed.prompt + '\n\n主办方回复\n' + shorten(completed.reply, 24000);
    const c: ContextData = {
      title: '复核资料',
      text,
      count: 2,
      cwd: job.cwd,
      chars: text.length,
      warnings: [],
      clipped: completed.reply.length > 24000,
    };
    const reviewPrompt = taskPrompt(
      '独立复核主办方的工作。对照原任务和项目现状，明确完成情况、发现的问题、验证依据和下一步建议。只评阅，不更改文件。',
      c,
      true,
    );
    await run(review, reviewPrompt);
  } catch (e) {
    store.patch(review.id, { status: 'failed', error: errorText(e) });
  }
}
export async function workerMain(store: Store, id: string) {
  if (!uid.test(id) || process.env.DUO_BRIDGE_CHILD !== '1') throw Error('缺少工作进程标识。');
  const job = store.job(id);
  try {
    let data = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) {
      data += chunk;
      if (data.length > 300000) throw Error('任务过大。');
    }
    if (job.status === 'stopping') {
      store.patch(id, { status: 'cancelled', progress: '已停止' });
      return;
    }
    if (job.status !== 'starting') return;
    const { prompt } = JSON.parse(data);
    if (typeof prompt !== 'string' || !prompt.trim()) throw Error('缺少任务。');
    await runChain(store, job, prompt);
  } catch (e) {
    store.patch(job.id, { status: 'failed', error: errorText(e) });
    store.beginReview(job.id);
  }
}
