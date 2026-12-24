import { test, after } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { setup, cleanup, project, cid, agid, duoHome, codexHome, agHome } from './fixtures.mjs';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import assert from 'node:assert/strict';
setup();
const peers = {};
const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
for (const side of ['codex', 'antigravity']) {
  const installed = process.env.DUO_TEST_INSTALLED === '1';
  const root = installed
    ? side === 'codex'
      ? path.join(os.homedir(), '.codex/plugins/cache/duo-local/duo-bridge', version)
      : path.join(os.homedir(), '.gemini/config/plugins/duo-bridge')
    : path.resolve('release', side, 'plugins', 'duo-bridge');
  const mcp = JSON.parse(
    fs.readFileSync(path.join(root, side === 'codex' ? 'mcp.json' : 'mcp_config.json'), 'utf8'),
  ).mcpServers.duo;
  const args = mcp.args.map((a) => a.replace('$' + '{PLUGIN_ROOT}', root));
  const client = new Client({ name: 'duo-local-check', version: '1.0.0' }, { capabilities: {} });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args,
    cwd: root,
    env: {
      ...process.env,
      CODEX_HOME: codexHome,
      DUO_GEMINI_HOME: agHome,
      DUO_HOME: duoHome,
      PLUGIN_ROOT: root,
    },
  });
  await client.connect(transport);
  peers[side] = client;
}
const call = async (side, method, args = {}) => {
  const r = await peers[side].callTool({ name: 'bridge_' + method, arguments: args });
  assert(!r.isError, r.content?.[0]?.text);
  return r.structuredContent;
};
after(async () => {
  await Promise.all(Object.values(peers).map((c) => c.close()));
  cleanup();
});
test('installed stdio definitions: tools, media type, entry points and default open', async () => {
  for (const side of Object.keys(peers)) {
    const client = peers[side];
    const list = await client.listTools();
    assert.equal(list.tools.length, 16);
    assert.ok(!list.tools.some((t) => t.name === 'bridge_approval'));
    const open = list.tools.find((t) => t.name === 'bridge_open');
    assert.deepEqual(
      open._meta['com.google.antigravity/ui'].entrypoints.map((x) => x.type),
      ['aux_pane', 'global'],
    );
    const resources = await client.listResources();
    for (const [name, surface] of [
      ['bridge_quick', 'quick'],
      ['bridge_dispatch', 'task'],
    ]) {
      const entry = list.tools.find((t) => t.name === name);
      assert.equal(entry._meta['com.google.antigravity/ui'], undefined);
      assert.equal(entry._meta['openai/ui'].preferredModelDisplayMode, 'inline');
      const uri = entry._meta.ui.resourceUri;
      assert(resources.resources.some((r) => r.uri === uri));
      const html = (await client.readResource({ uri })).contents[0].text;
      assert(html.includes('data-surface="' + surface + '"'));
    }
    const resource = resources.resources.find((r) => r.uri === open._meta.ui.resourceUri);
    const { contents } = await client.readResource({ uri: resource.uri });
    assert.equal(contents[0].mimeType, 'text/html;profile=mcp-app');
    assert(contents[0].text.includes('双端协作') && contents[0].text.length > 20000);
    assert(!contents[0].text.includes('<script src='));
    assert.equal((await call(side, 'open')).host, side);
  }
});
test('quick launch returns no history, pickup works across both installed plugin manifests', async () => {
  for (const [side, key] of [
    ['codex', 'antigravity:' + agid],
    ['antigravity', 'codex:' + cid],
  ]) {
    const card = await call(side, 'quick', { cwd: project });
    assert.equal(card.quick.cwd, project);
    assert(!card.text && !card.threads && !card.notes);
    assert(!JSON.stringify(card).includes('PRIVATE'));
    const picked = await call(side, 'pickup', { cwd: project, limit: 2 });
    assert.equal(picked.thread, key);
    assert.equal(picked.count, 2);
    assert.equal((await call(side, 'status')).counts.active, 0);
  }
});
test('actual MCP process to process: both directions, folder, shared memory and stable receipts', async () => {
  for (const [a, b, source, thread] of [
    ['codex', 'antigravity', 'antigravity', 'antigravity:' + agid],
    ['antigravity', 'codex', 'codex', 'codex:' + cid],
  ]) {
    const search = await call(a, 'search', { source, cwd: project });
    assert(search.threads.some((t) => t.key === thread));
    assert.equal((await call(a, 'projects', { q: '星图' })).projects[0].path, project);
    const n = await call(a, 'memory', {
      action: 'save',
      title: '协作约定',
      body: '保留原布局',
      cwd: project,
    });
    const selection = { thread, notes: [n.id], tree: true, limit: 1 };
    const r = await call(a, 'read', selection);
    const out = await call(a, 'handoff', { target: b, selection });
    const received = await call(b, 'inbox', { id: out.id, mark: true });
    assert.equal(received.text, r.text);
    assert.match(received.text, /保留原布局/);
    assert.match(received.text, /README\.md/);
    assert.equal((await call(b, 'inbox')).total, 0);
  }
});
test('intentional application error does not break MCP connection', async () => {
  const invalid = await peers.codex.callTool({ name: 'bridge_read', arguments: { thread: 'not-an-id' } });
  assert.equal(invalid.isError, true);
  assert.equal((await call('codex', 'status')).counts.active, 0);
});
