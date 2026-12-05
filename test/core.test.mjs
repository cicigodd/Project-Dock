import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { DockDaemon } from '../core/daemon.mjs';
import { Store, maskEnv } from '../core/store.mjs';
import { buildServiceEnv } from '../core/env-builder.mjs';
import { detectProjectDirectory } from '../core/project-detector.mjs';
import { friendlyError } from '../core/errors.mjs';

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

test('friendlyError keeps Chinese business messages and translates raw system errors', () => {
  assert.equal(friendlyError(new Error('项目不存在')), '项目不存在');
  const enoent = Object.assign(new Error("ENOENT: no such file or directory, open 'D:\\x'"), { code: 'ENOENT', path: 'D:\\x' });
  assert.equal(friendlyError(enoent), '文件或目录不存在：D:\\x');
  assert.equal(friendlyError(new TypeError('fetch failed')), '网络连接失败，请检查网络或镜像源');
  const wrapped = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ETIMEDOUT' } });
  assert.equal(friendlyError(wrapped), '网络连接超时，请检查网络或镜像源');
  assert.equal(friendlyError(new Error('Cannot read properties of undefined')), '操作失败，请重试');
  assert.equal(friendlyError(null, '部署失败'), '部署失败');
});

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

    // 1. Verify MCP Streamable HTTP tools/list (16 tools)
    const toolsRes = await postMcp(info.mcpUrl, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {}
    });
    assert.equal(toolsRes.status, 200);
    const toolNames = toolsRes.json.result.tools.map((t) => t.name);
    assert.equal(toolNames.length, 16, `Expected 16 MCP tools, got ${toolNames.length}: ${toolNames.join(', ')}`);
    assert.ok(toolNames.includes('install_runtime'));
    assert.ok(toolNames.includes('deploy_project'));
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
    assert.equal(stdioJson.result.tools.length, 16);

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

