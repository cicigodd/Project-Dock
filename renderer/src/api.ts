import type {
  DockSettings,
  LogEntry,
  McpInfo,
  PortInspectItem,
  ProjectItem,
  RuntimeOverview
} from './types';

let baseUrl = 'http://127.0.0.1:18080';

export async function initApiClient() {
  if (window.dockBridge?.getBootstrap) {
    const info = await window.dockBridge.getBootstrap();
    baseUrl = info.apiBaseUrl;
    return info;
  }
  if (window.location.protocol.startsWith('http') && window.location.port !== '5179') {
    baseUrl = window.location.origin;
  }
  return { apiBaseUrl: baseUrl, mcpUrl: `${baseUrl}/mcp`, version: '1.0.0', isPackaged: false, platform: 'win32' };
}

export function getApiBaseUrl() {
  return baseUrl;
}

const STATUS_TEXT: Record<number, string> = {
  400: '请求参数有误',
  401: '未授权，请检查令牌',
  403: '没有权限',
  404: '请求的资源不存在',
  413: '请求内容过大',
  500: '服务内部错误，请稍后重试',
  502: '服务暂时不可用',
  503: '服务暂时不可用'
};

/** Error whose message is safe to show to users (backend text or our own friendly text). */
export class ApiError extends Error {}

/** Prefer backend/friendly message; fall back for raw JS/runtime errors. */
export function errMsg(err: unknown, fallback: string): string {
  return err instanceof ApiError && err.message ? err.message : fallback;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers || {})
      }
    });
  } catch {
    throw new ApiError('无法连接本地服务，请确认 Project Dock 已启动');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const backendMsg = typeof data.error === 'string' ? data.error : data.error?.message || data.message;
    throw new ApiError(backendMsg || STATUS_TEXT[res.status] || `请求失败（${res.status}）`);
  }
  return data as T;
}

