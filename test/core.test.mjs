import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { DockDaemon } from '../core/daemon.mjs';
import { maskEnv } from '../core/store.mjs';
import { buildServiceEnv } from '../core/env-builder.mjs';
import { detectProjectDirectory } from '../core/project-detector.mjs';

async function makeTempDir(prefix) {
  return await fs.mkdtemp(path.join(os.tmpdir(), `project-dock-${prefix}-`));
}

async function postMcp(url, body, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers
    },
    body: JSON.stringify(body)
  });
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const text = await res.text();
  let json = null;
  if (ct.includes('text/event-stream')) {
    const dataLines = text
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .filter(Boolean);
    if (dataLines.length > 0) json = JSON.parse(dataLines[dataLines.length - 1]);
  } else if (text.trim()) {
    json = JSON.parse(text);
  }
  return { status: res.status, json, text };
}

test('maskEnv redacts sensitive keys only', () => {
  const masked = maskEnv({
    PORT: '8000',
    OPENAI_API_KEY: 'sk-1234',
    DB_PASSWORD: 'secret',
    NODE_ENV: 'development'
  });
  assert.equal(masked.PORT, '8000');
  assert.equal(masked.NODE_ENV, 'development');
  assert.equal(masked.OPENAI_API_KEY, '***REDACTED***');
  assert.equal(masked.DB_PASSWORD, '***REDACTED***');
});

