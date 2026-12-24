import type { Side } from '../common';
import { request, attach, connect, standalone, supportsAttach } from './client';
import { intakePrompt } from '../receipt';
import { Quick } from './quick';
import { st, type Tab, choose, material, keyOf, resetChoice, selection } from './state';
import { nav, rail, list, welcome, threadView, projectView, noteView, inboxView, jobView } from './views';
import { sideView } from './side';
import {
  $,
  input,
  esc,
  btn,
  iconBtn,
  icon,
  badge,
  empty,
  notice,
  active,
  fileName,
  provider,
} from './helpers';

const modal = $<HTMLDialogElement>('modal');
const quick = new Quick({
  copy,
  toast,
  full: async (tab, row) => {
    quick.close();
    await goto(tab);
    if (row) await selectRow(row);
  },
});
let searchTimer = 0,
  toastTimer = 0,
  editingFolder = false,
  modalRows: any[] = [],
  previewText = '',
  dialogVersion = 0;
let selectedExtras = new Map<string, string>();
let checked = { choice: '', revision: '' };
const selectedKey = () => JSON.stringify(material());
function verified() {
  return checked.choice === selectedKey() && checked.revision ? { revision: checked.revision } : {};
}
const show = (view: 'list' | 'detail' | 'side') => {
  $('shell').dataset.view = view;
};
function toast(text: string, bad = false) {
  const bar = $('toast');
  if (modal.open && bad) {
    const e = $('dialog-error');
    if (e) {
      e.hidden = false;
      e.textContent = text;
      return;
    }
  }
  bar.textContent = text;
  bar.hidden = false;
  bar.className = bad ? 'bad' : '';
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (bar.hidden = true), bad ? 6400 : 3200);
}
function error(e: unknown) {
  toast(
    e instanceof Error
      ? e.message === 'Failed to fetch'
        ? '面板已断开，请重新打开。'
        : e.message
      : String(e),
    true,
  );
}
function dialog(title: string, body: string, foot = '') {
  dialogVersion++;
  modal.innerHTML = `<div class="dialoghead"><h2 id="dialog-title">${esc(title)}</h2>${iconBtn('close', '关闭', 'close')}</div>
  <div class="dialogbody scroll">${body}<div class="notice bad" id="dialog-error" hidden></div></div>
  ${foot ? '<div class="dialogfoot">' + foot + '</div>' : ''}`;
  if (!modal.open) modal.showModal();
}
function close() {
  dialogVersion++;
  modal.close();
  modal.replaceChildren();
  previewText = '';
}
modal.addEventListener('cancel', () => {
  dialogVersion++;
  modal.replaceChildren();
  previewText = '';
});
function confirmAction(title: string, body: string, action: string, label: string, danger = false) {
  dialog(
    title,
    body,
    btn('close', '取消', '', 'secondary') + btn(action, label, '', danger ? 'danger' : 'primary'),
  );
}
function help() {
  dialog(
    '如何使用双端协作',
    `<div class="stack">
    <h3>把一段对话带到另一端</h3><p>选中一段会话，默认选取最近 8 条消息。可逐条勾选、附加记忆、切换目录。预览后打开目标端草稿，发送草稿后由目标端按交接编号读取。</p>
    <h3>继续当前聊天</h3><p>在支持上下文附件的侧栏点击“带入当前对话”。独立面板可复制内容，或放入收件箱并对目标端说“查收最新交接”。有多份交接时，在收件箱点“复制接手指令”可指定其中一份。</p>
    <h3>按项目使用记忆</h3><p>“带入本项目记忆”会加入当前目录保存的记忆，排除通用记忆及其他目录。可逐条移除。若要自选，点“附加共享记忆”。</p>
    <h3>让对方实际工作</h3><p>选择“派发任务”，核对工作目录并填写说明。Codex 可在已有会话续聊。反重力桌面历史可带到 CLI 新任务，CLI 任务本身支持续聊。编辑模式可能修改文件。</p>
    <h3>资料范围</h3><p>从本机索引读取可用的对话文字。以项目目录执行时，目标应用仍按其权限访问文件。常见密钥会被遮挡，发送前请自行核对。</p>
    <p class="help">记忆、交接和任务记录保存在用户目录的 .duo-bridge 文件夹中。原有 Codex Controller 保持独立。</p>
    </div>`,
    btn('close', '知道了', '', 'primary'),
  );
}
function statusDialog() {
  const r = st.status,
    c = r.counts || {};
  dialog(
    '本机连接',
    `<div class="split">${badge('codex')}<strong class="grow">Codex</strong>${r.codex ? '已找到 CLI' : '未找到 CLI'}</div>
  <p class="small">${c.codex || 0} 条本机对话 · 通过 App Server 执行任务</p>
  <div class="divider"></div><div class="split">${badge('antigravity')}<strong class="grow">Antigravity</strong>${r.antigravity ? '已找到 CLI' : '未找到 CLI'}</div>
  <p class="small">桌面 ${c.antigravity || 0} 条 · CLI ${c.agy || 0} 条 · 通过 ACP 执行任务</p>
  <div class="divider"></div><p>项目目录 ${c.folders || 0} 个 · 共享记忆 ${c.notes || 0} 条</p>
  <p class="small">${standalone ? '独立面板' : provider(r.host) + ' 插件'} · v${esc(r.version)} · ${supportsAttach() ? '可带入当前对话' : '可复制或通过草稿带入'}</p>
  <p class="help">这里只检查本机程序和索引。是否能调用模型取决于目标端登录与剩余额度。</p>${notice((r.warnings || []).join(' '))}`,
    btn('close', '关闭', '', 'secondary'),
  );
}

