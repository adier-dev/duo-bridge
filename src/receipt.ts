import type { Side } from './common';

export function intakePrompt(target: Side, id: string) {
  const plugin = target === 'codex' ? '[@双端协作](plugin://duo-bridge@duo-local) ' : '';
  return (
    plugin +
    '请用双端协作插件的 bridge_inbox 读取交接 ' +
    id +
    '（mark=true），沿用其中的项目和背景，先简述接手内容，等我补充下一步。'
  );
}
