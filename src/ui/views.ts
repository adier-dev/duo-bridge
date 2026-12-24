import { st, pages, keys, titleOf, keyOf } from './state';
import {
  $,
  badge,
  btn,
  iconBtn,
  icon,
  esc,
  provider,
  fileName,
  active,
  date,
  drawing,
  notice,
  empty,
  stateLabel,
} from './helpers';
import { standalone } from './client';

export function nav() {
  const c = st.status.counts || {};
  $('nav').innerHTML = keys
    .map((tab) => {
      const [name, ic] = pages[tab];
      const n = tab === 'inbox' ? c.inbox : tab === 'jobs' ? c.active : 0;
      return `<button data-act="nav" data-val="${tab}" class="${tab === st.tab ? 'selected' : ''}" aria-current="${tab === st.tab ? 'page' : 'false'}">${icon(ic, 17)}${name}${n ? '<span class="counter">' + n + '</span>' : ''}</button>`;
    })
    .join('');
  $('tools').innerHTML = `<button data-act="quick-home" class="soft" aria-label="回到快捷选择">快捷</button>
    <button class="connection" data-act="status" aria-label="连接信息" title="查看本机连接">
  <span class="flex"><i class="dot ${st.status.codex ? '' : 'off'}"></i><span class="who">Codex</span></span>
  <span class="flex"><i class="dot ${st.status.antigravity ? '' : 'off'}"></i><span class="who">Antigravity</span></span></button>${iconBtn('refresh', '刷新', 'refresh')}${iconBtn('help', '使用说明', 'help')}`;
  const warning = st.status.warnings?.join(' ') || '';
  $('banner').hidden = !warning;
  $('banner').textContent = warning;
}
export function rail() {
  const s = st.tab,
    lib = s === 'threads' || s === 'projects';
  const filters = lib ? ['all', 'codex', 'antigravity', 'agy'] : [];
  const pillNames: Record<string, string> = {
    all: '全部',
    codex: 'Codex',
    antigravity: '反重力',
    agy: 'CLI',
  };
  const action =
    s === 'notes'
      ? btn('note', '新建', 'plus', 'soft')
      : s === 'projects'
        ? btn('folder', '添加', 'plus', 'soft')
        : s === 'threads'
          ? btn('toggle-archive', st.archived ? '含归档' : '归档', 'archive', st.archived ? 'soft' : 'text')
          : '';
  $('rail-head').innerHTML =
    `<div class="split"><h2>${pages[s][2]}<small id="num">${st.total}</small></h2>${action}</div>
  ${lib || s === 'notes' ? `<div class="search">${icon('search', 17)}<input id="q" type="search" value="${esc(st.q)}" autocomplete="off" placeholder="${s === 'threads' ? '搜索标题或文件夹' : s === 'projects' ? '搜索项目或路径' : '搜索共享记忆'}" aria-label="搜索"></div>` : ''}
  ${lib ? `<div class="pills">${filters.map((f) => btn('filter', pillNames[f], '', f === st.filter ? 'selected' : '', f)).join('')}</div>` : ''}
  ${s === 'inbox' || s === 'notes' ? `<div class="pills">${btn('archive', '' + (s === 'notes' ? '使用中' : '待接收'), '', !st.archived ? 'selected' : '', '0')}${btn('archive', s === 'notes' ? '已归档' : '全部', '', st.archived ? 'selected' : '', '1')}</div>` : ''}`;
  $('rail-foot').innerHTML =
    icon('shield', 15) + '本机读取 · 按需交接' + btn('status', '连接详情', '', 'text');
}
export function list() {
  const s = st.tab;
  $('num').textContent = String(st.total);
  const descriptions = {
    threads: ['没有匹配的对话', '尝试其他关键词，或包含已归档会话。'],
    projects: ['没有匹配的项目', '可以选择本机的项目文件夹。'],
    notes: ['没有共享记忆', '从对话保存片段，或新建一条双方都能使用的记忆。'],
    inbox: ['没有待接收的交接', '对方选择“放入收件箱”后，资料会显示在这里。'],
    jobs: ['还没有任务', '选择一段对话或项目，然后点击“派发任务”。'],
  };
  $('items').innerHTML =
    st.rows
      .map((r, i) => {
        const ic =
          s === 'projects'
            ? 'folder'
            : s === 'notes'
              ? 'book'
              : s === 'inbox'
                ? 'inbox'
                : s === 'jobs'
                  ? r.target
                  : r.source;
        const sub =
          s === 'projects'
            ? r.path
            : s === 'inbox'
              ? '交给 ' + provider(r.target) + (r.used ? ' · 已接收' : '')
              : s === 'jobs'
                ? provider(r.target) + ' · ' + fileName(r.cwd)
                : s === 'notes' && !r.cwd
                  ? '通用记忆'
                  : fileName(r.cwd);
        const stamp =
          s === 'jobs'
            ? stateLabel(r.status)
            : s === 'projects'
              ? r.available
                ? r.count + ' 条'
                : '不可用'
              : date(r.updated || r.created);
        return `<button class="item ${st.selected === keyOf(r) ? 'selected' : ''}" data-act="item" data-val="${i}" title="${esc(titleOf(r))}">
      ${badge(ic)}<span class="grow"><span class="name cut">${r.pinned ? icon('pin', 13) + ' ' : ''}${r.archived ? '[归档] ' : ''}${esc(titleOf(r))}</span>
      <span class="foot"><span class="cut">${r.source === 'agy' ? 'CLI · ' : ''}${esc(sub)}</span><time>${stamp}</time></span></span></button>`;
      })
      .join('') +
    (st.rows.length < st.total
      ? btn('more', '加载更多', '', 'wide text')
      : st.rows.length
        ? ''
        : empty(...(descriptions[s] as [string, string]), pages[s][1]));
}
export function welcome() {
  const c = st.status.counts || {};
  const s = st.tab;
  const content = {
    threads: ['选择对话，接着工作', '从左侧选取一段历史，勾选需要的消息，再把它交给另一端。'],
    projects: ['沿用同一个工作目录', '选择已有项目，或添加本地文件夹。两端都可以使用这个路径。'],
    notes: ['把常用信息留给两端', '保存项目约定、工作偏好或对话片段。需要时再带进对话。'],
    inbox: ['在这里接手另一端的工作', '先检查交接内容，再带入对话或继续派发。'],
    jobs: ['查看协作任务', '在这里跟进回复、确认请求和停止任务。可以将完成的结果交给另一端复核。'],
  }[s];
  const shortcuts = [
    ['goto-project', 'folder', '从项目开始', (c.folders || 0) + ' 个目录可供选择'],
    ['note', 'book', '新建共享记忆', '保存约定和长期使用的背景'],
    ['goto-inbox', 'inbox', '查看交接资料', (c.inbox || 0) + ' 份资料待接收'],
  ];
  if (s === 'projects')
    shortcuts[0] = ['folder', 'folder', '选择本机文件夹', '可输入路径或打开文件夹选择器'];
  $('reader').innerHTML =
    `<div class="welcome scroll">${drawing()}<h1>${content[0]}</h1><p>${content[1]}</p>
    <div class="shortcuts">${shortcuts.map(([act, ic, name, desc]) => `<button data-act="${act}">${badge(ic, true)}<span>${name}<small>${desc}</small></span>${icon('right')}</button>`).join('')}</div></div>`;
}
function head(name: string, meta: string, buttons = '') {
  return `<div class="readhead"><div class="split"><div class="flex meta grow">${iconBtn('back', '返回列表', 'back', 'mobile')}${meta}</div><div class="flex">${buttons}${btn('show-side', '交接', 'share', 'primary midonly')}</div></div>
    <h1 title="${esc(name)}">${esc(name)}</h1></div>`;
}
export function threadView() {
  const t = st.item;
  const meta = badge(t.source) + `<span>${provider(t.source)}</span><time>${date(t.updated, true)}</time>`;
  const n = st.detail?.total || 0;
  const rows = st.messages
    .map((m) => {
      const on = st.ids.has(m.id),
        user = m.role === 'user',
        long = m.text.length > 520 || m.text.split('\n').length > 9;
      return `<article class="message ${on ? 'on' : ''} ${user ? 'user' : ''}"><label>${badge(user ? 'face' : t.source)}${user ? '我' : provider(t.source)}
      <time>${date(m.at || 0, true)}</time><input type="checkbox" data-msg="${esc(m.id)}" ${on ? 'checked' : ''} aria-label="选择这条消息"></label>
      <div class="prose ${long ? 'collapsed' : ''}">${esc(m.text)}</div>${long ? btn('expand', '展开全文', '', 'text') : ''}</article>`;
    })
    .join('');
  $('reader').innerHTML =
    head(
      t.title,
      meta,
      `<button class="secondary" data-act="save" title="保存为共享记忆" aria-label="保存为共享记忆">${icon('bookmark')}<span class="save-label">保存记忆</span></button>`,
    ) +
    `<div class="toolbar"><span class="count" id="count">已选 ${st.ids.size} / ${n} 条</span><div class="flex">${btn('select', '最近 8 条', '', '', 'recent')}${btn('select', '全部', '', '', 'all')}${btn('select', '清空', '', '', 'none')}</div></div>
     <div id="timeline" class="readerbody scroll">${notice(st.detail?.warnings?.join(' ') || '')}${t.source === 'agy' && !t.archived ? btn('replay', st.replay ? '使用本机摘要' : '读取 CLI 完整记录', 'chats', 'secondary') : ''}${st.more ? btn('older', '加载更早的消息（' + st.more + '）', 'up', 'text wide') : ''}${rows || empty('没有可显示的正文', '可以继续使用项目目录。')}</div>`;
}
export function projectView() {
  const r = st.item,
    data = st.detail;
  const tools = btn('pin', r.pinned ? '取消固定' : '固定', 'pin', 'secondary');
  const files = (data.items || [])
    .map((v: any, i: number) =>
      v.dir
        ? `<button class="file dir" data-act="descend" data-val="${i}">${icon('folder')}<span class="cut">${esc(v.name)}</span></button>`
        : `<div class="file">${icon('file')}<span class="cut">${esc(v.name)}</span></div>`,
    )
    .join('');
  $('reader').innerHTML =
    head(
      r.name,
      badge('folder') +
        '<span class="cut">' +
        esc((r.sources || []).map((s: string) => (s === 'local' ? '本机' : provider(s))).join(' / ')) +
        '</span>',
      tools,
    ) +
    `<div class="readerbody scroll"><div class="stack"><div class="mono break">${esc(r.path)}</div>
    ${(r.projects || []).length ? '<p class="small break">' + esc(r.projects.join(' · ')) + '</p>' : ''}
    ${data.error ? notice(data.error, true) : `<div class="flex wrap">${btn('show-side', '用此目录交接', 'share', 'soft')}${btn('use-project', '在此派发任务', 'send', 'secondary')}${btn('copy-path', '复制路径', 'copy', 'secondary')}</div>`}
    </div>
    ${st.threads.length ? '<h3 class="subhead">项目会话</h3>' + st.threads.map((t, i) => `<button class="item related" data-act="related" data-val="${i}">${badge(t.source)}<span class="grow cut">${esc(t.title)}</span><small>${date(t.updated)}</small></button>`).join('') : ''}
    ${
      !data.error
        ? `<div class="split subhead"><h3>顶层文件与文件夹</h3><small>仅文件名</small></div>
    <div class="files">${files || '<span class="small">没有可显示的条目</span>'}</div>
    <p class="help subhead">已略过隐藏项、依赖目录和常见敏感文件。${data.more ? '另有 ' + data.more + ' 项未显示。' : ''}</p>`
        : ''
    }</div>`;
}
export function noteView() {
  const n = st.detail,
    archived = !!n.archived;
  $('reader').innerHTML =
    head(
      n.title,
      badge('book') + date(n.updated, true),
      btn('archive-note', archived ? '恢复' : '归档', 'archive', 'secondary'),
    ) +
    `<div class="readerbody scroll stack"><small class="break">${esc(n.cwd || '通用记忆')}</small><div class="prose">${esc(n.body)}</div>
    <div class="flex wrap">${btn('copy-body', '复制正文', 'copy', 'secondary')}${!archived ? btn('edit-note', '编辑', 'edit', 'secondary') + btn('show-side', '使用这条记忆', 'share', 'soft') : ''}</div></div>`;
}
export function inboxView() {
  const h = st.detail;
  $('reader').innerHTML =
    head(
      h.title,
      badge('inbox') + `<span>交给 ${provider(h.target)}</span><time>${date(h.created, true)}</time>`,
      h.used ? '<small>已接收</small>' : btn('receive', '标记接收', 'check', 'secondary'),
    ) +
    `<div class="readerbody scroll stack"><div class="prose">${esc(h.text)}</div><div class="flex wrap">${btn('copy-intake', '复制接手指令', 'link', 'secondary')}${btn('copy-body', '复制内容', 'copy', 'secondary')}${btn('show-side', '继续处理', 'share', 'soft')}</div><p class="help">把接手指令粘贴到 ${provider(h.target)} 的任意对话中，即可按编号读取这份资料。</p></div>`;
}
export function jobView() {
  const j = st.detail,
    live = active(j.status),
    waiting = j.approval && JSON.parse(j.approval);
  const scroll = $('job-body')?.scrollTop || 0;
  $('reader').innerHTML =
    head(
      j.prompt,
      badge(j.target) + provider(j.target === 'codex' ? 'codex' : 'agy') + stateLabel(j.status),
      live ? btn('stop', '停止', 'stop', 'danger') : '',
    ) +
    `<div class="readerbody scroll stack" id="job-body">
    <div class="split wrap"><small>${date(j.created, true)} · ${j.mode === 'work' ? '可编辑' : '评阅'}</small><small class="break">${esc(j.cwd)}</small></div>
    ${j.pair ? `<button class="pair-link" data-act="paired" data-val="${esc(j.pair.id)}">${icon('share')}<span class="grow cut">${provider(j.pair.target)} · ${j.pair.role === 'lead' ? '复核任务' : '主办任务'}</span>${stateLabel(j.pair.status)}${icon('right')}</button>` : ''}
    <h3>任务内容</h3><div class="prose">${esc(j.prompt)}</div>
    ${live ? `<div class="progress"></div><div class="split"><small>${esc(j.progress)}</small>${j.target === 'codex' && j.status === 'running' ? btn('steer', '追加指令', 'plus', 'secondary') : ''}</div>` : ''}
    ${notice(j.error, true)}
    ${
      waiting
        ? `<div class="stack notice"><strong>等待单次确认</strong><div class="mono break">${esc(waiting.detail)}</div>${
            standalone
              ? `<div class="flex">${btn('reject', '拒绝', '', 'secondary')}${waiting.canAllow ? btn('approve', '仅允许这次', '', 'primary') : '<span>信息不完整，不能授权</span>'}</div>`
              : btn('browser', '在独立面板核对', 'out', 'secondary')
          } </div>`
        : ''
    }
    <div class="divider"></div><h3>${provider(j.target)} 回复</h3><div class="prose">${esc(j.reply || (live ? '等待回复…' : '没有文本回复'))}</div>
    <div class="flex wrap">${!live && j.thread ? btn('continue', '在原会话续聊', 'chats', 'secondary') : ''}
    ${j.reply ? btn('copy-body', '复制回复', 'copy', 'secondary') : ''}${!live && j.status === 'completed' && j.reply ? btn('relay', '交给另一端复核', 'share', 'soft') : ''}</div></div>`;
  $('job-body').scrollTop = scroll;
}
