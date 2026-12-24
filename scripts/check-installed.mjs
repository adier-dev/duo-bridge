// Check a real, isolated App Server thread without starting a model turn.
import { spawn } from 'node:child_process';
import { strict as assert } from 'node:assert';
import { Rpc, version } from '../dist/test-lib.mjs';

for (const worker of [false, true]) {
  const cwd = process.cwd();
  const nativeHost = (binary, _args, dir) =>
    spawn(binary, ['app-server', '--stdio'], {
      cwd: dir,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  const rpc = new Rpc('codex', cwd, worker ? undefined : nativeHost);
  rpc.on('event', (e) => {
    if (e.id != null) rpc.unsupported(e.id);
  });
  try {
    await rpc.init();
    const { thread } = await rpc.call('thread/start', {
      cwd,
      sandbox: 'read-only',
      ephemeral: true,
      approvalPolicy: 'on-request',
    });
    const threadId = thread.id;
    const { data } = await rpc.call('mcpServerStatus/list', { threadId, serverName: 'duo' });
    const service = data.find((s) => s.name === 'duo');
    if (worker) {
      assert(
        !service || !Object.keys(service.tools || {}).length,
        'The worker can still access the bridge.',
      );
      console.log('The worker has no recursive bridge tools.');
    } else {
      assert(service?.tools?.bridge_status, 'The installed duo server is missing.');
      const reply = await rpc.call('mcpServer/tool/call', {
        threadId,
        server: 'duo',
        tool: 'bridge_status',
        arguments: {},
      });
      assert.equal(reply.structuredContent?.host, 'codex');
      assert.equal(reply.structuredContent?.version, version);
      const tool = service.tools.bridge_quick;
      assert.equal(tool?._meta?.['openai/ui']?.preferredModelDisplayMode, 'inline');
      const widget = await rpc.call('mcpServer/resource/read', {
        threadId,
        server: 'duo',
        uri: tool._meta.ui.resourceUri,
      });
      assert(widget.contents[0].text.includes('data-surface="quick"'));
      const quick = await rpc.call('mcpServer/tool/call', {
        threadId,
        server: 'duo',
        tool: 'bridge_quick',
        arguments: { cwd },
      });
      assert.equal(quick.structuredContent?.quick?.cwd, cwd);
      assert.equal(quick.structuredContent?.host, 'codex');
      console.log('Verified installed inline card resource and default project.');
      console.log(
        'Codex discovered Duo Bridge',
        version,
        'via',
        service.pluginId,
        'and called bridge_status.',
      );
    }
  } finally {
    await rpc.close();
  }
}