async function refreshStatus() {
  st.status = await request('status');
  nav();
}
async function loadList(more = false) {
  const seq = ++st.listIndex,
    tab = st.tab;
  const args: any = { limit: 50, offset: more ? st.rows.length : 0 };
  if (st.filter !== 'all') args.source = st.filter;
  let rows, total;
  if (tab === 'threads') {
    const res = await request('search', { ...args, q: st.q, archived: st.archived });
    rows = res.threads;
    total = res.total;
  } else if (tab === 'projects') {
    const res = await request('projects', { ...args, q: st.q });
    rows = res.projects;
    total = res.total;
  } else if (tab === 'notes') {
    const res = await request('memory', { ...args, action: 'list', q: st.q, archived: st.archived });
    rows = res.notes;
    total = res.total;
  } else if (tab === 'inbox') {
    const res = await request('inbox', { ...args, includeUsed: st.archived });
    rows = res.handoffs;
    total = res.total;
  } else {
    const res = await request('job', { ...args, action: 'list' });
    rows = res.jobs;
    total = res.total;
  }
  if (seq !== st.listIndex) return;
  st.rows = more ? [...st.rows, ...rows] : rows;
  st.total = total;
  list();
  if (!more) $('items').scrollTop = 0;
}
async function goto(tab: Tab) {
  window.clearTimeout(searchTimer);
  resetChoice();
  st.tab = tab;
  st.q = '';
  st.filter = 'all';
  st.archived = false;
  st.rows = [];
  st.total = 0;
  show('list');
  nav();
  rail();
  welcome();
  sideView();
  $('items').innerHTML = empty('正在加载…', '', 'layers');
  await Promise.all([loadList(), refreshStatus()]);
}
async function selectRow(r: any, refresh = false) {
  if (!r) return;
  if (!refresh) {
    resetChoice();
    st.item = r;
    st.selected = keyOf(r);
  }
  const seq = ++st.readIndex;
  const t = st.tab;
  if (!refresh) {
    choose(
      t === 'inbox'
        ? r.target
        : r.source === 'codex' || r.target === 'codex' || (t === 'projects' && r.sources?.includes('codex'))
          ? 'antigravity'
          : 'codex',
    );
    st.cwd = t === 'projects' ? r.path : r.cwd || '';
    list();
    show('detail');
    $('reader').innerHTML = empty('正在读取…', '', 'layers');
    sideView();
  }
  try {
    if (t === 'threads') {
      const res = await request('messages', { thread: r.key, replay: st.replay });
      if (seq !== st.readIndex) return;
      st.detail = res;
      st.messages = res.messages;
      st.more = res.more;
      if (!refresh) st.ids = new Set<string>(st.messages.slice(-8).map((m) => m.id));
      threadView();
      const el = $('timeline');
      el.scrollTop = el.scrollHeight;
    } else if (t === 'projects') {
      const [res, threads] = await Promise.all([
        request('folder', { action: 'inspect', path: r.path }).catch((e) => ({ error: e.message })),
        request('search', { cwd: r.path, limit: 5 }),
      ]);
      if (seq !== st.readIndex) return;
      st.detail = res;
      st.threads = threads.threads;
      if (res.error) st.cwd = '';
      else st.cwd = res.path;
      projectView();
    } else {
      const res = await (t === 'notes'
        ? request('memory', { action: 'get', id: r.id })
        : t === 'inbox'
          ? request('inbox', { id: r.id })
          : request('job', { action: 'get', id: r.id }));
      if (seq !== st.readIndex) return;
      st.detail = res;
      if (t === 'notes') noteView();
      else if (t === 'inbox') inboxView();
      else jobView();
    }
    sideView();
  } catch (e) {
    if (seq !== st.readIndex) return;
    $('reader').innerHTML =
      empty('无法读取所选内容', e instanceof Error ? e.message : '请重试', 'alert') +
      btn('back', '返回列表', 'back', 'secondary');
    sideView();
  }
}
async function refresh() {
  const selected = st.item;
  await Promise.all([refreshStatus(), loadList()]);
  if (selected && selected === st.item) await selectRow(selected, true);
  else if (!st.item) welcome();
}
async function older(all = false) {
  const seq = st.readIndex,
    el = $('timeline'),
    height = el.scrollHeight,
    top = el.scrollTop;
  while (st.more > 0) {
    if (all && st.detail.total > 1000) throw Error('会话超过 1,000 条，请分段选取。');
    const res = await request('messages', {
      thread: st.selected,
      offset: st.messages.length,
      limit: 100,
      replay: st.replay,
    });
    if (seq !== st.readIndex) return;
    if (!res.messages.length) break;
    st.messages = [...res.messages, ...st.messages];
    st.more = res.more;
    if (!all) break;
  }
  if (all) st.ids = new Set(st.messages.map((m) => m.id));
  threadView();
  $('timeline').scrollTop = $('timeline').scrollHeight - height + top;
  sideView();
}
function updateSelection() {
  $('count').textContent = '已选 ' + st.ids.size + ' / ' + st.detail.total + ' 条';
  document.querySelectorAll<HTMLInputElement>('[data-msg]').forEach((c) => {
    c.checked = st.ids.has(c.dataset.msg!);
    c.closest('.message')!.classList.toggle('on', c.checked);
  });
  st.taskKey = '';
  sideView();
}
async function current() {
  if (st.tab === 'inbox') return { text: st.detail.text, title: st.detail.title, warnings: [] };
  if (st.tab === 'jobs' && st.detail.status === 'completed' && st.detail.reply) {
    const j = st.detail;
    const txt =
      '本地协作记录，仅作参考。\n任务\n' +
      j.prompt +
      '\n\n' +
      provider(j.target === 'codex' ? 'codex' : 'agy') +
      ' 回复\n' +
      j.reply;
    return {
      text: txt.length > 32000 ? txt.slice(0, 31999) + '…' : txt,
      title: j.prompt,
      warnings: txt.length > 32000 ? ['仅保留前 32,000 字符。'] : [],
    };
  }
  const s = selection();
  if (!s) throw Error('请先选择资料。');
  const key = selectedKey(),
    data = await request('read', s);
  if (key !== selectedKey()) throw Error('选择已变化，请再试一次。');
  checked = { choice: key, revision: data.revision || '' };
  return data;
}
async function copy(text: string) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    (modal.open ? modal : document.body).append(field);
    field.select();
    const ok = document.execCommand('copy');
    field.remove();
    if (!ok) {
      dialog(
        '选择并复制内容',
        `<textarea id="manual-copy" rows="12" readonly>${esc(text)}</textarea>`,
        btn('close', '关闭', '', 'secondary'),
      );
      input('manual-copy').select();
      return;
    }
  }
  if (modal.open) close();
  toast('已复制');
}
async function preview() {
  const data = await current();
  previewText = data.text;
  dialog(
    '交接预览',
    `<div class="small">${previewText.length.toLocaleString('zh-CN')} 字符 · 发往 ${provider(st.target)}</div>
    ${notice(data.warnings?.join(' '))}<div class="prose">${esc(previewText)}</div>`,
    btn('copy-preview', '复制内容', 'copy', 'secondary') + btn('close', '返回', '', 'primary'),
  );
}
function noteDialog(prefill?: { title: string; text: string; warnings?: string[] }, edit = false) {
  dialog(
    edit ? '编辑共享记忆' : prefill ? '保存共享记忆' : '新建共享记忆',
    `${notice(prefill?.warnings?.join(' ') || '')}
    <label class="field">标题<input id="note-title" maxlength="150" value="${esc((prefill?.title || '').slice(0, 150))}" placeholder="例如，项目交付约定"></label>
    <label class="field">记忆正文<textarea id="note-body" rows="9" maxlength="32000" placeholder="只保留希望双方长期使用的信息">${esc(prefill?.text || '')}</textarea></label>
    ${st.cwd ? `<label class="flex small"><input type="checkbox" id="bind" checked>关联当前目录 · ${esc(fileName(st.cwd))}</label>` : ''}
    <span class="help">保存在本机。两端都可以检索，不会自动注入其他会话。</span>`,
    btn('close', '取消', '', 'secondary') +
      btn('save-note', edit ? '保存修改' : '保存记忆', 'bookmark', 'primary', edit ? 'edit' : 'new'),
  );
}
async function folders(edit: boolean) {
  editingFolder = edit;
  dialog(
    edit ? '切换工作目录' : '添加项目目录',
    `<div class="field">
    <label for="folder-path">本机绝对路径</label>
    <div class="flex"><input id="folder-path" placeholder="例如 D:\\Projects\\Demo" value="${esc(edit ? st.cwd : '')}">${btn('browse', '浏览', 'folder', 'secondary')}</div></div>
    ${
      edit
        ? `<div class="search">${icon('search')}<input id="folder-search" type="search" placeholder="筛选已有项目"></div><div id="folder-list"></div>`
        : '<p class="help">添加后会固定到项目列表。不会修改文件夹中的内容。</p>'
    }`,
    (edit && !st.send ? btn('remove-cwd', '不带目录', '', 'text') : '') +
      btn('close', '取消', '', 'secondary') +
      btn('choose-folder', edit ? '使用目录' : '添加并固定', 'check', 'primary'),
  );
  if (edit) await folderRows('');
}
async function folderRows(q: string) {
  const seq = dialogVersion;
  const res = await request('projects', { q, limit: 100 });
  if (seq !== dialogVersion || !$('folder-list') || input('folder-search').value !== q) return;
  modalRows = res.projects;
  $('folder-list').innerHTML =
    modalRows
      .map(
        (p, i) =>
          `<button class="item" data-act="set-folder" data-val="${i}" ${p.available ? '' : 'disabled'}>${badge('folder')}<span class="grow cut">${esc(p.name)}<small class="cut">${esc(p.path)}</small></span></button>`,
      )
      .join('') || '<small>暂无可选目录</small>';
}
async function chooseFolder(p: string) {
  const r = await request('folder', { path: p, action: editingFolder ? 'inspect' : 'pin' });
  close();
  if (editingFolder) {
    st.cwd = r.path;
    st.tree = false;
    st.docs.clear();
    st.taskKey = '';
    sideView();
  } else {
    await goto('projects');
    await selectRow(
      st.rows.find((x) => x.path === r.path) || {
        name: fileName(r.path),
        path: r.path,
        sources: ['local'],
        pinned: true,
      },
    );
  }
}
async function extras() {
  selectedExtras = new Map(st.extra);
  const res = await request('memory', { action: 'list', limit: 100 });
  modalRows = res.notes.filter((n: any) => n.id !== st.selected);
  dialog(
    '附加共享记忆',
    modalRows
      .map(
        (n, i) =>
          `<label class="picknote"><input type="checkbox" data-extra="${i}" ${selectedExtras.has(n.id) ? 'checked' : ''}><span class="grow break"><strong>${esc(n.title)}</strong><div class="small">${esc(n.preview)}</div></span></label>`,
      )
      .join('') || '<p>尚无其他共享记忆。可先从“共享记忆”新建。</p>',
    btn('close', '取消', '', 'secondary') + btn('set-extra', '完成', 'check', 'primary'),
  );
}
async function resumeDialog() {
  const res = await request('search', {
    source: st.target === 'codex' ? 'codex' : 'agy',
    limit: 100,
    ...(st.cwd ? { cwd: st.cwd } : {}),
  });
  modalRows = res.threads.filter((t: any) => !t.busy);
  dialog(
    '选择续聊会话',
    `<p class="help">仅列出目标端${st.cwd ? '在当前目录下' : ''}可续聊的会话。反重力桌面历史可从会话页带入新任务。</p>` +
      (modalRows
        .map(
          (t, i) =>
            `<button class="item" data-act="resume-row" data-val="${i}">${badge(t.source)}<span class="grow cut">${esc(t.title)}<small class="cut">${esc(t.cwd)}</small></span></button>`,
        )
        .join('') || '<p>没有匹配的会话，建议新建。</p>'),
    btn('new-session', '使用新会话', 'plus', 'primary'),
  );
}

