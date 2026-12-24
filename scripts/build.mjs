import * as esbuild from 'esbuild';
import { mkdir, readFile, writeFile, copyFile, cp, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
for (const host of ['codex', 'antigravity']) {
  const manifest = JSON.parse(
    await readFile('packaging/' + host + '/plugins/duo-bridge/plugin.json', 'utf8'),
  );
  if (manifest.version !== version) throw Error('Plugin version mismatch: ' + host);
}
await mkdir('dist', { recursive: true });
const opts = {
  platform: 'node',
  format: 'esm',
  bundle: true,
  target: 'node22',
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  legalComments: 'eof',
};
const server = await esbuild.build({
  ...opts,
  entryPoints: ['src/main.ts'],
  outfile: 'dist/bridge.mjs',
  minify: true,
  keepNames: true,
  metafile: true,
});
await esbuild.build({
  ...opts,
  stdin: {
    contents: [
      'common',
      'catalog',
      'context',
      'store',
      'system',
      'worker',
      'rpc',
      'server',
      'service',
      'web',
    ]
      .map((s) => "export * from './src/" + s + "';")
      .join('\n'),
    resolveDir: root,
  },
  outfile: 'dist/test-lib.mjs',
});
if (!process.argv.includes('--server-only')) {
  const bundle = await esbuild.build({
    entryPoints: ['src/ui/app.ts'],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    minify: true,
    write: false,
    metafile: true,
  });
  const css =
    (await readFile('src/ui/style.css', 'utf8')) + '\n' + (await readFile('src/ui/quick.css', 'utf8'));
  const html = (await readFile('src/ui/index.html', 'utf8'))
    .replace('/*STYLE*/', () => css)
    .replace('/*SCRIPT*/', () => bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));
  await writeFile('dist/panel.html', html);
  const packages = new Set();
  for (const meta of [server.metafile, bundle.metafile]) {
    for (const item of Object.keys(meta.inputs)) {
      const dir = item.match(/^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];
      if (dir) packages.add(dir);
    }
  }
  const notices = [];
  for (const dir of [...packages].sort()) {
    const { name, version, license } = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
    const files = (await readdir(dir)).filter((f) => /^(LICENSE|NOTICE)(\.(md|txt))?$/i.test(f));
    if (!files.length) throw Error('Missing license for ' + name);
    notices.push(
      [
        name + ' ' + version + ' (' + license + ')',
        ...(await Promise.all(files.map((f) => readFile(path.join(dir, f), 'utf8')))),
      ].join('\n\n'),
    );
  }
  await writeFile(
    'dist/THIRD_PARTY_NOTICES.txt',
    notices.join('\n\n---------------------------------------------------\n\n'),
  );
  for (const host of ['codex', 'antigravity']) {
    const dir = 'release/' + host + '/plugins/duo-bridge';
    await mkdir(dir + '/dist', { recursive: true });
    await cp('packaging/' + host, 'release/' + host, { recursive: true });
    await cp('packaging/shared', dir, { recursive: true });
    await copyFile('dist/bridge.mjs', dir + '/dist/bridge.mjs');
    await copyFile('dist/panel.html', dir + '/dist/panel.html');
    await copyFile('dist/THIRD_PARTY_NOTICES.txt', dir + '/THIRD_PARTY_NOTICES.txt');
    await copyFile('LICENSE', dir + '/LICENSE');
  }
  console.log(
    'Built dist and local plugin packages · ' + Math.round(Buffer.byteLength(html) / 1024) + ' KiB panel',
  );
}
