import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Service, schema, definitions, type Action } from './service';
import { errorText, here, version } from './common';

const mime = 'text/html;profile=mcp-app';
const surfaces = {
  panel: '双端协作面板',
  quick: '双端协作快捷卡片',
  task: '双端任务进度',
};
const uri = (surface: keyof typeof surfaces) => 'ui://duo-bridge/' + surface + '.html';
function supportsUi(mcp: McpServer) {
  const extensions = mcp.server.getClientCapabilities()?.extensions as Record<string, unknown> | undefined;
  return !!extensions?.['io.modelcontextprotocol/ui'];
}
const entrypoints = ['aux_pane', 'global'].map((type) => ({ type, title: '双端协作' }));
export function createMcp(service: Service) {
  const mcp = new McpServer({ name: 'duo-bridge', title: '双端协作', version });
  const child = process.env.DUO_BRIDGE_CHILD === '1';
  if (!child)
    for (const surface of Object.keys(surfaces) as (keyof typeof surfaces)[]) {
      const resourceUri = uri(surface);
      mcp.registerResource(
        surfaces[surface],
        resourceUri,
        { mimeType: mime, _meta: { ui: { prefersBorder: false } } },
        async () => ({
          contents: [
            {
              uri: resourceUri,
              mimeType: mime,
              text: fs
                .readFileSync(path.join(here, 'panel.html'), 'utf8')
                .replace('data-surface="panel"', 'data-surface="' + surface + '"'),
            },
          ],
        }),
      );
    }
  for (const [name, def] of Object.entries(definitions) as [Action, (typeof definitions)[Action]][]) {
    if (def.scope === 'web' || (child && name !== 'status')) continue;
    const meta =
      name === 'open'
        ? {
            ui: { resourceUri: uri('panel') },
            'openai/ui': { preferredModelDisplayMode: 'fullscreen' },
            'com.google.antigravity/ui': { entrypoints },
          }
        : name === 'quick' || name === 'dispatch'
          ? {
              ui: { resourceUri: uri(name === 'quick' ? 'quick' : 'task') },
              'openai/ui': { preferredModelDisplayMode: 'inline' },
            }
          : def.scope === 'app'
            ? { ui: { visibility: ['app'] } }
            : undefined;
    mcp.registerTool(
      'bridge_' + name,
      {
        description: def.text,
        inputSchema: schema(name).strict() as any,
        annotations: {
          readOnlyHint: !!def.read,
          destructiveHint: name === 'dispatch' || name === 'job',
          openWorldHint: name === 'dispatch' || name === 'job' || name === 'open' || name === 'desktop',
        },
        ...(meta ? { _meta: meta } : {}),
      },
      async (args: any) => {
        try {
          const obj = await service.run(name, args);
          if (name === 'quick') obj.uiAdvertised = supportsUi(mcp);
          const text =
            name === 'quick'
              ? '双端协作卡片已就绪。若未显示，可以直接说“接着对方做”“用本项目记忆”或“让对方检查…”。'
              : name === 'open'
                ? obj.browser
                  ? '已打开本机双端协作面板。'
                  : '双端协作面板已就绪。若当前客户端不显示面板，可传 browser=true 打开独立窗口。'
                : name === 'read' || name === 'pickup'
                  ? obj.text +
                    (obj.choices ? '\n' + JSON.stringify(obj.choices) : '') +
                    (obj.warnings?.length ? '\n\n提示 · ' + obj.warnings.join(' ') : '')
                  : JSON.stringify(obj);
          return { content: [{ type: 'text' as const, text }], structuredContent: obj };
        } catch (e) {
          return { isError: true, content: [{ type: 'text' as const, text: errorText(e) }] };
        }
      },
    );
  }
  return mcp;
}
export async function startMcp(service: Service) {
  const server = createMcp(service);
  const ping = () => {
    if (process.env.DUO_BRIDGE_CHILD !== '1')
      service.store.recordHost(service.host, {
        desktopApi: !!process.env.ANTIGRAVITY_LS_ADDRESS && !!process.env.ANTIGRAVITY_CSRF_TOKEN,
        node: process.versions.node,
        version,
        ui: supportsUi(server),
      });
  };
  ping();
  const timer = setInterval(ping, 45000);
  timer.unref();
  const transport = new StdioServerTransport();
  server.server.oninitialized = ping;
  await server.connect(transport);
  const close = () => {
    clearInterval(timer);
    void server.close().finally(() => service.store.close());
  };
  process.stdin.once('end', close);
}
