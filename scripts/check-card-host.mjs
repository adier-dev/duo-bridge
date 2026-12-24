// Use an isolated local provider to produce a single MCP call through the real Codex App Server.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setup, cleanup, tmp, project } from '../tests/fixtures.mjs';
setup();
const home = path.join(tmp, 'native-card');
fs.mkdirSync(home, { recursive: true });
process.env.CODEX_HOME = home;
for (const k of Object.keys(process.env)) {
  if (/^(?:OPENAI_|CHATGPT_|CODEX_(?!HOME$)|ANTIGRAVITY_|.*(?:API_KEY|ACCESS_TOKEN|AUTH_TOKEN)$)/i.test(k))
    delete process.env[k];
}
const { Rpc, binary, version } = await import('../dist/test-lib.mjs');
let step = 0;
const srv = createServer(async (req, res) => {
  let s = '';
  for await (const part of req) s += part;
  if (req.url !== '/v1/responses' || req.method !== 'POST') {
    res.writeHead(404);
    res.end();
    return;
  }
  const model = JSON.parse(s).model;
  const id = 'resp_local' + ++step;
  if (step === 1)
    assert(
      JSON.parse(s)
        .tools?.find((t) => t.name === 'mcp__duo')
        ?.tools?.some((t) => t.name === 'bridge_quick'),
    );
  const item =
    step === 1
      ? {
          id: 'fc_offline001',
          type: 'function_call',
          status: 'completed',
          namespace: 'mcp__duo',
          name: 'bridge_quick',
          arguments: JSON.stringify({ cwd: project }),
          call_id: 'call_duo_card',
        }
      : {
          id: 'msg_local' + step,
          type: 'message',
          role: 'assistant',
          status: 'completed',
          phase: 'final_answer',
          content: [{ type: 'output_text', text: 'OK', annotations: [] }],
        };
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
  const send = (type, data) =>
    res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n');
  send('response.created', {
    response: { id, object: 'response', model, status: 'in_progress', output: [] },
  });
  send('response.output_item.added', {
    output_index: 0,
    item:
      step === 1
        ? { ...item, status: 'in_progress', arguments: '' }
        : { ...item, status: 'in_progress', content: [] },
  });
  if (step === 1)
    send('response.function_call_arguments.delta', {
      output_index: 0,
      item_id: item.id,
      delta: item.arguments,
    });
  else
    send('response.output_text.delta', {
      output_index: 0,
      item_id: item.id,
      content_index: 0,
      delta: 'OK',
    });
  send('response.output_item.done', { output_index: 0, item });
  send('response.completed', {
    response: {
      id,
      object: 'response',
      model,
      status: 'completed',
      output: [item],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    },
  });
  res.end();
});
srv.listen(0, '127.0.0.1');
await once(srv, 'listening');
const port = srv.address().port;
fs.writeFileSync(
  path.join(home, 'config.toml'),
  [
    'model = "gpt-5.2"',
    'model_provider = "card_fixture"',
    'approval_policy = "on-request"',
    'sandbox_mode = "read-only"',
    '[analytics]',
    'enabled = false',
    '[model_providers.card_fixture]',
    'name = "Local fixture"',
    'base_url = "http://127.0.0.1:' + port + '/v1"',
    'wire_api = "responses"',
    'requires_openai_auth = false',
    'supports_websockets = false',
    'request_max_retries = 0',
    'stream_max_retries = 0',
  ].join('\n'),
);
const native = binary('codex');
let rpc;
const run = (args, input) => {
  const out = spawnSync(native, args, { input, windowsHide: true, encoding: 'utf8', timeout: 45000 });
  assert.equal(out.status, 0, out.stderr?.slice(0, 160));
  return out.stdout;
};
let result;
try {
  for (const [value, expected] of [
    ['1\n', true],
    ['1\n', false],
    ['\n', false],
    ['1\n', true],
  ]) {
    const c = spawnSync(process.execPath, ['dist/bridge.mjs', 'cards'], {
      input: value,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.equal(c.status, 0, c.stderr?.slice(0, 100));
    assert.equal(/^enable_mcp_apps\s+.*\btrue\s*$/m.test(run(['features', 'list'])), expected);
  }
  console.log('Cards toggle verified in a temporary Codex profile.');
  run(['plugin', 'marketplace', 'add', path.resolve('release/codex'), '--json']);
  run(['plugin', 'add', 'duo-bridge@duo-local', '--json']);
  rpc = new Rpc('codex', project, (exe, _args, cwd) =>
    spawn(exe, ['app-server', '--stdio'], { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }),
  );
  let finish;
  const done = new Promise((r) => (finish = r));
  rpc.on('event', (e) => {
    if (e.id != null) {
      console.log('Server request', e.method);
      rpc.unsupported(e.id);
      return;
    }
    if (e.params.item?.type === 'mcpToolCall')
      console.log(
        e.method,
        'resource',
        e.params.item.mcpAppResourceUri,
        'ui',
        JSON.stringify(e.params.item.mcpAppUi),
      );
    if (e.method === 'item/completed' && e.params.item?.type === 'mcpToolCall') {
      result = e.params.item;
      console.log(
        'Tool result:',
        result.server,
        result.tool,
        result.status,
        'ui',
        result.mcpAppUi?.resourceUri || result.mcpAppResourceUri || 'none',
        'mode',
        result.mcpAppUi?.preferredModelDisplayMode || 'unset',
      );
    }
    if (e.method === 'turn/completed') finish(e.params.turn?.status);
  });
  await rpc.init();
  const init = await rpc.call('thread/start', {
    cwd: project,
    sandbox: 'read-only',
    approvalPolicy: 'on-request',
    ephemeral: true,
  });
  assert.equal(init.thread.modelProvider, 'card_fixture');
  assert.equal(init.sandbox.type, 'readOnly');
  const threadId = init.thread.id;
  const inv = await rpc.call('mcpServerStatus/list', { serverName: 'duo', threadId });
  const duo = inv.data.find((d) => d.name === 'duo');
  assert.equal(duo?.serverInfo?.version, version);
  const uri = duo?.tools.bridge_quick?._meta?.ui?.resourceUri;
  assert.equal(uri, 'ui://duo-bridge/quick.html');
  const reply = await rpc.call('mcpServer/tool/call', {
    threadId,
    server: 'duo',
    tool: 'bridge_quick',
    arguments: { cwd: project },
  });
  assert.equal(reply.structuredContent?.host, 'codex');
  console.log('MCP Apps capability in initialize:', reply.structuredContent?.uiAdvertised);
  const resource = await rpc.call('mcpServer/resource/read', { threadId, server: 'duo', uri });
  assert(resource.contents[0].text.includes('data-surface="quick"'));
  console.log('Native read of the quick card resource passed.');
  await rpc.call('turn/start', {
    threadId,
    input: [{ type: 'text', text: '打开协作卡片', text_elements: [] }],
  });
  assert.equal(
    await Promise.race([done, new Promise((r) => setTimeout(() => r('timeout'), 25000).unref())]),
    'completed',
  );
  assert.equal(result?.status, 'completed');
  assert.equal(result.mcpAppUi?.resourceUri || result.mcpAppResourceUri, uri);
  assert.equal(result.mcpAppUi?.preferredModelDisplayMode, 'inline');
  console.log('The Codex native tool event identifies the plugin UI as inline.');
} finally {
  await rpc?.close();
  srv.closeAllConnections();
  srv.close();
  cleanup();
}
