// A tiny deterministic protocol peer for isolated tests. It never invokes an AI model.
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
const [target, scenario] = process.argv.slice(2);
const codex = target === 'codex',
  session = randomUUID(),
  turn = randomUUID();
let mode = '',
  promptID,
  sessionId = session;
const send = (o) => process.stdout.write(JSON.stringify(codex ? o : { jsonrpc: '2.0', ...o }) + '\n');
const ok = (id, result) => send({ id, result });
const err = (id, message) => send({ id, error: { code: -32602, message } });
const emit = (method, params, id) => send({ method, params, id });
const requireParam = (cond, id, message) => {
  if (!cond) {
    err(id, message);
    throw Error(message);
  }
};
function finish(text, stop = false) {
  if (codex) {
    if (!stop) {
      emit('item/agentMessage/delta', { threadId: sessionId, turnId: turn, delta: '错误的重放内容' });
      emit('item/completed', {
        threadId: sessionId,
        turnId: turn,
        item: { type: 'agentMessage', phase: 'final_answer', text },
      });
    }
    emit('turn/completed', {
      threadId: sessionId,
      turn: { id: turn, status: stop ? 'interrupted' : 'completed' },
    });
  } else {
    emit('session/update', {
      sessionId,
      update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'PRIVATE_THOUGHT' } },
    });
    if (!stop)
      for (const part of [text.slice(0, 2), text.slice(2)])
        emit('session/update', {
          sessionId,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: part } },
        });
    ok(promptID, { stopReason: stop ? 'cancelled' : 'end_turn' });
  }
}
for await (const line of readline.createInterface({ input: process.stdin })) {
  const { id, method, params: p, result } = JSON.parse(line);
  if (!method && id === 900) {
    finish(codex ? result.decision : result.outcome.optionId || result.outcome.outcome);
    continue;
  }
  switch (method) {
    case 'initialize':
      ok(id, { protocolVersion: 1, agentCapabilities: { loadSession: true } });
      break;
    case 'initialized':
      break;
    case 'thread/resume':
    case 'thread/start':
      requireParam(p.sandbox === 'read-only' || p.sandbox === 'workspace-write', id, 'invalid sandbox');
      requireParam(
        p.approvalPolicy === 'on-request' && p.approvalsReviewer === 'user',
        id,
        'unsafe approval policy',
      );
      sessionId = p.threadId || session;
      ok(id, {
        thread: { id: sessionId, status: { type: scenario === 'busy' ? 'active' : 'idle' } },
        cwd: p.cwd,
        sandbox: {
          type:
            scenario === 'unsafe'
              ? 'dangerFullAccess'
              : p.sandbox === 'read-only'
                ? 'readOnly'
                : 'workspaceWrite',
        },
      });
      break;
    case 'session/load':
    case 'session/new':
      sessionId = p.sessionId || session;
      if (p.sessionId)
        emit('session/update', {
          sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'PRIVATE_REPLAY' },
          },
        });
      ok(id, { sessionId, modes: { currentModeId: 'default' } });
      break;
    case 'session/set_mode':
      if (scenario === 'unsafe') {
        err(id, 'plan unavailable');
        break;
      }
      mode = p.modeId;
      ok(id, {});
      break;
    case 'turn/start':
    case 'session/prompt':
      promptID = id;
      if (!codex) requireParam(mode === 'plan' || scenario === 'approve', id, 'missing plan mode');
      requireParam((codex ? p.input : p.prompt)[0].text.includes('你好'), id, 'missing test text');
      if (codex) {
        ok(id, { turn: { id: turn, status: 'inProgress' } });
        emit('turn/started', { threadId: sessionId, turn: { id: turn } });
        emit('turn/completed', { threadId: randomUUID(), turn: { id: 'other', status: 'failed' } });
      }
      if (scenario === 'error') {
        process.exit(2);
      } else if (scenario === 'wait') break;
      else if (scenario === 'approve' || scenario === 'denied') {
        if (codex)
          emit(
            'item/commandExecution/requestApproval',
            { threadId: sessionId, command: 'echo test', cwd: process.cwd() },
            900,
          );
        else
          emit(
            'session/request_permission',
            {
              sessionId,
              toolCall: { title: '示例工具', rawInput: { path: 'readme.txt' } },
              options: [
                { kind: 'allow_always', optionId: 'unsafe' },
                { kind: 'allow_once', optionId: 'allow' },
                { kind: 'reject_once', optionId: 'deny' },
              ],
            },
            900,
          );
      } else finish('已完成 · 你好 ✔');
      break;
    case 'turn/steer':
      requireParam(p.expectedTurnId === turn, id, 'bad steer guard');
      ok(id, {});
      finish(p.input[0].text);
      break;
    case 'turn/interrupt':
      requireParam(p.turnId === turn && p.threadId === sessionId, id, 'bad interrupt guard');
      ok(id, {});
      finish('', true);
      break;
    case 'session/cancel':
      finish('', true);
      break;
    default:
      if (id !== undefined) err(id, 'unknown command');
  }
}
