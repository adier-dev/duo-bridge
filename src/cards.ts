import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { binary } from './rpc';

export async function configureCards() {
  const command = binary('codex');
  function run(...args: string[]) {
    const r = spawnSync(command, ['features', ...args], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 18000,
    });
    if (r.status !== 0) throw Error('当前版本的 Codex 无法切换内嵌卡片。');
    return r.stdout;
  }
  function current() {
    const result = run('list')
      .split(/\r?\n/)
      .find((line) => /^enable_mcp_apps\s/.test(line));
    if (!result || !/\b(true|false)\s*$/.test(result)) throw Error('当前版本没有可切换的内嵌卡片开关。');
    return /\btrue\s*$/.test(result);
  }
  const enabled = current();
  console.log('Codex 聊天内嵌卡片  ·  ' + (enabled ? '已开启' : '已关闭'));
  console.log('此实验开关影响当前用户的所有兼容 MCP 插件。关闭后仍可用一句话接手对话。');
  const io = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (
      await io.question('输入 1 ' + (enabled ? '关闭' : '开启') + '卡片，直接回车保持原样  ')
    ).trim();
    if (answer !== '1') return;
    run(enabled ? 'disable' : 'enable', 'enable_mcp_apps');
    if (current() === enabled) throw Error('Codex 未能保存新的开关状态。');
    console.log(
      '已' + (enabled ? '关闭' : '开启') + '。新开对话后生效。若没有变化，请保存工作后重启 Codex。',
    );
  } finally {
    io.close();
  }
}