test('Full Archive Migration E2E: bundles project source + offline runtime, excludes node_modules, restores cleanly', async () => {
  const srcData = await makeTempDir('arch-src-data');
  const dstData = await makeTempDir('arch-dst-data');
  const srcProjDir = await makeTempDir('arch-src-proj');
  const dstRestoreRoot = await makeTempDir('arch-dst-restore');
  const archiveOutDir = await makeTempDir('arch-out');
  const archivePath = path.join(archiveOutDir, 'full-backup.dockpack.tar.gz');

  const srcDaemon = new DockDaemon({ dataDir: srcData });
  const dstDaemon = new DockDaemon({ dataDir: dstData });

  try {
    const srcInfo = await srcDaemon.start({ port: 0, host: '127.0.0.1' });
    const dstInfo = await dstDaemon.start({ port: 0, host: '127.0.0.1' });

    // Create source project with code + heavy node_modules that must be excluded
    const appDir = path.join(srcProjDir, 'my-cool-app');
    await fs.mkdir(path.join(appDir, 'frontend', 'node_modules', 'bigpkg'), { recursive: true });
    await fs.mkdir(path.join(appDir, 'backend'), { recursive: true });
    await fs.writeFile(path.join(appDir, 'frontend', 'index.html'), '<h1>Hello Archive</h1>');
    await fs.writeFile(path.join(appDir, 'frontend', 'node_modules', 'bigpkg', 'junk.txt'), 'skip-me');
    await fs.writeFile(path.join(appDir, 'backend', 'main.py'), 'print("ok")');

    // Create a mock managed node runtime on source machine
    const srcRtDir = srcDaemon.runtimeManager.getInstallDir('node', '20.18.3');
    await fs.mkdir(srcRtDir, { recursive: true });
    await fs.writeFile(path.join(srcRtDir, 'node.exe'), 'mock-node-binary');

    await srcDaemon.store.upsertProject({
      id: 'my-cool-app',
      name: 'My Cool App',
      rootDir: appDir,
      services: [
        {
          id: 'frontend',
          name: 'Frontend',
          role: 'frontend',
          cwd: 'frontend',
          mode: 'static',
          staticDir: '.',
          runtimes: [{ type: 'node', version: '20.18.3' }]
        }
      ]
    });

    // 1. Export full archive (source + offline runtime, excluding node_modules)
    const expRes = await (
      await fetch(`${srcInfo.url}/api/migration/export-archive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outputPath: archivePath,
          includeSecrets: false,
          excludeHeavyDirs: true,
          includeGit: true,
          includeRuntimes: true
        })
      })
    ).json();

    assert.equal(expRes.packedProjectsCount, 1);
    assert.equal(expRes.includedRuntimes.length, 1);
    assert.ok(expRes.sizeBytes > 0);

    // 2. Inspect archive on destination machine before extracting
    const inspRes = await (
      await fetch(`${dstInfo.url}/api/migration/inspect-file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filePath: archivePath,
          targetProjectsDir: dstRestoreRoot
        })
      })
    ).json();

    assert.equal(inspRes.isArchive, true);
    assert.equal(inspRes.preview.archiveMode, 'full');
    assert.equal(inspRes.preview.projects[0].hasBundledFiles, true);
    assert.equal(inspRes.preview.includedRuntimes[0].key, 'node@20.18.3');
    assert.equal(inspRes.preview.missingRuntimes.length, 0);

    // 3. Import full archive on destination machine
    const impRes = await (
      await fetch(`${dstInfo.url}/api/migration/import-file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filePath: archivePath,
          targetProjectsDir: dstRestoreRoot,
          conflictStrategy: 'overwrite',
          importSettings: true,
          restoreIncludedRuntimes: true,
          autoInstallMissingRuntimes: false
        })
      })
    ).json();

    assert.equal(impRes.importedCount, 1);
    assert.deepEqual(impRes.restoredRuntimes, ['node@20.18.3']);

    // Verify project files restored, node_modules excluded, runtime restored, and rootDir auto-updated
    const restoredProj = dstDaemon.store.getProject('my-cool-app');
    assert.ok(restoredProj.rootDir.startsWith(dstRestoreRoot));
    const restoredHtml = await fs.readFile(path.join(restoredProj.rootDir, 'frontend', 'index.html'), 'utf8');
    assert.equal(restoredHtml, '<h1>Hello Archive</h1>');
    const restoredPy = await fs.readFile(path.join(restoredProj.rootDir, 'backend', 'main.py'), 'utf8');
    assert.equal(restoredPy, 'print("ok")');
    await assert.rejects(() => fs.stat(path.join(restoredProj.rootDir, 'frontend', 'node_modules')));

    const restoredRt = await dstDaemon.runtimeManager.resolveRuntime('node', '20.18.3');
    assert.ok(restoredRt, 'Bundled offline runtime should be restored on destination');
  } finally {
    await srcDaemon.stop({ stopManagedProjects: true });
    await dstDaemon.stop({ stopManagedProjects: true });
    await fs.rm(srcData, { recursive: true, force: true });
    await fs.rm(dstData, { recursive: true, force: true });
    await fs.rm(srcProjDir, { recursive: true, force: true });
    await fs.rm(dstRestoreRoot, { recursive: true, force: true });
    await fs.rm(archiveOutDir, { recursive: true, force: true });
  }
});

test('Managed Deployment Isolation: deployed app in appsDir stays unaffected when original source changes or is deleted', async () => {
  const dataDir = await makeTempDir('deploy-data');
  const srcDir = await makeTempDir('deploy-src');
  const daemon = new DockDaemon({ dataDir });

  try {
    const info = await daemon.start({ port: 0, host: '127.0.0.1' });

    // Create a packaged static frontend artifact in source dir
    const distDir = path.join(srcDir, 'dist');
    await fs.mkdir(distDir, { recursive: true });
    await fs.writeFile(path.join(distDir, 'index.html'), '<h1>Version 1.0 Deployed</h1>');

    // Deploy into Project Dock managed appsDir
    const deployRes = await (
      await fetch(`${info.url}/api/projects/deploy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: {
            id: 'isolated-site',
            name: 'Isolated Site',
            sourceDir: srcDir,
            rootDir: srcDir,
            deployMode: 'managed',
            services: [
              {
                id: 'web',
                name: 'Web',
                role: 'static',
                cwd: '.',
                sourceCwd: '.',
                artifactPath: 'dist',
                mode: 'static',
                staticDir: '.'
              }
            ]
          }
        })
      })
    ).json();

    assert.equal(deployRes.project.deployMode, 'managed');
    assert.ok(deployRes.project.rootDir.startsWith(daemon.store.getSettings().appsDir));

    // Start deployed app
    const started = await daemon.processManager.startProject('isolated-site', { waitForPort: true });
    const siteUrl = started.services[0].runtimeState.ports[0].url;
    assert.equal(await (await fetch(siteUrl)).text(), '<h1>Version 1.0 Deployed</h1>');

    // Mutate AND even delete original source file -> deployed app MUST remain completely unaffected!
    await fs.writeFile(path.join(distDir, 'index.html'), '<h1>Broken WIP Source Edit</h1>');
    assert.equal(await (await fetch(siteUrl)).text(), '<h1>Version 1.0 Deployed</h1>');

    // Now update source to Version 2.0 and click Redeploy -> deployed app cleanly updates to 2.0!
    await fs.writeFile(path.join(distDir, 'index.html'), '<h1>Version 2.0 Released</h1>');
    const redeployRes = await (
      await fetch(`${info.url}/api/projects/isolated-site/redeploy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restartAfter: true })
      })
    ).json();
    const newUrl = redeployRes.project.services[0].runtimeState.ports[0].url;
    assert.equal(await (await fetch(newUrl)).text(), '<h1>Version 2.0 Released</h1>');

    // Delete original source completely -> deployed copy in appsDir still serves 2.0!
    await fs.rm(srcDir, { recursive: true, force: true });
    assert.equal(await (await fetch(newUrl)).text(), '<h1>Version 2.0 Released</h1>');
  } finally {
    await daemon.stop({ stopManagedProjects: true });
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(srcDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('Store persists and normalizes custom project groups', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'project-dock-groups-'));
  try {
    const store = new Store(dataDir);
    await store.init();
    assert.deepEqual(store.getSettings().groups, ['默认分组']);
    const updated = await store.updateSettings({ groups: ['AI工具', '全部', '', 'AI工具', ' 内部服务 '] });
    assert.deepEqual(updated.groups, ['默认分组', 'AI工具', '内部服务']);

    const reloaded = new Store(dataDir);
    await reloaded.init();
    assert.deepEqual(reloaded.getSettings().groups, ['默认分组', 'AI工具', '内部服务']);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('Multi-directory deploy preserves Java flags/config, keeps Node node_modules, and supports adding services', async () => {
  const dataDir = await makeTempDir('multi-deploy-data');
  const javaDir = await makeTempDir('multi-java');
  const nodeDir = await makeTempDir('multi-node');
  const webDir = await makeTempDir('multi-web');

  const daemon = new DockDaemon({ dataDir });
  try {
    await daemon.start({ port: 0, host: '127.0.0.1' });
    const { deployProjectToDock } = await import('../core/deployer.mjs');

    // Prepare Java target/ with runnable jar + external application.yml + config/
    await fs.mkdir(path.join(javaDir, 'target', 'config'), { recursive: true });
    await fs.writeFile(path.join(javaDir, 'target', 'demo-1.2.3.jar'), 'fake-jar');
    await fs.writeFile(path.join(javaDir, 'target', 'application.yml'), 'server:\n  port: 9090\n');
    await fs.writeFile(path.join(javaDir, 'target', 'config', 'extra.properties'), 'env=prod\n');

    // Prepare Node bundle with pre-packaged node_modules (no installCommand)
    await fs.mkdir(path.join(nodeDir, 'node_modules', 'tiny-dep'), { recursive: true });
    await fs.writeFile(path.join(nodeDir, 'index.js'), 'console.log("ok");\n');
    await fs.writeFile(path.join(nodeDir, 'node_modules', 'tiny-dep', 'index.js'), 'module.exports = 1;\n');

    // 1. Deploy 2 services from completely separate absolute dirs with installDepsAfterDeploy: true
    const deployed = await deployProjectToDock({
      store: daemon.store,
      runtimeManager: daemon.runtimeManager,
      processManager: daemon.processManager,
      installDepsAfterDeploy: true,
      projectInput: {
        id: 'multi-prod',
        name: 'Multi Prod',
        sourceDir: javaDir,
        rootDir: javaDir,
        deployMode: 'managed',
        services: [
          {
            id: 'java-svc',
            name: 'Java API',
            cwd: javaDir,
            sourceCwd: javaDir,
            mode: 'process',
            command: 'java -Xmx256m -jar app.jar --spring.profiles.active=prod',
            runtimes: [{ type: 'java', version: '21' }]
          },
          {
            id: 'node-svc',
            name: 'Node Worker',
            cwd: nodeDir,
            sourceCwd: nodeDir,
            mode: 'process',
            command: 'node index.js',
            installCommand: '',
            runtimes: [{ type: 'node', version: '22.14.0' }]
          }
        ]
      }
    });

    const javaSvc = deployed.services.find((s) => s.id === 'java-svc');
    assert.equal(javaSvc.command, 'java -Xmx256m -jar "demo-1.2.3.jar" --spring.profiles.active=prod');
    const deployedJavaDir = path.join(deployed.rootDir, 'java-svc');
    assert.equal(await fs.readFile(path.join(deployedJavaDir, 'application.yml'), 'utf8'), 'server:\n  port: 9090\n');
    assert.equal(await fs.readFile(path.join(deployedJavaDir, 'config', 'extra.properties'), 'utf8'), 'env=prod\n');

    // Node's pre-bundled node_modules MUST survive even when installDepsAfterDeploy is true
    const deployedNodeDep = path.join(deployed.rootDir, 'node-svc', 'node_modules', 'tiny-dep', 'index.js');
    assert.equal(await fs.readFile(deployedNodeDep, 'utf8'), 'module.exports = 1;\n');

    // 2. Delete original Java source dir, then edit project to add a 3rd static service -> existing Java service survives!
    await fs.rm(javaDir, { recursive: true, force: true });
    await fs.writeFile(path.join(webDir, 'index.html'), '<h1>Added Static</h1>');
    const updated = await deployProjectToDock({
      store: daemon.store,
      runtimeManager: daemon.runtimeManager,
      processManager: daemon.processManager,
      projectInput: {
        ...deployed,
        services: [
          ...deployed.services,
          {
            id: 'web-svc',
            name: '前端站点',
            role: 'static',
            mode: 'static',
            cwd: webDir,
            sourceCwd: webDir,
            staticDir: '.'
          }
        ]
      }
    });
    assert.equal(updated.services.length, 3);
    assert.equal(await fs.readFile(path.join(updated.rootDir, 'java-svc', 'demo-1.2.3.jar'), 'utf8'), 'fake-jar');
    assert.equal(await fs.readFile(path.join(updated.rootDir, 'web-svc', 'index.html'), 'utf8'), '<h1>Added Static</h1>');
  } finally {
    await daemon.stop({ stopManagedProjects: true });
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(javaDir, { recursive: true, force: true }).catch(() => {});
    await fs.rm(nodeDir, { recursive: true, force: true }).catch(() => {});
    await fs.rm(webDir, { recursive: true, force: true }).catch(() => {});
  }
});
