import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const tempParent = process.env.DUO_UI_DEMO === 'yes' ? path.resolve('.reports') : os.tmpdir();
fs.mkdirSync(tempParent, { recursive: true });
export const tmp = fs.mkdtempSync(path.join(tempParent, 'duo-fixture-'));
const base = process.env.DUO_UI_DEMO === 'yes' ? tmp : path.join(tmp, 'projects');
export const project = path.join(base, '星图看板');
export const other = path.join(base, '阅读助手');
export const codexHome = path.join(tmp, 'codex');
export const agHome = path.join(tmp, 'gemini');
export const duoHome = path.join(tmp, 'data');
const ag = path.join(agHome, 'antigravity');
export const cid = randomUUID(),
  agid = randomUUID(),
  arch = randomUUID(),
  agyid = randomUUID(),
  pid = randomUUID(),
  busy = randomUUID();
export const file = path.join(
  codexHome,
  'sessions',
  '2026',
  '01',
  '15',
  'rollout-2026-01-15T10-00-00-' + cid + '.jsonl',
);
export const summaryDb = path.join(ag, 'conversation_summaries.db');
const mkdir = (d) => fs.mkdirSync(d, { recursive: true });
const write = (p, s = '') => {
  mkdir(path.dirname(p));
  fs.writeFileSync(p, s);
};
const uri = (p) => 'file:///' + p.replaceAll('\\', '/').replace(/^\/+/, '').replace(':', '%3A');
const now = Date.now();
const names = [
  '整理前端组件和色彩规范',
  '设计每周摘要的通知流程',
  '对比移动端的两种导航方案',
  '导出报告支持中文文件名',
  '为接口补充参数校验',
  '调整阅读进度与书签交互',
  '检查桌面端安装包',
  '对齐新版本的验收标准',
  '整理接口文档',
  '更新离线同步说明',
];
const message = (role, text, phase, ago = 20) => ({
  timestamp: new Date(now - ago * 60000).toISOString(),
  type: 'response_item',
  payload: {
    type: 'message',
    role,
    phase,
    content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text }],
  },
});
export function setup() {
  process.env.CODEX_HOME = codexHome;
  process.env.DUO_HOME = duoHome;
  process.env.DUO_GEMINI_HOME = agHome;
  delete process.env.DUO_BRIDGE_CHILD;
  [
    codexHome,
    ag,
    project,
    other,
    path.join(project, 'src'),
    path.join(project, 'docs'),
    path.join(project, 'node_modules'),
    path.join(project, 'assets'),
    path.join(project, 'tests'),
  ].forEach(mkdir);
  for (const n of [
    'package.json',
    'README.md',
    'index.html',
    'tsconfig.json',
    '.env.local',
    'user-secret.json',
    'device.pem',
  ])
    write(path.join(project, n), 'contents-should-not-be-imported');
  const db = new DatabaseSync(path.join(codexHome, 'state_5.sqlite'));
  db.exec(
    'CREATE TABLE threads (id TEXT PRIMARY KEY,cwd TEXT,title TEXT,name TEXT,source TEXT,archived INTEGER,project_id TEXT,updated_at INTEGER,updated_at_ms INTEGER,rollout_path TEXT);CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT);CREATE TABLE project_roots(project_id TEXT,path TEXT)',
  );
  db.prepare('INSERT INTO projects VALUES(?,?)').run(pid, '星图数据看板');
  db.prepare('INSERT INTO project_roots VALUES(?,?)').run(pid, project);
  const put = db.prepare('INSERT INTO threads VALUES(?,?,?,?,?,?,?,?,?,?)');
  const msgs = [
    message(
      'user',
      '我想把数据看板做成深浅两种主题。先整理一下目前的进度，方便交给另一端接着做。',
      null,
      12,
    ),
    message(
      'assistant',
      '图表、筛选器和侧栏的颜色已经统一。深色模式仍有两处需要核对：图例对比度和空状态图标。',
      'final_answer',
      10,
    ),
    message('user', '先保留现有布局。手机端只展示核心指标，导出的报告需要沿用当前筛选条件。', null, 8),
    message(
      'assistant',
      '已整理好交接要点。\n\n1. 保留桌面端的三栏结构。\n2. 窄屏下把筛选条件放到抽屉里。\n3. 导出前同步日期与项目过滤项。\n\n接下来可以从移动端筛选器开始，完成后补一轮导出测试。',
      'final_answer',
      5,
    ),
  ];
  const extras = [
    message('developer', 'PRIVATE_DEVELOPER'),
    message('user', '# AGENTS.md instructions\nPRIVATE_INSTRUCTIONS'),
    message('user', '<environment_context>PRIVATE_ENV</environment_context>'),
    message('assistant', 'PRIVATE_STATUS', 'commentary'),
    { type: 'response_item', payload: { type: 'function_call_output', output: 'PRIVATE_LOG' } },
    { type: 'event_msg', payload: { type: 'agent_message', message: 'PRIVATE_DUPLICATE' } },
    { type: 'response_item', payload: { type: 'reasoning', summary: 'PRIVATE_REASONING' } },
  ];
  write(file, [...extras, ...msgs].map((x) => JSON.stringify(x)).join('\n') + '\n{partial');
  const add = (i, title, folder, key = randomUUID(), source = 'vscode', archived = 0) => {
    const f = key === cid ? file : path.join(codexHome, 'sessions', 'rollout-' + key + '.jsonl');
    if (key !== cid) write(f, msgs.map((x) => JSON.stringify(x)).join('\n'));
    put.run(
      key,
      folder,
      title,
      '',
      source,
      archived,
      pid,
      Math.floor((now - i * 60000) / 1000),
      now - i * 60000,
      f,
    );
    return key;
  };
  add(5, '同步看板进度与下一步计划', project, cid);
  add(3, '已归档的历史', project, arch, 'vscode', 1);
  add(4, 'PRIVATE_CHILD', project, randomUUID(), '{"subagent":{"x":1}}');
  for (let i = 0; i < names.length; i += 2) add((i + 1) * 39, names[i], i % 4 ? other : project);
  db.close();
  const memory = new DatabaseSync(path.join(codexHome, 'memories_1.sqlite'));
  memory.exec('CREATE TABLE stage1_outputs (thread_id TEXT,rollout_summary TEXT)');
  memory.prepare('INSERT INTO stage1_outputs VALUES(?,?)').run(cid, '长期约定：导出之前检查筛选条件。');
  memory.close();
  write(
    path.join(ag, 'plugin_data', 'codex-controller', 'thread-notes.json'),
    JSON.stringify({ [cid]: { note: '原插件的项目备注' } }),
  );
  write(
    path.join(agHome, 'config', 'projects', pid + '.json'),
    JSON.stringify({
      id: pid,
      name: '星图看板',
      projectResources: {
        resources: [{ gitFolder: { folderUri: uri(project) } }, { folderUri: uri(other) }],
      },
    }),
  );
  const agdb = new DatabaseSync(summaryDb);
  agdb.exec(
    'CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT, step_count INTEGER, workspace_uris TEXT, status TEXT,source TEXT, project_id TEXT, parent_conversation_id TEXT, last_modified_time TEXT,app_data_dir TEXT); CREATE TABLE conversations_fts(conversation_id TEXT,chunk_index INTEGER,archived INTEGER,chunk_first_step INTEGER,user_step_byte_offsets BLOB,agent_step_byte_offsets BLOB,user_body TEXT,agent_body TEXT);',
  );
  const addA = (key, title, folder, min, busy = false) => {
    const stamp = new Date(now - min * 60000).toISOString().replace('T', ' ').replace('Z', '456+00:00');
    agdb
      .prepare('INSERT INTO conversation_summaries VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(
        key,
        title,
        '演示对话',
        4,
        JSON.stringify([uri(folder)]),
        busy ? 'CASCADE_RUN_STATUS_RUNNING' : 'CASCADE_RUN_STATUS_IDLE',
        '',
        pid,
        '',
        stamp,
        'antigravity',
      );
    const insert = agdb.prepare('INSERT INTO conversations_fts VALUES(?,?,?,?,?,?,?,?)');
    insert.run(key, -1, 0, 0, '', '', '', '');
    const u1 = '请检查筛选器在手机上的交互。📁\n',
      a1 = '筛选面板已支持滑动，关闭时保留当前条件。\n';
    const offsets = (start, str) =>
      Buffer.from(
        JSON.stringify([
          [start, 0],
          [start + 4, Buffer.byteLength(str)],
        ]),
      );
    insert.run(
      key,
      0,
      0,
      0,
      offsets(0, u1),
      offsets(1, a1),
      u1 + '再补一份验收清单。',
      a1 + '建议依次检查默认日期、筛选清空、窄屏滚动和导出结果。',
    );
  };
  addA(agid, '移动端筛选器交互评审', project, 21);
  addA(busy, '未完成的评阅', other, 680, true);
  for (let i = 1; i < names.length; i += 2)
    addA(randomUUID(), names[i], i % 3 ? other : project, 40 * (i + 1));
  agdb.close();
  const cli = path.join(agHome, 'antigravity-cli');
  mkdir(cli);
  const mirror = new DatabaseSync(path.join(cli, 'conversation_summaries.db'));
  mirror.exec(
    'CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY,title TEXT,preview TEXT,step_count INTEGER,workspace_uris TEXT,app_data_dir TEXT,last_modified_time TEXT);',
  );
  const putCli = mirror.prepare('INSERT INTO conversation_summaries VALUES (?,?,?,?,?,?,?)');
  putCli.run(
    agid,
    '重复项',
    '',
    2,
    JSON.stringify([uri(project)]),
    'antigravity',
    new Date().toISOString(),
  );
  putCli.run(
    agyid,
    '核对离线演示流程',
    'CLI 摘要',
    2,
    JSON.stringify([uri(other)]),
    'antigravity-cli',
    new Date(now - 72000000).toISOString(),
  );
  mirror.close();
}
export function seed(db) {
  db.saveNote('界面与导出约定', '窄屏优先显示核心指标。导出报表前核对日期和项目名称。', project);
  db.saveNote('日常协作偏好', '先列出结论，再说明验证方法。');
  db.handoff('antigravity', {
    title: '确认移动端验收计划',
    cwd: project,
    text: '先验证窄屏下的导出结果。',
    chars: 12,
  });
}
export function cleanup() {
  const resolved = path.resolve(tmp);
  if (
    path.dirname(resolved) !== path.resolve(tempParent) ||
    !path.basename(resolved).startsWith('duo-fixture-')
  )
    throw Error('Unsafe test path');
  fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3 });
}
