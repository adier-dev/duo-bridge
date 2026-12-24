import type { Message, Selection, Side, Thread, Project } from '../common';
export const pages = {
  threads: ['会话', 'chats', '对话记录'],
  projects: ['项目', 'folder', '项目与目录'],
  notes: ['共享记忆', 'book', '共享记忆'],
  inbox: ['收件箱', 'inbox', '资料交接'],
  jobs: ['任务', 'task', '协作任务'],
};
export type Tab = keyof typeof pages;
export const keys = Object.keys(pages) as Tab[];
export const st = {
  status: {} as any,
  tab: 'threads' as Tab,
  q: '',
  filter: 'all',
  archived: false,
  rows: [] as any[],
  total: 0,
  selected: '',
  item: null as any,
  detail: null as any,
  threads: [] as Thread[],
  projects: [] as Project[],
  messages: [] as Message[],
  more: 0,
  ids: new Set<string>(),
  extra: new Map<string, string>(),
  cwd: '',
  tree: false,
  summary: false,
  target: 'antigravity' as Side,
  send: false,
  work: false,
  pairReview: false,
  prompt: '',
  resume: '',
  attached: false,
  locked: false,
  listIndex: 0,
  readIndex: 0,
  taskKey: '',
  docs: new Set<string>(),
  replay: false,
  maxChars: 16000,
};
export const titleOf = (r: any) =>
  st.tab === 'projects' ? r.name : st.tab === 'jobs' ? r.prompt : r.title;
export const keyOf = (r: any) => (st.tab === 'projects' ? r.path : st.tab === 'threads' ? r.key : r.id);
export function selection(): Selection | undefined {
  const s: Selection = {};
  if (st.tab === 'threads' && st.selected && (st.ids.size || st.summary)) {
    s.thread = st.selected;
    s.ids = [...st.ids];
    s.includeSummary = st.summary;
    if (st.replay) s.replay = true;
  }
  if (st.extra.size || (st.tab === 'notes' && st.selected)) {
    const ids = new Set(st.extra.keys());
    if (st.tab === 'notes' && st.selected) ids.add(st.selected);
    s.notes = [...ids];
  }
  if (st.cwd || s.thread || s.notes) s.cwd = st.cwd;
  if (st.tree && st.cwd) s.tree = true;
  if (st.docs.size && st.cwd) s.documents = [...st.docs];
  if (Object.keys(s).length) s.maxChars = st.maxChars;
  return Object.keys(s).length ? s : undefined;
}
export function material() {
  if (st.selected && st.tab === 'inbox') return { handoffId: st.selected };
  if (st.selected && st.tab === 'jobs' && st.detail?.reply && st.detail.status === 'completed')
    return { jobId: st.selected };
  const choice = selection();
  return choice ? { selection: choice } : {};
}
export function resetChoice() {
  st.readIndex++;
  st.selected = '';
  st.item = null;
  st.detail = null;
  st.ids.clear();
  st.extra.clear();
  st.messages = [];
  st.more = 0;
  st.cwd = '';
  st.tree = false;
  st.summary = false;
  st.resume = '';
  st.send = false;
  st.work = false;
  st.prompt = '';
  st.taskKey = '';
  st.docs.clear();
  st.replay = false;
  st.pairReview = false;
  st.maxChars = 16000;
}
export function choose(target: Side) {
  st.target = target;
  st.resume = '';
  st.taskKey = '';
}
