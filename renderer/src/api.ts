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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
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
  previewMigration: (bundle: Record<string, unknown>, pathReplacements: { from: string; to: string }[] = []) =>
    request<{
      preview: {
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
          existsOnDisk: boolean;
          conflict: boolean;
        }[];
        missingRuntimes: { type: string; version: string; key: string }[];
        hasSettings: boolean;
      };
    }>('/api/migration/preview', {
      method: 'POST',
      body: JSON.stringify({ bundle, pathReplacements })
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
      startedRuntimeDownloads: string[];
    }>('/api/migration/import', {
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
