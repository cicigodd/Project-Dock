import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import { spawn } from 'node:child_process';

function getMinimalWindowsPath() {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  return [
    path.join(sysRoot, 'System32'),
    sysRoot,
    path.join(sysRoot, 'System32', 'Wbem'),
    path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0')
  ];
}

export function resolveServiceCwd(project, service) {
  if (!service?.cwd || service.cwd === '.') return path.resolve(project.rootDir);
  return path.isAbsolute(service.cwd) ? path.resolve(service.cwd) : path.resolve(project.rootDir, service.cwd);
}

export function resolveServiceVenvDir(store, project, service) {
  const svcCwd = resolveServiceCwd(project, service);
  const localDotVenv = path.join(svcCwd, '.venv');
  if (fsSync.existsSync(path.join(localDotVenv, 'Scripts', 'python.exe'))) {
    return localDotVenv;
  }
  return path.join(store.venvsDir, `${project.id}__${service.id}`);
}

export function interpolateEnvTemplates(envMap, siblingPorts = {}) {
  const out = {};
  for (const [key, rawVal] of Object.entries(envMap || {})) {
    const val = String(rawVal).replace(/\$\{services\.([^.}]+)\.(port|url)\}/g, (match, svcId, prop) => {
      const info = siblingPorts[svcId];
      if (!info) return match;
      if (prop === 'port' && info.port) return String(info.port);
      if (prop === 'url' && info.url) return String(info.url);
      return match;
    });
    out[key] = val;
  }
  return out;
}

/**
 * Builds an isolated process environment for a service using its bound managed runtimes.
 * In 'strict' mode (default), host Node/Python/Java/Go PATH entries are excluded completely.
 */
