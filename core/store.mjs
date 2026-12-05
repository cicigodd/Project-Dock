import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const SENSITIVE_KEY_RE = /(key|secret|token|password|passwd|pwd|credential|auth|private)/i;

export function resolveDefaultDataDir() {
  if (process.env.PROJECT_DOCK_DATA_DIR) {
    return path.resolve(process.env.PROJECT_DOCK_DATA_DIR);
  }
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), '.project-dock');
  return path.join(base, 'ProjectDock');
}

export function maskEnv(env = {}) {
  const out = {};
  for (const [k, v] of Object.entries(env || {})) {
    out[k] = SENSITIVE_KEY_RE.test(k) ? '***REDACTED***' : v;
  }
  return out;
}

export function slugify(input, fallback = 'item') {
  const clean = String(input || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || `${fallback}-${crypto.randomBytes(3).toString('hex')}`;
}

export function normalizeService(raw, idx = 0) {
  const role = ['frontend', 'backend', 'static', 'worker', 'custom'].includes(raw?.role)
    ? raw.role
    : 'custom';
  const mode = raw?.mode === 'static' ? 'static' : 'process';
  const id = slugify(raw?.id || raw?.name || `service-${idx + 1}`, `svc-${idx + 1}`);
  const runtimes = Array.isArray(raw?.runtimes)
    ? raw.runtimes
        .filter((r) => r && r.type && r.version)
        .map((r) => ({ type: String(r.type).toLowerCase(), version: String(r.version).trim() }))
    : [];
  const dependsOn = Array.isArray(raw?.dependsOn)
    ? raw.dependsOn
        .map((d) =>
          typeof d === 'string'
            ? { serviceId: d, waitFor: 'port' }
            : d && d.serviceId
              ? {
                  serviceId: String(d.serviceId),
                  waitFor: ['port', 'health', 'started'].includes(d.waitFor) ? d.waitFor : 'port'
                }
              : null
        )
        .filter(Boolean)
    : [];
  const proxyRules = Array.isArray(raw?.proxyRules)
    ? raw.proxyRules
        .filter((r) => r && r.prefix && r.target)
        .map((r) => ({
          prefix: String(r.prefix).startsWith('/') ? String(r.prefix) : `/${r.prefix}`,
          target: String(r.target).trim(),
          stripPrefix: Boolean(r.stripPrefix)
        }))
    : [];

  return {
    id,
    name: String(raw?.name || id).trim(),
    role,
    cwd: String(raw?.cwd ?? '.').trim() || '.',
    sourceCwd: String(raw?.sourceCwd ?? raw?.cwd ?? '.').trim() || '.',
    artifactPath: String(raw?.artifactPath ?? '').trim(),
    buildBeforeDeploy: Boolean(raw?.buildBeforeDeploy),
    mode,
    command: String(raw?.command ?? '').trim(),
    installCommand: String(raw?.installCommand ?? '').trim(),
    buildCommand: String(raw?.buildCommand ?? '').trim(),
    staticDir: String(raw?.staticDir ?? (mode === 'static' ? '.' : 'dist')).trim() || '.',
    spaFallback: raw?.spaFallback !== undefined ? Boolean(raw.spaFallback) : true,
    proxyRules,
    runtimes,
    isolation: raw?.isolation === 'hybrid' ? 'hybrid' : 'strict',
    useProjectVenv: raw?.useProjectVenv !== undefined ? Boolean(raw.useProjectVenv) : true,
    dependsOn,
    expectedPort:
      raw?.expectedPort !== undefined && raw?.expectedPort !== null && raw?.expectedPort !== ''
        ? Number(raw.expectedPort)
        : null,
    healthCheckUrl: raw?.healthCheckUrl ? String(raw.healthCheckUrl).trim() : null,
    env: raw?.env && typeof raw.env === 'object' ? Object.fromEntries(Object.entries(raw.env).map(([k, v]) => [String(k), String(v)])) : {},
    autoRestart: Boolean(raw?.autoRestart)
  };
}

export function normalizeProject(raw) {
  const now = new Date().toISOString();
  const rootDir = path.resolve(String(raw?.rootDir || raw?.cwd || '.'));
  const name = String(raw?.name || path.basename(rootDir) || 'Untitled Project').trim();
  const id = slugify(raw?.id || name, 'proj');

  let services = Array.isArray(raw?.services) && raw.services.length > 0
    ? raw.services.map((s, i) => normalizeService(s, i))
    : [
        normalizeService(
          {
            id: 'main',
            name,
            role: raw?.role || 'custom',
            cwd: '.',
            mode: raw?.mode || 'process',
            command: raw?.command || '',
            installCommand: raw?.installCommand || '',
            buildCommand: raw?.buildCommand || '',
            staticDir: raw?.staticDir || 'dist',
            runtimes: raw?.runtimes || [],
            expectedPort: raw?.expectedPort ?? null,
            healthCheckUrl: raw?.healthCheckUrl ?? null,
            env: raw?.env || {},
            autoRestart: Boolean(raw?.autoRestart)
          },
          0
        )
      ];

  // Ensure service ids are unique within project
  const seen = new Set();
  services = services.map((svc, idx) => {
    let uniqueId = svc.id;
    let n = 2;
    while (seen.has(uniqueId)) {
      uniqueId = `${svc.id}-${n++}`;
    }
    seen.add(uniqueId);
    return uniqueId === svc.id ? svc : { ...svc, id: uniqueId };
  });

  return {
    id,
    name,
    description: String(raw?.description || '').trim(),
    group: String(raw?.group || '默认分组').trim() || '默认分组',
    deployMode: raw?.deployMode === 'linked' ? 'linked' : 'managed',
    sourceDir: raw?.sourceDir ? path.resolve(String(raw.sourceDir)) : '',
    rootDir,
    deployedAt: raw?.deployedAt || null,
    autoStart: Boolean(raw?.autoStart),
    createdAt: raw?.createdAt || now,
    updatedAt: now,
    services
  };
}

export class Store {
  constructor(dataDir = resolveDefaultDataDir()) {
    this.dataDir = path.resolve(dataDir);
    this.settingsFile = path.join(this.dataDir, 'settings.json');
    this.projectsFile = path.join(this.dataDir, 'projects.json');
    this.logsDir = path.join(this.dataDir, 'logs');
    this.cacheDir = path.join(this.dataDir, 'cache');
    this.downloadsDir = path.join(this.dataDir, 'downloads');
    this.venvsDir = path.join(this.dataDir, 'venvs');
    this._writeQueue = Promise.resolve();
    this.settings = null;
    this.projects = [];
  }

  async init() {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.mkdir(this.logsDir, { recursive: true });
    await fs.mkdir(this.cacheDir, { recursive: true });
    await fs.mkdir(this.downloadsDir, { recursive: true });
    await fs.mkdir(this.venvsDir, { recursive: true });

    this.settings = await this._loadSettings();
    await fs.mkdir(this.settings.runtimesDir, { recursive: true });
    await fs.mkdir(this.settings.appsDir, { recursive: true });
    this.projects = await this._loadProjects();
    return this;
  }

  _defaultSettings() {
    return {
      port: 18080,
      host: '127.0.0.1',
      runtimesDir: path.join(this.dataDir, 'runtimes'),
      appsDir: path.join(this.dataDir, 'apps'),
      mirrorMode: 'china', // 'china' | 'official' | 'custom'
      customMirrors: {},
      injectPackageMirrors: true,
      mcpAuthEnabled: false,
      mcpToken: crypto.randomBytes(20).toString('hex'),
      minimizeToTray: true,
      stopProjectsOnQuit: false,
      theme: 'dark',
      autoStartApp: false,
      allowLanStatic: false,
      groups: ['默认分组']
    };
  }

  _normalizeGroups(list) {
    const out = ['默认分组'];
    if (Array.isArray(list)) {
      for (const item of list) {
        const name = String(item || '').trim();
        if (name && name !== '全部' && !out.includes(name)) out.push(name);
      }
    }
    return out;
  }

  async _atomicWriteJson(filePath, data) {
    const task = this._writeQueue.then(async () => {
      const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      const payload = JSON.stringify(data, null, 2);
      await fs.writeFile(tmp, payload, 'utf8');
      await fs.rename(tmp, filePath);
    });
    this._writeQueue = task.catch(() => {});
    return task;
  }

  async _loadSettings() {
    const defaults = this._defaultSettings();
    if (!fsSync.existsSync(this.settingsFile)) {
      await this._atomicWriteJson(this.settingsFile, defaults);
      return defaults;
    }
    try {
      const raw = JSON.parse(await fs.readFile(this.settingsFile, 'utf8'));
      const merged = { ...defaults, ...raw };
      if (!merged.mcpToken) merged.mcpToken = defaults.mcpToken;
      if (!merged.runtimesDir) merged.runtimesDir = defaults.runtimesDir;
      if (!merged.appsDir) merged.appsDir = defaults.appsDir;
      merged.groups = this._normalizeGroups(merged.groups);
      return merged;
    } catch {
      return defaults;
    }
  }

  async _loadProjects() {
    if (!fsSync.existsSync(this.projectsFile)) {
      await this._atomicWriteJson(this.projectsFile, []);
      return [];
    }
    try {
      const raw = JSON.parse(await fs.readFile(this.projectsFile, 'utf8'));
      if (!Array.isArray(raw)) return [];
      return raw.map((p) => normalizeProject(p));
    } catch {
      return [];
    }
  }

  getSettings() {
    return { ...this.settings };
  }

  async updateSettings(patch) {
    const next = { ...this.settings };
    const allowed = [
      'port', 'host', 'runtimesDir', 'appsDir', 'mirrorMode', 'customMirrors',
      'injectPackageMirrors', 'mcpAuthEnabled', 'mcpToken',
      'minimizeToTray', 'stopProjectsOnQuit', 'theme', 'autoStartApp', 'allowLanStatic', 'groups'
    ];
    for (const key of allowed) {
      if (patch[key] !== undefined) next[key] = patch[key];
    }
    next.groups = this._normalizeGroups(next.groups);
    next.port = Number(next.port) || 18080;
    next.host = next.host || '127.0.0.1';
    next.runtimesDir = path.resolve(String(next.runtimesDir || path.join(this.dataDir, 'runtimes')));
    next.appsDir = path.resolve(String(next.appsDir || path.join(this.dataDir, 'apps')));
    await fs.mkdir(next.runtimesDir, { recursive: true });
    await fs.mkdir(next.appsDir, { recursive: true });
    this.settings = next;
    await this._atomicWriteJson(this.settingsFile, this.settings);
    return this.getSettings();
  }

  listProjects() {
    return this.projects.map((p) => structuredClone(p));
  }

  getProject(id) {
    const found = this.projects.find((p) => p.id === id);
    return found ? structuredClone(found) : null;
  }

  async upsertProject(raw) {
    const existing = raw?.id ? this.projects.find((p) => p.id === raw.id) : null;
    const normalized = normalizeProject({
      ...(existing || {}),
      ...raw,
      createdAt: existing?.createdAt || raw?.createdAt
    });
    const idx = this.projects.findIndex((p) => p.id === normalized.id);
    if (idx >= 0) {
      this.projects[idx] = normalized;
    } else {
      this.projects.push(normalized);
    }
    await this._atomicWriteJson(this.projectsFile, this.projects);
    return structuredClone(normalized);
  }

  async removeProject(id) {
    const idx = this.projects.findIndex((p) => p.id === id);
    if (idx < 0) return false;
    this.projects.splice(idx, 1);
    await this._atomicWriteJson(this.projectsFile, this.projects);
    return true;
  }
}
