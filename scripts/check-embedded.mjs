import { setup, seed, cleanup, duoHome, agHome, codexHome, project } from '../tests/fixtures.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
setup();
const { Store } = await import('../dist/test-lib.mjs');
const db = new Store();
seed(db);
const isCodex = process.argv.includes('--codex');
const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const side = isCodex ? 'codex' : 'antigravity';
const pkg =
  process.env.DUO_TEST_INSTALLED === '1'
    ? isCodex
      ? path.join(os.homedir(), '.codex/plugins/cache/duo-local/duo-bridge', version)
      : path.join(os.homedir(), '.gemini/config/plugins/duo-bridge')
    : path.resolve('release', side, 'plugins/duo-bridge');
const client = new Client(
  { name: 'ui-host', version: '1.0.0' },
  {
    capabilities: {
      extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } },
    },
  },
);
const cmd = JSON.parse(fs.readFileSync(path.join(pkg, isCodex ? 'mcp.json' : 'mcp_config.json'), 'utf8'))
  .mcpServers.duo;
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: cmd.args.map((x) => x.replace('$' + '{PLUGIN_ROOT}', pkg)),
    cwd: pkg,
    env: { ...process.env, CODEX_HOME: codexHome, DUO_HOME: duoHome, DUO_GEMINI_HOME: agHome },
  }),
);
const browser = await chromium.launch({ channel: 'msedge', headless: true });
let page;
try {
  const resources = (await client.listResources()).resources;
  const sample = db.newJob({
    target: 'codex',
    mode: 'review',
    cwd: project,
    prompt: '请检查移动端筛选器的交互。',
  }).job;
  db.patch(sample.id, { status: 'completed', reply: '筛选条件已经同步，建议再核对跨时区的日期边界。' });
  const { outputFiles } = await build({
    stdin: {
      contents:
        "import {AppBridge,PostMessageTransport} from '@modelcontextprotocol/ext-apps/app-bridge';Object.assign(window,{AppBridge,PostMessageTransport});",
      resolveDir: process.cwd(),
    },
    bundle: true,
    minify: true,
    platform: 'browser',
    write: false,
  });
  for (const view of isCodex
    ? ['inline', 'message', 'narrow']
    : ['inline', 'narrow', 'task', 'message', 'side', 'global']) {
    const conversation = view !== 'global';
    const full = view === 'side' || view === 'global';
    const uri = resources.find((x) =>
      x.uri.endsWith('/' + (full ? 'panel' : view === 'task' ? 'task' : 'quick') + '.html'),
    ).uri;
    const html = (await client.readResource({ uri })).contents[0].text;
    const errors = [];
    page = await browser.newPage({
      viewport: { width: view === 'narrow' ? 350 : full ? (conversation ? 420 : 1240) : 566, height: 810 },
      locale: 'zh-CN',
    });
    page.setDefaultTimeout(6500);
    page.on('pageerror', (e) => {
      console.log('page error:', e.message);
      errors.push(e.message);
    });
    page.on('crash', () => console.log('test webview crashed'));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 250));
    });
    const calls = [];
    await page.exposeFunction('callBridge', (args) => {
      calls.push(args);
      // Never launch a model or a desktop app in browser tests.
      if (args.name === 'bridge_dispatch') return { content: [], structuredContent: db.job(sample.id) };
      if (args.name === 'bridge_desktop') throw Error('Unexpected desktop launch');
      return client.callTool(args);
    });
    const host = 'http://127.0.0.1:27816/';
    await page.route(host, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<style>*{border:0;margin:0}iframe{width:100vw;height:100vh;display:block}</style><iframe sandbox="allow-scripts"></iframe>',
      }),
    );
    await page.goto(host);
    await page.addScriptTag({ content: outputFiles[0].text });
    await page.evaluate(
      async ({ html, conversation, view, full, project, sample, isCodex }) => {
        const f = document.querySelector('iframe');
        const bridge = new window.AppBridge(
          null,
          { name: 'mcp-test-host', version: '1.0.0' },
          {
            serverTools: {},
            ...(conversation && view !== 'message' ? { updateModelContext: { text: {} } } : {}),
            ...(conversation ? { message: { text: {} } } : {}),
          },
          {
            hostContext: {
              theme: view === 'narrow' ? 'dark' : 'light',
              displayMode: 'inline',
              platform: 'web',
            },
          },
        );
        window.initialized = false;
        window.received = [];
        window.sent = [];
        window.sizes = [];
        bridge.onsizechange = async ({ height }) => {
          window.sizes.push(height);
        };
        bridge.onmessage = async (p) => {
          window.sent.push(p);
          return {};
        };
        bridge.oninitialized = async () => {
          window.initialized = true;
          if (view === 'inline') await new Promise((resolve) => setTimeout(resolve, 250));
          const args = full
            ? {}
            : view === 'narrow'
              ? { q: isCodex ? '筛选器' : '同步看板' }
              : { cwd: project };
          await bridge.sendToolInput({ arguments: args });
          if (view === 'message') return; // Hosts that only provide the input still load the right folder.
          await bridge.sendToolResult(
            view === 'task'
              ? { content: [], structuredContent: sample }
              : await window.callBridge({ name: full ? 'bridge_open' : 'bridge_quick', arguments: args }),
          );
        };
        bridge.oncalltool = (params) => window.callBridge(params);
        bridge.onupdatemodelcontext = async (params) => {
          window.received.push(params.content);
          return {};
        };
        await bridge.connect(new window.PostMessageTransport(f.contentWindow, f.contentWindow));
        f.srcdoc = html;
      },
      { html, conversation, view, full, project, sample: db.job(sample.id), isCodex },
    );
    const frame = page.frameLocator('iframe');
    await page.waitForFunction(() => window.initialized);
    const action = (a) => frame.locator('[data-quick="' + a + '"]').first();
    const capture = async (name) => {
      fs.mkdirSync('.reports', { recursive: true });
      await page.mouse.move(0, 750);
      await page.waitForFunction(() => window.sizes.some((height) => height > 120 && height < 800));
      await frame
        .locator('.q-frame')
        .screenshot({ path: '.reports/' + name + '.png', animations: 'disabled' });
      assert(await frame.locator('body').evaluate((el) => el.scrollWidth <= el.clientWidth));
    };
    if (view === 'task') {
      await frame.locator('#q-answer').waitFor();
      await capture('task-inline');
      await action('attach-answer').click();
      await page.waitForFunction(() => window.received.length === 1);
      assert.match(await page.evaluate(() => window.received[0][0].text), /日期边界/);
      assert.deepEqual(errors, []);
      await page.close();
      console.log('Inline task reply and attach passed.');
      continue;
    }
    await frame.locator('.q-row').first().waitFor();
    if (!full) {
      if (view === 'narrow')
        assert.equal(await frame.locator('#q-query').inputValue(), isCodex ? '筛选器' : '同步看板');
      else {
        await frame.locator('.q-scope.on').first().waitFor();
        const searches = calls.filter((call) => call.name === 'bridge_search');
        assert.equal(searches.length, 1);
        assert.equal(searches[0].arguments.cwd, project);
      }
      assert.equal(
        calls.some((x) => ['bridge_read', 'bridge_dispatch', 'bridge_messages'].includes(x.name)),
        false,
      );
      if (view === 'message') {
        await action('take').click();
        await page.waitForFunction(() => window.sent.length === 1);
        const msg = await page.evaluate(() => window.sent[0].content[0].text);
        assert.match(msg, /bridge_inbox/);
        assert.doesNotMatch(msg, /星图|看板|PRIVATE/);
        assert.equal((await page.evaluate(() => window.received)).length, 0);
        db.receive(db.inbox(side).handoffs[0].id, true);
      } else {
        await capture((isCodex ? 'codex-' : '') + (view === 'narrow' ? 'quick-dark' : 'quick-inline'));
        await action('take').click();
        await action('clear').waitFor();
        const received = await page.evaluate(() => window.received[0][0].text);
        assert(
          received.includes(isCodex ? '再补一份验收清单' : '已整理好') && !received.includes('PRIVATE'),
        );
        assert.equal(calls.filter((x) => x.name === 'bridge_read').length, 1);
        await action('clear').click();
        await page.waitForFunction(() => window.received.length === 2);
        assert.deepEqual(await page.evaluate(() => window.received[1]), []);
        await action('tab-projects').click();
        await action('take').click();
        await action('clear').waitFor();
        const folder = await page.evaluate(() => window.received[2][0].text);
        assert.match(folder, /README\.md/);
        assert.doesNotMatch(folder, /contents-should-not-be-imported/);
        await action('tab-notes').click();
        await frame
          .locator('.q-row')
          .filter({ hasText: '界面与导出约定' })
          .locator('[data-quick=take]')
          .click();
        await page.waitForFunction(() => window.received.length === 4);
        assert.match(await page.evaluate(() => window.received[3][0].text), /窄屏优先/);
        await action('clear').click();
        await action('tab-threads').click();
        await action('preview').click();
        await frame.locator('.q-excerpt').waitFor();
        await action('ask').click();
        await frame.locator('#q-prompt').fill('帮我确认哪些情况还需要补充测试。');
        await action('submit').click();
        await frame.locator('#q-answer').waitFor();
        const submits = calls.filter((c) => c.name === 'bridge_dispatch');
        assert.equal(submits.length, 1);
        assert.equal(submits[0].arguments.target, isCodex ? 'antigravity' : 'codex');
        assert.equal(submits[0].arguments.mode, 'review');
        assert.ok(submits[0].arguments.selection.thread);
        assert.ok(submits[0].arguments.revision);
        await action('done').click();
        if (view === 'inline') {
          await action('preview').click();
          await action('ask').click();
          await frame.locator('.q-ask .q-success').waitFor();
          await action('pick').click();
          await frame
            .locator('.q-row')
            .filter({ hasText: '阅读助手' })
            .locator('[data-quick=take]')
            .click();
          await frame.locator('#q-prompt').waitFor();
          assert.equal(await frame.locator('.q-ask .q-success').count(), 0);
          await action('back').click();
        }
        await action('ask').click();
        await frame.locator('#q-prompt').fill('请检查移动端筛选器的交互。');
        await action('submit').click();
        await frame.locator('#q-answer').waitFor();
        assert.equal(calls.filter((c) => c.name === 'bridge_dispatch')[1].arguments.selection, undefined);
      }
      assert.deepEqual(errors, []);
      console.log('MCP Apps quick view passed:', side, view);
      await page.close();
      continue;
    }
    await frame.locator('[data-quick=full]').click();
    await frame.locator('.item').first().click();
    await frame.locator('#count').waitFor();
    if (conversation) {
      await frame.locator('[data-act=show-side]').first().click();
      await frame.locator('[data-act=attach]').click();
      await page.waitForFunction(() => window.received.length === 1);
      const text = await page.evaluate(() => window.received[0][0].text);
      assert(text.includes('已整理好') && !text.includes('PRIVATE'));
      await frame.locator('[data-act=show-side]').first().click();
      await frame.locator('[data-act=detach]').click();
      await page.waitForFunction(() => window.received.length === 2);
      assert.deepEqual(await page.evaluate(() => window.received[1]), []);
    } else {
      assert.equal(await frame.locator('[data-act=attach]').count(), 0);
      await frame.locator('[data-act=handoff]').click();
      await frame.locator('#toast').waitFor();
      assert.equal(db.inbox('antigravity').total, 2);
    }
    assert.deepEqual(errors, []);
    console.log(
      'MCP Apps SDK iframe passed:',
      conversation ? 'context attach & clear' : 'global view & no-model transfer',
    );
    await page.close();
  }
} catch (e) {
  if (page && !page.isClosed()) {
    console.log(
      await page
        .frames()
        .at(-1)
        .locator('body')
        .innerText()
        .then((x) => x.slice(0, 260))
        .catch(() => ''),
    );
    fs.mkdirSync('.reports', { recursive: true });
    await page.screenshot({ path: '.reports/embedded-failure.png', timeout: 2000 }).catch(() => {});
  }
  throw e;
} finally {
  await browser.close();
  await client.close();
  db.close();
  cleanup();
}