export const api = {
  listProjects: () => request<{ projects: ProjectItem[] }>('/api/projects'),
  detectProject: (rootDir: string) =>
    request<{ topology: string; draft: ProjectItem; missingRuntimes: { type: string; version: string; key: string }[] }>(
      '/api/projects/detect',
      { method: 'POST', body: JSON.stringify({ rootDir }) }
    ),
  saveProject: (project: ProjectItem) =>
    request<{ project: ProjectItem }>('/api/projects', { method: 'POST', body: JSON.stringify(project) }),
  deployProject: (payload: {
    project: ProjectItem;
    buildFromSource?: boolean;
    installDepsAfterDeploy?: boolean;
  }) =>
    request<{ project: ProjectItem }>('/api/projects/deploy', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  redeployProject: (id: string, payload: { buildFromSource?: boolean; installDepsAfterDeploy?: boolean; restartAfter?: boolean } = {}) =>
    request<{ project: ProjectItem }>(`/api/projects/${encodeURIComponent(id)}/redeploy`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  deleteProject: (id: string) =>
    request<{ removed: boolean }>(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  startProject: (id: string, serviceId?: string) =>
    request<{ project: ProjectItem }>(`/api/projects/${encodeURIComponent(id)}/start`, {
      method: 'POST',
      body: JSON.stringify({ serviceId: serviceId || null, waitForPort: false })
    }),
  stopProject: (id: string, serviceId?: string) =>
    request<{ project: ProjectItem }>(`/api/projects/${encodeURIComponent(id)}/stop`, {
      method: 'POST',
      body: JSON.stringify({ serviceId: serviceId || null })
    }),
  restartProject: (id: string, serviceId?: string) =>
    request<{ project: ProjectItem }>(`/api/projects/${encodeURIComponent(id)}/restart`, {
      method: 'POST',
      body: JSON.stringify({ serviceId: serviceId || null, waitForPort: false })
    }),
  prepareProject: (id: string, serviceId: string | null, action: 'install' | 'build') =>
    request(`/api/projects/${encodeURIComponent(id)}/prepare`, {
      method: 'POST',
      body: JSON.stringify({ serviceId, action })
    }),
  openTerminal: (id: string, serviceId?: string) =>
    request(`/api/projects/${encodeURIComponent(id)}/terminal`, {
      method: 'POST',
      body: JSON.stringify({ serviceId })
    }),
  getLogs: (id: string, serviceId?: string | null, lines = 300) => {
    const q = new URLSearchParams({ lines: String(lines) });
    if (serviceId) q.set('serviceId', serviceId);
    return request<{ logs: LogEntry[] }>(`/api/projects/${encodeURIComponent(id)}/logs?${q.toString()}`);
  },
  clearLogs: (id: string, serviceId?: string | null) => {
    const q = serviceId ? `?serviceId=${encodeURIComponent(serviceId)}` : '';
    return request(`/api/projects/${encodeURIComponent(id)}/logs${q}`, { method: 'DELETE' });
  },
  getRuntimes: () => request<RuntimeOverview>('/api/runtimes'),
  installRuntime: (type: string, version: string, wait = false) =>
    request('/api/runtimes/install', {
      method: 'POST',
      body: JSON.stringify({ type, version, wait })
    }),
  cancelRuntime: (type: string, version: string) =>
    request('/api/runtimes/cancel', {
      method: 'POST',
      body: JSON.stringify({ type, version })
    }),
  uninstallRuntime: (type: string, version: string) =>
    request(`/api/runtimes/${encodeURIComponent(type)}/${encodeURIComponent(version)}`, {
      method: 'DELETE'
    }),
  inspectPorts: (port?: number) =>
    request<{ queriedPort: number | null; occupied: boolean; items: PortInspectItem[] }>(
      `/api/ports${port ? `?port=${port}` : ''}`
    ),
  getSettings: () => request<{ settings: DockSettings }>('/api/settings'),
  updateSettings: (patch: Partial<DockSettings>) =>
    request<{ settings: DockSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch)
    }),
  getMcpInfo: () => request<McpInfo>('/api/mcp/info'),
  exportMigration: (includeSecrets = false) =>
    request<{ bundle: Record<string, unknown> }>(`/api/migration/export?includeSecrets=${includeSecrets ? '1' : '0'}`),
  exportFullArchive: (payload: {
    outputPath: string;
    projectIds?: string[] | null;
    includeSecrets: boolean;
    excludeHeavyDirs: boolean;
    includeGit: boolean;
    includeRuntimes: boolean;
  }) =>
    request<{
      outputPath: string;
      sizeBytes: number;
      projectsCount: number;
      packedProjectsCount: number;
      includedRuntimes: { type: string; version: string; key: string }[];
    }>('/api/migration/export-archive', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  previewMigration: (bundle: Record<string, unknown>, pathReplacements: { from: string; to: string }[] = []) =>
    request<{
      preview: {
        archiveMode: 'full' | 'config';
        suggestedTargetDir: string | null;
        exportedAt: string | null;
        sourceUserHome: string;
        includeSecrets: boolean;
        projectsCount: number;
        conflictCount: number;
        missingDirCount: number;
        projects: {
          id: string;
          name: string;
          servicesCount: number;
          oldRootDir: string;
          newRootDir: string;
          hasBundledFiles: boolean;
          existsOnDisk: boolean;
          conflict: boolean;
        }[];
        includedRuntimes: { type: string; version: string; key: string }[];
        missingRuntimes: { type: string; version: string; key: string }[];
        hasSettings: boolean;
      };
    }>('/api/migration/preview', {
      method: 'POST',
      body: JSON.stringify({ bundle, pathReplacements })
    }),
  inspectMigrationFile: (payload: {
    filePath: string;
    targetProjectsDir?: string | null;
    pathReplacements?: { from: string; to: string }[];
  }) =>
    request<{
      filePath: string;
      fileSizeBytes: number;
      isArchive: boolean;
      bundle: Record<string, unknown> | null;
      preview: {
        archiveMode: 'full' | 'config';
        suggestedTargetDir: string | null;
        exportedAt: string | null;
        sourceUserHome: string;
        includeSecrets: boolean;
        projectsCount: number;
        conflictCount: number;
        missingDirCount: number;
        projects: {
          id: string;
          name: string;
          servicesCount: number;
          oldRootDir: string;
          newRootDir: string;
          hasBundledFiles: boolean;
          existsOnDisk: boolean;
          conflict: boolean;
        }[];
        includedRuntimes: { type: string; version: string; key: string }[];
        missingRuntimes: { type: string; version: string; key: string }[];
        hasSettings: boolean;
      };
    }>('/api/migration/inspect-file', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  importMigration: (payload: {
    bundle: Record<string, unknown>;
    pathReplacements: { from: string; to: string }[];
    conflictStrategy: 'overwrite' | 'skip';
    importSettings: boolean;
    autoInstallMissingRuntimes: boolean;
  }) =>
    request<{
      importedCount: number;
      skippedCount: number;
      settingsImported: boolean;
      restoredRuntimes: string[];
      startedRuntimeDownloads: string[];
    }>('/api/migration/import', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  importMigrationFile: (payload: {
    filePath: string;
    targetProjectsDir?: string | null;
    pathReplacements?: { from: string; to: string }[];
    conflictStrategy: 'overwrite' | 'skip';
    importSettings: boolean;
    restoreIncludedRuntimes: boolean;
    autoInstallMissingRuntimes: boolean;
  }) =>
    request<{
      importedCount: number;
      skippedCount: number;
      targetProjectsDir?: string;
      settingsImported: boolean;
      restoredRuntimes: string[];
      startedRuntimeDownloads: string[];
    }>('/api/migration/import-file', {
      method: 'POST',
      body: JSON.stringify(payload)
    })
};

export function openUrl(url: string) {
  if (window.dockBridge?.openExternal) {
    window.dockBridge.openExternal(url);
  } else {
    window.open(url, '_blank', 'noopener');
  }
}

export function openFolder(dirPath: string) {
  if (window.dockBridge?.openPath) {
    window.dockBridge.openPath(dirPath);
  }
}

export async function pickFolder(defaultPath?: string): Promise<string | null> {
  if (window.dockBridge?.pickDirectory) {
    return window.dockBridge.pickDirectory(defaultPath);
  }
  return window.prompt('请输入本地文件夹绝对路径：', defaultPath || '');
}

export async function pickMigrationFile(): Promise<string | null> {
  if (window.dockBridge?.pickFile) {
    return window.dockBridge.pickFile({
      title: '选择 Project Dock 迁移文件 (.dockpack.tar.gz 或 .json)',
      filters: [
        { name: 'Project Dock 迁移包 (*.tar.gz, *.json)', extensions: ['gz', 'tgz', 'json'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
  }
  return window.prompt('请输入迁移归档文件（.dockpack.tar.gz 或 .json）的绝对路径：', '');
}

export async function saveArchiveFile(defaultName: string): Promise<string | null> {
  if (window.dockBridge?.saveFile) {
    return window.dockBridge.saveFile({
      title: '保存 Project Dock 整包迁移归档',
      defaultPath: defaultName,
      filters: [{ name: 'Project Dock 整包归档 (*.dockpack.tar.gz)', extensions: ['gz'] }]
    });
  }
  return window.prompt('请输入迁移归档保存路径（如 D:\\project-dock-backup.dockpack.tar.gz）：', defaultName);
}
