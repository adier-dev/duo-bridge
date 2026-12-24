import type { Side, Selection } from '../common';
import type { Job } from '../store';
import { request, attach, supportsAttach, supportsMessage, sendReference, standalone } from './client';
import { intakePrompt } from '../receipt';
import { st, type Tab } from './state';
import {
  $,
  active,
  badge,
  date,
  empty,
  esc,
  fileName,
  icon,
  input,
  notice,
  provider,
  stateLabel,
} from './helpers';

type Page = 'threads' | 'projects' | 'notes' | 'inbox' | 'ask';
type Row = {
  id?: string;
  key?: string;
  name?: string;
  title?: string;
  cwd?: string;
  path?: string;
  available?: boolean;
  source?: string;
  target?: Side;
  updated?: number;
  created?: number;
  count?: number;
  pinned?: boolean;
};
type Callbacks = {
  full: (tab: Tab, row?: Row) => Promise<void>;
  copy: (text: string) => Promise<void>;
  toast: (text: string, bad?: boolean) => void;
};
const tabs = { threads: '对话', projects: '项目', notes: '记忆', inbox: '收件箱', ask: '提问' };
const surface = document.body.dataset.surface;
const root = $('quick');
const ctl = (action: string, label: string, ic = '', cls = '', extra = '') =>
  `<button type="button" data-quick="${action}" class="${cls}" ${extra}>${ic ? icon(ic) : ''}${esc(label)}</button>`;
const mini = (action: string, label: string, ic: string) =>
  ctl(action, '', ic, 'q-mini', `title="${esc(label)}" aria-label="${esc(label)}"`);
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const local = (side: Side) => (side === 'codex' ? 'antigravity' : 'codex');

