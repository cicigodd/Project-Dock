import http from 'node:http';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Store } from './store.mjs';
import { RuntimeManager } from './runtime-manager.mjs';
import { PortScanner } from './port-scanner.mjs';
import { ProcessManager } from './process-manager.mjs';
import { detectProjectDirectory } from './project-detector.mjs';
import { deployProjectToDock, removeManagedAppFiles } from './deployer.mjs';
import { createDockMcpServer } from './mcp-server.mjs';
import {
  applyMigrationBundle,
  exportFullArchive,
  exportMigrationBundle,
  importMigrationFile,
  inspectMigrationFile,
  previewMigrationBundle
} from './migration.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAX_AUDIT_ENTRIES = 100;

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk.toString('utf8');
      if (raw.length > 5 * 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, Mcp-Session-Id',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS'
  });
  res.end(body);
}

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json'
};

export class DockDaemon {
  constructor({ dataDir, onSetAppAutoStart, rendererDistDir } = {}) {
    this.store = new Store(dataDir);
    this.runtimeManager = new RuntimeManager(this.store);
    this.portScanner = new PortScanner();
    this.processManager = new ProcessManager({
      store: this.store,
      runtimeManager: this.runtimeManager,
      portScanner: this.portScanner
    });
    this.onSetAppAutoStart = onSetAppAutoStart || null;
    this.rendererDistDir = rendererDistDir || path.resolve(__dirname, '..', 'dist', 'renderer');
    this.server = null;
    this.sseClients = new Set();
    this.mcpAudit = [];
    this.actualPort = null;
    this.actualHost = '127.0.0.1';
  }

  async init() {
    await this.store.init();
    this.runtimeManager.on('task', (task) => this.broadcast('runtime-task', task));
    this.processManager.on('log', (entry) => this.broadcast('log', entry));
    this.processManager.on('state', (state) => this.broadcast('state', state));
    this.processManager.startPolling();
    return this;
  }

