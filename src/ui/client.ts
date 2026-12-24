import { App, applyDocumentTheme } from '@modelcontextprotocol/ext-apps';
import type { Action } from '../service';
import { version } from '../version';
const web =
  window.top === window.self && location.hostname === '127.0.0.1' && location.protocol === 'http:';
let token = '';
let app: App | undefined;
export function supportsAttach() {
  return !!app?.getHostCapabilities()?.updateModelContext;
}
export const supportsMessage = () => !!app?.getHostCapabilities()?.message;
export async function sendReference(text: string) {
  if (!app || !supportsMessage()) throw Error('当前窗口不能发送消息。');
  const res = await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] });
  if (res?.isError) throw Error('客户端未接受接手指令。');
}
export const standalone = web;
export async function attach(text: string) {
  if (!app || !supportsAttach()) throw Error('此窗口没有可附加的对话。请用复制或打开草稿。');
  const result = await app.updateModelContext({ content: text ? [{ type: 'text', text }] : [] });
  if (result && 'isError' in result && result.isError) throw Error('客户端未接受这份资料。');
}
export async function connect(reload: (obj?: any) => void) {
  const theme = (name?: string) => document.documentElement.classList.toggle('dark', name === 'dark');
  if (web) {
    const key = 'duo.local';
    token = location.hash.slice(1) || sessionStorage.getItem(key) || '';
    if (token) {
      sessionStorage.setItem(key, token);
      history.replaceState(null, '', '/');
    }
    const mq = matchMedia('(prefers-color-scheme: dark)');
    theme(mq.matches ? 'dark' : 'light');
    mq.onchange = () => theme(mq.matches ? 'dark' : 'light');
    setInterval(() => {
      if (!document.hidden) void request('ping').catch(() => {});
    }, 60000);
    return;
  }
  app = new App({ name: 'duo-bridge', version }, {});
  let initialArgs: unknown;
  const quick = document.body.dataset.surface === 'quick';
  let opened = false;
  let pending = 0;
  function showQuick(payload: any) {
    clearTimeout(pending);
    if (opened && !payload?.error) return;
    opened = !payload?.error;
    reload(payload);
  }
  app.ontoolinput = (data) => {
    initialArgs = data.arguments;
    if (!quick || opened) return;
    // Some clients only deliver tool input. Prefer the validated result when both arrive.
    clearTimeout(pending);
    pending = window.setTimeout(() => showQuick({ quick: initialArgs || {} }), 900);
  };
  app.ontoolresult = (result) => {
    if (quick) {
      if (result.isError)
        showQuick({
          error: result.content[0]?.type === 'text' ? result.content[0].text : '无法打开协作卡片。',
        });
      else {
        const data = result.structuredContent;
        showQuick(
          data && typeof data === 'object' && 'quick' in data ? data : { quick: initialArgs || {} },
        );
      }
      return;
    }
    if (result.isError)
      reload({ error: result.content[0]?.type === 'text' ? result.content[0].text : '无法打开协作卡片。' });
    else {
      if (result.structuredContent) {
        reload(result.structuredContent);
        return;
      }
      if (document.body.dataset.surface === 'task' && result.content?.[0]?.type === 'text') {
        try {
          reload(JSON.parse(result.content[0].text));
          return;
        } catch {}
        reload({ error: '无法读取任务，请在更多中查看。' });
        return;
      }
      reload();
    }
  };
  app.onhostcontextchanged = (ctx) => {
    if (ctx.theme) {
      applyDocumentTheme(ctx.theme);
      theme(ctx.theme);
    }
  };
  await app.connect();
  theme(app.getHostContext()?.theme);
  if (quick && !opened && !pending) {
    pending = window.setTimeout(
      () => showQuick({ error: '没有收到当前项目。可以重新打开卡片，或直接说“接着对方做”。' }),
      5000,
    );
  }
}
export async function request(action: Action | 'ping', args: any = {}): Promise<any> {
  if (web) {
    const res = await fetch('/api', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, args }),
      credentials: 'omit',
      redirect: 'error',
    });
    const obj = await res.json();
    if (!res.ok) throw Error(obj.error || '请求失败。');
    return obj.result;
  }
  if (!app) throw Error('请在双端协作插件或本机面板中打开。');
  const res = await app.callServerTool(
    { name: 'bridge_' + action, arguments: args },
    { timeout: action === 'pick' ? 125000 : 60000 },
  );
  if (res.isError) throw Error(res.content?.[0]?.type === 'text' ? res.content[0].text : '操作失败。');
  if (res.structuredContent) return res.structuredContent;
  if (res.content?.[0]?.type === 'text') {
    const text = res.content[0].text;
    if (action === 'read' || action === 'pickup') return { text, warnings: [] };
    try {
      return JSON.parse(text);
    } catch {}
  }
  throw Error('客户端没有返回可用数据。请刷新后重试。');
}
