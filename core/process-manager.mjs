import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { buildServiceEnv, ensurePythonVenv, resolveServiceCwd } from './env-builder.mjs';
import { startStaticSiteServer } from './static-server.mjs';

const MAX_LOG_LINES = 2000;
const CRASH_WINDOW_MS = 30_000;
const CRASH_LIMIT = 3;

function serviceKey(projectId, serviceId) {
  return `${projectId}::${serviceId}`;
}

export function killProcessTree(pid) {
  return new Promise((resolve) => {
    if (!pid) return resolve();
    const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    killer.on('error', () => resolve());
    killer.on('close', () => resolve());
  });
}

function topologicalSortServices(services) {
  const byId = new Map(services.map((s) => [s.id, s]));
  const visited = new Set();
  const visiting = new Set();
  const ordered = [];

  function visit(svc) {
    if (visited.has(svc.id)) return;
    if (visiting.has(svc.id)) return; // Break cycles safely
    visiting.add(svc.id);
    for (const dep of svc.dependsOn || []) {
      const target = byId.get(dep.serviceId);
      if (target) visit(target);
    }
    visiting.delete(svc.id);
    visited.add(svc.id);
    ordered.push(svc);
  }

  for (const s of services) visit(s);
  return ordered;
}

export class ProcessManager extends EventEmitter {
  constructor({ store, runtimeManager, portScanner }) {
    super();
    this.store = store;
    this.runtimeManager = runtimeManager;
    this.portScanner = portScanner;
    this.states = new Map(); // serviceKey -> runtime state object
    this._pollTimer = null;
  }

  startPolling() {
    if (this._pollTimer) return;
    this._pollTimer = setInterval(() => {
      this.refreshPorts().catch(() => {});
    }, 2500);
    this._pollTimer.unref?.();
  }

