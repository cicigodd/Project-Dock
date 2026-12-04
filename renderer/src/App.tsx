import React, { useCallback, useEffect, useState } from 'react';
import { Layers, Box, Network, Cpu, Settings, Sun, Moon } from 'lucide-react';
import { api, getApiBaseUrl, initApiClient } from './api';
import type {
  DockSettings,
  LogEntry,
  McpAuditEntry,
  McpInfo,
  ProjectItem,
  RuntimeOverview,
  RuntimeTask
} from './types';
import { ProjectsView } from './components/ProjectsView';
import { RuntimesView } from './components/RuntimesView';
import { McpView, PortsView, SettingsView } from './components/PortsAndMcpViews';
import { ProjectModal } from './components/ProjectModal';
import { LogDrawer } from './components/LogDrawer';

type NavTab = 'projects' | 'runtimes' | 'ports' | 'mcp' | 'settings';

export const App: React.FC = () => {
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<NavTab>('projects');
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [runtimes, setRuntimes] = useState<RuntimeOverview | null>(null);
  const [settings, setSettings] = useState<DockSettings | null>(null);
  const [mcpInfo, setMcpInfo] = useState<McpInfo | null>(null);
  const [liveTasks, setLiveTasks] = useState<Record<string, RuntimeTask>>({});
  const [liveAudit, setLiveAudit] = useState<McpAuditEntry[]>([]);
  const [modalProject, setModalProject] = useState<ProjectItem | null | undefined>(undefined);

  // Log drawer state
  const [logProjectId, setLogProjectId] = useState<string | null>(null);
  const [logServiceId, setLogServiceId] = useState<string | null>(null);
  const [drawerLogs, setDrawerLogs] = useState<LogEntry[]>([]);

  // Toast
  const [toast, setToast] = useState<{ msg: string; isError: boolean } | null>(null);
  const notify = useCallback((msg: string, isError = false) => {
    setToast({ msg, isError });
    setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 3200);
  }, []);

  const refreshAll = useCallback(async () => {
    const [pRes, rRes, sRes, mRes] = await Promise.all([
      api.listProjects().catch(() => ({ projects: [] })),
      api.getRuntimes().catch(() => null),
      api.getSettings().catch(() => null),
      api.getMcpInfo().catch(() => null)
    ]);
    setProjects(pRes.projects || []);
    if (rRes) setRuntimes(rRes);
    if (sRes) setSettings(sRes.settings);
    if (mRes) setMcpInfo(mRes);
  }, []);

  useEffect(() => {
    let es: EventSource | null = null;
    initApiClient().then(async () => {
      await refreshAll();
      setReady(true);

      es = new EventSource(`${getApiBaseUrl()}/api/events`);
      es.addEventListener('state', () => {
        api.listProjects().then((r) => setProjects(r.projects || [])).catch(() => {});
      });
      es.addEventListener('projects-changed', () => {
        api.listProjects().then((r) => setProjects(r.projects || [])).catch(() => {});
      });
      es.addEventListener('runtime-task', (e) => {
        const task = JSON.parse((e as MessageEvent).data) as RuntimeTask;
        setLiveTasks((prev) => ({ ...prev, [task.key]: task }));
        if (['completed', 'failed', 'cancelled'].includes(task.status)) {
          api.getRuntimes().then(setRuntimes).catch(() => {});
        }
      });
      es.addEventListener('mcp-call', (e) => {
        const entry = JSON.parse((e as MessageEvent).data) as McpAuditEntry;
        setLiveAudit((prev) => [entry, ...prev].slice(0, 100));
      });
      es.addEventListener('log', (e) => {
        const entry = JSON.parse((e as MessageEvent).data) as LogEntry;
        setLogProjectId((curId) => {
          if (curId && entry.projectId === curId) {
            setDrawerLogs((prev) => [...prev.slice(-1500), entry]);
          }
          return curId;
        });
      });
    });

    return () => es?.close();
  }, [refreshAll]);

  useEffect(() => {
    const theme = settings?.theme || 'dark';
    document.documentElement.setAttribute('data-theme', theme);
  }, [settings?.theme]);

  const openLogs = async (projectId: string, serviceId: string | null = null) => {
    setLogProjectId(projectId);
    setLogServiceId(serviceId);
    try {
      const res = await api.getLogs(projectId, null, 400);
      setDrawerLogs(res.logs || []);
    } catch {
      setDrawerLogs([]);
    }
  };

  const handleUpdateSettings = async (patch: Partial<DockSettings>) => {
    try {
      const res = await api.updateSettings(patch);
      setSettings(res.settings);
      notify('设置已保存');
      refreshAll();
    } catch (err: any) {
      notify(err.message || '保存设置失败', true);
    }
  };

  const activeLogProject = projects.find((p) => p.id === logProjectId) || null;
  const runningSvcCount = projects.reduce((a, p) => a + (p.runningServices || 0), 0);

  if (!ready) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh' }}>
        <span className="muted">正在连接 Project Dock 核心引擎...</span>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo">PD</div>
          <div>
            <div className="brand-title">Project Dock</div>
            <div className="brand-sub">项目母座 · v1.0</div>
          </div>
        </div>

        <nav className="nav-list">
          <button className={`nav-item ${tab === 'projects' ? 'active' : ''}`} onClick={() => setTab('projects')}>
            <Layers size={16} /> 项目管理
            <span className="nav-badge">{runningSvcCount}/{projects.length}</span>
          </button>
          <button className={`nav-item ${tab === 'runtimes' ? 'active' : ''}`} onClick={() => setTab('runtimes')}>
            <Box size={16} /> 运行环境中心
            <span className="nav-badge">{runtimes?.installed?.length || 0}</span>
          </button>
          <button className={`nav-item ${tab === 'ports' ? 'active' : ''}`} onClick={() => setTab('ports')}>
            <Network size={16} /> 端口监视器
          </button>
          <button className={`nav-item ${tab === 'mcp' ? 'active' : ''}`} onClick={() => setTab('mcp')}>
            <Cpu size={16} /> MCP 智能体
          </button>
          <button className={`nav-item ${tab === 'settings' ? 'active' : ''}`} onClick={() => setTab('settings')}>
            <Settings size={16} /> 系统设置
          </button>
        </nav>

        <div className="sidebar-footer">
          <button
            className="btn btn-sm"
            style={{ justifyContent: 'center' }}
            onClick={() => handleUpdateSettings({ theme: settings?.theme === 'light' ? 'dark' : 'light' })}
          >
            {settings?.theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
            {settings?.theme === 'light' ? '切换深色主题' : '切换浅色主题'}
          </button>
          <div className="muted mono" style={{ fontSize: 11, textAlign: 'center' }}>
            MCP · :{settings?.port || 18080}/mcp
          </div>
        </div>
      </aside>

      <main className="main-area">
        <div className="content-scroll">
          {tab === 'projects' && (
            <ProjectsView
              projects={projects}
              runtimes={runtimes}
              onRefresh={refreshAll}
              onCreateNew={() => setModalProject(null)}
              onEditProject={(p) => setModalProject(p)}
              onOpenLogs={openLogs}
              notify={notify}
            />
          )}
          {tab === 'runtimes' && (
            <RuntimesView
              runtimes={runtimes}
              liveTasks={liveTasks}
              settings={settings}
              onRefresh={refreshAll}
              onUpdateSettings={handleUpdateSettings}
              notify={notify}
            />
          )}
          {tab === 'ports' && <PortsView notify={notify} />}
          {tab === 'mcp' && (
            <McpView
              mcpInfo={mcpInfo}
              liveAudit={liveAudit}
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onRefresh={refreshAll}
              notify={notify}
            />
          )}
          {tab === 'settings' && (
            <SettingsView
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              notify={notify}
            />
          )}
        </div>

        <LogDrawer
          project={activeLogProject}
          activeServiceId={logServiceId}
          logs={drawerLogs}
          onSelectService={setLogServiceId}
          onClear={async () => {
            if (!logProjectId) return;
            await api.clearLogs(logProjectId, logServiceId);
            setDrawerLogs([]);
          }}
          onClose={() => setLogProjectId(null)}
          notify={notify}
        />
      </main>

      {modalProject !== undefined && (
        <ProjectModal
          initialProject={modalProject}
          runtimes={runtimes}
          onClose={() => setModalProject(undefined)}
          onSaved={refreshAll}
          onInstallRuntime={(type, version) => {
            api.installRuntime(type, version, false).catch((e) => notify(e.message, true));
          }}
          notify={notify}
        />
      )}

      {toast && <div className={`toast ${toast.isError ? 'error' : ''}`}>{toast.msg}</div>}
    </div>
  );
};
