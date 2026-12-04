import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { maskEnv } from './store.mjs';
import { detectProjectDirectory } from './project-detector.mjs';
import { deployProjectToDock } from './deployer.mjs';

function okJson(payload) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }]
  };
}

function errText(err) {
  return {
    isError: true,
    content: [{ type: 'text', text: err?.message || String(err) }]
  };
}

function sanitizeProjectForMcp(project) {
  if (!project) return null;
  return {
    ...project,
    services: (project.services || []).map((s) => ({
      ...s,
      env: maskEnv(s.env)
    }))
  };
}

export function createDockMcpServer(daemon) {
  const server = new McpServer({
    name: 'project-dock',
    version: '1.0.0'
  });

  const wrap = (toolName, handler) => async (args = {}) => {
    const start = Date.now();
    try {
      const result = await handler(args);
      daemon.recordMcpCall({
        tool: toolName,
        args,
        ok: true,
        durationMs: Date.now() - start
      });
      return okJson(result);
    } catch (err) {
      daemon.recordMcpCall({
        tool: toolName,
        args,
        ok: false,
        durationMs: Date.now() - start,
        error: err?.message || String(err)
      });
      return errText(err);
    }
  };

  // --- Runtime Hub Tools (3) ---

  server.registerTool(
    'list_runtimes',
    {
      description: 'List installed isolated runtimes (Node, Python, Java, Maven, Go), disk usage, active download tasks, and available downloadable catalog versions.',
      inputSchema: {
        type: z.enum(['node', 'python', 'java', 'maven', 'go']).optional().describe('Optional filter by runtime type')
      }
    },
    wrap('list_runtimes', async ({ type }) => {
      const overview = await daemon.runtimeManager.getOverview();
      if (!type) return overview;
      return {
        runtimesDir: overview.runtimesDir,
        installed: overview.installed.filter((i) => i.type === type),
        catalog: overview.catalog.filter((c) => c.type === type),
        tasks: overview.tasks.filter((t) => t.type === type)
      };
    })
  );

  server.registerTool(
    'install_runtime',
    {
      description: 'Download and install an isolated portable runtime (no host environment dependency). Supports Node, Python, Java (Temurin), Maven, and Go.',
      inputSchema: {
        type: z.enum(['node', 'python', 'java', 'maven', 'go']).describe('Runtime type'),
        version: z.string().min(1).describe('Version string from catalog (e.g. 20.18.3, 3.12.9, 17, 3.9.9, 1.24.0)'),
        mirrorMode: z.enum(['china', 'official', 'custom']).optional().describe('Optional mirror mode override'),
        wait: z.boolean().optional().default(true).describe('Wait for download and extraction to finish before returning')
      }
    },
    wrap('install_runtime', async ({ type, version, mirrorMode, wait = true }) => {
      return await daemon.runtimeManager.installRuntime({ type, version, mirrorMode, wait });
    })
  );

  server.registerTool(
    'uninstall_runtime',
    {
      description: 'Uninstall an isolated runtime version from disk. Refuses if currently used by a running service.',
      inputSchema: {
        type: z.enum(['node', 'python', 'java', 'maven', 'go']).describe('Runtime type'),
        version: z.string().min(1).describe('Installed version to remove')
      }
    },
    wrap('uninstall_runtime', async ({ type, version }) => {
      const active = daemon.processManager.getActiveRuntimeKeys();
      return await daemon.runtimeManager.uninstallRuntime(type, version, active);
    })
  );

  // --- Project & Fullstack Provisioning Tools (6) ---

  server.registerTool(
    'detect_project',
    {
      description: 'Scan a local directory to auto-detect single-service or separated frontend/backend topology, required isolated runtimes, install/build/start commands, and missing runtimes.',
      inputSchema: {
        rootDir: z.string().min(1).describe('Absolute path to the project root folder')
      }
    },
    wrap('detect_project', async ({ rootDir }) => {
      return await detectProjectDirectory(rootDir, daemon.runtimeManager);
    })
  );

  server.registerTool(
    'list_projects',
    {
      description: 'List all managed projects and their services with live status, bound isolated runtimes, PIDs, real listening ports, URLs, and auto-start flags.',
      inputSchema: {
        status: z.enum(['running', 'stopped', 'starting', 'partial', 'crashed']).optional(),
        group: z.string().optional()
      }
    },
    wrap('list_projects', async ({ status, group }) => {
      await daemon.processManager.refreshPorts().catch(() => {});
      let list = daemon.processManager.listProjectsWithState().map(sanitizeProjectForMcp);
      if (status) list = list.filter((p) => p.status === status);
      if (group) list = list.filter((p) => p.group === group);
      return { count: list.length, projects: list };
    })
  );

  server.registerTool(
    'get_project',
    {
      description: 'Get complete configuration and live runtime state for one project (with sensitive env values masked).',
      inputSchema: {
        projectId: z.string().min(1)
      }
    },
    wrap('get_project', async ({ projectId }) => {
      await daemon.processManager.refreshPorts().catch(() => {});
      const project = daemon.store.getProject(projectId);
      if (!project) throw new Error(`项目不存在: ${projectId}`);
      return sanitizeProjectForMcp(daemon.processManager.getProjectWithState(project));
    })
  );

  server.registerTool(
    'upsert_project',
    {
      description: 'Create or update a project configuration (single service or multi-service frontend+backend separated project, process mode or built-in static+reverse-proxy mode).',
      inputSchema: {
        project: z.record(z.any()).describe('Project config object (id?, name, rootDir, group?, autoStart?, services: [{ id, name, role, cwd, mode, command, installCommand, buildCommand, staticDir, spaFallback, proxyRules, runtimes, isolation, dependsOn, expectedPort, env, autoRestart }])')
      }
    },
    wrap('upsert_project', async ({ project }) => {
      const saved = await daemon.store.upsertProject(project);
      daemon.broadcast('projects-changed', { projectId: saved.id });
      return sanitizeProjectForMcp(daemon.processManager.getProjectWithState(saved));
    })
  );

  server.registerTool(
    'deploy_project',
    {
      description: 'Deploy packaged artifacts (or build from source then copy artifacts) into Project Dock managed appsDir so the running project is completely isolated from future source code edits.',
      inputSchema: {
        project: z.record(z.any()).describe('Project draft or existing project config (sourceDir or rootDir points to the artifact/source folder)'),
        buildFromSource: z.boolean().optional().default(false).describe('Run each service buildCommand in sourceDir before copying packaged artifacts into appsDir'),
        installDepsAfterDeploy: z.boolean().optional().default(false).describe('Run installCommand inside the deployed managed folder after copying')
      }
    },
    wrap('deploy_project', async ({ project, buildFromSource = false, installDepsAfterDeploy = false }) => {
      const saved = await deployProjectToDock({
        store: daemon.store,
        runtimeManager: daemon.runtimeManager,
        processManager: daemon.processManager,
        projectInput: project,
        buildFromSource,
        installDepsAfterDeploy
      });
      daemon.broadcast('projects-changed', { projectId: saved.id, deployed: true });
      return sanitizeProjectForMcp(daemon.processManager.getProjectWithState(saved));
    })
  );

  server.registerTool(
    'remove_project',
    {
      description: 'Remove a project entry from Project Dock. Never deletes source files on disk.',
      inputSchema: {
        projectId: z.string().min(1),
        stopIfRunning: z.boolean().optional().default(true)
      }
    },
    wrap('remove_project', async ({ projectId, stopIfRunning = true }) => {
      const existing = daemon.store.getProject(projectId);
      if (!existing) throw new Error(`项目不存在: ${projectId}`);
      if (stopIfRunning) {
        await daemon.processManager.stopProject(projectId);
      }
      const removed = await daemon.store.removeProject(projectId);
      daemon.broadcast('projects-changed', { projectId, removed: true });
      return { removed, projectId };
    })
  );

  server.registerTool(
    'prepare_project_deps',
    {
      description: 'Install dependencies (creating isolated Python venv if applicable) or build frontend assets inside the service bound isolated runtime.',
      inputSchema: {
        projectId: z.string().min(1),
        serviceId: z.string().optional().describe('Optional single service ID; omit to prepare all services'),
        action: z.enum(['install', 'build']).optional().default('install')
      }
    },
    wrap('prepare_project_deps', async ({ projectId, serviceId, action = 'install' }) => {
      return await daemon.processManager.prepareService(projectId, { serviceId, action });
    })
  );

  // --- Process Orchestration & Logs Tools (4) ---

  server.registerTool(
    'start_project',
    {
      description: 'Start an entire project (in dependency order, e.g. backend then frontend) or a specific serviceId. Supports waitForPort to wait until real listening ports are detected.',
      inputSchema: {
        projectId: z.string().min(1),
        serviceId: z.string().optional(),
        waitForPort: z.boolean().optional().default(true),
        timeoutSec: z.number().int().min(3).max(120).optional().default(25)
      }
    },
    wrap('start_project', async ({ projectId, serviceId, waitForPort = true, timeoutSec = 25 }) => {
      const state = await daemon.processManager.startProject(projectId, {
        serviceId,
        waitForPort,
        timeoutSec
      });
      const recentLogs = daemon.processManager.getLogs(projectId, { serviceId, lines: 25 });
      return {
        project: sanitizeProjectForMcp(state),
        recentLogs: recentLogs.map((l) => `[${l.serviceId}/${l.stream}] ${l.text}`)
      };
    })
  );

  server.registerTool(
    'stop_project',
    {
      description: 'Stop an entire project or a specific serviceId, cleanly killing the entire Windows process tree and releasing ports.',
      inputSchema: {
        projectId: z.string().min(1),
        serviceId: z.string().optional()
      }
    },
    wrap('stop_project', async ({ projectId, serviceId }) => {
      const state = await daemon.processManager.stopProject(projectId, { serviceId });
      return sanitizeProjectForMcp(state);
    })
  );

  server.registerTool(
    'restart_project',
    {
      description: 'Restart an entire project or a specific serviceId (e.g. restart only frontend after UI edits without touching backend).',
      inputSchema: {
        projectId: z.string().min(1),
        serviceId: z.string().optional(),
        waitForPort: z.boolean().optional().default(true),
        timeoutSec: z.number().int().min(3).max(120).optional().default(25)
      }
    },
    wrap('restart_project', async ({ projectId, serviceId, waitForPort = true, timeoutSec = 25 }) => {
      const state = await daemon.processManager.restartProject(projectId, {
        serviceId,
        waitForPort,
        timeoutSec
      });
      return sanitizeProjectForMcp(state);
    })
  );

  server.registerTool(
    'get_project_logs',
    {
      description: 'Read recent stdout/stderr logs for a project or specific service, with optional stream and keyword filtering.',
      inputSchema: {
        projectId: z.string().min(1),
        serviceId: z.string().optional(),
        lines: z.number().int().min(1).max(1000).optional().default(100),
        stream: z.enum(['all', 'stdout', 'stderr']).optional().default('all'),
        grep: z.string().optional()
      }
    },
    wrap('get_project_logs', async ({ projectId, serviceId, lines = 100, stream = 'all', grep }) => {
      const logs = daemon.processManager.getLogs(projectId, { serviceId, lines, stream, grep });
      return { count: logs.length, logs };
    })
  );

  // --- Ports & Autostart Tools (2) ---

  server.registerTool(
    'inspect_ports',
    {
      description: 'Inspect Windows TCP listening ports (either a specific port or all active dev ports), showing whether owned by a managed Project Dock service or an external process.',
      inputSchema: {
        port: z.number().int().min(1).max(65535).optional()
      }
    },
    wrap('inspect_ports', async ({ port }) => {
      return await daemon.portScanner.inspectPorts({
        port: port ?? null,
        managedEntries: daemon.processManager.getManagedPortEntries(),
        force: true
      });
    })
  );

  server.registerTool(
    'set_autostart',
    {
      description: 'Toggle project autoStart (starts when Project Dock launches) and/or desktop app Windows login auto-start.',
      inputSchema: {
        projectId: z.string().optional(),
        projectAutoStart: z.boolean().optional(),
        appAutoStart: z.boolean().optional()
      }
    },
    wrap('set_autostart', async ({ projectId, projectAutoStart, appAutoStart }) => {
      const result = {};
      if (projectId && projectAutoStart !== undefined) {
        const proj = daemon.store.getProject(projectId);
        if (!proj) throw new Error(`项目不存在: ${projectId}`);
        proj.autoStart = Boolean(projectAutoStart);
        await daemon.store.upsertProject(proj);
        daemon.broadcast('projects-changed', { projectId });
        result.project = { id: proj.id, autoStart: proj.autoStart };
      }
      if (appAutoStart !== undefined) {
        const applied = await daemon.setAppAutoStart(Boolean(appAutoStart));
        result.appAutoStart = applied;
      }
      if (Object.keys(result).length === 0) {
        result.appAutoStart = daemon.store.getSettings().autoStartApp;
        result.autoStartProjects = daemon.store
          .listProjects()
          .filter((p) => p.autoStart)
          .map((p) => ({ id: p.id, name: p.name }));
      }
      return result;
    })
  );

  // --- Read-Only MCP Resources (3) ---

  server.registerResource(
    'projects-overview',
    'dock://projects',
    { description: 'Live overview of all managed projects, services, and listening ports', mimeType: 'application/json' },
    async (uri) => {
      await daemon.processManager.refreshPorts().catch(() => {});
      const data = daemon.processManager.listProjectsWithState().map(sanitizeProjectForMcp);
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] };
    }
  );

  server.registerResource(
    'runtimes-overview',
    'dock://runtimes',
    { description: 'Installed isolated runtimes and downloadable catalog', mimeType: 'application/json' },
    async (uri) => {
      const data = await daemon.runtimeManager.getOverview();
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] };
    }
  );

  server.registerResource(
    'project-logs',
    new ResourceTemplate('dock://projects/{projectId}/logs', {
      list: async () => ({
        resources: daemon.store.listProjects().map((p) => ({
          uri: `dock://projects/${p.id}/logs`,
          name: `${p.name} Logs`,
          mimeType: 'text/plain'
        }))
      })
    }),
    { description: 'Recent logs for a specific managed project', mimeType: 'text/plain' },
    async (uri, { projectId }) => {
      const logs = daemon.processManager.getLogs(String(projectId), { lines: 200 });
      const text = logs.map((l) => `${l.ts} [${l.serviceId}/${l.stream}] ${l.text}`).join('\n');
      return { contents: [{ uri: uri.href, mimeType: 'text/plain', text }] };
    }
  );

  return server;
}
