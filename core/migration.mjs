import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { maskEnv, normalizeProject } from './store.mjs';

export const MIGRATION_SCHEMA = 'project-dock-migration/v1';

const PORTABLE_SETTING_KEYS = [
  'port',
  'mirrorMode',
  'customMirrors',
  'injectPackageMirrors',
  'mcpAuthEnabled',
  'minimizeToTray',
  'stopProjectsOnQuit',
  'theme',
  'allowLanStatic'
];

export function remapWindowsPath(inputPath, replacements = []) {
  if (!inputPath) return inputPath;
  let result = String(inputPath);
  for (const rule of replacements || []) {
    const from = String(rule?.from || '').trim().replace(/[\\/]+$/, '');
    const to = String(rule?.to || '').trim().replace(/[\\/]+$/, '');
    if (!from || !to) continue;
    const normRes = result.replace(/\//g, '\\');
    const normFrom = from.replace(/\//g, '\\');
    if (normRes.toLowerCase() === normFrom.toLowerCase()) {
      result = to;
    } else if (normRes.toLowerCase().startsWith(`${normFrom.toLowerCase()}\\`)) {
      result = `${to}${normRes.slice(normFrom.length)}`;
    }
  }
  return result;
}

export function exportMigrationBundle(store, { includeSecrets = false } = {}) {
  const settings = store.getSettings();
  const portableSettings = {};
  for (const k of PORTABLE_SETTING_KEYS) {
    portableSettings[k] = settings[k];
  }
  if (includeSecrets) {
    portableSettings.mcpToken = settings.mcpToken;
  }

  const projects = store.listProjects().map((p) => ({
    ...p,
    services: (p.services || []).map((s) => ({
      ...s,
      env: includeSecrets ? { ...(s.env || {}) } : maskEnv(s.env || {})
    }))
  }));

  const runtimeMap = new Map();
  for (const p of projects) {
    for (const s of p.services || []) {
      for (const r of s.runtimes || []) {
        const key = `${r.type}@${r.version}`;
        if (!runtimeMap.has(key)) {
          runtimeMap.set(key, { type: r.type, version: r.version, key });
        }
      }
    }
  }

  return {
    schema: MIGRATION_SCHEMA,
    version: '1.0.0',
    exportedAt: new Date().toISOString(),
    sourceUserHome: os.homedir(),
    includeSecrets: Boolean(includeSecrets),
    settings: portableSettings,
    requiredRuntimes: Array.from(runtimeMap.values()),
    projects
  };
}

function transformProjects(rawProjects, pathReplacements = []) {
  return rawProjects.map((raw) => {
    const cloned = structuredClone(raw);
    cloned.rootDir = remapWindowsPath(cloned.rootDir, pathReplacements);
    if (Array.isArray(cloned.services)) {
      cloned.services = cloned.services.map((s) => ({
        ...s,
        cwd: s.cwd && path.isAbsolute(s.cwd) ? remapWindowsPath(s.cwd, pathReplacements) : s.cwd
      }));
    }
    return normalizeProject(cloned);
  });
}

export async function previewMigrationBundle(bundle, store, runtimeManager, { pathReplacements = [] } = {}) {
  if (!bundle || bundle.schema !== MIGRATION_SCHEMA || !Array.isArray(bundle.projects)) {
    throw new Error('无效的迁移配置文件（请确认是由 Project Dock 导出的 JSON 文件）');
  }

  const existingIds = new Set(store.listProjects().map((p) => p.id));
  const installedKeys = new Set((await runtimeManager.listInstalled()).map((i) => i.key));
  const transformed = transformProjects(bundle.projects, pathReplacements);

  const missingMap = new Map();
  const projectPreviews = transformed.map((proj, idx) => {
    for (const s of proj.services) {
      for (const r of s.runtimes || []) {
        const key = `${r.type}@${r.version}`;
        if (!installedKeys.has(key) && !missingMap.has(key)) {
          missingMap.set(key, { type: r.type, version: r.version, key });
        }
      }
    }
    return {
      id: proj.id,
      name: proj.name,
      servicesCount: proj.services.length,
      oldRootDir: bundle.projects[idx]?.rootDir || proj.rootDir,
      newRootDir: proj.rootDir,
      existsOnDisk: fsSync.existsSync(proj.rootDir),
      conflict: existingIds.has(proj.id)
    };
  });

  // Also include any explicit requiredRuntimes listed in bundle
  for (const r of bundle.requiredRuntimes || []) {
    if (!r?.type || !r?.version) continue;
    const key = `${r.type}@${r.version}`;
    if (!installedKeys.has(key) && !missingMap.has(key)) {
      missingMap.set(key, { type: r.type, version: r.version, key });
    }
  }

  return {
    exportedAt: bundle.exportedAt || null,
    sourceUserHome: bundle.sourceUserHome || '',
    includeSecrets: Boolean(bundle.includeSecrets),
    projectsCount: projectPreviews.length,
    conflictCount: projectPreviews.filter((p) => p.conflict).length,
    missingDirCount: projectPreviews.filter((p) => !p.existsOnDisk).length,
    projects: projectPreviews,
    missingRuntimes: Array.from(missingMap.values()),
    hasSettings: Boolean(bundle.settings && typeof bundle.settings === 'object')
  };
}

export async function applyMigrationBundle(
  bundle,
  store,
  runtimeManager,
  {
    pathReplacements = [],
    conflictStrategy = 'overwrite', // 'overwrite' | 'skip'
    importSettings = true,
    autoInstallMissingRuntimes = false
  } = {}
) {
  const preview = await previewMigrationBundle(bundle, store, runtimeManager, { pathReplacements });
  const existingIds = new Set(store.listProjects().map((p) => p.id));
  const transformed = transformProjects(bundle.projects, pathReplacements);

  let importedCount = 0;
  let skippedCount = 0;

  for (const proj of transformed) {
    if (existingIds.has(proj.id) && conflictStrategy === 'skip') {
      skippedCount++;
      continue;
    }
    await store.upsertProject(proj);
    importedCount++;
  }

  let settingsImported = false;
  if (importSettings && bundle.settings && typeof bundle.settings === 'object') {
    const patch = {};
    for (const k of PORTABLE_SETTING_KEYS) {
      if (bundle.settings[k] !== undefined) patch[k] = bundle.settings[k];
    }
    if (bundle.includeSecrets && bundle.settings.mcpToken) {
      patch.mcpToken = bundle.settings.mcpToken;
    }
    if (Object.keys(patch).length > 0) {
      await store.updateSettings(patch);
      settingsImported = true;
    }
  }

  const startedRuntimeDownloads = [];
  if (autoInstallMissingRuntimes && preview.missingRuntimes.length > 0) {
    for (const rt of preview.missingRuntimes) {
      try {
        await runtimeManager.installRuntime({ type: rt.type, version: rt.version, wait: false });
        startedRuntimeDownloads.push(rt.key);
      } catch {}
    }
  }

  return {
    importedCount,
    skippedCount,
    settingsImported,
    missingRuntimes: preview.missingRuntimes,
    startedRuntimeDownloads
  };
}
