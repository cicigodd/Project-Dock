import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg'
};

/**
 * Built-in Baota-style static frontend server with SPA fallback and /api reverse proxy.
 */
export async function startStaticSiteServer({
  staticRoot,
  port = 0,
  host = '127.0.0.1',
  spaFallback = true,
  proxyRules = [],
  resolveServiceTarget,
  onLog
}) {
  const absRoot = path.resolve(staticRoot);
  if (!fsSync.existsSync(absRoot) || !fsSync.statSync(absRoot).isDirectory()) {
    throw new Error(`静态站点目录不存在: ${absRoot}（如为打包产物请先执行 Build 构建）`);
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = req.url || '/';
    const pathname = decodeURIComponent(reqUrl.split('?')[0]);

    // 1. Check reverse proxy rules (longest prefix match)
    const sortedRules = [...(proxyRules || [])].sort((a, b) => b.prefix.length - a.prefix.length);
    const matchedRule = sortedRules.find((r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`) || (r.prefix.endsWith('/') && pathname.startsWith(r.prefix)));

    if (matchedRule) {
      let targetBase = matchedRule.target;
      if (targetBase.startsWith('service:')) {
        const targetServiceId = targetBase.slice('service:'.length);
        const resolved = resolveServiceTarget?.(targetServiceId);
        if (!resolved) {
          res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: `反向代理目标服务「${targetServiceId}」未启动或尚未监听端口` }));
          onLog?.(`[Proxy 502] ${req.method} ${reqUrl} -> service:${targetServiceId} unavailable\n`, 'stderr');
          return;
        }
        targetBase = resolved;
      }

      try {
        const targetUrl = new URL(targetBase);
        const forwardPath = matchedRule.stripPrefix
          ? (reqUrl.slice(matchedRule.prefix.length) || '/')
          : reqUrl;
        const transport = targetUrl.protocol === 'https:' ? https : http;

        const proxyReq = transport.request(
          {
            hostname: targetUrl.hostname,
            port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
            path: forwardPath.startsWith('/') ? forwardPath : `/${forwardPath}`,
            method: req.method,
            headers: {
              ...req.headers,
              host: targetUrl.host,
              'x-forwarded-for': req.socket.remoteAddress || '127.0.0.1',
              'x-forwarded-proto': 'http'
            }
          },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
            proxyRes.pipe(res);
          }
        );

        proxyReq.on('error', (err) => {
          onLog?.(`[Proxy Error] ${req.method} ${reqUrl} -> ${targetBase}: ${err.message}\n`, 'stderr');
          if (!res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: `代理请求失败: ${err.message}` }));
          }
        });

        req.pipe(proxyReq);
        return;
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: `无效的代理目标: ${targetBase}` }));
        return;
      }
    }

    // 2. Serve static files safely (prevent path traversal)
    const relPath = pathname.replace(/^\/+/, '');
    let candidate = path.resolve(absRoot, relPath || 'index.html');
    if (!candidate.startsWith(absRoot)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    try {
      let st = await fs.stat(candidate).catch(() => null);
      if (st && st.isDirectory()) {
        candidate = path.join(candidate, 'index.html');
        st = await fs.stat(candidate).catch(() => null);
      }

      if (!st || !st.isFile()) {
        // SPA History fallback for routes without a file extension
        if (spaFallback && !path.extname(pathname)) {
          const indexHtml = path.join(absRoot, 'index.html');
          if (fsSync.existsSync(indexHtml)) {
            candidate = indexHtml;
            st = await fs.stat(candidate);
          }
        }
      }

      if (!st || !st.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`404 Not Found: ${pathname}`);
        return;
      }

      const ext = path.extname(candidate).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300'
      });
      fsSync.createReadStream(candidate).pipe(res);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Server Error: ${err.message}`);
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port || 0, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  const url = `http://${displayHost}:${actualPort}`;
  onLog?.(`[Project Dock Static] 已启动静态站点托管: ${url} -> ${absRoot}\n`, 'stdout');

  return {
    server,
    port: actualPort,
    host,
    url,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      })
  };
}