test('detectProjectDirectory identifies separated frontend + backend topology & missing runtimes', async () => {
  const root = await makeTempDir('detect');
  try {
    await fs.mkdir(path.join(root, 'backend'), { recursive: true });
    await fs.mkdir(path.join(root, 'frontend'), { recursive: true });
    await fs.writeFile(path.join(root, 'backend', '.python-version'), '3.11\n');
    await fs.writeFile(path.join(root, 'backend', 'requirements.txt'), 'fastapi\nuvicorn\n');
    await fs.writeFile(path.join(root, 'backend', 'main.py'), 'app = None\n');

    await fs.writeFile(path.join(root, 'frontend', '.nvmrc'), '20\n');
    await fs.writeFile(
      path.join(root, 'frontend', 'package.json'),
      JSON.stringify({
        name: 'demo-web',
        scripts: { dev: 'vite --port 5175', build: 'vite build' },
        devDependencies: { vite: '^6.0.0', react: '^18.0.0' }
      })
    );

    const res = await detectProjectDirectory(root, null);
    assert.equal(res.topology, 'fullstack-separated');
    assert.equal(res.draft.services.length, 2);

    const backend = res.draft.services.find((s) => s.role === 'backend');
    const frontend = res.draft.services.find((s) => s.role === 'frontend');
    assert.ok(backend && frontend);
    assert.equal(backend.runtimes[0].type, 'python');
    assert.equal(backend.runtimes[0].version, '3.11.11');
    assert.equal(frontend.runtimes[0].type, 'node');
    assert.equal(frontend.runtimes[0].version, '20.18.3');
    assert.equal(frontend.expectedPort, 5175);
    assert.equal(frontend.dependsOn[0].serviceId, backend.id);
    assert.equal(frontend.proxyRules[0].prefix, '/api');
    assert.equal(frontend.proxyRules[0].target, `service:${backend.id}`);
    assert.equal(res.missingRuntimes.length, 2);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('buildServiceEnv enforces strict PATH isolation and sibling port interpolation', async () => {
  const dataDir = await makeTempDir('env');
  const daemon = new DockDaemon({ dataDir });
  await daemon.init();
  try {
    // Create a mock managed node runtime inside isolated runtimesDir
    const rtDir = daemon.runtimeManager.getInstallDir('node', '20.18.3');
    await fs.mkdir(rtDir, { recursive: true });
    await fs.writeFile(path.join(rtDir, 'node.exe'), 'mock');

    const proj = { id: 'p1', name: 'P1', rootDir: dataDir };
    const svc = {
      id: 'frontend',
      name: 'Frontend',
      cwd: '.',
      runtimes: [{ type: 'node', version: '20.18.3' }],
      isolation: 'strict',
      useProjectVenv: false,
      env: { VITE_API: 'http://127.0.0.1:${services.backend.port}/api' }
    };

    const built = await buildServiceEnv({
      store: daemon.store,
      runtimeManager: daemon.runtimeManager,
      project: proj,
      service: svc,
      siblingPorts: { backend: { port: 9123, url: 'http://127.0.0.1:9123' } }
    });

    assert.equal(built.env.VITE_API, 'http://127.0.0.1:9123/api');
    assert.equal(built.env.NODE_HOME, rtDir);
    assert.ok(built.env.PATH.startsWith(path.join(dataDir, 'node_modules', '.bin')));
    assert.ok(built.env.PATH.includes(rtDir));
    // Verify host nodejs directory is NOT leaked into strict PATH
    const pathEntries = built.env.PATH.split(path.delimiter);
    assert.ok(pathEntries.length <= 6, `Strict PATH should stay minimal, got: ${built.env.PATH}`);
  } finally {
    await daemon.stop({ stopManagedProjects: true });
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('Fullstack E2E: separated backend + static frontend reverse proxy + OS port scan + MCP HTTP & Stdio', async () => {
  const dataDir = await makeTempDir('e2e-data');
  const projDir = await makeTempDir('e2e-proj');
  const daemon = new DockDaemon({ dataDir });

  try {
    // Prepare separated fullstack sample project
    const backendDir = path.join(projDir, 'backend');
    const frontendDir = path.join(projDir, 'frontend', 'dist');
    await fs.mkdir(backendDir, { recursive: true });
    await fs.mkdir(frontendDir, { recursive: true });

    await fs.writeFile(
      path.join(backendDir, 'server.mjs'),
      `import http from 'node:http';
const s = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, path: req.url, from: 'backend' }));
});
s.listen(0, '127.0.0.1', () => console.log('BACKEND_READY:' + s.address().port));
`
    );
    await fs.writeFile(path.join(frontendDir, 'index.html'), '<html><body><h1>ProjectDock SPA</h1></body></html>');

    const info = await daemon.start({ port: 0, host: '127.0.0.1' });

    // 1. Verify MCP Streamable HTTP tools/list (15 tools)
    const toolsRes = await postMcp(info.mcpUrl, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {}
    });
    assert.equal(toolsRes.status, 200);
    const toolNames = toolsRes.json.result.tools.map((t) => t.name);
    assert.equal(toolNames.length, 15, `Expected 15 MCP tools, got ${toolNames.length}: ${toolNames.join(', ')}`);
    assert.ok(toolNames.includes('install_runtime'));
    assert.ok(toolNames.includes('start_project'));
    assert.ok(toolNames.includes('inspect_ports'));

    // 2. Register separated project via MCP upsert_project tool!
    const upsertRes = await postMcp(info.mcpUrl, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'upsert_project',
        arguments: {
          project: {
            id: 'demo-shop',
            name: 'Demo Fullstack Shop',
            rootDir: projDir,
            group: '全栈项目',
            services: [
              {
                id: 'backend',
                name: '后端 API',
                role: 'backend',
                cwd: 'backend',
                mode: 'process',
                command: `"${process.execPath}" server.mjs`,
                runtimes: [],
                isolation: 'hybrid'
              },
              {
                id: 'frontend',
                name: '前端静态站',
                role: 'frontend',
                cwd: 'frontend',
                mode: 'static',
                staticDir: 'dist',
                spaFallback: true,
                proxyRules: [{ prefix: '/api', target: 'service:backend', stripPrefix: false }],
                dependsOn: [{ serviceId: 'backend', waitFor: 'port' }]
              }
            ]
          }
        }
      }
    });
    assert.equal(upsertRes.status, 200);
    assert.ok(!upsertRes.json.result.isError);

    // 3. Start entire project in dependency order via MCP start_project (waitForPort: true)
    const startRes = await postMcp(info.mcpUrl, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'start_project',
        arguments: { projectId: 'demo-shop', waitForPort: true, timeoutSec: 15 }
      }
    });
    assert.equal(startRes.status, 200);
    assert.ok(!startRes.json.result.isError);
    const startedPayload = JSON.parse(startRes.json.result.content[0].text);
    const backendSvc = startedPayload.project.services.find((s) => s.id === 'backend');
    const frontendSvc = startedPayload.project.services.find((s) => s.id === 'frontend');

    assert.equal(backendSvc.runtimeState.status, 'running');
    assert.ok(backendSvc.runtimeState.ports.length > 0, 'Backend real OS port should be detected');
    assert.equal(frontendSvc.runtimeState.status, 'running');
    assert.ok(frontendSvc.runtimeState.ports.length > 0, 'Frontend static server port should be detected');

    const frontendUrl = frontendSvc.runtimeState.ports[0].url;
    const backendPort = backendSvc.runtimeState.ports[0].port;

    // 4. Verify static SPA + SPA route fallback + /api reverse proxy to live backend!
    const htmlRes = await fetch(`${frontendUrl}/orders/123`);
    assert.equal(htmlRes.status, 200);
    assert.ok((await htmlRes.text()).includes('ProjectDock SPA'));

    const proxyRes = await fetch(`${frontendUrl}/api/ping`);
    assert.equal(proxyRes.status, 200);
    const proxyJson = await proxyRes.json();
    assert.deepEqual(proxyJson, { ok: true, path: '/api/ping', from: 'backend' });

    // 5. Verify inspect_ports identifies backend port as managed
    const portInspect = await daemon.portScanner.inspectPorts({
      port: backendPort,
      managedEntries: daemon.processManager.getManagedPortEntries(),
      force: true
    });
    assert.equal(portInspect.occupied, true);
    assert.equal(portInspect.items[0].managed, true);
    assert.equal(portInspect.items[0].serviceId, 'backend');

    // 6. Verify MCP Bearer Token enforcement
    await daemon.store.updateSettings({ mcpAuthEnabled: true });
    const unauth = await postMcp(info.mcpUrl, { jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} });
    assert.equal(unauth.status, 401);
    const authed = await postMcp(
      info.mcpUrl,
      { jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} },
      { Authorization: `Bearer ${daemon.store.getSettings().mcpToken}` }
    );
    assert.equal(authed.status, 200);

    // 7. Verify Stdio MCP bridge (bin/mcp-stdio.mjs) end-to-end
    const stdioOut = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.resolve('bin/mcp-stdio.mjs')], {
        env: {
          ...process.env,
          PROJECT_DOCK_PORT: String(info.port),
          PROJECT_DOCK_TOKEN: daemon.store.getSettings().mcpToken
        },
        windowsHide: true
      });
      let out = '';
      child.stdout.on('data', (d) => {
        out += d.toString('utf8');
        if (out.includes('\n')) child.kill();
      });
      child.on('error', reject);
      child.on('close', () => resolve(out));
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/list', params: {} })}\n`);
      child.stdin.end();
    });
    const stdioJson = JSON.parse(stdioOut.trim().split('\n')[0]);
    assert.equal(stdioJson.id, 9);
    assert.equal(stdioJson.result.tools.length, 15);

    // 8. Stop project and verify clean process tree kill + port release
    await daemon.processManager.stopProject('demo-shop');
    await new Promise((r) => setTimeout(r, 400));
    const afterStop = await daemon.portScanner.inspectPorts({
      port: backendPort,
      managedEntries: daemon.processManager.getManagedPortEntries(),
      force: true
    });
    assert.equal(afterStop.occupied, false, 'Backend port should be released after stopProject');
  } finally {
    await daemon.stop({ stopManagedProjects: true });
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(projDir, { recursive: true, force: true });
  }
});

