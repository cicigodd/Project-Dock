import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { maskEnv, normalizeProject, slugify } from './store.mjs';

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

const HEAVY_DIR_NAMES = new Set([
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.next',
  '.nuxt',
  'target',
  'release',
  '.turbo',
  '.parcel-cache'
]);

function runTar(args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('tar', args, { windowsHide: true, ...opts });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (d) => (stdout += d.toString('utf8')));
    child.stderr?.on('data', (d) => (stderr += d.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`tar 失败 (exit ${code}): ${(stderr || stdout).slice(0, 400)}`));
    });
  });
}

function isSafeSegment(name) {
  const s = String(name || '').trim();
  return Boolean(s) && !s.includes('..') && !s.includes('/') && !s.includes('\\') && !s.includes(':');
}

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

export function exportMigrationBundle(store, { includeSecrets = false, projectIds = null } = {}) {
  const settings = store.getSettings();
  const portableSettings = {};
  for (const k of PORTABLE_SETTING_KEYS) {
    portableSettings[k] = settings[k];
  }
  if (includeSecrets) {
    portableSettings.mcpToken = settings.mcpToken;
  }

  let allProjects = store.listProjects();
  if (Array.isArray(projectIds) && projectIds.length > 0) {
    const idSet = new Set(projectIds);
    allProjects = allProjects.filter((p) => idSet.has(p.id));
  }

  const projects = allProjects.map((p) => ({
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
    archiveMode: 'config',
    version: '1.0.0',
    exportedAt: new Date().toISOString(),
    sourceUserHome: os.homedir(),
    includeSecrets: Boolean(includeSecrets),
    settings: portableSettings,
    requiredRuntimes: Array.from(runtimeMap.values()),
    includedRuntimes: [],
    projects
  };
}

async function copyDirFiltered(srcDir, dstDir, { excludeHeavyDirs = true, includeGit = true } = {}) {
  await fs.mkdir(dstDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const ent of entries) {
    if (ent.name === '.git' && !includeGit) continue;
    if (excludeHeavyDirs && ent.isDirectory() && HEAVY_DIR_NAMES.has(ent.name)) continue;
    const srcPath = path.join(srcDir, ent.name);
    const dstPath = path.join(dstDir, ent.name);
    if (ent.isDirectory()) {
      await copyDirFiltered(srcPath, dstPath, { excludeHeavyDirs, includeGit });
    } else if (ent.isFile()) {
      await fs.copyFile(srcPath, dstPath);
    } else if (ent.isSymbolicLink()) {
      try {
        const linkTarget = await fs.readlink(srcPath);
        await fs.symlink(linkTarget, dstPath);
      } catch {
        // Ignore broken or privileged symlinks on Windows
      }
    }
  }
}

/**
 * Exports a complete portable archive (.dockpack.tar.gz) containing:
 * - manifest.json (projects config + settings)
 * - projects/<folderKey>/ (full project source directories, optionally excluding node_modules/.venv/etc.)
 * - runtimes/<type>/<version>/ (optional offline portable runtimes)
 */
export async function exportFullArchive(
  store,
  runtimeManager,
  {
    outputPath,
    projectIds = null,
    includeSecrets = false,
    excludeHeavyDirs = true,
    includeGit = true,
    includeRuntimes = false,
    onProgress
  } = {}
) {
  if (!outputPath || !String(outputPath).trim()) {
    throw new Error('请指定迁移包保存路径');
  }

  let absOut = path.resolve(String(outputPath).trim());
  if (!absOut.toLowerCase().endsWith('.tar.gz') && !absOut.toLowerCase().endsWith('.tgz')) {
    absOut = `${absOut}.dockpack.tar.gz`;
  }

  const bundle = exportMigrationBundle(store, { includeSecrets, projectIds });
  bundle.archiveMode = 'full';
  bundle.excludeHeavyDirs = Boolean(excludeHeavyDirs);
  bundle.includeGit = Boolean(includeGit);

  const stagingDir = await fs.mkdtemp(path.join(store.downloadsDir, 'export-pack-'));
  const projectsStage = path.join(stagingDir, 'projects');
  const runtimesStage = path.join(stagingDir, 'runtimes');
  await fs.mkdir(projectsStage, { recursive: true });

  try {
    const usedFolderNames = new Set();
    const archiveEntries = [];

    for (let i = 0; i < bundle.projects.length; i++) {
      const proj = bundle.projects[i];
      onProgress?.({
        phase: 'copying-projects',
        message: `正在整理项目源码 (${i + 1}/${bundle.projects.length}): ${proj.name}`,
        percent: Math.round(((i + 0.5) / Math.max(1, bundle.projects.length)) * 55)
      });

      const baseFolder = slugify(path.basename(proj.rootDir) || proj.id, proj.id);
      let archiveFolder = baseFolder;
      let n = 2;
      while (usedFolderNames.has(archiveFolder)) {
        archiveFolder = `${baseFolder}-${n++}`;
      }
      usedFolderNames.add(archiveFolder);

      if (fsSync.existsSync(proj.rootDir) && fsSync.statSync(proj.rootDir).isDirectory()) {
        await copyDirFiltered(proj.rootDir, path.join(projectsStage, archiveFolder), {
          excludeHeavyDirs,
          includeGit
        });
        proj._archiveFolder = archiveFolder;
        archiveEntries.push({ projectId: proj.id, archiveFolder, included: true });
      } else {
        proj._archiveFolder = null;
        archiveEntries.push({ projectId: proj.id, archiveFolder: null, included: false });
      }
    }

    const includedRuntimes = [];
    if (includeRuntimes && bundle.requiredRuntimes.length > 0) {
      await fs.mkdir(runtimesStage, { recursive: true });
      for (let i = 0; i < bundle.requiredRuntimes.length; i++) {
        const rt = bundle.requiredRuntimes[i];
        const info = await runtimeManager.resolveRuntime(rt.type, rt.version);
        if (!info) continue;
        onProgress?.({
          phase: 'copying-runtimes',
          message: `正在打包离线运行环境 (${i + 1}/${bundle.requiredRuntimes.length}): ${rt.key}`,
          percent: 55 + Math.round(((i + 0.5) / bundle.requiredRuntimes.length) * 20)
        });
        const dstRt = path.join(runtimesStage, rt.type, rt.version);
        await fs.mkdir(path.dirname(dstRt), { recursive: true });
        await fs.cp(info.rootDir, dstRt, { recursive: true });
        includedRuntimes.push(rt);
      }
    }

    bundle.includedRuntimes = includedRuntimes;
    await fs.writeFile(path.join(stagingDir, 'manifest.json'), JSON.stringify(bundle, null, 2), 'utf8');

    onProgress?.({
      phase: 'compressing',
      message: '正在压缩生成迁移归档包 (.dockpack.tar.gz)...',
      percent: 80
    });

    await fs.mkdir(path.dirname(absOut), { recursive: true });
    const tmpArchive = `${absOut}.${Date.now()}.part`;
    const tarItems = ['manifest.json', 'projects'];
    if (includedRuntimes.length > 0) tarItems.push('runtimes');

    await runTar(['-czf', tmpArchive, '-C', stagingDir, ...tarItems], { timeout: 600_000 });
    if (fsSync.existsSync(absOut)) await fs.rm(absOut, { force: true });
    await fs.rename(tmpArchive, absOut);

    const st = await fs.stat(absOut);
    onProgress?.({
      phase: 'completed',
      message: `迁移归档包已生成 (${(st.size / (1024 * 1024)).toFixed(1)} MB)`,
      percent: 100
    });

    return {
      outputPath: absOut,
      sizeBytes: st.size,
      projectsCount: bundle.projects.length,
      packedProjectsCount: archiveEntries.filter((e) => e.included).length,
      includedRuntimes
    };
  } finally {
    await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
  }
}

function transformProjects(rawProjects, { pathReplacements = [], targetProjectsDir = null } = {}) {
  return rawProjects.map((raw) => {
    const cloned = structuredClone(raw);
    if (targetProjectsDir && cloned._archiveFolder && isSafeSegment(cloned._archiveFolder)) {
      cloned.rootDir = path.join(path.resolve(targetProjectsDir), cloned._archiveFolder);
    } else {
      cloned.rootDir = remapWindowsPath(cloned.rootDir, pathReplacements);
    }
    if (Array.isArray(cloned.services)) {
      cloned.services = cloned.services.map((s) => ({
        ...s,
        cwd: s.cwd && path.isAbsolute(s.cwd) ? remapWindowsPath(s.cwd, pathReplacements) : s.cwd
      }));
    }
    const normalized = normalizeProject(cloned);
    if (cloned._archiveFolder) normalized._archiveFolder = cloned._archiveFolder;
    return normalized;
  });
}

export async function readManifestFromArchive(archivePath) {
  const abs = path.resolve(String(archivePath || ''));
  if (!fsSync.existsSync(abs)) throw new Error(`找不到迁移文件: ${abs}`);
  const { stdout } = await runTar(['-xOzf', abs, 'manifest.json'], { timeout: 30_000 });
  return JSON.parse(stdout);
}

export async function previewMigrationBundle(
  bundle,
  store,
  runtimeManager,
  { pathReplacements = [], targetProjectsDir = null } = {}
) {
  if (!bundle || bundle.schema !== MIGRATION_SCHEMA || !Array.isArray(bundle.projects)) {
    throw new Error('无效的迁移配置文件（请确认是由 Project Dock 导出的迁移包）');
  }

  const isFullArchive = bundle.archiveMode === 'full';
  const defaultTargetDir =
    targetProjectsDir || (isFullArchive ? store.getSettings().appsDir : null);

  const existingIds = new Set(store.listProjects().map((p) => p.id));
  const installedKeys = new Set((await runtimeManager.listInstalled()).map((i) => i.key));
  const includedRtKeys = new Set((bundle.includedRuntimes || []).map((r) => `${r.type}@${r.version}`));

  const transformed = transformProjects(bundle.projects, {
    pathReplacements,
    targetProjectsDir: isFullArchive ? defaultTargetDir : null
  });

  const missingMap = new Map();
  const projectPreviews = transformed.map((proj, idx) => {
    for (const s of proj.services) {
      for (const r of s.runtimes || []) {
        const key = `${r.type}@${r.version}`;
        if (!installedKeys.has(key) && !includedRtKeys.has(key) && !missingMap.has(key)) {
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
      hasBundledFiles: Boolean(bundle.projects[idx]?._archiveFolder),
      existsOnDisk: fsSync.existsSync(proj.rootDir),
      conflict: existingIds.has(proj.id)
    };
  });

  for (const r of bundle.requiredRuntimes || []) {
    if (!r?.type || !r?.version) continue;
    const key = `${r.type}@${r.version}`;
    if (!installedKeys.has(key) && !includedRtKeys.has(key) && !missingMap.has(key)) {
      missingMap.set(key, { type: r.type, version: r.version, key });
    }
  }

  return {
    archiveMode: isFullArchive ? 'full' : 'config',
    suggestedTargetDir: defaultTargetDir,
    exportedAt: bundle.exportedAt || null,
    sourceUserHome: bundle.sourceUserHome || '',
    includeSecrets: Boolean(bundle.includeSecrets),
    projectsCount: projectPreviews.length,
    conflictCount: projectPreviews.filter((p) => p.conflict).length,
    missingDirCount: projectPreviews.filter((p) => !p.existsOnDisk).length,
    projects: projectPreviews,
    includedRuntimes: bundle.includedRuntimes || [],
    missingRuntimes: Array.from(missingMap.values()),
    hasSettings: Boolean(bundle.settings && typeof bundle.settings === 'object')
  };
}

export async function inspectMigrationFile(filePath, store, runtimeManager, opts = {}) {
  const abs = path.resolve(String(filePath || ''));
  if (!fsSync.existsSync(abs)) throw new Error(`找不到迁移文件: ${abs}`);
  const isTar = abs.toLowerCase().endsWith('.tar.gz') || abs.toLowerCase().endsWith('.tgz');
  const bundle = isTar
    ? await readManifestFromArchive(abs)
    : JSON.parse(await fs.readFile(abs, 'utf8'));
  const st = await fs.stat(abs);
  const preview = await previewMigrationBundle(bundle, store, runtimeManager, opts);
  return {
    filePath: abs,
    fileSizeBytes: st.size,
    isArchive: isTar || preview.archiveMode === 'full',
    bundle: isTar ? null : bundle,
    preview
  };
}

export async function applyMigrationBundle(
  bundle,
  store,
  runtimeManager,
  {
    pathReplacements = [],
    conflictStrategy = 'overwrite',
    importSettings = true,
    autoInstallMissingRuntimes = false
  } = {}
) {
  const preview = await previewMigrationBundle(bundle, store, runtimeManager, { pathReplacements });
  const existingIds = new Set(store.listProjects().map((p) => p.id));
  const transformed = transformProjects(bundle.projects, { pathReplacements });

  let importedCount = 0;
  let skippedCount = 0;

  for (const proj of transformed) {
    delete proj._archiveFolder;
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
    restoredRuntimes: [],
    missingRuntimes: preview.missingRuntimes,
    startedRuntimeDownloads
  };
}

/**
 * Restores a full .dockpack.tar.gz archive:
 * extracts bundled project source directories into targetProjectsDir,
 * optionally restores bundled offline runtimes into runtimesDir,
 * registers all projects in store, and optionally triggers downloads for remaining missing runtimes.
 */
export async function importMigrationFile(
  filePath,
  store,
  runtimeManager,
  {
    targetProjectsDir,
    pathReplacements = [],
    conflictStrategy = 'overwrite',
    importSettings = true,
    restoreIncludedRuntimes = true,
    autoInstallMissingRuntimes = false,
    onProgress
  } = {}
) {
  const abs = path.resolve(String(filePath || ''));
  if (!fsSync.existsSync(abs)) throw new Error(`找不到迁移文件: ${abs}`);
  const isTar = abs.toLowerCase().endsWith('.tar.gz') || abs.toLowerCase().endsWith('.tgz');

  if (!isTar) {
    const bundle = JSON.parse(await fs.readFile(abs, 'utf8'));
    return await applyMigrationBundle(bundle, store, runtimeManager, {
      pathReplacements,
      conflictStrategy,
      importSettings,
      autoInstallMissingRuntimes
    });
  }

  const absTargetRoot = path.resolve(targetProjectsDir || store.getSettings().appsDir);
  const extractDir = await fs.mkdtemp(path.join(store.downloadsDir, 'import-pack-'));

  try {
    onProgress?.({ phase: 'extracting', message: '正在解压迁移归档包...', percent: 25 });
    await runTar(['-xzf', abs, '-C', extractDir], { timeout: 600_000 });

    const manifestPath = path.join(extractDir, 'manifest.json');
    if (!fsSync.existsSync(manifestPath)) {
      throw new Error('迁移包缺少 manifest.json');
    }
    const bundle = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    if (bundle.schema !== MIGRATION_SCHEMA || !Array.isArray(bundle.projects)) {
      throw new Error('迁移包 manifest 格式无效');
    }

    // 1. Restore bundled offline runtimes first (if present & enabled)
    const restoredRuntimes = [];
    if (restoreIncludedRuntimes && Array.isArray(bundle.includedRuntimes)) {
      for (const rt of bundle.includedRuntimes) {
        if (!isSafeSegment(rt?.type) || !isSafeSegment(rt?.version)) continue;
        const srcRt = path.join(extractDir, 'runtimes', rt.type, rt.version);
        if (!fsSync.existsSync(srcRt)) continue;
        const already = await runtimeManager.resolveRuntime(rt.type, rt.version);
        if (already) continue;

        onProgress?.({ phase: 'restoring-runtimes', message: `正在恢复离线运行环境: ${rt.type}@${rt.version}`, percent: 50 });
        const dstRt = runtimeManager.getInstallDir(rt.type, rt.version);
        await fs.mkdir(path.dirname(dstRt), { recursive: true });
        await fs.cp(srcRt, dstRt, { recursive: true });
        restoredRuntimes.push(`${rt.type}@${rt.version}`);
      }
    }

    // 2. Restore bundled project directories safely into targetProjectsDir
    await fs.mkdir(absTargetRoot, { recursive: true });
    const existingIds = new Set(store.listProjects().map((p) => p.id));
    const transformed = transformProjects(bundle.projects, {
      pathReplacements,
      targetProjectsDir: absTargetRoot
    });

    let importedCount = 0;
    let skippedCount = 0;

    for (let i = 0; i < transformed.length; i++) {
      const proj = transformed[i];
      const folderKey = proj._archiveFolder;
      delete proj._archiveFolder;

      if (existingIds.has(proj.id) && conflictStrategy === 'skip') {
        skippedCount++;
        continue;
      }

      if (folderKey && isSafeSegment(folderKey)) {
        const srcProjDir = path.join(extractDir, 'projects', folderKey);
        if (fsSync.existsSync(srcProjDir)) {
          onProgress?.({
            phase: 'restoring-projects',
            message: `正在还原项目文件 (${i + 1}/${transformed.length}): ${proj.name}`,
            percent: 60 + Math.round(((i + 0.5) / Math.max(1, transformed.length)) * 30)
          });
          const dstProjDir = path.resolve(proj.rootDir);
          if (!dstProjDir.startsWith(absTargetRoot)) {
            throw new Error(`非法目标目录: ${dstProjDir}`);
          }
          if (fsSync.existsSync(dstProjDir) && conflictStrategy === 'overwrite') {
            await fs.rm(dstProjDir, { recursive: true, force: true });
          }
          await fs.cp(srcProjDir, dstProjDir, { recursive: true });
          proj.deployMode = 'managed';
          proj.deployedAt = new Date().toISOString();
        }
      }

      await store.upsertProject(proj);
      importedCount++;
    }

    // 3. Import portable settings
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

    // 4. Download remaining missing runtimes if requested
    const postPreview = await previewMigrationBundle(bundle, store, runtimeManager, {
      targetProjectsDir: absTargetRoot
    });
    const startedRuntimeDownloads = [];
    if (autoInstallMissingRuntimes && postPreview.missingRuntimes.length > 0) {
      for (const rt of postPreview.missingRuntimes) {
        try {
          await runtimeManager.installRuntime({ type: rt.type, version: rt.version, wait: false });
          startedRuntimeDownloads.push(rt.key);
        } catch {}
      }
    }

    onProgress?.({ phase: 'completed', message: '整包迁移还原完成', percent: 100 });

    return {
      importedCount,
      skippedCount,
      targetProjectsDir: absTargetRoot,
      settingsImported,
      restoredRuntimes,
      missingRuntimes: postPreview.missingRuntimes,
      startedRuntimeDownloads
    };
  } finally {
    await fs.rm(extractDir, { recursive: true, force: true }).catch(() => {});
  }
}
