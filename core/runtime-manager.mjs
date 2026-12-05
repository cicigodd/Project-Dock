import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { getRuntimeSpec, listCatalog, RUNTIME_TYPES } from './runtime-catalog.mjs';
import { friendlyError } from './errors.mjs';

const META_FILENAME = '.dock-runtime.json';

function runExec(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      windowsHide: true,
      shell: cmd.toLowerCase().endsWith('.cmd') || cmd.toLowerCase().endsWith('.bat'),
      ...opts
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (d) => (stdout += d.toString('utf8')));
    child.stderr?.on('data', (d) => (stderr += d.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
      else reject(new Error(`${cmd} exited with code ${code}: ${(stderr || stdout).slice(0, 400)}`));
    });
  });
}

async function computeDirSize(dirPath, maxDepth = 4) {
  let total = 0;
  async function walk(cur, depth) {
    let entries;
    try {
      entries = await fs.readdir(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isFile()) {
        try {
          const st = await fs.stat(full);
          total += st.size;
        } catch {}
      } else if (ent.isDirectory() && depth < maxDepth) {
        await walk(full, depth + 1);
      }
    }
  }
  await walk(dirPath, 0);
  return total;
}

export class RuntimeManager extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    this.tasks = new Map(); // key `${type}@${version}` -> task state + abortController
    this._sizeCache = new Map();
  }

  getRuntimesDir() {
    return this.store.getSettings().runtimesDir;
  }

  getInstallDir(type, version) {
    return path.join(this.getRuntimesDir(), String(type).toLowerCase(), String(version).trim());
  }

  async resolveRuntime(type, version) {
    const spec = getRuntimeSpec(type);
    if (!spec) return null;
    const rootDir = this.getInstallDir(spec.type, version);
    const verifyExe = path.join(rootDir, spec.verifyRelExe);
    if (!fsSync.existsSync(verifyExe)) return null;

    let meta = {};
    const metaPath = path.join(rootDir, META_FILENAME);
    if (fsSync.existsSync(metaPath)) {
      try {
        meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
      } catch {}
    }

    return {
      type: spec.type,
      version: String(version),
      key: `${spec.type}@${version}`,
      rootDir,
      exePath: verifyExe,
      binDirs: spec.binRelDirs.map((rel) => path.resolve(rootDir, rel)),
      installedAt: meta.installedAt || null,
      detectedVersion: meta.detectedVersion || null
    };
  }

  async listInstalled() {
    const baseDir = this.getRuntimesDir();
    const results = [];
    const projects = this.store.listProjects();

    for (const type of Object.keys(RUNTIME_TYPES)) {
      const typeDir = path.join(baseDir, type);
      if (!fsSync.existsSync(typeDir)) continue;
      let versions;
      try {
        versions = await fs.readdir(typeDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of versions) {
        if (!ent.isDirectory()) continue;
        const resolved = await this.resolveRuntime(type, ent.name);
        if (!resolved) continue;

        const cacheKey = `${resolved.key}:${resolved.rootDir}`;
        let sizeBytes = this._sizeCache.get(cacheKey);
        if (sizeBytes === undefined) {
          sizeBytes = await computeDirSize(resolved.rootDir);
          this._sizeCache.set(cacheKey, sizeBytes);
        }

        const usedBy = [];
        for (const p of projects) {
          for (const s of p.services) {
            if (s.runtimes.some((r) => r.type === type && r.version === ent.name)) {
              usedBy.push({ projectId: p.id, projectName: p.name, serviceId: s.id, serviceName: s.name });
            }
          }
        }

        results.push({
          ...resolved,
          sizeBytes,
          usedBy
        });
      }
    }
    return results;
  }

  listTasks() {
    return Array.from(this.tasks.values()).map(({ abortController, ...pub }) => pub);
  }

  async getOverview() {
    const installed = await this.listInstalled();
    const installedMap = new Map(installed.map((i) => [i.key, i]));
    const catalog = listCatalog().map((group) => ({
      ...group,
      versions: group.versions.map((v) => {
        const key = `${group.type}@${v.version}`;
        const inst = installedMap.get(key);
        const task = this.tasks.get(key);
        return {
          ...v,
          key,
          installed: Boolean(inst),
          installDir: inst?.rootDir || null,
          sizeBytes: inst?.sizeBytes || 0,
          usedBy: inst?.usedBy || [],
          task: task ? { status: task.status, percent: task.percent, message: task.message, error: task.error } : null
        };
      })
    }));
    return {
      runtimesDir: this.getRuntimesDir(),
      installed,
      catalog,
      tasks: this.listTasks()
    };
  }

  cancelInstall(type, version) {
    const key = `${String(type).toLowerCase()}@${String(version).trim()}`;
    const task = this.tasks.get(key);
    if (task && task.abortController && ['downloading', 'extracting'].includes(task.status)) {
      task.abortController.abort();
      task.status = 'cancelled';
      task.message = '已取消下载';
      this._emitTask(task);
      return true;
    }
    return false;
  }

  _emitTask(task) {
    const { abortController, ...pub } = task;
    this.emit('task', pub);
  }

  async installRuntime({ type, version, mirrorMode, wait = true }) {
    const spec = getRuntimeSpec(type);
    if (!spec) throw new Error(`不支持的运行环境类型: ${type}`);
    const cleanVer = String(version || '').trim();
    if (!cleanVer || /[\\/:*?"<>|]/.test(cleanVer)) {
      throw new Error(`非法版本号: ${version}`);
    }

    const existing = await this.resolveRuntime(spec.type, cleanVer);
    if (existing) {
      return { alreadyInstalled: true, runtime: existing };
    }

    const key = `${spec.type}@${cleanVer}`;
    const active = this.tasks.get(key);
    if (active && ['downloading', 'extracting', 'verifying'].includes(active.status)) {
      if (wait && active._promise) return active._promise;
      const { abortController, _promise, ...pub } = active;
      return { alreadyRunning: true, task: pub };
    }

    const abortController = new AbortController();
    const task = {
      key,
      type: spec.type,
      version: cleanVer,
      status: 'downloading',
      percent: 0,
      receivedBytes: 0,
      totalBytes: 0,
      speedBps: 0,
      url: '',
      message: '准备下载...',
      error: null,
      startedAt: new Date().toISOString(),
      abortController,
      _promise: null
    };
    this.tasks.set(key, task);
    this._emitTask(task);

    const runPromise = this._executeInstall(spec, cleanVer, mirrorMode, task)
      .then((runtime) => {
        task.status = 'completed';
        task.percent = 100;
        task.message = '安装完成';
        this._emitTask(task);
        this._sizeCache.clear();
        return { alreadyInstalled: false, runtime };
      })
      .catch((err) => {
        if (task.status !== 'cancelled') {
          task.status = 'failed';
          task.error = friendlyError(err, '安装失败，请重试');
          task.message = `安装失败: ${task.error}`;
          this._emitTask(task);
        }
        throw err;
      });

    task._promise = runPromise;
    if (!wait) {
      // Prevent unhandled rejection when caller does not await
      runPromise.catch(() => {});
      const { abortController: _a, _promise: _p, ...pub } = task;
      return { started: true, task: pub };
    }
    return runPromise;
  }

  async _executeInstall(spec, version, mirrorModeOverride, task) {
    const settings = this.store.getSettings();
    const mirrorMode = mirrorModeOverride || settings.mirrorMode || 'china';
    const urls = await Promise.resolve(spec.resolveUrls(version, mirrorMode, settings.customMirrors));
    const downloadsDir = this.store.downloadsDir;
    await fs.mkdir(downloadsDir, { recursive: true });

    const archivePart = path.join(downloadsDir, `${spec.type}-${version}-${Date.now()}${spec.archiveExt}.part`);
    const stagingDir = path.join(downloadsDir, `extract-${spec.type}-${version}-${Date.now()}`);
    const targetDir = this.getInstallDir(spec.type, version);

    try {
      // 1. Download with fallback URL chain
      let downloaded = false;
      let lastErr = null;
      for (const url of urls) {
        if (task.abortController.signal.aborted) throw new Error('下载已取消');
        task.url = url;
        task.message = `正在下载 (${new URL(url).host})...`;
        this._emitTask(task);

        try {
          await this._downloadFile(url, archivePart, task);
          downloaded = true;
          break;
        } catch (err) {
          lastErr = err;
          await fs.rm(archivePart, { force: true }).catch(() => {});
          if (task.abortController.signal.aborted) throw err;
        }
      }
      if (!downloaded) {
        throw lastErr || new Error('所有下载源均不可用');
      }

      // 2. Extract using Windows native bsdtar (handles both .zip and .tar.gz!)
      task.status = 'extracting';
      task.message = '正在解压运行环境...';
      this._emitTask(task);
      await fs.mkdir(stagingDir, { recursive: true });
      await this._extractArchive(archivePart, stagingDir, spec.archiveExt);

      // Unwrap single top-level directory if present
      const entries = await fs.readdir(stagingDir, { withFileTypes: true });
      let contentRoot = stagingDir;
      const nonHidden = entries.filter((e) => !e.name.startsWith('.'));
      if (nonHidden.length === 1 && nonHidden[0].isDirectory()) {
        contentRoot = path.join(stagingDir, nonHidden[0].name);
      }

      // 3. Verify executable exists & works
      task.status = 'verifying';
      task.message = '正在校验运行环境...';
      this._emitTask(task);
      const exePath = path.join(contentRoot, spec.verifyRelExe);
      if (!fsSync.existsSync(exePath)) {
        throw new Error(`解压后未找到核心可执行文件: ${spec.verifyRelExe}`);
      }

      let detectedVersion = version;
      try {
        // java -version prints to stderr; maven needs JAVA_HOME if not set (skip exec check for maven if no java)
        if (spec.type !== 'maven') {
          const res = await runExec(exePath, spec.verifyArgs, { timeout: 15000 });
          const rawOut = (res.stdout || res.stderr || '').split(/\r?\n/)[0]?.trim();
          if (rawOut) detectedVersion = rawOut;
        }
      } catch {
        // Non-fatal for maven without JAVA_HOME
      }

      const meta = {
        type: spec.type,
        version,
        detectedVersion,
        sourceUrl: task.url,
        installedAt: new Date().toISOString()
      };
      await fs.writeFile(path.join(contentRoot, META_FILENAME), JSON.stringify(meta, null, 2), 'utf8');

      // 4. Atomic move into runtimesDir/<type>/<version>
      await fs.mkdir(path.dirname(targetDir), { recursive: true });
      if (fsSync.existsSync(targetDir)) {
        await fs.rm(targetDir, { recursive: true, force: true });
      }
      try {
        await fs.rename(contentRoot, targetDir);
      } catch (err) {
        // Cross-device move (e.g., downloads on C:, runtimesDir on D:)
        if (err.code === 'EXDEV') {
          await fs.cp(contentRoot, targetDir, { recursive: true });
        } else {
          throw err;
        }
      }

      return await this.resolveRuntime(spec.type, version);
    } finally {
      await fs.rm(archivePart, { force: true }).catch(() => {});
      await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async _downloadFile(url, destPath, task) {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: task.abortController.signal,
      headers: { 'User-Agent': 'Project-Dock/1.0' }
    });
    if (!res.ok) {
      throw new Error(`下载失败：服务器返回 ${res.status}（${new URL(url).host}）`);
    }
    const total = Number(res.headers.get('content-length') || 0);
    task.totalBytes = total;
    task.receivedBytes = 0;

    let lastTick = Date.now();
    let bytesSinceTick = 0;

    const webStream = res.body;
    if (!webStream) throw new Error('下载失败：服务器未返回内容');

    const nodeReadable = Readable.fromWeb(webStream);
    nodeReadable.on('data', (chunk) => {
      task.receivedBytes += chunk.length;
      bytesSinceTick += chunk.length;
      const now = Date.now();
      if (now - lastTick >= 250) {
        const dt = (now - lastTick) / 1000;
        task.speedBps = Math.round(bytesSinceTick / dt);
        task.percent = total > 0 ? Math.min(99, Math.round((task.receivedBytes / total) * 100)) : 0;
        lastTick = now;
        bytesSinceTick = 0;
        this._emitTask(task);
      }
    });

    const out = fsSync.createWriteStream(destPath);
    await pipeline(nodeReadable, out);

    if (total > 0 && task.receivedBytes < total * 0.99) {
      throw new Error(`下载不完整 (${task.receivedBytes}/${total} bytes)`);
    }
    task.percent = 100;
    this._emitTask(task);
  }

  async _extractArchive(archivePath, destDir, archiveExt) {
    try {
      await runExec('tar', ['-xf', archivePath, '-C', destDir], { timeout: 180000 });
    } catch (tarErr) {
      if (archiveExt === '.zip') {
        // Fallback to PowerShell Expand-Archive if bsdtar fails on a zip edge case
        await runExec(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`
          ],
          { timeout: 180000 }
        );
      } else {
        throw tarErr;
      }
    }
  }

  async uninstallRuntime(type, version, activeRuntimeKeys = new Set()) {
    const spec = getRuntimeSpec(type);
    if (!spec) throw new Error(`不支持的运行环境类型: ${type}`);
    const key = `${spec.type}@${String(version).trim()}`;
    if (activeRuntimeKeys.has(key)) {
      throw new Error(`运行环境 ${key} 正在被运行中的服务占用，请先停止相关服务后再卸载`);
    }
    const targetDir = this.getInstallDir(spec.type, version);
    if (!fsSync.existsSync(targetDir)) {
      return { removed: false, key };
    }
    await fs.rm(targetDir, { recursive: true, force: true });
    this._sizeCache.clear();
    return { removed: true, key };
  }
}