test('Migration export, path-prefix remapping preview, and conflict-aware import', async () => {
  const srcData = await makeTempDir('mig-src');
  const dstData = await makeTempDir('mig-dst');
  const dstProjRoot = await makeTempDir('mig-target-proj');
  const srcDaemon = new DockDaemon({ dataDir: srcData });
  const dstDaemon = new DockDaemon({ dataDir: dstData });

  try {
    const srcInfo = await srcDaemon.start({ port: 0, host: '127.0.0.1' });
    const dstInfo = await dstDaemon.start({ port: 0, host: '127.0.0.1' });

    await srcDaemon.store.upsertProject({
      id: 'shop-app',
      name: 'Shop App',
      rootDir: 'C:\\Users\\olduser\\code\\shop-app',
      services: [
        {
          id: 'api',
          name: 'API',
          role: 'backend',
          cwd: 'backend',
          mode: 'process',
          command: 'python main.py',
          runtimes: [{ type: 'python', version: '3.11.11' }],
          env: { API_SECRET: 'top-secret', PORT: '8000' }
        }
      ]
    });

    // 1. Export without secrets -> API_SECRET must be masked
    const expMasked = await (await fetch(`${srcInfo.url}/api/migration/export?includeSecrets=0`)).json();
    assert.equal(expMasked.bundle.schema, 'project-dock-migration/v1');
    assert.equal(expMasked.bundle.projects[0].services[0].env.API_SECRET, '***REDACTED***');
    assert.equal(expMasked.bundle.projects[0].services[0].env.PORT, '8000');

    // 2. Export with secrets -> API_SECRET preserved
    const expFull = await (await fetch(`${srcInfo.url}/api/migration/export?includeSecrets=1`)).json();
    assert.equal(expFull.bundle.projects[0].services[0].env.API_SECRET, 'top-secret');

    // 3. Preview on destination with Windows path-prefix remapping
    const newShopDir = path.join(dstProjRoot, 'shop-app');
    await fs.mkdir(newShopDir, { recursive: true });

    const prevRes = await (
      await fetch(`${dstInfo.url}/api/migration/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bundle: expFull.bundle,
          pathReplacements: [{ from: 'C:\\Users\\olduser\\code', to: dstProjRoot }]
        })
      })
    ).json();

    assert.equal(prevRes.preview.projectsCount, 1);
    assert.equal(prevRes.preview.projects[0].newRootDir, newShopDir);
    assert.equal(prevRes.preview.projects[0].existsOnDisk, true);
    assert.equal(prevRes.preview.missingRuntimes[0].key, 'python@3.11.11');

    // 4. Import into destination & verify skip conflict strategy on second import
    const imp1 = await (
      await fetch(`${dstInfo.url}/api/migration/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bundle: expFull.bundle,
          pathReplacements: [{ from: 'C:\\Users\\olduser\\code', to: dstProjRoot }],
          conflictStrategy: 'overwrite',
          importSettings: true,
          autoInstallMissingRuntimes: false
        })
      })
    ).json();
    assert.equal(imp1.importedCount, 1);
    assert.equal(dstDaemon.store.getProject('shop-app').rootDir, newShopDir);

    const imp2 = await (
      await fetch(`${dstInfo.url}/api/migration/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bundle: expFull.bundle,
          pathReplacements: [{ from: 'C:\\Users\\olduser\\code', to: dstProjRoot }],
          conflictStrategy: 'skip',
          importSettings: false,
          autoInstallMissingRuntimes: false
        })
      })
    ).json();
    assert.equal(imp2.importedCount, 0);
    assert.equal(imp2.skippedCount, 1);
  } finally {
    await srcDaemon.stop({ stopManagedProjects: true });
    await dstDaemon.stop({ stopManagedProjects: true });
    await fs.rm(srcData, { recursive: true, force: true });
    await fs.rm(dstData, { recursive: true, force: true });
    await fs.rm(dstProjRoot, { recursive: true, force: true });
  }
});
