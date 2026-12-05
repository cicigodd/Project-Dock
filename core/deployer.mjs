import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { buildServiceEnv } from './env-builder.mjs';
import { normalizeProject } from './store.mjs';

const SKIP_ON_DEPLOY = new Set([
  '.git',
  '.svn',
  '.hg',
  '.idea',
  '.vscode',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.venv',
  'venv'
]);

async function copyDirClean(srcDir, dstDir, { skipNodeModules = false } = {}) {
  await fs.mkdir(dstDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const ent of entries) {
    if (SKIP_ON_DEPLOY.has(ent.name)) continue;
    if (skipNodeModules && ent.name === 'node_modules') continue;
    const s = path.join(srcDir, ent.name);
    const d = path.join(dstDir, ent.name);
    if (ent.isDirectory()) {
      await copyDirClean(s, d, { skipNodeModules });
    } else if (ent.isFile()) {
      await fs.copyFile(s, d);
    }
  }
}

function runShell(cmd, { cwd, env, onLog }) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, { cwd, env, shell: true, windowsHide: true });
    let tail = '';
    const onChunk = (buf) => {
      const txt = buf.toString('utf8');
      tail = (tail + txt).slice(-4000);
      onLog?.(txt);
    };
    child.stdout?.on('data', onChunk);
    child.stderr?.on('data', onChunk);
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(tail);
      else reject(new Error(`构建命令执行失败 (code ${code}): ${tail.slice(-500)}`));
    });
  });
}

function findRunnableJar(dirPath) {
  const candidates = [dirPath, path.join(dirPath, 'target'), path.join(dirPath, 'build', 'libs')];
  for (const c of candidates) {
    if (!fsSync.existsSync(c)) continue;
    try {
      const files = fsSync
        .readdirSync(c)
        .filter((f) => f.endsWith('.jar') && !f.endsWith('-sources.jar') && !f.endsWith('-javadoc.jar') && !f.endsWith('-plain.jar') && !f.endsWith('.jar.original'));
      if (files.length > 0) {
        return path.join(c, files[0]);
      }
    } catch {}
  }
  return null;
}

function findBuiltStaticDir(svcSourceDir, svc) {
  const candidates = [
    svc.artifactPath ? path.resolve(svcSourceDir, svc.artifactPath) : null,
    svc.staticDir && svc.staticDir !== '.' ? path.resolve(svcSourceDir, svc.staticDir) : null,
    path.join(svcSourceDir, 'dist'),
    path.join(svcSourceDir, 'build'),
    path.join(svcSourceDir, 'out')
  ].filter(Boolean);

  for (const c of candidates) {
    if (fsSync.existsSync(path.join(c, 'index.html'))) {
      return c;
    }
  }
  if (fsSync.existsSync(path.join(svcSourceDir, 'index.html'))) {
    return svcSourceDir;
  }
  return null;
}

