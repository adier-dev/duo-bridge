import { Service } from './service';
import { Store } from './store';
import { startMcp } from './server';
import { workerMain } from './worker';
import { startWeb } from './web';
import { openBrowser } from './system';
import { errorText } from './common';
import { Rpc } from './rpc';
import { configureCards } from './cards';

async function main() {
  const [command = 'mcp', arg] = process.argv.slice(2);
  if (command === 'cards') return configureCards();
  const store = new Store();
  const host = arg === 'antigravity' ? 'antigravity' : arg === 'codex' ? 'codex' : 'panel';
  const service = new Service(store, host);
  if (command === 'mcp') return startMcp(service);
  if (command === 'worker') {
    try {
      await workerMain(store, arg);
    } finally {
      store.close();
    }
    return;
  }
  if (command === 'panel') {
    const { url, server } = await startWeb(service);
    server.once('close', () => store.close());
    process.once('SIGINT', () => server.close());
    if (arg === '--no-open') console.log(url);
    else {
      try {
        await openBrowser(url);
        process.send?.('ready');
        if (!process.send)
          console.log('双端协作已在浏览器打开。关闭此窗口将停止面板，不影响运行中的任务。');
      } catch {
        if (process.send) {
          process.send('failed');
          server.close();
        } else console.log('请在本机浏览器打开临时链接\\n' + url);
      }
    }
    return;
  }
  try {
    if (command === 'doctor') {
      const result = { ...service.status(), connections: {} as Record<string, string> };
      if (arg === '--connect') {
        for (const target of ['codex', 'antigravity'] as const) {
          let rpc: Rpc | undefined;
          try {
            rpc = new Rpc(target, process.cwd());
            await rpc.init();
            result.connections[target] = 'connected';
          } catch (e) {
            result.connections[target] = errorText(e);
          } finally {
            await rpc?.close();
          }
        }
      }
      if (process.argv.includes('--summary')) {
        const c = result.counts;
        console.log('双端协作 v' + result.version + ' · 本机连接检查');
        for (const target of ['codex', 'antigravity'] as const) {
          const connected = result.connections[target] === 'connected';
          console.log(
            (target === 'codex' ? 'Codex' : 'Antigravity') +
              '    ' +
              (connected ? '程序已连接' : result.connections[target] || '未检查'),
          );
          if (!connected) process.exitCode = 1;
        }
        console.log(
          '可用会话    Codex ' + c.codex + '    反重力桌面 ' + c.antigravity + '    CLI ' + c.agy,
        );
        console.log(
          '项目及历史目录 ' +
            c.folders +
            '    共享记忆 ' +
            c.notes +
            '    未读交接 ' +
            c.inbox +
            '    运行任务 ' +
            c.active,
        );
        for (const w of result.warnings) console.log('提示 · ' + w);
        console.log('本次只检查本地接口与索引，未向模型发送任务。登录与额度请在对应应用中查看。');
      } else console.log(JSON.stringify(result, null, 2));
      return;
    }
    throw Error('支持 mcp codex、mcp antigravity、panel 或 doctor --connect。');
  } finally {
    store.close();
  }
}
main().catch((e) => {
  console.error(errorText(e));
  process.exitCode = 1;
});
