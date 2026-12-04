import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { matchCatalogVersion } from './runtime-catalog.mjs';
import { slugify } from './store.mjs';

const IGNORE_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', '.venv', 'venv', 'env', '__pycache__',
  'dist', 'build', 'out', 'target', 'release', '.next', '.nuxt', '.idea', '.vscode', 'logs', 'data'
]);

const FRONTEND_DEPS = [
  'vite', 'vue', 'react', 'next', 'nuxt', 'svelte', '@angular/core', 'astro',
  'webpack', '@vue/cli-service', 'react-scripts', 'solid-js', 'preact'
];

const FRONTEND_DIR_HINTS = new Set(['frontend', 'front', 'web', 'client', 'ui', 'admin', 'portal', 'h5', 'app']);
const BACKEND_DIR_HINTS = new Set(['backend', 'back', 'server', 'api', 'service', 'services', 'core']);

async function readTextIfExists(filePath) {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

async function readJsonIfExists(filePath) {
  const txt = await readTextIfExists(filePath);
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {
    return null;
  }
}

function detectNodePort(allDeps, scripts) {
  const devScript = String(scripts?.dev || scripts?.serve || scripts?.start || '');
  const portMatch = devScript.match(/(?:--port|-p|PORT=)\s*=?\s*(\d{2,5})/i);
  if (portMatch) return Number(portMatch[1]);
  if (allDeps.vite) return 5173;
  if (allDeps.next || allDeps.nuxt || allDeps['react-scripts']) return 3000;
  if (allDeps['@angular/core']) return 4200;
  if (allDeps.astro) return 4321;
  if (allDeps['@vue/cli-service']) return 8080;
  return 3000;
}

async function detectSingleDir(dirPath, relPath, installedByType) {
  const dirName = relPath === '.' ? path.basename(dirPath) : path.basename(relPath);
  const hintLower = dirName.toLowerCase();

  // 0. Already-packaged Java JAR (e.g. app.jar without pom.xml)
  const topFiles = await fs.readdir(dirPath).catch(() => []);
  const runnableJars = topFiles.filter(
    (f) =>
      f.endsWith('.jar') &&
      !f.endsWith('-sources.jar') &&
      !f.endsWith('-javadoc.jar') &&
      !f.endsWith('-plain.jar')
  );
  if (runnableJars.length > 0 && !fsSync.existsSync(path.join(dirPath, 'pom.xml'))) {
    const javaVer = matchCatalogVersion('java', '17', installedByType.java || []);
    return {
      id: slugify(relPath === '.' ? 'backend' : relPath, 'jar'),
      name: relPath === '.' ? dirName : `Java 服务 (${dirName})`,
      role: 'backend',
      cwd: relPath,
      sourceCwd: relPath,
      artifactPath: '',
      buildBeforeDeploy: false,
      mode: 'process',
      command: `java -jar "${runnableJars[0]}"`,
      installCommand: '',
      buildCommand: '',
      staticDir: '.',
      spaFallback: true,
      proxyRules: [],
      runtimes: javaVer ? [{ type: 'java', version: javaVer }] : [],
      isolation: 'strict',
      useProjectVenv: false,
      dependsOn: [],
      expectedPort: 8080,
      healthCheckUrl: null,
      env: {},
      autoRestart: false,
      detectedFramework: 'java-jar-artifact',
      detectedVersionHint: null
    };
  }

  // 1. Node.js (Frontend or Node Backend)
  const pkgPath = path.join(dirPath, 'package.json');
  const pkg = await readJsonIfExists(pkgPath);
  if (pkg) {
    const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const scripts = pkg.scripts || {};
    const hasFrontendDep = FRONTEND_DEPS.some((d) => Boolean(allDeps[d]));
    const isFrontend = hasFrontendDep || FRONTEND_DIR_HINTS.has(hintLower);

    let pm = 'npm';
    if (fsSync.existsSync(path.join(dirPath, 'pnpm-lock.yaml'))) pm = 'pnpm';
    else if (fsSync.existsSync(path.join(dirPath, 'yarn.lock'))) pm = 'yarn';

    const nvmrc = (await readTextIfExists(path.join(dirPath, '.nvmrc')))
      || (await readTextIfExists(path.join(dirPath, '.node-version')))
      || pkg.engines?.node
      || '';
    const nodeVer = matchCatalogVersion('node', nvmrc.trim(), installedByType.node || []);

    const runPrefix = pm === 'npm' ? 'npm run' : pm;
    let command = '';
    if (scripts.dev) command = `${runPrefix} dev`;
    else if (scripts['start:dev']) command = `${runPrefix} start:dev`;
    else if (scripts.serve) command = `${runPrefix} serve`;
    else if (scripts.start) command = pm === 'npm' ? 'npm start' : `${pm} start`;
    else if (pkg.main) command = `node ${pkg.main}`;
    else command = 'npm run dev';

    const installCommand = pm === 'npm' ? 'npm install' : `${pm} install`;
    const buildCommand = scripts.build ? `${runPrefix} build` : '';
    const staticDir = allDeps['react-scripts'] ? 'build' : allDeps.next ? 'out' : 'dist';

    return {
      id: slugify(relPath === '.' ? (isFrontend ? 'frontend' : 'backend') : relPath, 'node'),
      name: relPath === '.' ? (pkg.name || dirName) : `${isFrontend ? '前端' : '服务'} (${dirName})`,
      role: isFrontend ? 'frontend' : 'backend',
      cwd: relPath,
      mode: 'process',
      command,
      installCommand,
      buildCommand,
      staticDir,
      spaFallback: true,
      proxyRules: [],
      runtimes: nodeVer ? [{ type: 'node', version: nodeVer }] : [],
      isolation: 'strict',
      useProjectVenv: false,
      dependsOn: [],
      expectedPort: detectNodePort(allDeps, scripts),
      healthCheckUrl: null,
      env: {},
      autoRestart: false,
      detectedFramework: hasFrontendDep
        ? FRONTEND_DEPS.find((d) => Boolean(allDeps[d]))
        : 'nodejs',
      detectedVersionHint: nvmrc.trim() || null
    };
  }

  // 2. Python
  const pyProjectTxt = await readTextIfExists(path.join(dirPath, 'pyproject.toml'));
  const reqTxt = await readTextIfExists(path.join(dirPath, 'requirements.txt'));
  const hasManagePy = fsSync.existsSync(path.join(dirPath, 'manage.py'));
  const hasAppPy = fsSync.existsSync(path.join(dirPath, 'app.py'));
  const hasMainPy = fsSync.existsSync(path.join(dirPath, 'main.py'));
  const hasServerPy = fsSync.existsSync(path.join(dirPath, 'server.py'));

  if (pyProjectTxt || reqTxt || hasManagePy || hasAppPy || hasMainPy || hasServerPy) {
    let pyHint = (await readTextIfExists(path.join(dirPath, '.python-version')))
      || (await readTextIfExists(path.join(dirPath, 'runtime.txt')))
      || '';
    if (!pyHint && pyProjectTxt) {
      const m = pyProjectTxt.match(/requires-python\s*=\s*["']([^"']+)["']/i);
      if (m) pyHint = m[1];
    }
    pyHint = pyHint.replace(/^python-/i, '').trim();
    const pyVer = matchCatalogVersion('python', pyHint, installedByType.python || []);

    const combinedDeps = `${pyProjectTxt || ''}\n${reqTxt || ''}`.toLowerCase();
    let command = 'python main.py';
    let expectedPort = 8000;
    let framework = 'python';

    if (hasManagePy || combinedDeps.includes('django')) {
      framework = 'django';
      command = 'python manage.py runserver 127.0.0.1:8000';
      expectedPort = 8000;
    } else if (combinedDeps.includes('fastapi') || combinedDeps.includes('uvicorn')) {
      framework = 'fastapi';
      const entry = hasMainPy ? 'main:app' : hasAppPy ? 'app:app' : 'main:app';
      command = `python -m uvicorn ${entry} --reload --host 127.0.0.1 --port 8000`;
      expectedPort = 8000;
    } else if (combinedDeps.includes('streamlit')) {
      framework = 'streamlit';
      const entry = hasAppPy ? 'app.py' : hasMainPy ? 'main.py' : 'app.py';
      command = `python -m streamlit run ${entry} --server.port 8501`;
      expectedPort = 8501;
    } else if (combinedDeps.includes('flask')) {
      framework = 'flask';
      command = hasAppPy ? 'python app.py' : 'python -m flask run --port 5000';
      expectedPort = 5000;
    } else if (hasMainPy) {
      command = 'python main.py';
    } else if (hasAppPy) {
      command = 'python app.py';
    } else if (hasServerPy) {
      command = 'python server.py';
    }

    const installCommand = reqTxt
      ? 'pip install -r requirements.txt'
      : pyProjectTxt
        ? 'pip install -e .'
        : '';

    return {
      id: slugify(relPath === '.' ? 'backend' : relPath, 'python'),
      name: relPath === '.' ? dirName : `后端 (${dirName})`,
      role: 'backend',
      cwd: relPath,
      mode: 'process',
      command,
      installCommand,
      buildCommand: '',
      staticDir: 'dist',
      spaFallback: true,
      proxyRules: [],
      runtimes: pyVer ? [{ type: 'python', version: pyVer }] : [],
      isolation: 'strict',
      useProjectVenv: true,
      dependsOn: [],
      expectedPort,
      healthCheckUrl: null,
      env: {},
      autoRestart: false,
      detectedFramework: framework,
      detectedVersionHint: pyHint || null
    };
  }

  // 3. Java (Maven / Gradle / JAR)
  const pomTxt = await readTextIfExists(path.join(dirPath, 'pom.xml'));
  const gradleTxt = (await readTextIfExists(path.join(dirPath, 'build.gradle')))
    || (await readTextIfExists(path.join(dirPath, 'build.gradle.kts')));

  if (pomTxt || gradleTxt) {
    let javaHint = '';
    if (pomTxt) {
      const m = pomTxt.match(/<(?:java\.version|maven\.compiler\.release|maven\.compiler\.source)>\s*([^<\s]+)\s*</i);
      if (m) javaHint = m[1];
    } else if (gradleTxt) {
      const m = gradleTxt.match(/(?:sourceCompatibility|JavaLanguageVersion\.of)\s*[=(]\s*['"]?(\d+)/i);
      if (m) javaHint = m[1];
    }
    const javaVer = matchCatalogVersion('java', javaHint, installedByType.java || []);
    const runtimes = [];
    if (javaVer) runtimes.push({ type: 'java', version: javaVer });

    let command = '';
    let installCommand = '';
    let buildCommand = '';
    if (pomTxt) {
      const hasMvnw = fsSync.existsSync(path.join(dirPath, 'mvnw.cmd'));
      if (!hasMvnw) {
        const mvnVer = matchCatalogVersion('maven', '', installedByType.maven || []);
        if (mvnVer) runtimes.push({ type: 'maven', version: mvnVer });
      }
      const mvnBin = hasMvnw ? 'mvnw.cmd' : 'mvn';
      command = pomTxt.includes('spring-boot') ? `${mvnBin} spring-boot:run` : `${mvnBin} exec:java`;
      installCommand = `${mvnBin} dependency:resolve`;
      buildCommand = `${mvnBin} package -DskipTests`;
    } else {
      const hasGradlew = fsSync.existsSync(path.join(dirPath, 'gradlew.bat'));
      const gBin = hasGradlew ? 'gradlew.bat' : 'gradle';
      command = gradleTxt.includes('spring') ? `${gBin} bootRun` : `${gBin} run`;
      buildCommand = `${gBin} build -x test`;
    }

    return {
      id: slugify(relPath === '.' ? 'backend' : relPath, 'java'),
      name: relPath === '.' ? dirName : `Java 服务 (${dirName})`,
      role: 'backend',
      cwd: relPath,
      mode: 'process',
      command,
      installCommand,
      buildCommand,
      staticDir: 'dist',
      spaFallback: true,
      proxyRules: [],
      runtimes,
      isolation: 'strict',
      useProjectVenv: false,
      dependsOn: [],
      expectedPort: 8080,
      healthCheckUrl: null,
      env: {},
      autoRestart: false,
      detectedFramework: pomTxt ? 'java-maven' : 'java-gradle',
      detectedVersionHint: javaHint || null
    };
  }

  // 4. Go
  const goModTxt = await readTextIfExists(path.join(dirPath, 'go.mod'));
  if (goModTxt) {
    const m = goModTxt.match(/^go\s+([0-9.]+)/m);
    const goHint = m ? m[1] : '';
    const goVer = matchCatalogVersion('go', goHint, installedByType.go || []);
    return {
      id: slugify(relPath === '.' ? 'backend' : relPath, 'go'),
      name: relPath === '.' ? dirName : `Go 服务 (${dirName})`,
      role: 'backend',
      cwd: relPath,
      mode: 'process',
      command: 'go run .',
      installCommand: 'go mod download',
      buildCommand: 'go build .',
      staticDir: 'dist',
      spaFallback: true,
      proxyRules: [],
      runtimes: goVer ? [{ type: 'go', version: goVer }] : [],
      isolation: 'strict',
      useProjectVenv: false,
      dependsOn: [],
      expectedPort: 8080,
      healthCheckUrl: null,
      env: {},
      autoRestart: false,
      detectedFramework: 'go',
      detectedVersionHint: goHint || null
    };
  }

  // 5. Pure Static HTML site (or already-built dist/ folder with index.html)
  if (fsSync.existsSync(path.join(dirPath, 'index.html'))) {
    return {
      id: slugify(relPath === '.' ? 'static-web' : relPath, 'static'),
      name: relPath === '.' ? `${dirName} (静态前端)` : `静态前端 (${dirName})`,
      role: 'static',
      cwd: relPath,
      sourceCwd: relPath,
      artifactPath: '.',
      buildBeforeDeploy: false,
      mode: 'static',
      command: '',
      installCommand: '',
      buildCommand: '',
      staticDir: '.',
      spaFallback: true,
      proxyRules: [],
      runtimes: [],
      isolation: 'strict',
      useProjectVenv: false,
      dependsOn: [],
      expectedPort: 8080,
      healthCheckUrl: null,
      env: {},
      autoRestart: false,
      detectedFramework: 'static-artifact',
      detectedVersionHint: null
    };
  }

  // 6. Compiled Windows executable (.exe) artifact
  const exes = topFiles.filter((f) => f.toLowerCase().endsWith('.exe'));
  if (exes.length === 1) {
    return {
      id: slugify(relPath === '.' ? 'app' : relPath, 'bin'),
      name: relPath === '.' ? dirName : `二进制服务 (${dirName})`,
      role: 'backend',
      cwd: relPath,
      sourceCwd: relPath,
      artifactPath: '',
      buildBeforeDeploy: false,
      mode: 'process',
      command: `.\\"${exes[0]}"`,
      installCommand: '',
      buildCommand: '',
      staticDir: '.',
      spaFallback: true,
      proxyRules: [],
      runtimes: [],
      isolation: 'strict',
      useProjectVenv: false,
      dependsOn: [],
      expectedPort: 8080,
      healthCheckUrl: null,
      env: {},
      autoRestart: false,
      detectedFramework: 'native-exe',
      detectedVersionHint: null
    };
  }

  return null;
}

/**
 * Scans a project root directory and returns a complete Project draft.
 * Automatically detects both single-service projects AND separated frontend/backend projects.
 */
export async function detectProjectDirectory(rootDir, runtimeManager) {
  const absRoot = path.resolve(String(rootDir || ''));
  if (!fsSync.existsSync(absRoot) || !fsSync.statSync(absRoot).isDirectory()) {
    throw new Error(`目录不存在或不是文件夹: ${absRoot}`);
  }

  const installed = runtimeManager ? await runtimeManager.listInstalled() : [];
  const installedByType = {};
  const installedKeys = new Set();
  for (const item of installed) {
    installedKeys.add(item.key);
    installedByType[item.type] = installedByType[item.type] || [];
    installedByType[item.type].push(item.version);
  }

  // Scan depth-1 subdirectories (plus apps/* and packages/* if monorepo)
  const subServices = [];
  const entries = await fs.readdir(absRoot, { withFileTypes: true });
  for (const ent of entries) {
    if (!ent.isDirectory() || IGNORE_DIRS.has(ent.name) || ent.name.startsWith('.')) continue;
    const subAbs = path.join(absRoot, ent.name);
    if (ent.name === 'apps' || ent.name === 'packages') {
      try {
        const nested = await fs.readdir(subAbs, { withFileTypes: true });
        for (const nEnt of nested) {
          if (!nEnt.isDirectory() || IGNORE_DIRS.has(nEnt.name) || nEnt.name.startsWith('.')) continue;
          const rel = path.join(ent.name, nEnt.name).replace(/\\/g, '/');
          const found = await detectSingleDir(path.join(subAbs, nEnt.name), rel, installedByType);
          if (found) subServices.push(found);
        }
      } catch {}
    } else {
      const found = await detectSingleDir(subAbs, ent.name, installedByType);
      if (found) subServices.push(found);
    }
  }

  const rootService = await detectSingleDir(absRoot, '.', installedByType);

  let services = [];
  let topology = 'single';

  // Prefer separated multi-service layout if >= 2 services found in subdirectories,
  // OR if root has no app (e.g., workspace folder containing backend/ and frontend/)
  const hasFrontendSub = subServices.some((s) => s.role === 'frontend' || s.role === 'static');
  const hasBackendSub = subServices.some((s) => s.role === 'backend');

  if (subServices.length >= 2 || (!rootService && subServices.length >= 1)) {
    services = subServices;
    topology = hasFrontendSub && hasBackendSub ? 'fullstack-separated' : subServices.length > 1 ? 'multi-service' : 'single';
  } else if (rootService) {
    // Also check if root is backend and there's a frontend/ subdir (very common fullstack pattern!)
    if (subServices.length === 1 && rootService.role !== subServices[0].role) {
      services = [rootService, subServices[0]];
      topology = 'fullstack-separated';
    } else {
      services = [rootService];
      topology = 'single';
    }
  }

  // Sort backend services before frontend services and auto-wire dependencies + proxy rules
  const roleOrder = { backend: 0, worker: 1, custom: 2, frontend: 3, static: 4 };
  services.sort((a, b) => (roleOrder[a.role] ?? 5) - (roleOrder[b.role] ?? 5));

  const primaryBackend = services.find((s) => s.role === 'backend');
  if (primaryBackend) {
    for (const svc of services) {
      if (svc.id !== primaryBackend.id && (svc.role === 'frontend' || svc.role === 'static')) {
        svc.dependsOn = [{ serviceId: primaryBackend.id, waitFor: 'port' }];
        svc.proxyRules = [
          {
            prefix: '/api',
            target: `service:${primaryBackend.id}`,
            stripPrefix: false
          }
        ];
      }
    }
  }

  // Collect missing runtimes across all detected services
  const missingMap = new Map();
  for (const svc of services) {
    for (const rt of svc.runtimes || []) {
      const key = `${rt.type}@${rt.version}`;
      if (!installedKeys.has(key) && !missingMap.has(key)) {
        missingMap.set(key, { type: rt.type, version: rt.version, key });
      }
    }
  }

  const projectName = path.basename(absRoot);
  return {
    topology,
    draft: {
      id: slugify(projectName, 'proj'),
      name: projectName,
      description:
        topology === 'fullstack-separated'
          ? `前后端分离项目 (${services.map((s) => s.detectedFramework || s.role).join(' + ')})`
          : services[0]?.detectedFramework
            ? `自动识别: ${services[0].detectedFramework}`
            : '',
      group: topology === 'fullstack-separated' ? '全栈项目' : services[0]?.role === 'frontend' ? '前端项目' : '后端项目',
      deployMode: 'managed',
      sourceDir: absRoot,
      rootDir: absRoot,
      autoStart: false,
      services
    },
    missingRuntimes: Array.from(missingMap.values())
  };
}