export class Quick {
  private tab: Page = 'threads';
  private target: Side = 'codex';
  private cwd = '';
  private filter = true;
  private q = '';
  private rows: Row[] = [];
  private stamp = 0;
  private debounce = 0;
  private count = 5;
  private busy = false;
  private attachedTitle = '';
  private receipt = '';
  private preview?: { row: Row; text: string; revision?: string; warnings: string[] };
  private unread?: number;
  private question = '';
  private askFolder = '';
  private picking = false;
  private job?: Job;
  private reqId = '';
  private checking = false;
  private start = false;
  constructor(private callbacks: Callbacks) {
    root.addEventListener('click', (event) => {
      const el = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-quick]');
      if (!el || el.disabled || this.busy) return;
      void this.act(el.dataset.quick!, el).catch((e) => this.showError(e));
    });
    root.addEventListener('input', (event) => {
      const el = event.target as HTMLInputElement;
      if (el.id === 'q-query') {
        this.q = el.value;
        this.count = 5;
        this.preview = undefined;
        this.stamp++;
        clearTimeout(this.debounce);
        this.debounce = window.setTimeout(() => void this.load().catch((e) => this.showError(e)), 140);
      }
      if (el.id === 'q-prompt') {
        this.question = el.value;
        this.reqId = '';
        $<HTMLButtonElement>('q-submit').disabled = !this.question.trim() || !this.askFolder;
      }
    });
    root.addEventListener('keydown', (event) => {
      if (event.isComposing || this.busy) return;
      if (event.key === 'Escape' && (this.preview || this.picking)) {
        void this.act('back').catch((e) => this.showError(e));
        return;
      }
      if (
        (event.target as HTMLElement).id === 'q-prompt' &&
        event.key === 'Enter' &&
        (event.ctrlKey || event.metaKey)
      ) {
        event.preventDefault();
        $<HTMLButtonElement>('q-submit')?.click();
      }
      if ((event.target as HTMLElement).id === 'q-query' && event.key === 'Enter') {
        event.preventDefault();
        root.querySelector<HTMLButtonElement>('.q-row button:not(:disabled)')?.focus();
      }
    });
    window.setInterval(() => void this.checkJob(), 1800);
  }
  get visible() {
    return !root.hidden;
  }
  private get from(): Side {
    return local(this.target);
  }
  private get bound() {
    return !standalone && st.status.host !== 'panel';
  }
  private get here() {
    return supportsAttach() || supportsMessage();
  }
  private get primary() {
    return this.picking ? '选择' : supportsAttach() ? '带入' : supportsMessage() ? '发到聊天' : '打开草稿';
  }
  private get filtered() {
    return this.filter && !!this.cwd && (this.tab === 'threads' || this.tab === 'notes');
  }
  private showError(e: unknown) {
    const box = $('q-error');
    if (box) {
      box.hidden = false;
      box.textContent = message(e);
    } else this.callbacks.toast(message(e), true);
  }
  async open(obj?: any) {
    const opts = obj?.quick;
    if (!this.start) {
      this.start = true;
      this.target = st.status.host === 'antigravity' ? 'antigravity' : 'codex';
    }
    if (!st.attached) this.attachedTitle = '';
    if (opts && !this.busy) {
      this.cwd = opts.cwd || '';
      this.askContext = undefined;
      this.reqId = '';
      this.filter = true;
      this.askFolder = this.cwd;
      this.tab = Object.hasOwn(tabs, opts.tab) ? opts.tab : 'threads';
      this.q = opts.q || '';
      this.preview = undefined;
      this.picking = false;
    }
    if (surface === 'task' && obj?.id && obj?.target) {
      this.job = obj;
      this.tab = 'ask';
    }
    $('shell').hidden = true;
    root.hidden = false;
    document.body.classList.toggle('compact-ui', surface !== 'panel');
    document.body.classList.remove('card-expanded');
    document.body.classList.toggle('home-ui', surface === 'panel');
    if (obj?.error) {
      root.innerHTML = `<div class="q-frame">${notice(String(obj.error), true)}${ctl('full', '查看完整面板', 'layers', 'secondary')}</div>`;
      return;
    }
    if (surface === 'task' && !this.job) {
      root.innerHTML = `<div class="q-frame"><div class="q-initial">正在连接任务… ${ctl('full', '查看任务', 'task', 'text')}</div></div>`;
      return;
    }
    await this.render();
  }
  close() {
    this.stamp++;
    clearTimeout(this.debounce);
    root.hidden = true;
    document.body.classList.remove('home-ui', 'compact-ui');
    document.body.classList.toggle('card-expanded', surface !== 'panel');
    $('shell').hidden = false;
  }
  focusSearch() {
    input('q-query')?.focus();
  }
  async sync(changed: { inbox: boolean; notes: boolean }) {
    if (!this.visible || this.busy || this.job) return;
    if (changed.inbox) await this.updateCounter();
    if (this.preview || this.picking || document.activeElement?.id === 'q-query') return;
    if ((this.tab === 'inbox' && changed.inbox) || (this.tab === 'notes' && changed.notes))
      await this.load();
  }
  private async updateCounter() {
    const side = this.target;
    const unread = this.bound
      ? st.status.counts?.inbox || 0
      : (await request('inbox', { target: side, limit: 1 })).total;
    if (side !== this.target || !this.visible) return;
    this.unread = unread;
    if ($('q-tabs')) $('q-tabs').innerHTML = this.tabs();
  }
  private tabs() {
    const n = this.bound ? st.status.counts?.inbox || 0 : this.unread || 0;
    return (['threads', 'projects', 'notes', 'inbox'] as const)
      .filter((k) => k !== 'inbox' || n || this.tab === k)
      .map((k) =>
        ctl(
          'tab-' + k,
          tabs[k] + (k === 'inbox' && n ? ' ' + n : ''),
          '',
          this.tab === k ? 'on' : '',
          `aria-pressed="${this.tab === k}"`,
        ),
      )
      .join('');
  }
  private heading() {
    const peer = provider(this.from);
    const ask = this.tab === 'ask';
    const title = this.job
      ? provider(this.job.target) + ' 的任务'
      : this.picking
        ? '选择工作目录'
        : ask
          ? '问 ' + peer
          : '从 ' + peer + ' 接手';
    const subtitle = this.job ? '' : this.here ? '当前聊天' : provider(this.target);
    return `<div class="q-head">
      <div class="q-mark ${this.job?.target || this.from}">${icon((this.job?.target || this.from) === 'codex' ? 'code' : 'star', 21)}</div>
      <div class="q-heading"><b>${title}</b>${!this.job && !this.bound ? ctl('reverse', '切换', 'share', 'q-reverse', 'title="交换 Codex 和反重力"') : ''}
      ${!this.job && !ask && subtitle ? `<span class="q-destination">${icon('arrow', 14)} ${subtitle}</span>` : ''}</div>
      ${!this.job && !ask ? mini('reload', '刷新', 'refresh') : ''}
      ${ctl('full', '更多', 'layers', 'q-more', 'title="打开完整面板"')}</div>`;
  }
  private footer() {
    if (this.picking || this.preview || this.job) return '';
    if (this.tab === 'ask') return '';
    const hint = supportsAttach()
      ? '点选后附到下一条消息'
      : supportsMessage()
        ? '点选后将发送接手指令，可能消耗额度'
        : '打开 ' + provider(this.target) + ' 草稿，确认后再发送';
    const scope =
      this.tab === 'threads'
        ? '最近 8 条'
        : this.tab === 'projects'
          ? '路径和顶层清单'
          : this.tab === 'notes'
            ? '单条记忆'
            : '交接快照';
    return `<div class="q-foot"><span>${scope} · ${hint}</span>${ctl('ask', '问 ' + provider(this.from), 'send', 'q-ask-link')}</div>`;
  }
  private async render() {
    this.stamp++;
    clearTimeout(this.debounce);
    const picking = this.picking,
      ask = this.tab === 'ask' && !picking;
    const scoped = this.filtered;
    const search = !ask && !this.preview && this.tab !== 'inbox';
    const placeholder =
      this.tab === 'projects' || picking
        ? '搜索项目或文件夹'
        : this.tab === 'notes'
          ? '搜索记忆'
          : '搜索对话或项目';
    const sub = st.attached
      ? `<div class="q-success">${icon('check')}<span class="grow cut">已带入 ${esc(this.attachedTitle || '所选资料')}</span>${ctl('clear', '撤回', '', 'text')}</div>`
      : '';
    root.innerHTML = `<section class="q-frame">
      ${this.heading()}
      <div class="q-error" id="q-error" role="alert" hidden></div>
      ${sub}
      ${this.receipt ? `<div class="q-success"><span class="grow">交接已保存，可在已有对话中使用。</span>${ctl('copy-receipt', '复制指令', 'copy', 'text')}</div>` : ''}
      ${!ask && !picking && !this.preview ? `<div id="q-tabs" class="q-tabs">${this.tabs()}</div>` : ''}
      ${
        search
          ? `<div class="q-search">${icon('search', 17)}<input id="q-query" type="search" aria-label="${placeholder}" placeholder="${placeholder}" value="${esc(this.q)}" maxlength="300">
        ${this.cwd && (this.tab === 'threads' || this.tab === 'notes') ? ctl('scope', scoped ? fileName(this.cwd) : '本项目', scoped ? 'close' : 'folder', 'q-scope ' + (scoped ? 'on' : ''), `title="${esc(scoped ? '显示所有项目' : this.cwd)}"`) : ''}</div>`
          : ''
      }
      ${picking ? `<div class="q-options">${ctl('back', '返回', 'back', 'text')}${ctl('browse', '浏览本机文件夹', 'folder', 'text')}</div>` : ''}
      <div id="q-content"></div>${this.footer()}
    </section>`;
    if (this.job && !picking && ask) this.drawJob();
    else if (ask) this.drawAsk();
    else if (this.preview) this.drawPreview();
    else await Promise.all([this.load(), this.updateCounter()]);
  }
  private async load() {
    if (!this.visible || this.preview || (this.tab === 'ask' && !this.picking)) return;
    const num = ++this.stamp,
      tab = this.picking ? 'projects' : this.tab;
    const content = $('q-content');
    const args = { limit: this.count, q: this.q, ...(this.filtered ? { cwd: this.cwd } : {}) };
    if (!content.firstChild) content.innerHTML = '<div class="q-initial" role="status">正在读取…</div>';
    let data;
    if (tab === 'threads') data = await request('search', { ...args, source: this.from, includeCli: true });
    else if (tab === 'projects') data = await request('projects', { limit: this.count, q: this.q });
    else if (tab === 'notes')
      data = await request('memory', { action: 'list', ...args, projectOnly: this.filtered });
    else data = await request('inbox', { target: this.target, limit: this.count });
    if (num !== this.stamp || !this.visible || content !== $('q-content')) return;
    this.rows = data.threads || data.projects || data.notes || data.handoffs || [];
    const nothing = this.filtered
      ? '这个项目还没有匹配的资料'
      : this.q
        ? '没有匹配的内容'
        : tab === 'notes'
          ? '还没有共享记忆'
          : tab === 'inbox'
            ? '没有新交接'
            : tab === 'projects'
              ? '还没有项目'
              : '暂无' + provider(this.from) + '对话';
    content.innerHTML = `<div class="q-list scroll">
      ${this.rows.map((r, i) => this.row(r, i)).join('') || empty(nothing, '', tab === 'projects' ? 'folder' : tab === 'notes' ? 'book' : tab === 'inbox' ? 'inbox' : 'chats')}
      ${this.count < data.total ? ctl('more', '查看更多', 'right', 'text wide') : ''}</div>
      ${!this.rows.length && this.filtered ? ctl('scope', '查看其他项目', 'layers', 'soft wide') : ''}
      ${tab === 'projects' && !this.picking ? ctl('browse', '选择其他文件夹', 'folder', 'text wide') : ''}
      ${!this.rows.length && tab === 'notes' ? ctl('new-note', '新建记忆', 'plus', 'soft wide') : ''}
      ${!this.rows.length && data.warnings?.length ? notice(data.warnings[0]) : ''}`;
  }
  private row(row: Row, i: number) {
    const project = !!row.path;
    const name = row.name || row.title || '未命名';
    const ic = row.source || (project ? 'folder' : this.tab === 'notes' ? 'book' : 'inbox');
    const label = project
      ? row.available
        ? row.path
        : '目录不可用'
      : [
          row.source === 'agy' ? 'CLI' : '',
          row.cwd ? fileName(row.cwd) : this.tab === 'notes' ? '通用记忆' : '',
          date(row.updated || row.created || 0),
        ]
          .filter(Boolean)
          .join(' · ');
    const disabled = project && !row.available ? 'disabled' : '';
    return `<div class="q-row"><button type="button" data-quick="take" data-row="${i}" class="q-take" ${disabled} title="${esc(row.path || row.cwd || name)}">
      ${badge(ic)}<span class="grow"><b class="cut">${esc(name)}</b><small class="cut">${esc(label)}</small></span>
      <span class="q-action">${this.primary}${icon(this.picking ? 'right' : this.here ? 'plus' : 'out', 14)}</span>
      </button>${this.picking ? '' : ctl('preview', '', 'eye', 'q-preview', `data-row="${i}" ${disabled} title="预览" aria-label="预览 ${esc(name)}"`)}</div>`;
  }

  private select(r: Row): Selection {
    if (r.key) return { thread: r.key, limit: 8 };
    if (r.path) return { cwd: r.path, tree: true };
    return { notes: [r.id!] };
  }
  private async read(r: Row) {
    return this.tab === 'inbox'
      ? request('inbox', { id: r.id, target: this.target })
      : request('read', this.select(r));
  }
  private drawPreview() {
    const p = this.preview!;
    const r = p.row;
    $('q-content').innerHTML = `<div class="q-options">${ctl('back', '返回', 'back', 'text')}
      <span class="grow cut">${esc(r.name || r.title)}</span>
      ${ctl('edit', '细选', '', 'text')}</div>
      ${notice(p.warnings?.join(' '))}
      <div class="q-excerpt scroll prose">${esc(p.text)}</div>
      <div class="q-options">${ctl('copy', '复制', 'copy', 'secondary')}${ctl('ask', '问 ' + provider(this.from), 'send', 'secondary')}
      ${ctl('take', this.primary, this.here ? 'plus' : 'out', 'primary')}</div>`;
  }
  private async take(r: Row) {
    const info = this.preview;
    const side = this.target;
    const tab = this.tab;
    if (!r) return;
    const rev = info?.revision;
    if (supportsAttach()) {
      const data = info || (await this.read(r));
      await attach(data.text);
      st.attached = true;
      this.attachedTitle = r.title || r.name || '所选资料';
      this.preview = undefined;
      if (tab === 'inbox') {
        await request('inbox', { id: r.id, target: side, mark: true }).catch(() => {});
        st.status.counts.inbox = Math.max(0, st.status.counts.inbox - 1);
      }
      await this.render();
      if (data.warnings?.length) this.showError(data.warnings.join(' '));
      return;
    }
    const material =
      tab === 'inbox'
        ? { handoffId: r.id }
        : { selection: this.select(r), ...(rev ? { revision: rev } : {}) };
    if (supportsMessage()) {
      const result = tab === 'inbox' ? r : await request('handoff', { target: side, ...material });
      this.receipt = intakePrompt(side, result.id!);
      try {
        await sendReference(this.receipt);
        this.receipt = '';
        this.callbacks.toast('已将接手指令交给当前聊天。');
      } catch {
        this.callbacks.toast('请复制接手指令，贴到当前对话。', true);
      }
    } else {
      const result = await request('desktop', { target: side, ...material });
      this.receipt = intakePrompt(side, result.id!);
      this.callbacks.toast(
        result.opened ? '已请求在 ' + provider(side) + ' 打开草稿。' : '请使用下方的接手指令。',
        !result.opened,
      );
    }
    this.preview = undefined;
    await this.render();
  }
  private drawAsk() {
    const c = this.askFolder;
    $('q-content').innerHTML = `<div class="q-ask">
      <button type="button" class="q-dir" data-quick="pick" title="${esc(c)}">
        ${icon('folder')}<span class="grow cut">${esc(c || '选择本机项目')}</span>${icon('right')}</button>
      ${this.askContext ? `<div class="q-success">${icon('link')}<span class="grow cut">已附 ${esc(this.askContext.title)}</span>${mini('drop', '移除', 'close')}</div>` : ''}
      <textarea id="q-prompt" rows="3" maxlength="12000" placeholder="直接写下想问${provider(this.from)}的问题…" aria-label="问题">${esc(this.question)}</textarea>
      <div class="q-options">${ctl('back', '返回', 'back', 'text')}
        <span class="grow">仅评阅 · 使用模型额度</span>
        ${ctl('submit', '发送', 'send', 'primary', `id="q-submit" ${this.question.trim() && c ? '' : 'disabled'}`)}</div>
    </div>`;
  }
  private askContext?: { title: string; data: any };
  private drawJob() {
    const j = this.job!;
    const ongoing = active(j.status);
    $('q-content').innerHTML = `<div class="q-job">
      <div class="q-options">${stateLabel(j.status)}
        <span class="grow cut" title="${esc(j.cwd)}">${esc(fileName(j.cwd))} · ${j.mode === 'work' ? '可编辑' : '仅评阅'}</span>
        ${ongoing && j.status !== 'stopping' ? ctl('stop', '停止', 'stop', 'danger') : ''}</div>
      <b class="q-question">${esc(j.prompt)}</b>
      ${ongoing ? `<small>${esc(j.progress || '正在连接…')}</small>` : ''}
      ${j.approval ? ctl('approve-panel', '在独立面板确认操作', 'out', 'secondary') : ''}
      ${notice(j.error, true)}
      ${j.reply ? `<div class="q-excerpt scroll prose" id="q-answer">${esc(j.reply)}</div>` : ''}
      <div class="q-options">
        ${j.pair ? ctl('pair', (j.pair.role === 'lead' ? '复核' : '主办') + ' · ' + provider(j.pair.target), 'share', 'secondary') : ''}
        ${j.reply ? ctl('copy-answer', '复制', 'copy', 'text') : ''}
        ${!ongoing && j.status === 'completed' && j.reply && supportsAttach() ? ctl('attach-answer', '带入回复', 'plus', 'soft') : ''}
        ${!ongoing && surface !== 'task' ? ctl('done', '返回选择', 'back', 'text') : ''}
      </div>
    </div>`;
  }
  private async checkJob(force = false) {
    if (
      !this.job ||
      !this.visible ||
      this.tab !== 'ask' ||
      this.checking ||
      document.hidden ||
      (!force && (this.busy || (!active(this.job.status) && !active(this.job.pair?.status || ''))))
    )
      return;
    this.checking = true;
    try {
      const prev = this.job;
      const j = await request('job', { action: 'get', id: prev.id });
      if (!this.visible || this.job !== prev || this.tab !== 'ask') return;
      if (
        force ||
        prev.updated !== j.updated ||
        prev.status !== j.status ||
        prev.pair?.status !== j.pair?.status
      ) {
        this.job = j;
        const top = $('q-answer')?.scrollTop || 0;
        this.drawJob();
        if ($('q-answer')) $('q-answer').scrollTop = top;
      }
    } catch (e) {
      this.showError(e);
    } finally {
      this.checking = false;
    }
  }
  private async act(action: string, button?: HTMLButtonElement) {
    if (this.busy) return;
    const r = this.preview?.row || this.rows[Number(button?.dataset.row)];
    const prev = this.tab;
    if ($('q-error')) $('q-error').hidden = true;
    if (action.startsWith('tab-')) {
      this.tab = action.slice(4) as Page;
      this.preview = undefined;
      this.q = '';
      this.count = 5;
      return this.render();
    }
    if (action === 'full' || action === 'edit' || action === 'new-note') {
      const next = this.job ? 'jobs' : this.tab === 'ask' ? 'projects' : this.tab;
      await this.callbacks.full(next, action === 'edit' ? r : this.job || undefined);
      if (action === 'new-note') document.querySelector<HTMLButtonElement>('[data-act="note"]')?.click();
      return;
    }
    this.busy = true;
    if (button) button.disabled = true;
    try {
      switch (action) {
        case 'reload':
          st.status = await request('status');
          await this.render();
          return;
        case 'more':
          if (this.count >= 100) {
            await this.callbacks.full(this.tab === 'ask' ? 'projects' : this.tab);
            return;
          }
          {
            const scroll = root.querySelector('.q-list')?.scrollTop || 0;
            this.count = Math.min(this.count + 10, 100);
            await this.load();
            const list = root.querySelector('.q-list');
            if (list) list.scrollTop = scroll;
          }
          return;
        case 'scope':
          this.filter = !this.filter;
          this.count = 5;
          await this.render();
          return;
        case 'reverse':
          if (this.bound) return;
          this.target = this.from;
          this.unread = undefined;
          this.receipt = '';
          this.reqId = '';
          this.preview = undefined;
          this.askContext = undefined;
          await this.render();
          return;
        case 'preview': {
          const before = this.stamp;
          const data = await this.read(r);
          if (before !== this.stamp) return;
          this.preview = {
            row: r,
            text: data.text,
            warnings: data.warnings || [],
            revision: data.revision,
          };
          await this.render();
          return;
        }
        case 'browse': {
          const { path } = await request('pick');
          if (!path) return;
          if (this.picking) {
            this.changeAskFolder(path);
            this.picking = false;
            this.reqId = '';
            await this.render();
            return;
          }
          const item = { path, name: fileName(path) };
          const data = await this.read(item);
          this.preview = { row: item, text: data.text, warnings: data.warnings, revision: data.revision };
          await this.render();
          return;
        }
        case 'take':
          if (this.picking) {
            this.changeAskFolder(r.path || '');
            this.picking = false;
            this.reqId = '';
            await this.render();
            return;
          }
          await this.take(r);
          return;
        case 'clear':
          await attach('');
          st.attached = false;
          this.attachedTitle = '';
          await this.render();
          return;
        case 'copy':
          return this.callbacks.copy(this.preview!.text);
        case 'copy-receipt':
          return this.callbacks.copy(this.receipt);
        case 'copy-answer':
          return this.callbacks.copy(this.job!.reply);
        case 'attach-answer':
          await attach('以下为对方的回复，仅作参考。\n' + this.job!.reply.slice(0, 16000));
          this.attachedTitle = provider(this.job!.target) + ' 回复';
          st.attached = true;
          await this.render();
          if (this.job!.reply.length > 16000) this.callbacks.toast('回复较长，已带入前 16,000 字符。');
          return;
        case 'back':
          if (this.picking) this.picking = false;
          else if (this.preview) this.preview = undefined;
          else {
            this.tab = 'threads';
            this.askContext = undefined;
            this.reqId = '';
          }
          await this.render();
          return;
        case 'pick':
          this.q = '';
          this.picking = true;
          await this.render();
          return;
        case 'ask':
          this.q = '';
          this.tab = 'ask';
          this.reqId = '';
          if (this.preview) {
            const data =
              prev === 'inbox'
                ? { handoffId: r.id }
                : { selection: this.select(r), revision: this.preview.revision };
            this.askContext = { title: r.title || r.name || '资料', data };
            this.askFolder = r.cwd || r.path || this.cwd;
            this.preview = undefined;
          } else {
            this.askFolder = this.cwd || this.askFolder;
            this.askContext = undefined;
          }
          await this.render();
          input('q-prompt')?.focus();
          return;
        case 'drop':
          this.askContext = undefined;
          this.reqId = '';
          this.drawAsk();
          return;
        case 'submit': {
          if (!this.question.trim() || !this.askFolder) return;
          const args = {
            cwd: this.askFolder,
            prompt: this.question.trim(),
            target: this.from,
            mode: 'review',
            request: (this.reqId ||= crypto.randomUUID()),
            ...this.askContext?.data,
          };
          input('q-prompt').disabled = true;
          try {
            this.job = await request('dispatch', args);
          } finally {
            if (input('q-prompt')) input('q-prompt').disabled = false;
          }
          this.reqId = '';
          this.question = '';
          this.askContext = undefined;
          await this.render();
          return;
        }
        case 'stop':
          await request('job', { action: 'stop', id: this.job!.id });
          await this.checkJob(true);
          return;
        case 'approve-panel':
          if (standalone) {
            await this.callbacks.full('jobs', this.job);
            return;
          }
          await request('open', { browser: true });
          return;
        case 'pair':
          this.job = await request('job', { action: 'get', id: this.job!.pair!.id });
          await this.render();
          return;
        case 'done':
          this.tab = 'threads';
          this.job = undefined;
          await this.render();
          return;
      }
    } finally {
      this.busy = false;
      if (button) button.disabled = false;
    }
  }
  private changeAskFolder(path: string) {
    if (this.askFolder !== path && this.askContext) {
      this.askContext = undefined;
      this.callbacks.toast('已更换项目，上一目录的附加资料已移除。');
    }
    this.askFolder = path;
  }
}
