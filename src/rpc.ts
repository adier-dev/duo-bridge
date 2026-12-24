import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { dataDir, errorText, isWin, root, version, type Side } from './common';

export function binary(side: Side): string {
  const appdata = process.env.APPDATA,
    local = process.env.LOCALAPPDATA;
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const archName = arch === 'arm64' ? 'aarch64' : 'x86_64';
  const bin = (side === 'codex' ? 'codex' : 'agy') + (isWin ? '.exe' : '');
  const candidates =
    side === 'codex'
      ? [
          process.env.DUO_CODEX_PATH,
          process.env.CODEX_PATH,
          isWin &&
            appdata &&
            path.join(
              appdata,
              'npm',
              'node_modules',
              '@openai',
              'codex',
              'node_modules',
              '@openai',
              'codex-win32-' + arch,
              'vendor',
              archName + '-pc-windows-msvc',
              'bin',
              bin,
            ),
        ]
      : [
          process.env.DUO_AGY_PATH,
          local && path.join(local, 'agy', 'bin', bin),
          path.join(dataDir, 'bin', bin),
          path.join(root, '.tools', bin),
        ];
  for (const d of (process.env.PATH || '').split(path.delimiter))
    if (d && path.isAbsolute(d)) candidates.push(path.join(d, bin));
  for (const p of candidates) {
    if (!p || !path.isAbsolute(p) || (isWin && !p.toLowerCase().endsWith('.exe'))) continue;
    try {
      if (fs.statSync(p).isFile()) return p;
    } catch {}
  }
  throw Error(
    side === 'codex'
      ? '找不到 Codex 原生可执行文件。请在本机安装 Codex CLI。'
      : '找不到 Antigravity CLI。请安装 agy 并登录，或运行随附的安装工具。',
  );
}
export function available(target: Side) {
  try {
    binary(target);
    return true;
  } catch {
    return false;
  }
}
export function childEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      /^(?:ANTIGRAVITY_(?:CSRF_TOKEN|LS_ADDRESS|CONVERSATION_ID|PROJECT_ID)|CODEX_(?:THREAD_ID|SESSION_ID|TOOL_CALL_ID|CI|PERMISSION_PROFILE|SANDBOX.*)|PLUGIN_(?:DATA|ROOT)|CLAUDE_PLUGIN_(?:ROOT|DATA)|DUO_(?:HOST|SESSION))$/i.test(
        key,
      )
    )
      delete env[key];
  }
  env.DUO_BRIDGE_CHILD = '1';
  return env;
}
export type RpcID = string | number;
export type RpcEvent = { id?: RpcID; method: string; params: any };
export type ToolProcess = (name: string, args: string[], cwd: string) => ChildProcessWithoutNullStreams;
const launch: ToolProcess = (name, args, cwd) =>
  spawn(name, args, {
    cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    env: childEnv(),
    shell: false,
  });
export class Rpc extends EventEmitter {
  private child: ChildProcessWithoutNullStreams;
  private seq = 0;
  private pending = new Map<
    RpcID,
    { resolve: (x: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >();
  private closed = false;
  private err = '';
  constructor(
    readonly target: Side,
    cwd: string,
    launchFn = launch,
    exe = binary(target),
  ) {
    super();
    const args =
      target === 'codex'
        ? // Process-only override preserves the user's own thread plugin preferences.
          ['-c', 'plugins.duo-bridge@duo-local.enabled=false', 'app-server', '--stdio']
        : ['acp', '--stdio', '--disable-telemetry', '--sandbox'];
    this.child = launchFn(exe, args, cwd);
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (x) => {
      this.err = (this.err + String(x)).slice(-4000);
    });
    this.child.stdin.on('error', (e) => this.finish(e));
    this.child.on('error', (e) => this.finish(e));
    this.child.on('close', (code) => {
      const hint = /unauthenticated|not logged in|authentication required|not signed in/i.test(this.err)
        ? '，请先在对应应用中登录'
        : '';
      this.finish(Error('执行程序已退出（' + code + '）' + hint));
    });
    const lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    lines.on('line', (raw) => {
      let msg: any;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (typeof msg.method === 'string') {
        if (msg.method === 'currentTime/read' && msg.id != null)
          this.respond(msg.id, { currentTimeAt: Math.floor(Date.now() / 1000) });
        else this.emit('event', { id: msg.id, method: msg.method, params: msg.params || {} } as RpcEvent);
        return;
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(Error(errorText(msg.error.message || '接口调用失败')));
      else p.resolve(msg.result);
    });
  }
  private finish(e: Error) {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(e);
    }
    this.pending.clear();
    this.emit('closed', e);
  }
  private send(msg: object) {
    if (this.closed || !this.child.stdin.writable) throw Error('执行程序已断开。');
    this.child.stdin.write(
      JSON.stringify(this.target === 'antigravity' ? { jsonrpc: '2.0', ...msg } : msg) + '\n',
    );
  }
  call(method: string, params: object, ms = 60000): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error(method + ' 响应超时。'));
      }, ms);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send({ id, method, params });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }
  respond(id: RpcID, result: unknown) {
    this.send({ id, result });
  }
  unsupported(id: RpcID) {
    this.send({ id, error: { code: -32601, message: 'Unsupported request' } });
  }
  notify(method: string, params: object = {}) {
    this.send({ method, params });
  }
  async init() {
    const clientInfo = { name: 'duo-bridge', title: '双端协作', version };
    if (this.target === 'codex') {
      const info = await this.call('initialize', { clientInfo, capabilities: { experimentalApi: true } });
      this.notify('initialized');
      return info;
    }
    return this.call('initialize', {
      clientInfo: { name: 'duo-bridge', version },
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    });
  }
  async close() {
    if (!this.child.stdin.destroyed) this.child.stdin.end();
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    await Promise.race([
      new Promise<void>((ok) => this.child.once('close', () => ok())),
      delay(1500, undefined, { ref: false }),
    ]);
    if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill();
  }
}