function rewriteJarCommand(command, jarName) {
  const raw = String(command || '').trim();
  if (raw && /\s-jar\s+/i.test(raw)) {
    return raw.replace(/(-jar\s+)(?:"[^"]+"|'[^']+'|\S+)/i, `$1"${jarName}"`);
  }
  return `java -jar "${jarName}"`;
}

async function copyJavaExternalConfigs(dirs, svcDeployDir) {
  const seen = new Set();
  for (const dir of dirs) {
    if (!dir) continue;
    const resolved = path.resolve(dir);
    if (seen.has(resolved) || !fsSync.existsSync(resolved)) continue;
    seen.add(resolved);
    const entries = await fs.readdir(resolved, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      const src = path.join(resolved, ent.name);
      const dst = path.join(svcDeployDir, ent.name);
      if (ent.isDirectory() && ent.name.toLowerCase() === 'config') {
        await copyDirClean(src, dst, { skipNodeModules: true });
      } else if (ent.isFile() && /^application([.-].+)?\.(ya?ml|properties)$/i.test(ent.name)) {
        await fs.copyFile(src, dst);
      }
    }
  }
}

/**
 * Deploys packaged artifacts (or builds from source then copies artifacts) into
 * Project Dock's own isolated `apps/<project-id>/` directory so subsequent source
 * edits NEVER affect the running project!
 */
export async function deployProjectToDock({
  store,
  runtimeManager,
  processManager,
  projectInput,
  buildFromSource = false,
  installDepsAfterDeploy = false,
  onLog
}) {
  const normalized = normalizeProject(projectInput);
  const appsDir = store.getSettings().appsDir;
  const deployRoot = path.resolve(appsDir, normalized.id);
  const rawSourceBase = path.resolve(normalized.sourceDir || normalized.rootDir);
  const sourceBase =
    fsSync.existsSync(rawSourceBase) && fsSync.statSync(rawSourceBase).isDirectory()
      ? rawSourceBase
      : fsSync.existsSync(deployRoot) && fsSync.statSync(deployRoot).isDirectory()
        ? deployRoot
        : null;
  if (!sourceBase) {
    throw new Error(`源项目/产物目录不存在: ${rawSourceBase}`);
  }
  const stagingRoot = await fs.mkdtemp(path.join(store.downloadsDir, `deploy-${normalized.id}-`));

  // Stop running instance first if updating an existing project
  if (store.getProject(normalized.id)) {
    await processManager.stopProject(normalized.id).catch(() => {});
  }

  const deployedServices = [];

  try {
    for (const svc of normalized.services) {
      const srcSub = svc.sourceCwd || svc.cwd || '.';
      let svcSourceDir = path.isAbsolute(srcSub) ? path.resolve(srcSub) : path.resolve(sourceBase, srcSub);
      if (!fsSync.existsSync(svcSourceDir) && fsSync.existsSync(deployRoot)) {
        const existingDeployed = path.resolve(deployRoot, svc.cwd || '.');
        if (fsSync.existsSync(existingDeployed)) svcSourceDir = existingDeployed;
      }
      if (!fsSync.existsSync(svcSourceDir)) {
        throw new Error(`服务「${svc.name}」的源目录不存在: ${svcSourceDir}`);
      }

      const svcDeployRel = normalized.services.length === 1 ? '.' : svc.id;
      const svcDeployDir = svcDeployRel === '.' ? stagingRoot : path.join(stagingRoot, svcDeployRel);
      await fs.mkdir(svcDeployDir, { recursive: true });

      const nextSvc = {
        ...svc,
        sourceCwd: srcSub,
        cwd: svcDeployRel
      };

      // Optional build step in source directory before copying artifacts
      if ((buildFromSource || svc.buildBeforeDeploy) && svc.buildCommand) {
        onLog?.(`[Deploy] 正在源目录构建服务「${svc.name}」: ${svc.buildCommand}\n`);
        const builtEnv = await buildServiceEnv({
          store,
          runtimeManager,
          project: { ...normalized, rootDir: sourceBase },
          service: { ...svc, cwd: srcSub }
        });
        await runShell(svc.buildCommand, {
          cwd: svcSourceDir,
          env: builtEnv.env,
          onLog
        });
      }

      // 1. Frontend / Static artifact deployment -> copy ONLY built static files & serve via built-in static + proxy!
      const builtStatic = (svc.mode === 'static' || svc.role === 'static' || (svc.role === 'frontend' && (buildFromSource || svc.buildBeforeDeploy || svc.artifactPath)))
        ? findBuiltStaticDir(svcSourceDir, svc)
        : null;

      if (builtStatic) {
        onLog?.(`[Deploy] 复制前端打包产物 -> ${svcDeployDir} (来自 ${builtStatic})\n`);
        await copyDirClean(builtStatic, svcDeployDir, { skipNodeModules: true });
        nextSvc.mode = 'static';
        nextSvc.staticDir = '.';
        // Static served frontend doesn't need Node runtime at runtime
        if (svc.mode === 'static') {
          nextSvc.runtimes = svc.runtimes || [];
        }
        deployedServices.push(nextSvc);
        continue;
      }

      // 2. Java JAR artifact deployment -> copy runnable .jar + sibling external configs & preserve JVM/Spring args!
      const isJava = svc.runtimes.some((r) => r.type === 'java') || svc.command.includes('java -jar') || svc.command.includes('spring-boot');
      const foundJar = isJava ? findRunnableJar(svcSourceDir) : null;
      if (foundJar) {
        const jarName = path.basename(foundJar);
        onLog?.(`[Deploy] 复制 Java 打包产物 ${jarName} -> ${svcDeployDir}\n`);
        await fs.copyFile(foundJar, path.join(svcDeployDir, jarName));
        await copyJavaExternalConfigs([path.dirname(foundJar), svcSourceDir], svcDeployDir);
        nextSvc.mode = 'process';
        nextSvc.command = rewriteJarCommand(svc.command, jarName);
        // Strip maven from runtime bindings since deployed JAR only needs Java
        nextSvc.runtimes = svc.runtimes.filter((r) => r.type !== 'maven');
        deployedServices.push(nextSvc);
        continue;
      }

      // 3. Explicit artifactPath or clean packaged directory copy (Node/Python/Go/compiled binaries)
      const copySource = svc.artifactPath
        ? path.resolve(svcSourceDir, svc.artifactPath)
        : svcSourceDir;
      if (!fsSync.existsSync(copySource)) {
        throw new Error(`找不到指定的打包产物路径: ${copySource}`);
      }

      const st = fsSync.statSync(copySource);
      if (st.isFile()) {
        const fileName = path.basename(copySource);
        await fs.copyFile(copySource, path.join(svcDeployDir, fileName));
      } else {
        // Keep node_modules if user is importing an already-packaged Node bundle that has node_modules and didn't request fresh install for this service
        const keepNodeModules = !(installDepsAfterDeploy && svc.installCommand) && fsSync.existsSync(path.join(copySource, 'node_modules'));
        onLog?.(`[Deploy] 部署服务文件「${svc.name}」到母座隔离目录...\n`);
        await copyDirClean(copySource, svcDeployDir, { skipNodeModules: !keepNodeModules });
      }
      deployedServices.push(nextSvc);
    }

    // Atomically move staging -> appsDir/<project-id>
    await fs.mkdir(appsDir, { recursive: true });
    if (fsSync.existsSync(deployRoot)) {
      await fs.rm(deployRoot, { recursive: true, force: true });
    }
    try {
      await fs.rename(stagingRoot, deployRoot);
    } catch (err) {
      if (err.code === 'EXDEV') {
        await fs.cp(stagingRoot, deployRoot, { recursive: true });
      } else {
        throw err;
      }
    }

    const saved = await store.upsertProject({
      ...normalized,
      deployMode: 'managed',
      sourceDir: sourceBase,
      rootDir: deployRoot,
      deployedAt: new Date().toISOString(),
      services: deployedServices
    });

    if (installDepsAfterDeploy) {
      await processManager.prepareService(saved.id, { action: 'install' });
    }

    return saved;
  } finally {
    await fs.rm(stagingRoot, { recursive: true, force: true }).catch(() => {});
  }
}

export async function removeManagedAppFiles(store, project) {
  if (!project || project.deployMode !== 'managed') return false;
  const appsDir = path.resolve(store.getSettings().appsDir);
  const target = path.resolve(project.rootDir);
  // Strict safety guard: ONLY delete if target is strictly inside appsDir! Never touch user source dirs.
  if (target.startsWith(`${appsDir}${path.sep}`) && fsSync.existsSync(target)) {
    await fs.rm(target, { recursive: true, force: true });
    return true;
  }
  return false;
}