async function jobUpdate(force = false) {
  if (st.tab !== 'jobs' || !st.selected) return;
  const key = st.selected,
    seq = st.readIndex;
  const j = await request('job', { id: key, action: 'get' });
  if (st.tab !== 'jobs' || key !== st.selected || seq !== st.readIndex) return;
  const terminal = !active(j.status);
  if (
    force ||
    j.updated !== st.detail?.updated ||
    j.status !== st.detail?.status ||
    j.pair?.status !== st.detail?.pair?.status
  ) {
    st.detail = j;
    jobView();
    const row = st.rows.find((x) => x.id === key);
    if (row) row.status = j.status;
    const other = st.rows.find((x) => x.id === j.pair?.id);
    if (other) other.status = j.pair.status;
    list();
    if (terminal) {
      sideView();
      await refreshStatus();
    }
  }
}
async function task() {
  if (!st.prompt.trim()) throw Error('请填写任务说明。');
  if (!st.cwd) throw Error('请先选择工作目录。');
  if (st.locked) return;
  st.locked = true;
  sideView();
  try {
    const args: any = {
      target: st.target,
      cwd: st.cwd,
      mode: st.work ? 'work' : 'review',
      prompt: st.prompt,
      pairReview: st.pairReview,
      resume: st.resume || undefined,
      request: (st.taskKey ||= crypto.randomUUID()),
      ...material(),
      ...verified(),
    };
    if (st.tab === 'jobs' && st.resume && st.detail?.thread === st.resume) delete args.jobId;
    const j = await request('dispatch', args);
    close();
    await goto('jobs');
    await selectRow(st.rows.find((x) => x.id === j.id) || j);
    toast(
      j.status === 'failed' ? '任务未启动，请查看原因。' : '已提交至 ' + provider(j.target),
      j.status === 'failed',
    );
  } finally {
    st.locked = false;
    sideView();
  }
}
async function action(a: string, v: string, el: HTMLElement) {
  switch (a) {
    case 'quick-home':
      await quick.open();
      break;
    case 'nav':
      await goto(v as Tab);
      break;
    case 'help':
      help();
      break;
    case 'status':
      await refreshStatus();
      statusDialog();
      break;
    case 'refresh':
      await refresh();
      toast('已刷新');
      break;
    case 'filter':
      st.filter = v;
      rail();
      await loadList();
      break;
    case 'toggle-archive':
      st.archived = !st.archived;
      rail();
      await loadList();
      break;
    case 'archive':
      st.archived = v === '1';
      rail();
      await loadList();
      break;
    case 'back':
      show('list');
      break;
    case 'more':
      await loadList(true);
      break;
    case 'item':
      await selectRow(st.rows[Number(v)]);
      break;
    case 'paired':
      await selectRow(st.rows.find((x) => x.id === v) || (await request('job', { action: 'get', id: v })));
      break;
    case 'goto-project':
      await goto('projects');
      break;
    case 'goto-inbox':
      await goto('inbox');
      break;
    case 'close':
      close();
      break;
    case 'close-side':
      show(st.item ? 'detail' : 'list');
      break;
    case 'show-side':
      show('side');
      st.send = false;
      sideView();
      break;
    case 'use-project':
      show('side');
      st.send = true;
      sideView();
      input('prompt')?.focus();
      break;
    case 'send-mode':
      st.send = v === '1';
      sideView();
      break;
    case 'mode':
      st.work = v === 'work';
      st.taskKey = '';
      sideView();
      break;
    case 'target':
      choose(v as Side);
      sideView();
      break;
    case 'older':
      await older();
      break;
    case 'replay': {
      const seq = st.readIndex,
        enabled = !st.replay;
      el.textContent = '正在读取…';
      try {
        const result = await request('messages', { thread: st.selected, replay: enabled });
        if (seq !== st.readIndex) break;
        st.replay = enabled;
        st.detail = result;
        st.messages = result.messages;
        st.more = result.more;
        st.ids = new Set(st.messages.slice(-8).map((m) => m.id));
        st.taskKey = '';
        threadView();
        sideView();
        $('timeline').scrollTop = $('timeline').scrollHeight;
      } finally {
        el.textContent = st.replay ? '使用本机摘要' : '读取 CLI 完整记录';
      }
      break;
    }
    case 'select': {
      if (v === 'all' && st.more) {
        await older(true);
        break;
      }
      st.ids = new Set(
        (v === 'all' ? st.messages : v === 'recent' ? st.messages.slice(-8) : []).map((m) => m.id),
      );
      updateSelection();
      break;
    }
    case 'expand': {
      const text = el.previousElementSibling!;
      el.textContent = text.classList.toggle('collapsed') ? '展开全文' : '收起';
      break;
    }
    case 'preview':
      await preview();
      break;
    case 'copy-preview':
      await copy(previewText);
      break;
    case 'copy':
      await copy((await current()).text);
      break;
    case 'copy-body':
      await copy(st.detail.body || st.detail.text || st.detail.reply);
      break;
    case 'copy-intake':
      await copy(intakePrompt(st.detail.target, st.detail.id));
      break;
    case 'copy-path':
      await copy(st.item.path);
      break;
    case 'folder':
      await folders(false);
      break;
    case 'cwd':
      await folders(true);
      break;
    case 'remove-cwd':
      close();
      st.cwd = '';
      st.tree = false;
      st.docs.clear();
      st.taskKey = '';
      sideView();
      break;
    case 'set-folder':
      await chooseFolder(modalRows[Number(v)].path);
      break;
    case 'choose-folder':
      await chooseFolder(input('folder-path').value.trim());
      break;
    case 'browse': {
      const ver = dialogVersion;
      const folder = (await request('pick')).path;
      if (folder && ver === dialogVersion) input('folder-path').value = folder;
      break;
    }
    case 'pin': {
      const p = st.item;
      const r = await request('folder', { path: p.path, action: p.pinned ? 'unpin' : 'pin' });
      p.pinned = r.pinned;
      projectView();
      await loadList();
      toast(r.pinned ? '项目已固定' : '已取消固定');
      break;
    }
    case 'descend': {
      const f = st.detail.items[Number(v)];
      const p = st.item.path + (st.item.path.includes('\\') ? '\\' : '/') + f.name;
      const r = await request('folder', { path: p, action: 'inspect' });
      await selectRow(
        st.rows.find((x) => x.path === r.path) || { path: r.path, name: f.name, sources: ['local'] },
      );
      break;
    }
    case 'related': {
      const r = st.threads[Number(v)];
      await goto('threads');
      await selectRow(r);
      break;
    }
    case 'extra':
      await extras();
      break;
    case 'project-notes': {
      const key = st.selected,
        folder = st.cwd;
      const res = await request('memory', { action: 'list', cwd: folder, projectOnly: true, limit: 10 });
      if (key !== st.selected || folder !== st.cwd) break;
      if (!res.total) {
        toast('此目录尚无项目记忆。保存记忆时可勾选“关联当前目录”。');
        break;
      }
      const combined = new Map(st.extra);
      for (const note of res.notes) {
        if (st.tab !== 'notes' || st.selected !== note.id) combined.set(note.id, note.title);
      }
      if (res.total > 10 || combined.size > (st.tab === 'notes' ? 9 : 10)) {
        toast('合计超过 10 条，请用“附加共享记忆”选择需要的内容。', true);
        break;
      }
      const count = combined.size - st.extra.size;
      st.extra = combined;
      st.taskKey = '';
      sideView();
      toast(count ? '已带入 ' + count + ' 条项目记忆，可在预览中核对。' : '本项目记忆已全部选中。');
      break;
    }
    case 'set-extra':
      if (selectedExtras.size > (st.tab === 'notes' ? 9 : 10)) throw Error('一次最多带入 10 条共享记忆。');
      st.extra = new Map(selectedExtras);
      st.taskKey = '';
      close();
      sideView();
      break;
    case 'drop-note':
      st.extra.delete(v);
      st.taskKey = '';
      sideView();
      break;
    case 'note':
      noteDialog();
      break;
    case 'edit-note':
      noteDialog({ title: st.detail.title, text: st.detail.body }, true);
      break;
    case 'save':
      if (!st.ids.size) throw Error('请至少选择一条对话消息。');
      noteDialog(await current());
      break;
    case 'save-note': {
      const body = input('note-body').value.trim();
      if (!body) throw Error('请填写记忆正文。');
      const update =
        v === 'edit'
          ? { action: 'edit', id: st.detail.id, previous: st.detail.updated }
          : { action: 'save' };
      const saved = await request('memory', {
        ...update,
        title: input('note-title').value,
        body,
        cwd: input('bind')?.checked ? st.cwd : '',
      });
      close();
      await refreshStatus();
      if (st.tab === 'notes') {
        await loadList();
        const item = st.rows.find((n) => n.id === saved.id);
        if (item) await selectRow(item);
        else if (v === 'edit') await selectRow(st.item, true);
      }
      toast('已保存到双方的共享记忆');
      break;
    }
    case 'archive-note':
      await request('memory', { action: st.detail.archived ? 'restore' : 'archive', id: st.detail.id });
      await goto('notes');
      toast('已更新共享记忆');
      break;
    case 'receive':
      st.detail = await request('inbox', { id: st.selected, mark: true });
      inboxView();
      await Promise.all([loadList(), refreshStatus()]);
      toast('已标记接收');
      break;
    case 'handoff':
    case 'desktop': {
      const key = st.selected;
      const r = await request(a, { target: st.target, ...material(), ...verified() });
      if (key === st.selected) await refreshStatus();
      toast(
        r.warnings?.length
          ? r.warnings.join(' ')
          : a === 'desktop'
            ? '已请求打开草稿，正文保留在本机收件箱。'
            : '已放入 ' + provider(r.target) + ' 收件箱。对它说“查收最新交接”即可。',
      );
      break;
    }
    case 'attach': {
      const text = (await current()).text;
      await attach(text);
      st.attached = true;
      sideView();
      show('detail');
      toast('已带入当前对话，将附在下一条消息中。');
      break;
    }
    case 'detach':
      await attach('');
      st.attached = false;
      sideView();
      toast('已移除待发送资料');
      break;
    case 'resume':
      await resumeDialog();
      break;
    case 'resume-row': {
      const t = modalRows[Number(v)];
      st.resume = t.key;
      st.cwd = t.cwd || st.cwd;
      st.taskKey = '';
      close();
      sideView();
      break;
    }
    case 'new-session':
      st.resume = '';
      st.taskKey = '';
      close();
      sideView();
      break;
    case 'dispatch': {
      if (!st.prompt.trim()) throw Error('请填写任务说明。');
      const repeat = st.tab === 'jobs' && st.resume && st.resume === st.detail?.thread;
      const c = Object.keys(material()).length && !repeat ? await current() : null;
      confirmAction(
        '确认派发',
        `<p>${esc(provider(st.target === 'codex' ? 'codex' : 'agy'))} · ${st.resume ? '继续已有会话' : '新建会话'} · ${st.work ? '允许编辑' : '评阅模式'}</p>
      <div class="mono break">${esc(st.cwd)}</div><div class="prose">${esc(st.prompt)}</div>
      ${c ? `<details><summary>检查带入资料 · ${c.text.length} 字符</summary><div class="prose">${esc(c.text)}</div></details>${notice(c.warnings.join(' '))}` : ''}
      ${st.pairReview ? notice('共两轮。主办成功后，' + provider(st.target === 'codex' ? 'agy' : 'codex') + ' 将收到原任务说明与主办方的回复（最多 24,000 字符），并在同一目录评阅。未附原始会话。') : ''}
      <p class="help">将向已登录的模型发送任务。${st.work ? '这可能更改所选目录中的文件。' : '可能消耗模型额度。'}</p>`,
        'run-task',
        st.pairReview ? '确认发送两轮' : '确认发送',
      );
      break;
    }
    case 'run-task':
      await task();
      break;
    case 'continue':
    case 'relay':
      choose(a === 'continue' ? st.detail.target : st.detail.target === 'codex' ? 'antigravity' : 'codex');
      st.resume = a === 'continue' ? st.detail.thread : '';
      st.send = true;
      st.prompt = a === 'relay' ? '请独立复核这份结果，列出遗漏、证据和改进建议。' : '';
      st.work = false;
      show('side');
      sideView();
      input('prompt')?.focus();
      break;
    case 'stop':
      confirmAction(
        '停止任务',
        '<p>' +
          (st.detail.status === 'queued'
            ? '将取消待执行的复核，主办方会继续工作。'
            : '已经完成的文件修改会保留。' +
              (st.detail.pair?.role === 'lead' ? '待执行的复核也将取消。' : '')) +
          '</p>',
        'stop-now',
        '停止此任务',
        true,
      );
      break;
    case 'stop-now':
      await request('job', { action: 'stop', id: st.selected });
      close();
      await jobUpdate(true);
      break;
    case 'steer':
      confirmAction(
        '追加指令',
        '<textarea id="steer" maxlength="4000" placeholder="给正在工作的 Codex 补充要求"></textarea>',
        'send-steer',
        '发送指令',
      );
      break;
    case 'send-steer':
      await request('job', { action: 'steer', id: st.selected, message: input('steer').value });
      close();
      toast('追加指令已提交');
      break;
    case 'approve':
    case 'reject': {
      const req = JSON.parse(st.detail.approval);
      await request('approval', { id: st.selected, approvalId: req.id, decision: a });
      await jobUpdate(true);
      break;
    }
    case 'browser':
      await request('open', { browser: true });
      toast('请在独立面板的任务页核对。');
      break;
  }
}
document.addEventListener('click', async (e) => {
  const el = (e.target as Element).closest<HTMLElement>('[data-act]');
  if (!el || el.dataset.busy || el.hasAttribute('disabled')) return;
  el.dataset.busy = '1';
  try {
    await action(el.dataset.act!, el.dataset.val || '', el);
  } catch (err) {
    error(err);
  } finally {
    delete el.dataset.busy;
  }
});
document.addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement;
  const id = el.dataset.msg;
  if (id) {
    if (el.checked && st.ids.size >= 1000) {
      el.checked = false;
      toast('一次最多选择 1,000 条。', true);
      return;
    }
    if (el.checked) st.ids.add(id);
    else st.ids.delete(id);
    updateSelection();
  } else if (el.dataset.extra) {
    const n = modalRows[Number(el.dataset.extra)];
    if (el.checked) selectedExtras.set(n.id, n.title);
    else selectedExtras.delete(n.id);
  } else if (el.dataset.doc) {
    if (el.checked) st.docs.add(el.dataset.doc);
    else st.docs.delete(el.dataset.doc);
    st.taskKey = '';
  } else if (el.id === 'tree') {
    st.tree = el.checked;
    st.taskKey = '';
  } else if (el.id === 'summary') {
    st.summary = el.checked;
    st.taskKey = '';
    sideView();
  } else if (el.id === 'pair') {
    st.pairReview = el.checked;
    st.taskKey = '';
    sideView();
  } else if (el.id === 'cap') {
    st.maxChars = Number(el.value);
    st.taskKey = '';
  }
});
document.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.id === 'q') {
    st.q = el.value;
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => void loadList().catch(error), 180);
  } else if (el.id === 'folder-search') {
    void folderRows(el.value).catch(error);
  } else if (el.id === 'prompt') {
    st.prompt = el.value;
    st.taskKey = '';
  }
});
document.addEventListener('keydown', (e) => {
  if (quick.visible) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !modal.open) {
      e.preventDefault();
      quick.focusSearch();
    }
    return;
  }
  if (e.key === 'Escape' && !modal.open && $('shell').dataset.view === 'side')
    show(st.item ? 'detail' : 'list');
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !modal.open && $('q')) {
    e.preventDefault();
    show('list');
    input('q').focus();
  }
});
let checking = false;
let syncing = false;
async function syncChanges() {
  const previous = st.status;
  if (quick.visible && document.body.dataset.surface !== 'panel') return;
  if (syncing || !previous?.changes || document.hidden || modal.open || st.locked) return;
  syncing = true;
  try {
    const next = await request('status', { changesOnly: true });
    if (previous !== st.status || modal.open || st.locked || !next?.changes) return;
    const prior = previous.counts;
    const inbox = next.changes.inbox !== previous.changes.inbox || next.counts.inbox !== prior.inbox;
    const jobs = next.changes.jobs !== previous.changes.jobs || next.counts.active !== prior.active;
    const notes = next.changes.notes !== previous.changes.notes || next.counts.notes !== prior.notes;
    if (!inbox && !jobs && !notes) return;
    st.status = { ...previous, counts: { ...prior, ...next.counts }, changes: next.changes };
    if (quick.visible) {
      await quick.sync({ inbox, notes });
      return;
    }
    nav();
    if (next.changes.inbox > previous.changes.inbox && next.counts.inbox > 0 && $('toast').hidden)
      toast('有新交接，请在收件箱查看。');
    // Leave the detail pane, checked messages and draft intact when the other host writes.
    if ((st.tab === 'inbox' && inbox) || (st.tab === 'jobs' && jobs) || (st.tab === 'notes' && notes)) {
      if (st.rows.length > 50 || document.activeElement?.id === 'q') return;
      const tab = st.tab,
        top = $('items').scrollTop;
      await loadList();
      if (tab === st.tab) $('items').scrollTop = top;
    }
  } catch {
    // Background refresh is best effort. User-initiated requests still report disconnects.
  } finally {
    syncing = false;
  }
}
setInterval(() => void syncChanges(), 6000);
window.addEventListener('focus', () => void syncChanges());
document.addEventListener('visibilitychange', () => void syncChanges());
setInterval(async () => {
  if (quick.visible || document.hidden || checking || st.tab !== 'jobs' || modal.open) return;
  checking = true;
  try {
    if (st.selected && (active(st.detail?.status) || active(st.detail?.pair?.status))) await jobUpdate();
    else if (!st.selected && st.rows.some((t) => active(t.status))) await loadList();
  } catch (e) {
    error(e);
  } finally {
    checking = false;
  }
}, 1800);
async function boot() {
  let initialized = false;
  let initial: any;
  await connect((obj) => {
    if (!initialized) {
      initial = obj;
      return;
    }
    if (quick.visible && (obj?.quick || obj?.id || obj?.error)) void quick.open(obj).catch(error);
    else if (!quick.visible) void refresh().catch(error);
  });
  await refreshStatus();
  initialized = true;
  // A slow host can provide the current directory after initialization. Never flash other projects.
  if (!initial && document.body.dataset.surface === 'quick') return;
  await quick.open(initial);
}
boot().catch((e) => {
  const msg = e?.message || '请检查插件是否已运行。';
  $('quick').innerHTML = empty('连接失败', msg, 'alert');
});
