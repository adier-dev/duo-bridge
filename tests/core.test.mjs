import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  setup,
  cleanup,
  project,
  other,
  cid,
  agid,
  agyid,
  arch,
  summaryDb,
  file,
  tmp,
  codexHome,
} from './fixtures.mjs';
setup();
const {
  Store,
  Service,
  catalog,
  context,
  mask,
  draftUrl,
  validDir,
  startWeb,
  folderView,
  cleanPath,
  unpackBody,
  replayParser,
} = await import('../dist/test-lib.mjs');
const db = new Store();
const panel = new Service(db, 'panel');
const left = new Service(db, 'codex'),
  right = new Service(db, 'antigravity');
const ck = 'codex:' + cid,
  ak = 'antigravity:' + agid;
const original = [fs.readFileSync(file), fs.readFileSync(summaryDb)];
after(() => {
  db.close();
  assert.deepEqual(original[0], fs.readFileSync(file));
  assert.deepEqual(original[1], fs.readFileSync(summaryDb));
  cleanup();
});
test('both indexes, archive/subagent handling, paths, project aliases and duplicate CLI mirrors', async () => {
  const lib = catalog(db);
  assert.deepEqual(lib.warnings, []);
  assert.equal(lib.threads.filter((x) => x.id === agid).length, 1);
  assert.equal(lib.projects.length, 2);
  const p = lib.projects.find((x) => x.path === project);
  assert.ok(p.sources.includes('antigravity') && p.sources.includes('codex'));
  assert.equal(p.projects.length, 2);
  assert.equal(lib.threads.find((x) => x.key === ak).cwd, project);
  const { threads } = await left.run('search', { limit: 100 });
  assert(!threads.some((t) => t.title === 'PRIVATE_CHILD' || t.archived));
  assert.equal(threads[0].key, ck);
  assert.equal((await left.run('search', { archived: true, q: '已归档' })).threads[0].id, arch);
  const page = await right.run('search', { limit: 3, offset: 3 });
  assert.deepEqual(page.threads, threads.slice(3, 6));
  assert.equal((await panel.run('projects', { q: '星图数据' })).total, 1);
});
test('includes only selected public messages, no commentary, tool outputs or internal text', async () => {
  const res = await panel.run('messages', { thread: ck });
  assert.equal(res.messages.length, 4);
  assert(!JSON.stringify(res).includes('PRIVATE'));
  const ids = [res.messages[1].id, res.messages[2].id];
  const read = await right.run('read', { thread: ck, ids });
  assert.equal(read.count, 2);
  assert.match(read.text, /图表、筛选器/);
  assert(!/我想把|已整理好|原插件的/.test(read.text));
  assert.match(
    (await right.run('read', { thread: ck, includeSummary: true })).text,
    /原插件的项目备注\n长期约定/,
  );
  assert.equal((await left.run('read', { thread: ck, mode: 'assistant' })).count, 2);
  const exact = await right.run('read', { thread: ck, ids: [], cwd: other });
  assert.equal(exact.count, 0);
  assert(exact.warnings.length > 0);
  await assert.rejects(right.run('read', { thread: ck, ids: ['stale-id'] }), /消息已变化/);
});
test('restores Chinese UTF8 byte offsets and sorts mixed user and assistant steps', async () => {
  const res = await panel.run('messages', { thread: ak });
  assert.deepEqual(
    res.messages.map((m) => m.role),
    ['user', 'assistant', 'user', 'assistant'],
  );
  assert.equal(res.messages[0].text, '请检查筛选器在手机上的交互。📁');
  assert.equal(res.messages[2].text, '再补一份验收清单。');
  const read = await left.run('read', { thread: ak, limit: 2 });
  assert(!read.text.includes('�'));
  assert.equal(read.count, 2);
  assert(!read.text.includes('📁'));
  assert(read.text.includes('导出结果'));
  assert.equal(
    (await panel.run('messages', { thread: ak, limit: 2, offset: 2 })).messages[1].text,
    res.messages[1].text,
  );
  assert.equal(unpackBody('user', '摘要', 'not-json', 0, 2)[0].message.text, '摘要');
  const cli = await left.run('read', { thread: 'agy:' + agyid });
  assert.match(cli.warnings.join(' '), /摘要/);
});
test('project tree cannot read arbitrary file contents or credential files and supports pin/unpin', async () => {
  const entries = folderView(project).items.map((i) => i.name);
  assert(entries.includes('README.md') && entries.includes('src'));
  assert(!entries.some((s) => /(\.env|\.pem|secret|node_modules)/i.test(s)));
  const c = await context(db, { cwd: project, tree: true });
  assert(!c.text.includes('contents-should-not-be-imported'));
  assert.match(c.text, /src\//);
  assert.throws(() => validDir(codexHome));
  assert.throws(() => validDir(path.parse(project).root));
  assert.throws(() => validDir('relative-path'));
  assert.equal(cleanPath('file://remote/share/folder'), '');
  await panel.run('folder', { path: project, action: 'pin' });
  assert.equal(db.folders()[0].path, project);
  await panel.run('folder', { path: project, action: 'unpin' });
  assert.equal(db.folders().length, 0);
});
test('one-step pickup always chooses the opposite host and current project', async () => {
  const incoming = await left.run('pickup', { cwd: project });
  assert.equal(incoming.thread, ak);
  assert.equal(incoming.count, 4);
  assert.equal(incoming.memoryCount, 0);
  const back = await right.run('pickup', { cwd: project, limit: 1 });
  assert.equal(back.thread, ck);
  assert.equal(back.count, 1);
  assert.match(back.text, /已整理好/);
  assert.doesNotMatch(back.text, /PRIVATE/);
  const manual = await left.run('pickup', { from: 'agy', cwd: other });
  assert.equal(manual.thread, 'agy:' + agyid);
  const mixed = await left.run('search', { source: 'antigravity', includeCli: true, cwd: other });
  assert(mixed.threads.some((t) => t.key === 'agy:' + agyid));
  const proj = await left.run('pickup', { kind: 'project', cwd: project });
  assert(proj.found);
  assert.match(proj.text, /src\//);
  assert.doesNotMatch(proj.text, /contents-should-not-be-imported/);
  assert.equal(db.jobs().total, 0);
});
test('one-step pickup refuses to silently cross project boundaries or mix in memories', async () => {
  const dir = path.join(tmp, 'pickups');
  const local = new Store(dir);
  try {
    const s = new Service(local, 'codex');
    const miss = await s.run('pickup', { cwd: path.join(project, 'src') });
    assert.equal(miss.found, false);
    assert(!miss.thread);
    const none = await s.run('pickup', { kind: 'memory', cwd: project });
    assert.equal(none.found, false);
    await assert.rejects(s.run('pickup', {}), /当前项目/);
    await assert.rejects(s.run('pickup', { allProjects: true, cwd: other }), /选择一个范围/);
    const broad = await s.run('pickup', { allProjects: true });
    assert.equal(broad.thread, ak);
    const ambiguous = await s.run('pickup', { q: '端', allProjects: true, from: 'codex' });
    assert.equal(ambiguous.found, false);
    assert(ambiguous.choices.length > 1);
    assert(!ambiguous.text.includes('已整理好'));
    local.saveNote('界面', '仅当前项目', project);
    local.saveNote('其他', 'PRIVATE_OTHER', other);
    local.saveNote('通用', 'PRIVATE_GLOBAL');
    const read = await s.run('pickup', { kind: 'memory', cwd: project });
    assert.equal(read.memoryCount, 1);
    assert.match(read.text, /仅当前项目/);
    assert.doesNotMatch(read.text, /PRIVATE/);
    const chat = await s.run('pickup', { cwd: project });
    assert.doesNotMatch(chat.text, /仅当前项目/);
    const combined = await s.run('pickup', { cwd: project, withMemory: true });
    assert.equal(combined.memoryCount, 1);
    assert.match(combined.text, /仅当前项目/);
    assert.doesNotMatch(combined.text, /PRIVATE/);
  } finally {
    local.close();
  }
});
test('one-step receive only returns the most recent unread item addressed to this endpoint', async () => {
  const local = new Store(path.join(tmp, 'quick-read'));
  try {
    const s = new Service(local, 'codex');
    const receive = () => s.run('inbox', { latest: true, mark: true });
    assert((await receive()).empty);
    const older = local.handoff('codex', { title: '一', text: '一', chars: 1, cwd: project });
    const newer = local.handoff('codex', { title: '二', text: '二', chars: 1, cwd: project });
    local.handoff('antigravity', { title: '三', text: '三', chars: 1, cwd: project });
    assert.equal((await s.run('inbox', { latest: true, target: 'antigravity' })).id, newer.id);
    assert.equal((await receive()).id, newer.id);
    assert.equal((await receive()).id, older.id);
    assert((await receive()).empty);
    assert.equal(local.inbox('antigravity').total, 1);
  } finally {
    local.close();
  }
});
test('best effort sensitive text masking, stable under reapplication', () => {
  const blob =
    'api_key=example_dummy_string\npassword: nope12345\nAuthorization: Bearer aabbccddeeff\nhttps://test:secretpass@ex.invalid\n-----BEGIN PRIVATE KEY-----\nexampletext\n-----END PRIVATE KEY-----';
  const txt = mask(blob);
  for (const s of ['example_dummy_string', 'nope12345', 'aabbccddeeff', 'secretpass', 'exampletext'])
    assert.ok(!txt.includes(s), s);
  assert.equal(mask(txt), txt);
});
test('both endpoints can retrieve selected shared notes, restore an archive, and limit context', async () => {
  const n = await left.run('memory', {
    action: 'save',
    title: '项目约定',
    body: '密码提示为示例。\n' + '你好世界'.repeat(520),
    cwd: project,
  });
  assert.equal((await right.run('memory', { action: 'list', q: '项目' })).total, 1);
  const text = await right.run('read', { notes: [n.id], maxChars: 1000 });
  assert(text.chars <= 1000 && text.clipped);
  await right.run('memory', { action: 'archive', id: n.id });
  assert.equal((await left.run('memory', { action: 'list' })).total, 0);
  await assert.rejects(context(db, { notes: [n.id] }), /已归档/);
  await right.run('memory', { action: 'restore', id: n.id });
  const merged = await right.run('read', { thread: ck, notes: [n.id], limit: 1 });
  assert(merged.text.includes('共享记忆') && merged.text.includes('已整理好'));
  await assert.rejects(left.run('memory', { action: 'save', body: 'x', selection: { thread: ck } }));
});
test('two-way snapshots, read receipts, desktop drafts only carry reference and project', async () => {
  for (const [a, b, key, target] of [
    [left, right, ck, 'antigravity'],
    [right, left, ak, 'codex'],
  ]) {
    const sent = await a.run('handoff', { target, selection: { thread: key, limit: 1 } });
    assert.equal((await b.run('inbox', {})).total, 1);
    const preview = await b.run('inbox', { id: sent.id });
    const url = draftUrl(target, sent.id, project);
    assert.equal(
      new URL(url).searchParams.get('prompt').includes('plugin://duo-bridge@duo-local'),
      target === 'codex',
    );
    assert.equal(preview.used, 0);
    assert.ok(url.includes(sent.id));
    assert.ok(!url.includes(encodeURIComponent(preview.title)));
    assert.equal(new URL(url).searchParams.get('path'), target === 'codex' ? project : null);
    await assert.rejects(a.run('inbox', { id: sent.id }), /未找到/);
    await assert.rejects(a.run('handoff', { target, handoffId: sent.id }), /未找到/);
    assert.equal((await b.run('inbox', { id: sent.id, mark: true })).text, preview.text);
    assert.equal((await b.run('inbox', {})).total, 0);
    assert.equal((await b.run('inbox', { includeUsed: true })).total, 1);
  }
  assert.equal(db.jobs().total, 0);
});
test('live updates expose only counts, scope deliveries to the recipient and report completions', async () => {
  const area = path.join(tmp, 'sync-check');
  const local = new Store(area);
  const left = new Service(local, 'codex');
  const right = new Service(local, 'antigravity');
  const panel = new Service(local, 'panel');
  const changes = (s) => s.run('status', { changesOnly: true });
  const initial = await changes(left);
  const peer = new Store(area);
  try {
    const sent = peer.handoff('codex', {
      title: 'PRIVATE_RECEIPT',
      cwd: project,
      text: 'PRIVATE_TEXT',
      chars: 12,
    });
    const status = await changes(left);
    assert.equal(status.counts.inbox, initial.counts.inbox + 1);
    assert.equal((await changes(right)).counts.inbox, 0);
    assert.equal((await changes(panel)).counts.inbox, 1);
    assert(status.changes.inbox > initial.changes.inbox);
    assert(!JSON.stringify(status).includes('PRIVATE'));
    assert.deepEqual(Object.keys(status).sort(), ['changes', 'counts']);
    await left.run('inbox', { id: sent.id, mark: true });
    assert.equal((await changes(panel)).counts.inbox, 0);
    const j = peer.newJob({ target: 'codex', cwd: project, mode: 'review', prompt: 'PRIVATE_TASK' }).job;
    const running = await changes(right);
    assert.equal(running.counts.active, 1);
    assert(running.changes.jobs > initial.changes.jobs);
    peer.patch(j.id, { status: 'completed', reply: 'PRIVATE_RESULT' });
    const done = await changes(left);
    assert.equal(done.counts.active, 0);
    assert(!JSON.stringify(done).includes('PRIVATE'));
  } finally {
    peer.close();
    local.close();
  }
});
test('editing a shared memory checks the other endpoint did not already change it', async () => {
  const saved = await left.run('memory', { action: 'save', title: '共享约定', body: '第一版' });
  const before = await right.run('memory', { action: 'get', id: saved.id });
  const revision = { id: saved.id, previous: before.updated, body: '第二版', action: 'edit' };
  const updated = await left.run('memory', revision);
  assert(updated.updated > before.updated);
  await assert.rejects(right.run('memory', { ...revision, body: '冲突' }), /另一端更新/);
  assert.equal((await right.run('memory', { action: 'get', id: saved.id })).body, '第二版');
});
test('reject invalid keys, arbitrary paths, elevated mode, unknown fields and targets', async () => {
  for (const [name, args] of [
    ['read', { thread: '../../broken' }],
    ['read', { thread: ck, sql: 'x' }],
    ['read', { cwd: '../0' }],
    ['read', {}],
    ['folder', { path: codexHome }],
    ['dispatch', { target: 'codex', mode: 'danger-full-access', cwd: project, prompt: 'x' }],
    ['dispatch', { target: 'antigravity', resume: ak, cwd: project, prompt: 'x' }],
    ['dispatch', { target: 'codex', resume: ck, cwd: other, prompt: 'x' }],
    ['handoff', { target: 'other' }],
    ['constructor', {}],
    ['approval', { id: cid, approvalId: agid, decision: 'approve' }],
  ])
    await assert.rejects(left.run(name, args));
  assert.equal(db.jobs().total, 0);
});
test('project-specific memory excludes unscoped notes and other projects', async () => {
  const note = db.saveNote('指定范围', '仅在此项目生效', project);
  db.saveNote('指定范围', '另一个项目', other);
  db.saveNote('指定范围', '通用记忆');
  const args = { action: 'list', cwd: project, q: '指定范围' };
  assert.equal((await right.run('memory', args)).total, 2);
  const exact = await right.run('memory', { ...args, projectOnly: true });
  assert.deepEqual(
    exact.notes.map((n) => n.id),
    [note.id],
  );
  await assert.rejects(right.run('memory', { action: 'list', projectOnly: true }), /指定目录/);
  const old = db.saveNote('已迁移项目', '应保留文字', path.join(tmp, 'not-there'));
  const c = await left.run('read', { notes: [old.id] });
  assert.equal(c.cwd, '');
  assert.match(c.warnings.join(' '), /目录不可用/);
  assert.match(c.text, /应保留文字/);
  await assert.rejects(left.run('read', { notes: [old.id], tree: true }), /目录不可用/);
});
test('cross-process idempotency and single writer guard', async () => {
  const peer = new Store();
  try {
    const spec = { target: 'codex', cwd: project, mode: 'work', prompt: 'x', request: randomUUID() };
    const { job } = db.newJob(spec);
    assert.equal(peer.newJob(spec).created, false);
    assert.throws(() => peer.newJob({ ...spec, prompt: 'y' }), /编号/);
    assert.throws(
      () => peer.newJob({ ...spec, request: randomUUID(), cwd: path.join(project, 'src') }),
      /可写任务/,
    );
    const review = peer.newJob({ ...spec, mode: 'review', request: randomUUID() }).job;
    db.patch(review.id, { status: 'completed', reply: '评阅结果' });
    db.control(job.id, 'stop');
    assert.equal(peer.next(job.id).action, 'stop');
    assert.equal(peer.next(job.id), undefined);
    peer.patch(job.id, { status: 'cancelled' });
    db.patch(job.id, { status: 'running' });
    assert.equal(db.job(job.id).status, 'cancelled');
    assert.equal(db.jobs().active, 0);
    const snap = await left.run('handoff', { target: 'antigravity', jobId: review.id });
    assert.match((await right.run('inbox', { id: snap.id })).text, /评阅结果/);
  } finally {
    peer.close();
  }
});
test('stop wins races against pending steering, progress and completion on another host', () => {
  const spec = { target: 'codex', cwd: project, mode: 'review', prompt: 'race', pairReview: true };
  const { job } = db.newJob(spec);
  db.patch(job.id, { status: 'running' });
  db.control(job.id, 'steer', 'old');
  db.control(job.id, 'stop');
  db.patch(job.id, { status: 'waiting', approval: 'obsolete' });
  assert.equal(db.job(job.id).status, 'stopping');
  assert.equal(db.job(job.id).approval, '');
  assert.equal(db.next(job.id).action, 'stop');
  db.patch(job.id, { status: 'completed', reply: 'late reply', progress: '完成' });
  assert.equal(db.job(job.id).status, 'cancelled');
  assert.equal(db.job(job.id).progress, '已停止');
  assert.equal(db.job(job.pair.id).status, 'cancelled');
  assert.equal(db.beginReview(job.id), undefined);
});
test('selection revision blocks stale project files, only explicit allowlisted documents are included', async () => {
  const pathToReadme = path.join(project, 'README.md');
  const current = fs.readFileSync(pathToReadme);
  const options = { cwd: project, documents: ['README.md'] };
  const checked = await panel.run('read', options);
  assert.match(checked.text, /contents-should-not-be-imported/);
  assert.equal(checked.revision.length, 64);
  const privateExample =
    '这是示例项目。\n密码：示例口令123\napi_key = "dummy single value"\nCookie: a=abcd; b=efgh';
  fs.writeFileSync(pathToReadme, privateExample);
  const changed = await right.run('read', options);
  assert.notEqual(changed.revision, checked.revision);
  assert(!/示例口令|single value|abcd|efgh/.test(changed.text));
  await assert.rejects(
    left.run('handoff', { selection: options, target: 'antigravity', revision: checked.revision }),
    /发生变化/,
  );
  await assert.rejects(left.run('read', { cwd: project, documents: ['../README.md'] }));
  fs.linkSync(pathToReadme, path.join(project, 'AGENTS.md'));
  await assert.rejects(left.run('read', { cwd: project, documents: ['AGENTS.md'] }), /不是可用/);
  fs.unlinkSync(path.join(project, 'AGENTS.md'));
  fs.writeFileSync(pathToReadme, current);
});
test('CLI replay strips thought, tool data, mode switches and cooperation boilerplate', async () => {
  const p = replayParser();
  const add = (sessionUpdate, text, messageId) =>
    p.onMessage({ sessionUpdate, content: { type: 'text', text }, messageId });
  add('user_message_chunk', '/plan');
  add('agent_thought_chunk', 'PRIVATE_THOUGHT');
  add('user_message_chunk', '这是经用户指定的双端协作任务。仅处理本次任务。\n\n本次任务\n只回复 OK');
  add('tool_call', 'PRIVATE_TOOL');
  add('agent_message_chunk', 'O', '1');
  add('agent_message_chunk', 'K', '1');
  assert.deepEqual(
    p.result().map((m) => m.text),
    ['只回复 OK', 'OK'],
  );
});
test('local web API requires origin and per-window key, serves only expected resources', async () => {
  const { server, url } = await startWeb(panel);
  try {
    const { origin, hash } = new URL(url);
    const headers = {
      'content-type': 'application/json',
      origin,
      authorization: 'Bearer ' + hash.slice(1),
    };
    const call = (h, data) =>
      fetch(origin + '/api', {
        headers: h,
        method: 'POST',
        body: JSON.stringify(data || { action: 'status' }),
      });
    const root = await fetch(origin);
    assert.equal(root.status, 200);
    assert(root.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
    assert(!(await root.text()).includes(hash.slice(1)));
    assert.equal((await call({ ...headers, origin: 'https://example.invalid' })).status, 403);
    assert.equal((await call({ ...headers, authorization: 'invalid' })).status, 403);
    assert.equal((await call(headers)).status, 200);
    assert.equal((await call(headers, { action: 'bad' })).status, 400);
    assert.equal((await fetch(origin + '/config.toml')).status, 404);
  } finally {
    server.close();
    await once(server, 'close');
  }
});
