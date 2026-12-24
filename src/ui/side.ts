import { st, material } from './state';
import { btn, iconBtn, icon, esc, provider, $, notice } from './helpers';
import { supportsAttach } from './client';

export function sideView() {
  const who = provider(st.target),
    chat = st.tab === 'threads',
    project = st.tab === 'projects',
    notes = st.tab === 'notes';
  const fixed = st.tab === 'inbox' || st.tab === 'jobs';
  const ready = !!st.detail && !!st.selected && !st.detail?.error && !(notes && st.detail?.archived);
  const use = ready && Object.keys(material()).length > 0;
  const disabled = use ? '' : 'disabled';
  const line = chat
    ? st.ids.size + ' 条会话消息'
    : project
      ? '项目工作目录'
      : notes
        ? '1 条共享记忆'
        : st.tab === 'inbox'
          ? '交接快照'
          : st.detail?.status === 'completed'
            ? '已完成的任务与回复'
            : '任务工作目录';
  const locked = !!st.resume;
  const docs: string[] = project && st.item?.path === st.cwd ? st.detail?.documents || [] : [];
  const buttons = st.send
    ? `<div class="field"><div class="split"><label for="prompt" class="label">任务说明</label>
    ${btn('resume', locked ? '重新选择' : '选择已有会话', '', 'text')}</div>
    ${locked ? `<div class="flex notice"><span class="grow cut">续聊 · ${esc(st.resume.split(':')[1].slice(0, 8))}</span>${iconBtn('new-session', '取消续聊', 'close')}</div>` : ''}
    <textarea rows="4" id="prompt" maxlength="12000" placeholder="例如，检查这个方案的边界条件，列出需要优先修复的问题。">${esc(st.prompt)}</textarea></div>
    <div class="field"><span class="label">操作范围</span><div class="switch">
    ${btn('mode', '仅评阅', 'eye', st.work ? '' : 'selected', 'review')}${btn('mode', '可编辑', 'edit', st.work ? 'selected' : '', 'work')}</div>
    <p class="help">${st.work ? '可在所选项目中修改文件，部分操作需单独确认。' : st.target === 'codex' ? '使用 Codex 只读沙箱。' : '使用反重力 CLI 的计划模式，拒绝提权申请。'}</p></div>
    <label class="pair-opt"><input id="pair" type="checkbox" ${st.pairReview ? 'checked' : ''}><span><b>共同工作</b><small>${who} 主办，${st.target === 'codex' ? '反重力' : 'Codex'} 复核</small></span></label>
    <div class="actions">${btn('dispatch', st.pairReview ? '提交双端任务' : (locked ? '继续' : '发送给 ') + (st.target === 'codex' ? 'Codex' : '反重力 CLI'), 'send', 'primary wide', '', !st.cwd || st.locked ? 'disabled' : '')}
      <p class="help">${st.pairReview ? '共两轮。另一端会收到任务说明和主办方的回复，使用同一目录进行评阅。' : '会调用已登录的模型，可能消耗额度。' + (locked ? '追加到所选会话。' : '将创建一个新会话。')}</p></div>`
    : `<div class="actions">
    ${supportsAttach() ? btn('attach', '带入当前对话', 'link', 'primary wide', '', disabled) : ''}
    ${st.attached ? btn('detach', '移除上次带入的资料', 'close', 'text') : ''}
    ${btn('desktop', '在 ' + who + ' 中打开草稿', 'out', (supportsAttach() ? 'secondary' : 'primary') + ' wide', '', disabled)}
    <div class="flex">${btn('handoff', '放入收件箱', 'inbox', 'secondary', '', disabled)}${btn('copy', '复制内容', 'copy', 'secondary', '', disabled)}</div>
    <p class="help">${supportsAttach() ? '带入后，资料会附在你下一条消息中。' : '打开草稿只预填交接编号，由你决定何时发送。'}</p></div>`;
  $('side').innerHTML =
    `<div class="split"><h2>${st.send ? '派发任务' : '交接资料'}</h2>${iconBtn('close-side', '关闭交接栏', 'close', 'midonly')}</div>
    <div class="switch">${btn('send-mode', '带入对话', 'link', st.send ? '' : 'selected', '0')}${btn('send-mode', '派发任务', 'send', st.send ? 'selected' : '', '1')}</div>
    <div class="field"><div class="label">${st.send && st.pairReview ? '主办方' : '目标端'}</div><div class="switch target">
    ${btn('target', 'Codex', 'code', st.target === 'codex' ? 'selected' : '', 'codex')}${btn('target', '反重力', 'star', 'ag ' + (st.target === 'antigravity' ? 'selected' : ''), 'antigravity')}</div></div>
    <div class="field"><div class="split"><span class="label">带入的内容</span>${btn('preview', '预览', 'eye', 'text', '', disabled)}</div>
    <div class="content-list">
    <div class="flex">${icon(chat ? 'chats' : project ? 'folder' : notes ? 'book' : st.tab === 'inbox' ? 'inbox' : 'task')}<span class="cut grow ${ready ? '' : 'muted'}">${ready ? line : '等待选择资料'}</span></div>
    ${[...st.extra.entries()].map(([id, n]) => `<div class="flex">${icon('book')}<span class="cut grow">${esc(n)}</span>${btn('drop-note', '', 'close', 'icon', id, 'aria-label="移除附加记忆"')}</div>`).join('')}
    ${!fixed && ready ? `<div class="flex wrap">${btn('extra', '附加共享记忆', 'plus', 'text')}${st.cwd && st.status?.counts?.notes ? btn('project-notes', '带入本项目记忆', 'book', 'text') : ''}</div>` : ''}
    ${chat && ready && st.item.source === 'codex' ? `<label class="flex small"><input id="summary" type="checkbox" ${st.summary ? 'checked' : ''}>包含已有摘要与备注</label>` : ''}
    ${!fixed && ready ? `<label class="split small">交接上限<select id="cap" aria-label="交接上限">${[8000, 16000, 32000, 48000].map((n) => `<option value="${n}" ${st.maxChars === n ? 'selected' : ''}>${n.toLocaleString('zh-CN')} 字符</option>`).join('')}</select></label>` : ''}
    </div></div>
    <div class="field"><label class="label">工作目录</label><button class="path-button" data-act="cwd" ${locked || (!ready && !st.send) || (fixed && !st.send) ? 'disabled' : ''} title="${esc(st.cwd)}">
      ${icon('folder', 17)}<span class="${st.cwd ? '' : 'muted'}">${esc(st.cwd || '选择项目或文件夹')}</span>${icon('right', 14)}</button>
      ${!fixed && st.cwd ? `<label class="check"><input id="tree" type="checkbox" ${st.tree ? 'checked' : ''}>附上顶层目录清单</label>` : ''}
      ${docs.length ? `<div class="field docs"><span class="small">选附项目说明</span>${docs.map((n) => `<label class="check"><input data-doc="${esc(n)}" type="checkbox" ${st.docs.has(n) ? 'checked' : ''}>${esc(n)}</label>`).join('')}</div>` : ''}
    </div>
    ${ready && st.item?.cwd && st.item.cwd !== st.cwd ? notice('当前目录与原会话不同，请核对路径。') : ''}
    ${buttons}
    <div class="bottom-tip">${icon('shield', 16)}<span>仅按选择读取。发送前请检查敏感信息。</span></div>`;
}
