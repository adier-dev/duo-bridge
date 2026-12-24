import { icon } from './icons';
export { icon };
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const input = (id: string) => $<HTMLInputElement>(id);
export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&"'<>\x60]/g, (c) => '&#' + c.charCodeAt(0) + ';');
export const fmt = (n: string) => esc(n).replace(/\r?\n/g, '<br>');
export const provider = (s: string) => (s === 'codex' ? 'Codex' : s === 'agy' ? '反重力 CLI' : '反重力');
export const fileName = (s: string) => (s || '').split(/[\\/]/).filter(Boolean).pop() || '未关联项目';
export const active = (s: string) => ['queued', 'starting', 'running', 'waiting', 'stopping'].includes(s);
export const statuses: Record<string, string> = {
  queued: '等候中',
  starting: '连接中',
  running: '进行中',
  waiting: '待确认',
  stopping: '停止中',
  cancelled: '已停止',
  completed: '已完成',
  failed: '未完成',
};
export const stateLabel = (state: string) =>
  `<span class="jstatus ${esc(state)}">${statuses[state] || '未知'}</span>`;
export const badge = (s: string, big = false) =>
  `<span class="badge ${esc(s)} ${big ? 'big' : ''}" title="${esc(provider(s))}">${icon(s === 'codex' ? 'code' : s === 'antigravity' || s === 'agy' ? 'star' : s, big ? 21 : 16)}</span>`;
export const date = (n: number, full = false) => {
  if (!n) return '';
  const d = new Date(n),
    now = new Date(),
    today = now.toDateString() === d.toDateString();
  const time = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  if (!full && today) return time;
  const local = d.toLocaleDateString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    ...(full || now.getFullYear() !== d.getFullYear() ? { year: 'numeric' } : {}),
  });
  return full ? local + ' ' + time : local;
};
export const btn = (act: string, label: string, ic = '', cls = '', data = '', extra = '') =>
  `<button type="button" data-act="${esc(act)}" data-val="${esc(data)}" class="${cls}" ${extra}>${ic ? icon(ic) : ''}${esc(label)}</button>`;
export const iconBtn = (act: string, title: string, ic: string, cls = '') =>
  btn(act, '', ic, 'icon ' + cls, '', `title="${esc(title)}" aria-label="${esc(title)}"`);
export const notice = (s: string, bad = false) =>
  s ? `<div class="notice ${bad ? 'bad' : ''}">${esc(s)}</div>` : '';
export const empty = (title: string, text = '', ic = 'chats') =>
  `<div class="empty">${badge(ic, true)}<b>${esc(title)}</b><p>${esc(text)}</p></div>`;
export function drawing() {
  return `<svg class="drawing" viewBox="0 0 260 124" aria-hidden="true" fill="none">
  <ellipse cx="130" cy="106" rx="111" ry="10" fill="var(--soft)"/>
  <g transform="translate(24 24) rotate(-8 38 39)"><rect x="2" y="5" width="78" height="76" rx="14" fill="#bfdfcf"/><rect width="78" height="76" rx="14" fill="#e7f5ed" stroke="#83b99f" stroke-width="1.4"/>
  <path d="M15 23l8 7-8 7m14 0h11" stroke="#196451" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M15 51h47M15 60h31" stroke="#a8d0bc" stroke-width="4" stroke-linecap="round"/></g>
  <g transform="translate(159 21) rotate(9 39 38)"><rect x="2" y="5" width="78" height="76" rx="14" fill="#d9d3f2"/><rect width="78" height="76" rx="14" fill="#f4f1ff" stroke="#aba0d7" stroke-width="1.4"/>
  <path d="M26 11Q29 23 39 25 29 27 26 39 23 27 13 25 23 23 26 11" fill="#8b75ca"/><path d="M15 51h47M15 60h31" stroke="#c9c0e8" stroke-width="4" stroke-linecap="round"/></g>
  <g stroke="var(--green)" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5"><path d="M112 54h35l-7-7m7 20h-35l7 7"/></g>
  <path d="M125 12v9m-4-4.5h8M246 80v7m-3.5-3.5h7" stroke="#e6a54f" stroke-width="2.4" stroke-linecap="round"/><circle cx="13" cy="35" r="3" fill="#86c2ac"/></svg>`;
}
