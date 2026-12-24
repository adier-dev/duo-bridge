import { createServer, type IncomingMessage } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { here, errorText } from './common';
import { Service, type Action } from './service';

async function body(req: IncomingMessage) {
  let data = '';
  req.setEncoding('utf8');
  for await (const part of req) {
    data += part;
    if (data.length > 320000) throw Error('请求过大。');
  }
  return JSON.parse(data);
}
export async function startWeb(service: Service, htmlFile = path.join(here, 'panel.html')) {
  const html = readFileSync(htmlFile, 'utf8');
  const key = randomBytes(32).toString('base64url');
  let origin = '',
    seen = Date.now();
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; img-src data:; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    );
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    if (!origin || 'http://' + req.headers.host !== origin) {
      send(403, { error: '访问来源无效。' });
      return;
    }
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    if (req.method !== 'POST' || req.url !== '/api') {
      send(404, { error: '无此端点。' });
      return;
    }
    if (
      req.headers.origin !== origin ||
      req.headers.authorization !== 'Bearer ' + key ||
      req.headers['content-type'] !== 'application/json'
    ) {
      send(403, { error: '面板授权已过期，请重新打开。' });
      return;
    }
    seen = Date.now();
    try {
      const { action, args = {} } = await body(req);
      if (action === 'ping') {
        send(200, { ok: true });
        return;
      }
      if (typeof action !== 'string') throw Error('缺少操作。');
      const result = await service.run(action as Action, args, 'web');
      send(200, { result });
    } catch (e) {
      send(400, { error: errorText(e) });
    }
  });
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => ok());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw Error('建立本机面板失败。');
  origin = 'http://127.0.0.1:' + addr.port;
  const timer = setInterval(() => {
    if (Date.now() - seen > 10 * 60 * 1000) server.close();
  }, 30000);
  timer.unref();
  server.once('close', () => clearInterval(timer));
  return { url: origin + '/#' + key, server };
}
