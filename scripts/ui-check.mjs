import { chromium } from 'playwright-core';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
process.env.DUO_UI_DEMO = 'yes';
const { setup, cleanup, seed, project } = await import('../tests/fixtures.mjs');
setup();
const { Store, Service, startWeb } = await import('../dist/test-lib.mjs');
const db = new Store();
seed(db);
const { server, url } = await startWeb(new Service(db, 'panel'));
const browser = await chromium.launch({ channel: process.env.EDGE_CHANNEL || 'msedge', headless: true });
const page = await browser.newPage({
  viewport: { width: 1400, height: 860 },
  locale: 'zh-CN',
});
await page.addInitScript(() => {
  let clipboard = '';
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      writeText: async (text) => {
        clipboard = text;
      },
      readText: async () => clipboard,
    },
  });
});
const out = '.reports';
fs.mkdirSync(out, { recursive: true });
const screenshot = async (name) => {
  await page.locator('#toast').evaluate((el) => (el.hidden = true));
  return page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled' });
};
const errors = [];
const act = (name, val) =>
  page
    .locator(
      'button[data-act="' + name + '"]' + (val != null ? '[data-val="' + val + '"]' : '') + ':visible',
    )
    .first();
const click = async (name, val) => {
  await act(name, val).click();
};
page.setDefaultTimeout(5000);
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text().slice(0, 200));
});
try {
  await page.goto(url);
  await page.locator('.q-row').first().waitFor();
  assert.match(await page.locator('.q-heading').innerText(), /反重力/);
  assert.equal(await page.locator('#shell').isVisible(), false);
  assert.equal(await page.locator('[data-quick=tab-inbox]').count(), 0);
  await page.locator('.q-frame').screenshot({ path: out + '/quick-standalone.png' });
  await page.locator('[data-quick=reverse]').click();
  await page.locator('.q-row').first().waitFor();
  assert.match(await page.locator('.q-heading b').innerText(), /Codex/);
  await page.locator('[data-quick=tab-inbox]').waitFor();
  assert.match(await page.locator('[data-quick=tab-inbox]').innerText(), /1/);
  await page.locator('[data-quick=preview]').first().click();
  await page.locator('.q-excerpt').waitFor();
  assert.match(await page.locator('.q-excerpt').innerText(), /已整理好/);
  await page.locator('[data-quick=back]').click();
  await page.locator('[data-quick=ask]').click();
  await page.locator('#q-prompt').fill('暂存这一句');
  assert(await page.locator('#q-submit').isDisabled());
  await page.locator('[data-quick=pick]').click();
  await page.locator('[data-quick=take]').first().click();
  assert.equal(await page.locator('#q-prompt').inputValue(), '暂存这一句');
  assert(await page.locator('#q-submit').isEnabled());
  await page.locator('[data-quick=back]').click();
  assert.equal(db.jobs().total, 0);
  await page.locator('[data-quick="full"]').click();
  await page.locator('.item').first().waitFor();
  await screenshot('welcome');
  await click('item', '0');
  await page.locator('#count').waitFor();
  await screenshot('conversation');
  await page.locator('[data-msg]').first().uncheck();
  assert.match(await page.locator('#count').textContent(), /3 \/ 4/);
  await click('preview');
  await page.locator('dialog .prose').waitFor();
  assert(!/PRIVATE|我想把数据看板/.test(await page.locator('dialog .prose').textContent()));
  await screenshot('preview');
  await click('close');
  await click('handoff');
  await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('收件箱'));
  assert.equal(db.inbox('antigravity').total, 2);
  await click('send-mode', '1');
  await page.locator('#prompt').fill('检查导出逻辑，列出需要补充的测试。');
  await page.locator('#pair').check();
  await page.setViewportSize({ width: 1400, height: 1220 });
  await page.locator('#side').evaluate((e) => (e.scrollTop = 0));
  await screenshot('work');
  await page.setViewportSize({ width: 1400, height: 860 });
  const peer = new Store();
  try {
    const transfer = peer.handoff('codex', {
      title: '来自另一端',
      cwd: project,
      text: '新的资料',
      chars: 4,
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(
      () => document.querySelector('button[data-val="inbox"] .counter')?.textContent === '3',
    );
    assert.equal(await page.locator('#prompt').inputValue(), '检查导出逻辑，列出需要补充的测试。');
    assert(await page.locator('#pair').isChecked());
    assert.equal(await page.locator('[data-msg]:checked').count(), 3);
    peer.receive(transfer.id, true);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(
      () => document.querySelector('button[data-val="inbox"] .counter')?.textContent === '2',
    );
  } finally {
    peer.close();
  }
  await click('dispatch');
  await page.locator('dialog #dialog-title').waitFor();
  assert.match(await page.locator('dialog').innerText(), /确认发送两轮/);
  await click('close');
  assert.equal(db.jobs().total, 0);
  await click('nav', 'projects');
  await page.locator('.item').first().waitFor();
  await click('item', '0');
  await page.locator('.files').waitFor();
  assert(!/user-secret|device.pem|\.env|node_modules/.test(await page.locator('.files').textContent()));
  await page.locator('[data-doc="README.md"]').check();
  await click('project-notes');
  await act('drop-note').waitFor();
  await click('project-notes');
  assert.equal(await page.locator('#side [data-act="drop-note"]').count(), 1);
  await screenshot('projects');
  await click('preview');
  assert.match(await page.locator('dialog .prose').textContent(), /contents-should-not-be-imported/);
  assert.match(await page.locator('dialog .prose').textContent(), /窄屏优先/);
  assert.doesNotMatch(await page.locator('dialog .prose').textContent(), /日常协作偏好/);
  await click('close');
  await click('nav', 'inbox');
  await page.locator('.item').first().waitFor();
  await click('item', '0');
  await click('copy-intake');
  const reference = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(reference, /bridge_inbox/);
  assert.doesNotMatch(reference, /移动端筛选|看板|任务说明/);
  await click('nav', 'notes');
  await page.locator('.item').first().waitFor();
  await click('item', '0');
  await page.locator('[data-act="archive-note"]').waitFor();
  await screenshot('memory');
  await click('note');
  await page.locator('#note-title').fill('导出与打印');
  await page.locator('#note-body').fill('报告采用 A4 纵向版本。');
  await click('save-note');
  await page.locator('#items').getByText('导出与打印').first().waitFor();
  await click('edit-note');
  await page.locator('#note-body').fill('导出 PDF 采用 A4 横向版本。');
  await click('save-note');
  await page.locator('#reader .prose').filter({ hasText: 'A4 横向' }).first().waitFor();
  const j = db.newJob({
    target: 'codex',
    cwd: project,
    mode: 'work',
    prompt: '检查移动端筛选和导出逻辑',
    pairReview: true,
  }).job;
  db.patch(j.id, {
    status: 'completed',
    reply: '移动端筛选条件已同步。导出前需要核对手机端和桌面端的日期格式。',
  });
  const review = db.beginReview(j.id);
  db.patch(review.id, { status: 'completed', reply: '核对完成。建议补充跨时区的日期边界样例。' });
  await click('nav', 'jobs');
  await page.locator('.item').first().waitFor();
  await click('item', '0');
  await page.locator('.pair-link').waitFor();
  await screenshot('jobs');
  await click('paired');
  await page.locator('#job-body').getByText('核对完成。', { exact: false }).waitFor();
  await page.setViewportSize({ width: 390, height: 770 });
  await click('nav', 'threads');
  await page.locator('.item').first().waitFor();
  await screenshot('phone-list');
  await click('item', '1');
  await page.locator('#count').waitFor();
  await screenshot('phone-chat');
  await click('show-side');
  await page.locator('#side').waitFor();
  await screenshot('phone-side');
  await click('close-side');
  await click('back');
  await page.setViewportSize({ width: 1120, height: 720 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await click('item', '1');
  await page.locator('#count').waitFor();
  await screenshot('dark');
  assert.deepEqual(errors, []);
  console.log('Desktop / narrow panel / dark mode checks passed.');
} catch (e) {
  await screenshot('ui-error');
  console.log('page errors', errors);
  throw e;
} finally {
  await browser.close();
  server.close();
  await once(server, 'close');
  db.close();
  cleanup();
}