export async function buildServiceEnv({ store, runtimeManager, project, service, siblingPorts = {} }) {
  const settings = store.getSettings();
  const svcCwd = resolveServiceCwd(project, service);
  const resolvedRuntimes = [];
  const missingRuntimes = [];

  for (const binding of service.runtimes || []) {
    const info = await runtimeManager.resolveRuntime(binding.type, binding.version);
    if (!info) {
      missingRuntimes.push(`${binding.type}@${binding.version}`);
    } else {
      resolvedRuntimes.push(info);
    }
  }

  if (missingRuntimes.length > 0) {
    throw new Error(`服务「${service.name}」缺少已安装的隔离运行环境: ${missingRuntimes.join(', ')}，请先在运行环境中心下载`);
  }

  // Start from essential Windows system vars (preserve TEMP, USERPROFILE, SystemRoot, etc.)
  const baseEnv = {};
  const preserveKeys = [
    'SystemRoot', 'SYSTEMROOT', 'COMSPEC', 'ComSpec', 'WINDIR', 'windir',
    'TEMP', 'TMP', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
    'PROGRAMDATA', 'ProgramData', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE',
    'OS', 'PATHEXT', 'COMPUTERNAME', 'USERNAME', 'SystemDrive', 'SYSTEMDRIVE'
  ];

  if (service.isolation === 'hybrid') {
    Object.assign(baseEnv, process.env);
  } else {
    for (const [k, v] of Object.entries(process.env)) {
      if (preserveKeys.some((pk) => pk.toLowerCase() === k.toLowerCase())) {
        baseEnv[k] = v;
      }
    }
  }

  // Always neutralize host Python/Java/Go overrides in strict mode
  if (service.isolation !== 'hybrid') {
    for (const k of Object.keys(baseEnv)) {
      if (/^(PYTHONHOME|PYTHONPATH|VIRTUAL_ENV|CONDA_PREFIX|JAVA_HOME|JRE_HOME|MAVEN_HOME|M2_HOME|GOROOT|NODE_HOME|NVM_HOME|NVM_SYMLINK)$/i.test(k)) {
        delete baseEnv[k];
      }
    }
  }

  const prependPath = [];
  let pythonRuntime = null;
  let venvDir = null;

  for (const rt of resolvedRuntimes) {
    if (rt.type === 'node') {
      prependPath.push(path.join(svcCwd, 'node_modules', '.bin'));
      prependPath.push(...rt.binDirs);
      baseEnv.NODE_HOME = rt.rootDir;
      baseEnv.npm_config_cache = path.join(store.cacheDir, 'npm');
      baseEnv.COREPACK_HOME = path.join(store.cacheDir, 'corepack');
      if (settings.injectPackageMirrors && settings.mirrorMode === 'china') {
        baseEnv.npm_config_registry = 'https://registry.npmmirror.com';
      }
    } else if (rt.type === 'python') {
      pythonRuntime = rt;
      if (service.useProjectVenv) {
        venvDir = resolveServiceVenvDir(store, project, service);
        const venvScripts = path.join(venvDir, 'Scripts');
        if (fsSync.existsSync(path.join(venvScripts, 'python.exe'))) {
          prependPath.push(venvScripts);
          baseEnv.VIRTUAL_ENV = venvDir;
        }
      }
      prependPath.push(...rt.binDirs);
      baseEnv.PYTHONIOENCODING = 'utf-8';
      baseEnv.PYTHONUTF8 = '1';
      baseEnv.PIP_CACHE_DIR = path.join(store.cacheDir, 'pip');
      if (settings.injectPackageMirrors && settings.mirrorMode === 'china') {
        baseEnv.PIP_INDEX_URL = 'https://pypi.tuna.tsinghua.edu.cn/simple';
      }
    } else if (rt.type === 'java') {
      baseEnv.JAVA_HOME = rt.rootDir;
      prependPath.push(...rt.binDirs);
    } else if (rt.type === 'maven') {
      baseEnv.MAVEN_HOME = rt.rootDir;
      baseEnv.M2_HOME = rt.rootDir;
      prependPath.push(...rt.binDirs);
    } else if (rt.type === 'go') {
      baseEnv.GOROOT = rt.rootDir;
      baseEnv.GOPATH = path.join(store.cacheDir, 'gopath');
      baseEnv.GOMODCACHE = path.join(store.cacheDir, 'gomod');
      prependPath.push(...rt.binDirs);
      if (settings.injectPackageMirrors && settings.mirrorMode === 'china') {
        baseEnv.GOPROXY = 'https://goproxy.cn,direct';
      }
    }
  }

  // Always enforce UTF-8 friendly defaults
  baseEnv.PYTHONIOENCODING = baseEnv.PYTHONIOENCODING || 'utf-8';
  baseEnv.FORCE_COLOR = '0';

  const basePathParts =
    service.isolation === 'hybrid'
      ? String(process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean)
      : getMinimalWindowsPath();

  const dedupedPath = Array.from(new Set([...prependPath.filter(Boolean), ...basePathParts]));
  delete baseEnv.Path;
  delete baseEnv.path;
  baseEnv.PATH = dedupedPath.join(path.delimiter);

  // Merge user-defined service env (with sibling port interpolation)
  const customEnv = interpolateEnvTemplates(service.env, siblingPorts);
  Object.assign(baseEnv, customEnv);

  return {
    env: baseEnv,
    cwd: svcCwd,
    resolvedRuntimes,
    pythonRuntime,
    venvDir
  };
}

/**
 * Ensures an isolated Python virtual environment exists using the bound managed python.exe.
 */
export async function ensurePythonVenv({ store, runtimeManager, project, service, onLog }) {
  const binding = (service.runtimes || []).find((r) => r.type === 'python');
  if (!binding || !service.useProjectVenv) return null;

  const rt = await runtimeManager.resolveRuntime('python', binding.version);
  if (!rt) throw new Error(`未找到已安装的 Python ${binding.version}`);

  const venvDir = resolveServiceVenvDir(store, project, service);
  const venvPython = path.join(venvDir, 'Scripts', 'python.exe');
  if (fsSync.existsSync(venvPython)) {
    return venvDir;
  }

  await fs.mkdir(path.dirname(venvDir), { recursive: true });
  onLog?.(`[Project Dock] 正在使用隔离 Python ${binding.version} 创建独立虚拟环境: ${venvDir}\n`);

  await new Promise((resolve, reject) => {
    const child = spawn(rt.exePath, ['-m', 'venv', venvDir], {
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONHOME: '',
        PYTHONPATH: '',
        PYTHONIOENCODING: 'utf-8'
      }
    });
    child.stdout?.on('data', (d) => onLog?.(d.toString('utf8')));
    child.stderr?.on('data', (d) => onLog?.(d.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`创建 Python 虚拟环境失败 (exit ${code})`));
    });
  });

  return venvDir;
}