  stopPolling() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
  }

  _ensureState(projectId, serviceId) {
    const key = serviceKey(projectId, serviceId);
    if (!this.states.has(key)) {
      this.states.set(key, {
        projectId,
        serviceId,
        status: 'stopped', // 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed' | 'error'
        mode: 'process',
        pid: null,
        child: null,
        staticHandle: null,
        ports: [],
        startedAt: null,
        lastExitCode: null,
        lastError: null,
        crashTimestamps: [],
        logs: [],
        manualStop: false,
        activeRuntimes: []
      });
    }
    return this.states.get(key);
  }

  _appendLog(projectId, serviceId, text, stream = 'stdout') {
    const st = this._ensureState(projectId, serviceId);
    const lines = String(text).replace(/\r\n/g, '\n').split('\n');
    const ts = new Date().toISOString();
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (i === lines.length - 1 && line === '') continue;
      const entry = { ts, stream, text: line, projectId, serviceId };
      st.logs.push(entry);
      if (st.logs.length > MAX_LOG_LINES) {
        st.logs.splice(0, st.logs.length - MAX_LOG_LINES);
      }
      this.emit('log', entry);
    }
  }

  _emitState(projectId, serviceId) {
    const st = this._ensureState(projectId, serviceId);
    this.emit('state', this._serializeServiceState(st));
  }

  _serializeServiceState(st) {
    return {
      projectId: st.projectId,
      serviceId: st.serviceId,
      status: st.status,
      mode: st.mode,
      pid: st.pid,
      ports: st.ports,
      startedAt: st.startedAt,
      uptimeSec: st.startedAt && ['running', 'starting'].includes(st.status)
        ? Math.floor((Date.now() - new Date(st.startedAt).getTime()) / 1000)
        : 0,
      lastExitCode: st.lastExitCode,
      lastError: st.lastError
    };
  }

  getActiveRuntimeKeys() {
    const active = new Set();
    for (const st of this.states.values()) {
      if (['starting', 'running'].includes(st.status)) {
        for (const key of st.activeRuntimes || []) active.add(key);
      }
    }
    return active;
  }

  getProjectWithState(project) {
    const services = project.services.map((svc) => {
      const st = this._ensureState(project.id, svc.id);
      return {
        ...svc,
        runtimeState: this._serializeServiceState(st)
      };
    });

    const runningCount = services.filter((s) => s.runtimeState.status === 'running').length;
    const startingCount = services.filter((s) => s.runtimeState.status === 'starting').length;
    const crashedCount = services.filter((s) => ['crashed', 'error'].includes(s.runtimeState.status)).length;
    let aggregateStatus = 'stopped';
    if (runningCount === services.length && services.length > 0) aggregateStatus = 'running';
    else if (startingCount > 0) aggregateStatus = 'starting';
    else if (runningCount > 0) aggregateStatus = 'partial';
    else if (crashedCount > 0) aggregateStatus = 'crashed';

    const allPorts = services.flatMap((s) =>
      (s.runtimeState.ports || []).map((p) => ({
        ...p,
        serviceId: s.id,
        serviceName: s.name,
        role: s.role
      }))
    );

    return {
      ...project,
      status: aggregateStatus,
      runningServices: runningCount,
      totalServices: services.length,
      ports: allPorts,
      services
    };
  }

  listProjectsWithState() {
    return this.store.listProjects().map((p) => this.getProjectWithState(p));
  }

  getLogs(projectId, { serviceId = null, lines = 100, stream = 'all', grep = null } = {}) {
    const project = this.store.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);

    let combined = [];
    if (serviceId) {
      const st = this._ensureState(projectId, serviceId);
      combined = [...st.logs];
    } else {
      for (const svc of project.services) {
        const st = this._ensureState(projectId, svc.id);
        combined.push(...st.logs);
      }
      combined.sort((a, b) => a.ts.localeCompare(b.ts));
    }

    if (stream === 'stdout' || stream === 'stderr') {
      combined = combined.filter((l) => l.stream === stream);
    }
    if (grep) {
      const needle = String(grep).toLowerCase();
      combined = combined.filter((l) => l.text.toLowerCase().includes(needle));
    }

    const maxLines = Math.max(1, Math.min(2000, Number(lines) || 100));
    return combined.slice(-maxLines);
  }

  clearLogs(projectId, serviceId = null) {
    const project = this.store.getProject(projectId);
    if (!project) return;
    const targets = serviceId ? [serviceId] : project.services.map((s) => s.id);
    for (const sid of targets) {
      const st = this._ensureState(projectId, sid);
      st.logs = [];
    }
  }

  getManagedPortEntries() {
    const projects = this.store.listProjects();
    const entries = [];
    for (const p of projects) {
      for (const s of p.services) {
        const st = this._ensureState(p.id, s.id);
        if (!['starting', 'running'].includes(st.status)) continue;
        entries.push({
          projectId: p.id,
          projectName: p.name,
          serviceId: s.id,
          serviceName: s.name,
          mode: st.mode,
          pid: st.pid,
          staticPort: st.staticHandle?.port || null
        });
      }
    }
    return entries;
  }

  async refreshPorts(force = false) {
    const runningProcessStates = [];
    for (const st of this.states.values()) {
      if (st.mode === 'process' && st.pid && ['starting', 'running'].includes(st.status)) {
        runningProcessStates.push(st);
      }
    }
    if (runningProcessStates.length === 0) return;

    const rootPids = runningProcessStates.map((s) => s.pid);
    const { portsByRootPid } = await this.portScanner.detectPortsForPids(rootPids, force);

    for (const st of runningProcessStates) {
      const nextPorts = portsByRootPid.get(st.pid) || [];
      const prevJson = JSON.stringify(st.ports);
      const nextJson = JSON.stringify(nextPorts);
      if (prevJson !== nextJson) {
        st.ports = nextPorts;
        if (st.status === 'starting' && nextPorts.length > 0) {
          st.status = 'running';
        }
        this._emitState(st.projectId, st.serviceId);
      }
    }
  }

  _collectSiblingPorts(project) {
    const map = {};
    for (const svc of project.services) {
      const st = this._ensureState(project.id, svc.id);
      const primary = st.ports?.[0];
      if (primary?.port) {
        map[svc.id] = { port: primary.port, url: primary.url };
      } else if (svc.expectedPort) {
        map[svc.id] = { port: svc.expectedPort, url: `http://127.0.0.1:${svc.expectedPort}` };
      }
    }
    return map;
  }

  async _waitForServiceReady(project, service, { waitFor = 'port', timeoutSec = 25 } = {}) {
    if (waitFor === 'started') return true;
    const deadline = Date.now() + timeoutSec * 1000;
    const st = this._ensureState(project.id, service.id);

    while (Date.now() < deadline) {
      if (!['starting', 'running'].includes(st.status)) {
        return false;
      }

      if (st.mode === 'static' && st.ports.length > 0) {
        return true;
      }

      await this.refreshPorts(true).catch(() => {});

      if (waitFor === 'health' && service.healthCheckUrl) {
        try {
          const res = await fetch(service.healthCheckUrl, { signal: AbortSignal.timeout(1500) });
          if (res.ok) {
            st.status = 'running';
            this._emitState(project.id, service.id);
            return true;
          }
        } catch {}
      } else if (st.ports.length > 0) {
        st.status = 'running';
        this._emitState(project.id, service.id);
        return true;
      }

      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  }

  async startService(projectId, serviceId, { waitForPort = false, timeoutSec = 25 } = {}) {
    const project = this.store.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const service = project.services.find((s) => s.id === serviceId);
    if (!service) throw new Error(`服务不存在: ${projectId}/${serviceId}`);

    const st = this._ensureState(projectId, serviceId);
    if (['starting', 'running'].includes(st.status)) {
      return this._serializeServiceState(st);
    }

    st.manualStop = false;
    st.lastError = null;
    st.lastExitCode = null;
    st.ports = [];
    st.mode = service.mode;
    st.status = 'starting';
    st.startedAt = new Date().toISOString();
    this._emitState(projectId, serviceId);

    const svcCwd = resolveServiceCwd(project, service);
    if (!fsSync.existsSync(svcCwd)) {
      st.status = 'error';
      st.lastError = `服务工作目录不存在: ${svcCwd}`;
      this._appendLog(projectId, serviceId, `[Error] ${st.lastError}\n`, 'stderr');
      this._emitState(projectId, serviceId);
      throw new Error(st.lastError);
    }

    // Mode A: Built-in Static Frontend Server + Reverse Proxy
    if (service.mode === 'static') {
      try {
        const staticRoot = path.resolve(svcCwd, service.staticDir || '.');
        const settings = this.store.getSettings();
        const host = settings.allowLanStatic ? '0.0.0.0' : '127.0.0.1';
        const handle = await startStaticSiteServer({
          staticRoot,
          port: service.expectedPort || 0,
          host,
          spaFallback: service.spaFallback,
          proxyRules: service.proxyRules,
          resolveServiceTarget: (targetSvcId) => {
            const targetState = this._ensureState(projectId, targetSvcId);
            const firstPort = targetState.ports?.[0]?.port;
            if (firstPort) return `http://127.0.0.1:${firstPort}`;
            const targetSvc = project.services.find((x) => x.id === targetSvcId);
            if (targetSvc?.expectedPort && ['starting', 'running'].includes(targetState.status)) {
              return `http://127.0.0.1:${targetSvc.expectedPort}`;
            }
            return null;
          },
          onLog: (msg, stream) => this._appendLog(projectId, serviceId, msg, stream)
        });

        st.staticHandle = handle;
        st.pid = process.pid;
        st.ports = [
          {
            port: handle.port,
            address: handle.host,
            pid: process.pid,
            processName: 'ProjectDock(Static)',
            url: handle.url
          }
        ];
        st.status = 'running';
        this._emitState(projectId, serviceId);
        return this._serializeServiceState(st);
      } catch (err) {
        st.status = 'error';
        st.lastError = err.message;
        this._appendLog(projectId, serviceId, `[Error] ${err.message}\n`, 'stderr');
        this._emitState(projectId, serviceId);
        throw err;
      }
    }

    // Mode B: Isolated Process Mode
    if (!service.command) {
      st.status = 'error';
      st.lastError = '未配置启动命令';
      this._emitState(projectId, serviceId);
      throw new Error(st.lastError);
    }

    // Check expected port conflict (warn in logs; do not hard-block unless port is obviously taken by another process)
    if (service.expectedPort) {
      try {
        const check = await this.portScanner.inspectPorts({
          port: service.expectedPort,
          managedEntries: this.getManagedPortEntries(),
          force: true
        });
        if (check.occupied) {
          const holder = check.items[0];
          this._appendLog(
            projectId,
            serviceId,
            `[Warning] 预期端口 ${service.expectedPort} 已被占用 (${holder.processName}, PID ${holder.pid})，如启动失败请检查端口冲突\n`,
            'stderr'
          );
        }
      } catch {}
    }

    let built;
    try {
      const siblingPorts = this._collectSiblingPorts(project);
      built = await buildServiceEnv({
        store: this.store,
        runtimeManager: this.runtimeManager,
        project,
        service,
        siblingPorts
      });
    } catch (err) {
      st.status = 'error';
      st.lastError = err.message;
      this._appendLog(projectId, serviceId, `[Error] ${err.message}\n`, 'stderr');
      this._emitState(projectId, serviceId);
      throw err;
    }

    st.activeRuntimes = built.resolvedRuntimes.map((r) => r.key);
    this._appendLog(
      projectId,
      serviceId,
      `[Project Dock] 启动服务「${service.name}」 (${built.cwd})\n[Project Dock] 隔离环境: ${
        built.resolvedRuntimes.map((r) => r.key).join(', ') || '无独立运行时'
      } (${service.isolation})\n[Project Dock] 执行命令: ${service.command}\n`,
      'stdout'
    );

    // Spawn via shell: true so Node applies proper Windows cmd.exe verbatim argument quoting
    const child = spawn(service.command, {
      cwd: built.cwd,
      env: built.env,
      shell: true,
      windowsHide: true
    });

    st.child = child;
    st.pid = child.pid;
    st.status = 'running';
    this._emitState(projectId, serviceId);

    child.stdout?.on('data', (chunk) => {
      this._appendLog(projectId, serviceId, chunk.toString('utf8'), 'stdout');
    });
    child.stderr?.on('data', (chunk) => {
      this._appendLog(projectId, serviceId, chunk.toString('utf8'), 'stderr');
    });

    child.on('error', (err) => {
      st.status = 'error';
      st.lastError = err.message;
      st.pid = null;
      st.child = null;
      st.ports = [];
      st.activeRuntimes = [];
      this._appendLog(projectId, serviceId, `[Process Error] ${err.message}\n`, 'stderr');
      this._emitState(projectId, serviceId);
    });

    child.on('close', (code) => {
      const wasManual = st.manualStop;
      st.lastExitCode = code;
      st.child = null;
      st.pid = null;
      st.ports = [];
      st.activeRuntimes = [];

      if (wasManual) {
        st.status = 'stopped';
        this._appendLog(projectId, serviceId, `[Project Dock] 服务已停止 (code ${code ?? 0})\n`, 'stdout');
        this._emitState(projectId, serviceId);
        return;
      }

      const now = Date.now();
      st.crashTimestamps = st.crashTimestamps.filter((t) => now - t < CRASH_WINDOW_MS);
      st.crashTimestamps.push(now);

      if (service.autoRestart && st.crashTimestamps.length <= CRASH_LIMIT) {
        st.status = 'starting';
        this._appendLog(
          projectId,
          serviceId,
          `[Project Dock] 服务异常退出 (code ${code})，1.5 秒后自动重启 (${st.crashTimestamps.length}/${CRASH_LIMIT})...\n`,
          'stderr'
        );
        this._emitState(projectId, serviceId);
        setTimeout(() => {
          if (!st.manualStop) {
            this.startService(projectId, serviceId).catch(() => {});
          }
        }, 1500);
      } else {
        st.status = code === 0 ? 'stopped' : 'crashed';
        if (code !== 0) {
          st.lastError = `进程异常退出 (exit code ${code})`;
        }
        this._appendLog(
          projectId,
          serviceId,
          `[Project Dock] 服务退出 (code ${code})${service.autoRestart ? '，已触发崩溃熔断保护' : ''}\n`,
          code === 0 ? 'stdout' : 'stderr'
        );
        this._emitState(projectId, serviceId);
      }
    });

    if (waitForPort) {
      await this._waitForServiceReady(project, service, {
        waitFor: service.healthCheckUrl ? 'health' : 'port',
        timeoutSec
      });
    } else {
      // Trigger an async port check shortly after launch
      setTimeout(() => this.refreshPorts(true).catch(() => {}), 1200);
    }

    return this._serializeServiceState(st);
  }

  async stopService(projectId, serviceId) {
    const st = this._ensureState(projectId, serviceId);
    st.manualStop = true;

    if (st.status === 'stopped' && !st.pid && !st.staticHandle) {
      return this._serializeServiceState(st);
    }

    st.status = 'stopping';
    this._emitState(projectId, serviceId);

    const releasedPorts = [...st.ports];
    const killedPid = st.pid;

    if (st.staticHandle) {
      await st.staticHandle.close().catch(() => {});
      st.staticHandle = null;
      st.pid = null;
      st.ports = [];
      st.status = 'stopped';
      st.activeRuntimes = [];
      this._appendLog(projectId, serviceId, `[Project Dock] 静态站点已停止\n`, 'stdout');
      this._emitState(projectId, serviceId);
      return { ...this._serializeServiceState(st), killedPid, releasedPorts };
    }

    if (st.pid) {
      await killProcessTree(st.pid);
    }

    // Wait briefly for close handler to flush
    await new Promise((r) => setTimeout(r, 250));
    st.pid = null;
    st.child = null;
    st.ports = [];
    st.activeRuntimes = [];
    st.status = 'stopped';
    this._emitState(projectId, serviceId);
    return { ...this._serializeServiceState(st), killedPid, releasedPorts };
  }

  async startProject(projectId, { serviceId = null, waitForPort = false, timeoutSec = 25 } = {}) {
    const project = this.store.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);

    if (serviceId) {
      await this.startService(projectId, serviceId, { waitForPort, timeoutSec });
      return this.getProjectWithState(project);
    }

    const ordered = topologicalSortServices(project.services);
    const hasDependent = new Set();
    for (const s of ordered) {
      for (const d of s.dependsOn || []) hasDependent.add(d.serviceId);
    }

    for (let i = 0; i < ordered.length; i++) {
      const svc = ordered[i];
      const isLast = i === ordered.length - 1;
      const waitSequential = !isLast && svc.mode === 'process' && Boolean(svc.expectedPort);
      const needWait = waitForPort || hasDependent.has(svc.id) || waitSequential;
      await this.startService(projectId, svc.id, { waitForPort: needWait, timeoutSec });
    }
    return this.getProjectWithState(project);
  }

  async stopProject(projectId, { serviceId = null } = {}) {
    const project = this.store.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);

    if (serviceId) {
      await this.stopService(projectId, serviceId);
      return this.getProjectWithState(project);
    }

    const ordered = topologicalSortServices(project.services).reverse();
    for (const svc of ordered) {
      await this.stopService(projectId, svc.id);
    }
    return this.getProjectWithState(project);
  }

  async restartProject(projectId, { serviceId = null, waitForPort = false, timeoutSec = 25 } = {}) {
    await this.stopProject(projectId, { serviceId });
    return this.startProject(projectId, { serviceId, waitForPort, timeoutSec });
  }

  /**
   * Runs installCommand or buildCommand inside the service's isolated environment.
   */
  async prepareService(projectId, { serviceId = null, action = 'install' } = {}) {
    const project = this.store.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const targets = serviceId
      ? project.services.filter((s) => s.id === serviceId)
      : project.services;
    if (targets.length === 0) throw new Error(`未找到服务: ${serviceId}`);

    const results = [];
    for (const svc of targets) {
      const cmd = action === 'build' ? svc.buildCommand : svc.installCommand;
      if (action === 'install') {
        // Ensure isolated Python venv first when applicable
        await ensurePythonVenv({
          store: this.store,
          runtimeManager: this.runtimeManager,
          project,
          service: svc,
          onLog: (msg) => this._appendLog(projectId, svc.id, msg, 'stdout')
        });
      }

      if (!cmd) {
        results.push({ serviceId: svc.id, skipped: true, reason: `未配置 ${action} 命令` });
        continue;
      }

      const built = await buildServiceEnv({
        store: this.store,
        runtimeManager: this.runtimeManager,
        project,
        service: svc,
        siblingPorts: this._collectSiblingPorts(project)
      });

      this._appendLog(projectId, svc.id, `[Project Dock] 开始执行 ${action}: ${cmd}\n`, 'stdout');

      const out = await new Promise((resolve, reject) => {
        const child = spawn(cmd, {
          cwd: built.cwd,
          env: built.env,
          shell: true,
          windowsHide: true
        });
        let tail = '';
        const pushTail = (s) => {
          tail = (tail + s).slice(-4000);
        };
        child.stdout?.on('data', (d) => {
          const t = d.toString('utf8');
          pushTail(t);
          this._appendLog(projectId, svc.id, t, 'stdout');
        });
        child.stderr?.on('data', (d) => {
          const t = d.toString('utf8');
          pushTail(t);
          this._appendLog(projectId, svc.id, t, 'stderr');
        });
        child.on('error', reject);
        child.on('close', (code) => {
          if (code === 0) resolve({ exitCode: 0, outputTail: tail });
          else reject(new Error(`${svc.name} ${action} 失败 (code ${code}): ${tail.slice(-600)}`));
        });
      });

      this._appendLog(projectId, svc.id, `[Project Dock] ${action} 完成\n`, 'stdout');
      results.push({ serviceId: svc.id, ok: true, ...out });
    }

    return { projectId, action, results };
  }

  /**
   * Opens a visible interactive Windows PowerShell window pre-loaded with the service's isolated runtimes.
   * Uses a temporary UTF-8 BOM .ps1 script + Start-Process so Chinese paths, parentheses, and Electron GUI
   * console inheritance never break terminal launch.
   */
  async openIsolatedTerminal(projectId, serviceId) {
    const project = this.store.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const service = project.services.find((s) => s.id === serviceId) || project.services[0];
    if (!service) throw new Error(`服务不存在`);

    const built = await buildServiceEnv({
      store: this.store,
      runtimeManager: this.runtimeManager,
      project,
      service,
      siblingPorts: this._collectSiblingPorts(project)
    });

    if (!fsSync.existsSync(built.cwd)) {
      throw new Error(`服务目录不存在: ${built.cwd}`);
    }

    const rtLabel = built.resolvedRuntimes.map((r) => r.key).join(', ') || '未绑定独立运行时';
    const psEscape = (s) => String(s).replace(/'/g, "''");
    const scriptPath = path.join(this.store.downloadsDir, `dock-term-${Date.now()}.ps1`);
    await fs.mkdir(this.store.downloadsDir, { recursive: true });

    const scriptLines = [
      `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8`,
      `$Host.UI.RawUI.WindowTitle = '${psEscape(`Project Dock 隔离终端 - ${project.name} / ${service.name}`)}'`,
      `Set-Location -LiteralPath '${psEscape(built.cwd)}'`,
      `Write-Host '============================================================' -ForegroundColor DarkCyan`,
      `Write-Host '  Project Dock 隔离终端' -ForegroundColor Cyan`,
      `Write-Host '  项目 / 服务 : ${psEscape(`${project.name} / ${service.name}`)}' -ForegroundColor White`,
      `Write-Host '  当前工作目录: ${psEscape(built.cwd)}' -ForegroundColor Gray`,
      `Write-Host '  已注入环境  : ${psEscape(rtLabel)} (${service.isolation})' -ForegroundColor Green`,
      `Write-Host '============================================================' -ForegroundColor DarkCyan`,
      `Write-Host ''`
    ];
    // Write UTF-8 with BOM so Windows PowerShell 5.1 reads Chinese characters cleanly
    await fs.writeFile(scriptPath, `\uFEFF${scriptLines.join('\r\n')}\r\n`, 'utf8');

    const launcherCmd = `Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoLogo','-NoExit','-ExecutionPolicy','Bypass','-File','${psEscape(scriptPath)}') -WorkingDirectory '${psEscape(built.cwd)}'`;
    await new Promise((resolve, reject) => {
      const helper = spawn(
        'powershell.exe',
        ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', launcherCmd],
        {
          cwd: built.cwd,
          env: built.env,
          windowsHide: true
        }
      );
      let errText = '';
      helper.stderr?.on('data', (d) => (errText += d.toString('utf8')));
      helper.on('error', reject);
      helper.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`启动隔离终端失败 (exit ${code}): ${errText.slice(0, 300)}`));
      });
    });

    // Clean up temp script after PowerShell has read it
    setTimeout(() => fs.rm(scriptPath, { force: true }).catch(() => {}), 15000);
    return { opened: true, cwd: built.cwd, runtimes: built.resolvedRuntimes.map((r) => r.key) };
  }

  async startAutoStartProjects() {
    const projects = this.store.listProjects().filter((p) => p.autoStart);
    for (const p of projects) {
      try {
        await this.startProject(p.id, { waitForPort: false });
      } catch (err) {
        this._appendLog(p.id, p.services[0]?.id || 'main', `[AutoStart Error] ${err.message}\n`, 'stderr');
      }
    }
  }

  async stopAll() {
    this.stopPolling();
    const projects = this.store.listProjects();
    for (const p of projects) {
      await this.stopProject(p.id).catch(() => {});
    }
  }
}
