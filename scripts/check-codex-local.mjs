// Drive the installed Codex binary with a local, deterministic Responses test double.
// Fresh CODEX_HOME, no user rollout files, no account credentials and no real model calls.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { setup, cleanup, tmp, project, agid } from '../tests/fixtures.mjs';
setup();
const safeHome = path.join(tmp, 'clean-codex');
fs.mkdirSync(safeHome, { recursive: true });
process.env.CODEX_HOME = safeHome;
for (const k of Object.keys(process.env)) {
  if (/^(?:OPENAI_|CHATGPT_|CODEX_(?!HOME$)|.*(?:API_KEY|ACCESS_TOKEN|AUTH_TOKEN)$)/i.test(k))
    delete process.env[k];
}
const responses = [];
const app = createServer(async (req, res) => {
  let body = '';
  for await (const x of req) body += x;
  if (req.url !== '/v1/responses' || req.method !== 'POST') {
    res.writeHead(404);
    res.end();
    return;
  }
  const r = JSON.parse(body);
  responses.push({ test: body.includes('交接样本'), source: body.includes('导出结果'), model: r.model });
  const index = responses.length;
  const id = 'resp_synthetic' + index;
  const answer = '本机协作测试 #' + index;
  const item = {
    id: 'msg_synthetic' + index,
    type: 'message',
    status: 'completed',
    role: 'assistant',
    phase: 'final_answer',
    content: [{ type: 'output_text', text: answer, annotations: [] }],
  };
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
  const send = (type, payload) =>
    res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...payload }) + '\n\n');
  send('response.created', {
    response: { id, object: 'response', model: r.model, status: 'in_progress', output: [] },
  });
  if (body.includes('暂停等候样本')) return;
  send('response.output_item.added', {
    output_index: 0,
    item: { ...item, status: 'in_progress', content: [] },
  });
  send('response.content_part.added', {
    item_id: item.id,
    content_index: 0,
    output_index: 0,
    part: { type: 'output_text', text: '', annotations: [] },
  });
  send('response.output_text.delta', {
    item_id: item.id,
    output_index: 0,
    content_index: 0,
    delta: answer,
  });
  send('response.output_item.done', { output_index: 0, item });
  send('response.completed', {
    response: {
      id,
      object: 'response',
      model: r.model,
      status: 'completed',
      output: [item],
      usage: { input_tokens: 4, output_tokens: 2, total_tokens: 6 },
    },
  });
  res.end();
});
app.listen(0, '127.0.0.1');
await once(app, 'listening');
const port = app.address().port;
fs.writeFileSync(
  path.join(safeHome, 'config.toml'),
  [
    'model = "gpt-5.2"',
    'model_provider = "duo_fixture"',
    'approval_policy = "on-request"',
    'sandbox_mode = "read-only"',
    '[analytics]',
    'enabled = false',
    '[model_providers.duo_fixture]',
    'name = "Local fixture"',
    'base_url = "http://127.0.0.1:' + port + '/v1"',
    'wire_api = "responses"',
    'requires_openai_auth = false',
    'supports_websockets = false',
    'request_max_retries = 0',
    'stream_max_retries = 0',
  ].join('\n'),
);
const { Store, Service, Rpc, active } = await import('../dist/test-lib.mjs');
const db = new Store();
const service = new Service(db, 'antigravity');
const preflight = new Rpc('codex', project);
try {
  await preflight.init();
  const state = await preflight.call('thread/start', {
    cwd: project,
    ephemeral: true,
    sandbox: 'read-only',
    approvalPolicy: 'on-request',
  });
  assert.equal(
    state.thread?.modelProvider,
    'duo_fixture',
    'The local test provider must be selected before sending test data.',
  );
  assert.equal(state.sandbox.type, 'readOnly');
  await preflight.close();
  console.log('Verified local-only provider and read-only sandbox.');
  const request = {
    target: 'codex',
    cwd: project,
    mode: 'review',
    prompt: '交接样本 · 请回答测试编号',
    request: randomUUID(),
    selection: { thread: 'antigravity:' + agid, limit: 1 },
    wait: 24,
  };
  const j = await service.run('dispatch', request);
  assert.equal(j.status, 'completed', j.status + ' ' + j.error);
  assert.equal(j.reply, '本机协作测试 #1');
  assert.ok(responses[0].source && responses[0].test);
  assert.equal((await service.run('dispatch', request)).id, j.id);
  console.log(
    'Native App Server received selected fixture context and returned the expected final message.',
  );
  const j2 = await service.run('dispatch', {
    target: 'codex',
    resume: j.thread,
    cwd: project,
    prompt: '继续交接样本',
    wait: 20,
  });
  assert.equal(j2.status, 'completed', j2.status + ' ' + j2.error);
  assert.equal(j2.thread, j.thread);
  assert.equal(j2.reply, '本机协作测试 #2');
  assert.equal(responses.length, 2);
  console.log('Native resume returned the same thread; duplicate requests stayed idempotent.');
  const j3 = await service.run('dispatch', {
    target: 'codex',
    cwd: project,
    prompt: '暂停等候样本',
    wait: 0,
  });
  const until = Date.now() + 16000;
  while (responses.length < 3 && Date.now() < until) await delay(100);
  assert.equal(responses.length, 3);
  await service.run('job', { id: j3.id, action: 'stop' });
  const stopped = await service.run('job', { id: j3.id, action: 'get', wait: 12 });
  assert.equal(stopped.status, 'cancelled');
  console.log('A live synthetic Codex response was cancelled successfully.');
} finally {
  if (preflight) await preflight.close().catch(() => {});
  for (const j of db.jobs().jobs) if (active(j.status) && j.status !== 'stopping') db.control(j.id, 'stop');
  app.closeAllConnections();
  app.close();
  for (let i = 0; i < 30 && db.jobs().active; i++) await delay(350);
  db.close();
  await delay(1800);
  cleanup();
}
