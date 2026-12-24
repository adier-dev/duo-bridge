import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setup, cleanup, project, agid, cid } from './fixtures.mjs';
setup();
const { Store, Runner, Rpc, childEnv, Service, waitJob, runChain } = await import('../dist/test-lib.mjs');
const db = new Store(),
  peer = new Store();
after(() => {
  db.close();
  peer.close();
  cleanup();
});
const fake = path.resolve('tests/fake-agent.mjs');
function begin(target, scenario, mode = 'review', resume = '') {
  const job = db.newJob({ target, cwd: project, prompt: '你好', mode, resume }).job;
  const rpc = new Rpc(
    target,
    project,
    (_bin, args, cwd) => {
      assert.equal(cwd, project);
      assert.ok(!args.some((a) => a.includes('dangerous') || a.includes('你好')));
      if (target === 'antigravity') assert(args.includes('--sandbox'));
      else assert(args.includes('plugins.duo-bridge@duo-local.enabled=false'));
      return spawn(process.execPath, [fake, target, scenario], {
        cwd,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    },
    'fixture',
  );
  const runner = new Runner(db, job, rpc);
  const result = runner.run('你好，接口测试');
  return { job, result, runner };
}
async function wait(id, status) {
  const end = Date.now() + 6500;
  while (Date.now() < end) {
    const j = peer.job(id);
    if (j.status === status) return j;
    if (j.status === 'failed') throw Error(j.error);
    await delay(30);
  }
  throw Error('timeout ' + status);
}
for (const target of ['codex', 'antigravity']) {
  const key = target === 'codex' ? 'codex:' + cid : 'agy:' + agid;
  test(target + ' launch, resume, final output, notification filtering', async () => {
    for (const resume of ['', key]) {
      const { job, result } = begin(target, 'success', 'review', resume);
      assert.equal(await result, 'completed');
      const r = await waitJob(peer, job.id);
      assert.equal(r.reply, '已完成 · 你好 ✔');
      if (resume) assert.equal(r.thread, resume);
      else assert.match(r.thread, target === 'codex' ? /^codex:/ : /^agy:/);
      assert(!JSON.stringify(r).includes('PRIVATE'));
    }
  });
  test(target + ' user-initiated single approval across stores, no replay or blanket grant', async () => {
    const { job, result, runner } = begin(target, 'approve', 'work');
    try {
      const j = await wait(job.id, 'waiting');
      const req = JSON.parse(j.approval);
      assert.equal(req.canAllow, true);
      assert.throws(() => peer.control(j.id, 'approve', randomUUID()), /失效/);
      peer.control(j.id, 'approve', req.id);
      assert.throws(() => peer.control(j.id, 'approve', req.id), /失效/);
      assert.equal(await result, 'completed');
      assert.equal(db.job(j.id).reply, target === 'codex' ? 'accept' : 'allow');
    } finally {
      runner.stop();
    }
  });
  test(target + ' review mode never approves a permission request', async () => {
    const { job, result } = begin(target, 'denied');
    assert.equal(await result, 'completed');
    assert.equal(db.job(job.id).reply, target === 'codex' ? 'decline' : 'deny');
  });
  test(target + ' cancel a live task from the opposite endpoint', async () => {
    const { job, result, runner } = begin(target, 'wait');
    try {
      await wait(job.id, 'running');
      const s = new Service(peer, target === 'codex' ? 'antigravity' : 'codex');
      await s.run('job', { id: job.id, action: 'stop' });
      assert.equal(await result, 'cancelled');
      assert.equal(db.job(job.id).status, 'cancelled');
      await assert.rejects(s.run('job', { id: job.id, action: 'stop' }));
    } finally {
      runner.stop();
    }
  });
  test(target + ' agent exit and unsafe fallback do not report false success', async () => {
    for (const scenario of ['error', 'unsafe']) {
      const { job, result } = begin(target, scenario);
      assert.equal(await result, 'failed');
      assert(db.job(job.id).error);
    }
  });
}
test('can steer an existing live Codex task', async () => {
  const { job, result, runner } = begin('codex', 'wait');
  try {
    await wait(job.id, 'running');
    peer.control(job.id, 'steer', '仅检查边界条件');
    assert.equal(await result, 'completed');
    assert.equal(db.job(job.id).reply, '仅检查边界条件');
  } finally {
    runner.stop();
  }
});
test('do not take over a live thread', async () => {
  const { job, result } = begin('codex', 'busy', 'review', 'codex:' + cid);
  assert.equal(await result, 'failed');
  assert.match(db.job(job.id).error, /其他任务/);
});
test('child environment prevents loops, does not forward host-specific session information', async () => {
  const env = childEnv();
  assert.equal(env.DUO_BRIDGE_CHILD, '1');
  assert(
    !env.CODEX_THREAD_ID && !env.ANTIGRAVITY_LS_ADDRESS && !env.ANTIGRAVITY_CSRF_TOKEN && !env.PLUGIN_ROOT,
  );
});
const paired = (t, mode = 'review') =>
  db.newJob({
    target: t,
    mode,
    cwd: project,
    prompt: '你好，请核对结果',
    pairReview: true,
    request: randomUUID(),
  }).job;
function createPeer(scenario, steps) {
  return (job) => {
    steps.push([job.target, job.mode]);
    return new Rpc(
      job.target,
      job.cwd,
      (_bin, args, cwd) =>
        spawn(process.execPath, [fake, job.target, scenario], {
          cwd,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        }),
      'fixture',
    );
  };
}
test('paired work runs exactly once in each direction, reserves review for the other side', async () => {
  for (const first of ['codex', 'antigravity']) {
    const j = paired(first),
      steps = [];
    assert.equal(j.pair.role, 'lead');
    assert.equal(j.pair.status, 'queued');
    await runChain(db, j, '你好', createPeer('success', steps));
    const review = peer.job(j.pair.id);
    assert.equal(review.status, 'completed');
    assert.equal(review.pair.id, j.id);
    assert.equal(review.pair.role, 'review');
    assert.equal(review.origin, db.job(j.id).thread);
    assert.equal(review.mode, 'review');
    assert.deepEqual(steps, [
      [first, 'review'],
      [first === 'codex' ? 'antigravity' : 'codex', 'review'],
    ]);
    assert.equal(peer.beginReview(j.id), undefined);
  }
});
test('pair cancellation, missing result or primary failure prevent a follow-up call', async () => {
  for (const scenario of ['error', 'manual', 'empty']) {
    const j = paired('codex', 'work'),
      steps = [];
    if (scenario === 'manual') peer.control(j.pair.id, 'stop');
    if (scenario === 'empty') {
      db.patch(j.id, { status: 'completed', reply: '' });
      db.beginReview(j.id);
    } else await runChain(db, j, '你好', createPeer(scenario === 'manual' ? 'success' : 'error', steps));
    assert(steps.length <= 1);
    assert.equal(peer.job(j.pair.id).status, 'cancelled');
    assert.equal(peer.job(j.id).status, scenario === 'error' ? 'failed' : 'completed');
  }
});
test('stop during the primary task also cancels its queued review', async () => {
  const j = paired('codex'),
    steps = [];
  const running = runChain(db, j, '你好', createPeer('wait', steps));
  await wait(j.id, 'running');
  peer.control(j.id, 'stop');
  await running;
  assert.equal(db.job(j.id).status, 'cancelled');
  assert.equal(db.job(j.pair.id).status, 'cancelled');
  assert.equal(steps.length, 1);
});