  broadcast(event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.sseClients) {
      try {
        res.write(payload);
      } catch {
        this.sseClients.delete(res);
      }
    }
  }

  recordMcpCall(entry) {
    const record = { ts: new Date().toISOString(), ...entry };
    this.mcpAudit.unshift(record);
    if (this.mcpAudit.length > MAX_AUDIT_ENTRIES) {
      this.mcpAudit.length = MAX_AUDIT_ENTRIES;
    }
    this.broadcast('mcp-call', record);
  }

  async setAppAutoStart(enabled) {
    if (this.onSetAppAutoStart) {
      await this.onSetAppAutoStart(Boolean(enabled));
    }
    await this.store.updateSettings({ autoStartApp: Boolean(enabled) });
    return Boolean(enabled);
  }

  getMcpConnectionInfo() {
    const settings = this.store.getSettings();
    const port = this.actualPort || settings.port;
    const endpoint = `http://${this.actualHost}:${port}/mcp`;
    const headers = settings.mcpAuthEnabled
      ? { Authorization: `Bearer ${settings.mcpToken}` }
      : undefined;

    const stdioScript = path.resolve(__dirname, '..', 'bin', 'mcp-stdio.mjs').replace(/\\/g, '/');

    return {
      endpoint,
      port,
      authEnabled: settings.mcpAuthEnabled,
      token: settings.mcpToken,
      stdioScript,
      httpConfigSnippet: {
        mcpServers: {
          'project-dock': {
            url: endpoint,
            ...(headers ? { headers } : {})
          }
        }
      },
      stdioConfigSnippet: {
        mcpServers: {
          'project-dock': {
            command: 'node',
            args: [stdioScript],
            ...(settings.mcpAuthEnabled
              ? { env: { PROJECT_DOCK_TOKEN: settings.mcpToken, PROJECT_DOCK_PORT: String(port) } }
              : { env: { PROJECT_DOCK_PORT: String(port) } })
          }
        }
      },
      auditLog: this.mcpAudit
    };
  }

  _checkMcpAuth(req) {
    const settings = this.store.getSettings();
    if (!settings.mcpAuthEnabled) return true;
    const authHeader = String(req.headers.authorization || '');
    return authHeader === `Bearer ${settings.mcpToken}`;
  }

  async _handleMcpRequest(req, res) {
    if (!this._checkMcpAuth(req)) {
      sendJson(res, 401, { error: 'Unauthorized: invalid or missing Bearer token' });
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, Mcp-Session-Id',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS'
      });
      res.end();
      return;
    }

    // Stateless Streamable HTTP transport per request -> supports unlimited concurrent AI agents cleanly
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed (stateless MCP endpoint expects POST)' }, id: null }));
      return;
    }

    try {
      const body = await readJsonBody(req);
      const mcpServer = createDockMcpServer(this);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => {
        transport.close().catch(() => {});
        mcpServer.close().catch(() => {});
      });
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 500, {
          jsonrpc: '2.0',
          error: { code: -32603, message: err?.message || 'Internal MCP error' },
          id: null
        });
      }
    }
  }

  async _handleApi(req, res, urlObj) {
    const method = req.method || 'GET';
    const p = urlObj.pathname;

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS'
      });
      res.end();
      return;
    }

    try {
      if (method === 'GET' && p === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          version: '1.0.0',
          port: this.actualPort,
          dataDir: this.store.dataDir
        });
      }

      if (method === 'GET' && p === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*'
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ts: new Date().toISOString() })}\n\n`);
        this.sseClients.add(res);
        const keepAlive = setInterval(() => {
          try {
            res.write(': ping\n\n');
          } catch {}
        }, 20000);
        req.on('close', () => {
          clearInterval(keepAlive);
          this.sseClients.delete(res);
        });
        return;
      }

      // --- Projects ---
      if (method === 'GET' && p === '/api/projects') {
        await this.processManager.refreshPorts().catch(() => {});
        return sendJson(res, 200, { projects: this.processManager.listProjectsWithState() });
      }

      if (method === 'POST' && p === '/api/projects/detect') {
        const body = await readJsonBody(req);
        const result = await detectProjectDirectory(body.rootDir, this.runtimeManager);
        return sendJson(res, 200, result);
      }

      if (method === 'POST' && p === '/api/projects') {
        const body = await readJsonBody(req);
        const saved = await this.store.upsertProject(body);
        this.broadcast('projects-changed', { projectId: saved.id });
        return sendJson(res, 200, { project: this.processManager.getProjectWithState(saved) });
      }

      if (method === 'POST' && p === '/api/projects/deploy') {
        const body = await readJsonBody(req);
        const saved = await deployProjectToDock({
          store: this.store,
          runtimeManager: this.runtimeManager,
          processManager: this.processManager,
          projectInput: body.project || body,
          buildFromSource: Boolean(body.buildFromSource),
          installDepsAfterDeploy: Boolean(body.installDepsAfterDeploy),
          onLog: (msg) => {
            const pid = (body.project || body)?.id || 'deploy';
            this.processManager._appendLog(pid, 'deploy', msg, 'stdout');
          }
        });
        this.broadcast('projects-changed', { projectId: saved.id, deployed: true });
        return sendJson(res, 200, { project: this.processManager.getProjectWithState(saved) });
      }

      let m;
      if ((m = p.match(/^\/api\/projects\/([^/]+)$/))) {
        const id = decodeURIComponent(m[1]);
        if (method === 'GET') {
          const proj = this.store.getProject(id);
          if (!proj) return sendJson(res, 404, { error: '项目不存在' });
          return sendJson(res, 200, { project: this.processManager.getProjectWithState(proj) });
        }
        if (method === 'DELETE') {
          const existing = this.store.getProject(id);
          await this.processManager.stopProject(id).catch(() => {});
          const deleteFiles = urlObj.searchParams.get('deleteFiles') !== '0';
          if (deleteFiles && existing) {
            await removeManagedAppFiles(this.store, existing).catch(() => {});
          }
          const removed = await this.store.removeProject(id);
          this.broadcast('projects-changed', { projectId: id, removed: true });
          return sendJson(res, 200, { removed, id });
        }
      }

      if ((m = p.match(/^\/api\/projects\/([^/]+)\/redeploy$/)) && method === 'POST') {
        const id = decodeURIComponent(m[1]);
        const existing = this.store.getProject(id);
        if (!existing) return sendJson(res, 404, { error: '项目不存在' });
        const body = await readJsonBody(req);
        const saved = await deployProjectToDock({
          store: this.store,
          runtimeManager: this.runtimeManager,
          processManager: this.processManager,
          projectInput: existing,
          buildFromSource: Boolean(body.buildFromSource),
          installDepsAfterDeploy: Boolean(body.installDepsAfterDeploy),
          onLog: (msg) => this.processManager._appendLog(id, existing.services[0]?.id || 'main', msg, 'stdout')
        });
        if (body.restartAfter) {
          await this.processManager.startProject(id, { waitForPort: false });
        }
        this.broadcast('projects-changed', { projectId: id, redeployed: true });
        return sendJson(res, 200, { project: this.processManager.getProjectWithState(saved) });
      }

      if ((m = p.match(/^\/api\/projects\/([^/]+)\/(start|stop|restart|prepare|terminal)$/))) {
        const id = decodeURIComponent(m[1]);
        const action = m[2];
        const body = method === 'POST' ? await readJsonBody(req) : {};
        if (action === 'start') {
          const project = await this.processManager.startProject(id, body);
          return sendJson(res, 200, { project });
        }
        if (action === 'stop') {
          const project = await this.processManager.stopProject(id, body);
          return sendJson(res, 200, { project });
        }
        if (action === 'restart') {
          const project = await this.processManager.restartProject(id, body);
          return sendJson(res, 200, { project });
        }
        if (action === 'prepare') {
          const resData = await this.processManager.prepareService(id, body);
          return sendJson(res, 200, resData);
        }
        if (action === 'terminal') {
          const resData = await this.processManager.openIsolatedTerminal(id, body.serviceId);
          return sendJson(res, 200, resData);
        }
      }

      if ((m = p.match(/^\/api\/projects\/([^/]+)\/logs$/))) {
        const id = decodeURIComponent(m[1]);
        if (method === 'GET') {
          const logs = this.processManager.getLogs(id, {
            serviceId: urlObj.searchParams.get('serviceId') || null,
            lines: Number(urlObj.searchParams.get('lines')) || 200,
            stream: urlObj.searchParams.get('stream') || 'all',
            grep: urlObj.searchParams.get('grep') || null
          });
          return sendJson(res, 200, { logs });
        }
        if (method === 'DELETE') {
          this.processManager.clearLogs(id, urlObj.searchParams.get('serviceId') || null);
          return sendJson(res, 200, { ok: true });
        }
      }

      // --- Runtimes ---
      if (method === 'GET' && p === '/api/runtimes') {
        const overview = await this.runtimeManager.getOverview();
        return sendJson(res, 200, overview);
      }

      if (method === 'POST' && p === '/api/runtimes/install') {
        const body = await readJsonBody(req);
        const result = await this.runtimeManager.installRuntime({
          type: body.type,
          version: body.version,
          mirrorMode: body.mirrorMode,
          wait: body.wait === true
        });
        return sendJson(res, 200, result);
      }

      if (method === 'POST' && p === '/api/runtimes/cancel') {
        const body = await readJsonBody(req);
        const cancelled = this.runtimeManager.cancelInstall(body.type, body.version);
        return sendJson(res, 200, { cancelled });
      }

      if (method === 'DELETE' && (m = p.match(/^\/api\/runtimes\/([^/]+)\/([^/]+)$/))) {
        const type = decodeURIComponent(m[1]);
        const version = decodeURIComponent(m[2]);
        const result = await this.runtimeManager.uninstallRuntime(
          type,
          version,
          this.processManager.getActiveRuntimeKeys()
        );
        return sendJson(res, 200, result);
      }

      // --- Ports ---
      if (method === 'GET' && p === '/api/ports') {
        const qPort = urlObj.searchParams.get('port');
        const info = await this.portScanner.inspectPorts({
          port: qPort ? Number(qPort) : null,
          managedEntries: this.processManager.getManagedPortEntries(),
          force: true
        });
        return sendJson(res, 200, info);
      }

      // --- Settings ---
      if (method === 'GET' && p === '/api/settings') {
        return sendJson(res, 200, { settings: this.store.getSettings() });
      }

      if (method === 'PATCH' && p === '/api/settings') {
        const body = await readJsonBody(req);
        if (body.autoStartApp !== undefined && this.onSetAppAutoStart) {
          await this.onSetAppAutoStart(Boolean(body.autoStartApp));
        }
        const settings = await this.store.updateSettings(body);
        return sendJson(res, 200, { settings });
      }

      // --- Migration Export / Preview / Import (Config JSON + Full Project Archive) ---
      if (method === 'GET' && p === '/api/migration/export') {
        const includeSecrets = urlObj.searchParams.get('includeSecrets') === '1';
        const bundle = exportMigrationBundle(this.store, { includeSecrets });
        return sendJson(res, 200, { bundle });
      }

      if (method === 'POST' && p === '/api/migration/export-archive') {
        const body = await readJsonBody(req);
        const result = await exportFullArchive(this.store, this.runtimeManager, {
          outputPath: body.outputPath,
          projectIds: body.projectIds || null,
          includeSecrets: Boolean(body.includeSecrets),
          excludeHeavyDirs: body.excludeHeavyDirs !== false,
          includeGit: body.includeGit !== false,
          includeRuntimes: Boolean(body.includeRuntimes),
          onProgress: (ev) => this.broadcast('migration-task', ev)
        });
        return sendJson(res, 200, result);
      }

      if (method === 'POST' && p === '/api/migration/preview') {
        const body = await readJsonBody(req);
        const preview = await previewMigrationBundle(body.bundle, this.store, this.runtimeManager, {
          pathReplacements: body.pathReplacements || []
        });
        return sendJson(res, 200, { preview });
      }

      if (method === 'POST' && p === '/api/migration/inspect-file') {
        const body = await readJsonBody(req);
        const result = await inspectMigrationFile(body.filePath, this.store, this.runtimeManager, {
          pathReplacements: body.pathReplacements || [],
          targetProjectsDir: body.targetProjectsDir || null
        });
        return sendJson(res, 200, result);
      }

      if (method === 'POST' && p === '/api/migration/import') {
        const body = await readJsonBody(req);
        const result = await applyMigrationBundle(body.bundle, this.store, this.runtimeManager, {
          pathReplacements: body.pathReplacements || [],
          conflictStrategy: body.conflictStrategy || 'overwrite',
          importSettings: body.importSettings !== false,
          autoInstallMissingRuntimes: Boolean(body.autoInstallMissingRuntimes)
        });
        this.broadcast('projects-changed', { migrated: true });
        return sendJson(res, 200, result);
      }

      if (method === 'POST' && p === '/api/migration/import-file') {
        const body = await readJsonBody(req);
        const result = await importMigrationFile(body.filePath, this.store, this.runtimeManager, {
          targetProjectsDir: body.targetProjectsDir || null,
          pathReplacements: body.pathReplacements || [],
          conflictStrategy: body.conflictStrategy || 'overwrite',
          importSettings: body.importSettings !== false,
          restoreIncludedRuntimes: body.restoreIncludedRuntimes !== false,
          autoInstallMissingRuntimes: Boolean(body.autoInstallMissingRuntimes),
          onProgress: (ev) => this.broadcast('migration-task', ev)
        });
        this.broadcast('projects-changed', { migrated: true });
        return sendJson(res, 200, result);
      }

      // --- MCP Info ---
      if (method === 'GET' && p === '/api/mcp/info') {
        return sendJson(res, 200, this.getMcpConnectionInfo());
      }

      sendJson(res, 404, { error: `Unknown API route: ${method} ${p}` });
    } catch (err) {
      sendJson(res, 400, { error: err?.message || String(err) });
    }
  }

  async _serveRendererStatic(req, res, urlObj) {
    if (!fsSync.existsSync(this.rendererDistDir)) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Project Dock Core Daemon is running. Use the Desktop App or build renderer UI.');
      return;
    }
    const rel = decodeURIComponent(urlObj.pathname).replace(/^\/+/, '') || 'index.html';
    let target = path.resolve(this.rendererDistDir, rel);
    if (!target.startsWith(this.rendererDistDir) || !fsSync.existsSync(target) || fsSync.statSync(target).isDirectory()) {
      target = path.join(this.rendererDistDir, 'index.html');
    }
    try {
      const data = await fs.readFile(target);
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, { 'Content-Type': STATIC_MIME[ext] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  }

  async start({ port, host, autoStartProjects = false } = {}) {
    await this.init();
    const settings = this.store.getSettings();
    const listenPort = port !== undefined ? port : settings.port;
    const listenHost = host || settings.host || '127.0.0.1';

    this.server = http.createServer((req, res) => {
      const urlObj = new URL(req.url || '/', `http://${listenHost}`);
      if (urlObj.pathname === '/mcp') {
        this._handleMcpRequest(req, res);
      } else if (urlObj.pathname.startsWith('/api/')) {
        this._handleApi(req, res, urlObj);
      } else {
        this._serveRendererStatic(req, res, urlObj);
      }
    });

    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(listenPort, listenHost, () => {
        this.server.off('error', reject);
        resolve();
      });
    });

    const addr = this.server.address();
    this.actualPort = typeof addr === 'object' && addr ? addr.port : listenPort;
    this.actualHost = listenHost;

    if (autoStartProjects) {
      this.processManager.startAutoStartProjects().catch(() => {});
    }

    return {
      host: this.actualHost,
      port: this.actualPort,
      url: `http://${this.actualHost}:${this.actualPort}`,
      mcpUrl: `http://${this.actualHost}:${this.actualPort}/mcp`
    };
  }

  async stop({ stopManagedProjects = true } = {}) {
    for (const res of this.sseClients) {
      try {
        res.end();
      } catch {}
    }
    this.sseClients.clear();
    if (stopManagedProjects) {
      await this.processManager.stopAll();
    } else {
      this.processManager.stopPolling();
    }
    if (this.server) {
      await new Promise((resolve) => {
        this.server.close(() => resolve());
        this.server.closeAllConnections?.();
      });
      this.server = null;
    }
  }
}
