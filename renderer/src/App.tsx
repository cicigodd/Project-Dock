import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { App as AntApp, ConfigProvider, theme as antdTheme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import {
  AppstoreOutlined,
  CloudDownloadOutlined,
  ApiOutlined,
  RobotOutlined,
  SettingOutlined,
  MoonOutlined,
  SunOutlined
} from '@ant-design/icons';
import {
  Badge,
  BentoDashboardSkeleton,
  ErrorBoundary,
  MagneticOption,
  MagneticPills,
  ThemeProvider,
  useTheme
} from './ui';
import { BrandLogo } from './components/BrandLogo';
import { api, getApiBaseUrl, initApiClient } from './api';
import type {
  DockSettings,
  LogEntry,
  McpAuditEntry,
  McpInfo,
  MigrationProgress,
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

const DockInner: React.FC = () => {
  const { isDark, toggleTheme, setMode } = useTheme();
  const { message } = AntApp.useApp();

  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<NavTab>('projects');
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [runtimes, setRuntimes] = useState<RuntimeOverview | null>(null);
  const [settings, setSettings] = useState<DockSettings | null>(null);
  const [mcpInfo, setMcpInfo] = useState<McpInfo | null>(null);
  const [liveTasks, setLiveTasks] = useState<Record<string, RuntimeTask>>({});
  const [liveAudit, setLiveAudit] = useState<McpAuditEntry[]>([]);
  const [migrationProgress, setMigrationProgress] = useState<MigrationProgress | null>(null);
  const [modalProject, setModalProject] = useState<ProjectItem | null | undefined>(undefined);

  // Log drawer state
  const [logProjectId, setLogProjectId] = useState<string | null>(null);
  const [logServiceId, setLogServiceId] = useState<string | null>(null);
  const [drawerLogs, setDrawerLogs] = useState<LogEntry[]>([]);

  const notify = useCallback(
    (msg: string, isError = false) => {
      if (isError) message.error(msg);
      else message.success(msg);
    },
    [message]
  );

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
      es.addEventListener('migration-task', (e) => {
        const prog = JSON.parse((e as MessageEvent).data) as MigrationProgress;
        setMigrationProgress(prog.phase === 'completed' ? null : prog);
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
      if (patch.theme === 'light' || patch.theme === 'dark') {
        setMode(patch.theme);
      }
      notify('设置已保存');
      refreshAll();
    } catch (err: any) {
      notify(err.message || '保存设置失败', true);
    }
  };

  const handleToggleTheme = () => {
    const next = isDark ? 'light' : 'dark';
    toggleTheme();
    api.updateSettings({ theme: next }).then((r) => setSettings(r.settings)).catch(() => {});
  };

  const runningSvcCount = projects.reduce((a, p) => a + (p.runningServices || 0), 0);

  const navOptions: MagneticOption<NavTab>[] = useMemo(
    () => [
      {
        key: 'projects',
        label: '项目管理',
        icon: <AppstoreOutlined />,
        badge: runningSvcCount > 0 ? runningSvcCount : undefined
      },
      {
        key: 'runtimes',
        label: '运行环境中心',
        icon: <CloudDownloadOutlined />,
        badge: runtimes?.installed?.length || undefined
      },
      { key: 'ports', label: '端口监视器', icon: <ApiOutlined /> },
      { key: 'mcp', label: 'MCP 智能体', icon: <RobotOutlined /> },
      { key: 'settings', label: '系统设置', icon: <SettingOutlined /> }
    ],
    [runningSvcCount, runtimes?.installed?.length]
  );

  const activeLogProject = projects.find((p) => p.id === logProjectId) || null;

  return (
    <div className="dock-app">
      <header className="app-header">
        <div className="app-header-inner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0, whiteSpace: 'nowrap' }}>
            <BrandLogo size={34} />
            <div style={{ whiteSpace: 'nowrap' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, lineHeight: 1.15 }}>
                <span style={{ fontWeight: 800, fontSize: 16, color: 'var(--text-primary)', letterSpacing: -0.3 }}>
                  Project Dock
                </span>
                <span style={{ fontWeight: 700, fontSize: 10, color: 'var(--text-muted)', letterSpacing: '0.08em' }}>
                  项目母座
                </span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 500 }}>
                多语言隔离 · 前后端编排 · MCP
              </div>
            </div>
          </div>

          <nav className="desktop-nav" aria-label="主导航">
            <MagneticPills
              options={navOptions}
              value={tab}
              onChange={setTab}
              variant="dark-pill"
              size="md"
              ariaLabel="主导航"
            />
          </nav>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Badge
              tone="down"
              liveDot
              style={{ cursor: 'pointer' }}
              onClick={() => setTab('mcp')}
              title="点击查看 MCP 接入配置"
            >
              MCP :{settings?.port || 18080}
            </Badge>
            <button
              type="button"
              onClick={handleToggleTheme}
              className="theme-toggle-btn"
              aria-label={isDark ? '切换至钛金浅色模式' : '切换至曜石深色模式'}
              aria-pressed={isDark}
              title={isDark ? '切换极昼浅色' : '切换曜石深色'}
            >
              <span aria-hidden="true" style={{ pointerEvents: 'none', display: 'inline-flex' }}>
                {isDark ? <SunOutlined style={{ fontSize: 13 }} /> : <MoonOutlined style={{ fontSize: 13 }} />}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="dock-main">
        {!ready ? (
          <BentoDashboardSkeleton />
        ) : (
          <>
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
                projects={projects}
                migrationProgress={migrationProgress}
                onUpdateSettings={handleUpdateSettings}
                onRefreshAll={refreshAll}
                notify={notify}
              />
            )}
          </>
        )}
      </main>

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
    </div>
  );
};

const ThemedRoot: React.FC = () => {
  const { isDark } = useTheme();
  return (
    <ConfigProvider
      locale={zhCN}
      button={{ autoInsertSpace: false }}
      theme={{
        algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        token: {
          colorPrimary: isDark ? '#3b82f6' : '#2563eb',
          colorBgContainer: isDark ? '#121722' : '#ffffff',
          colorBgElevated: isDark ? '#171f30' : '#ffffff',
          borderRadius: 12,
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'
        },
        components: {
          Switch: {
            colorPrimary: '#10b981',
            colorPrimaryHover: '#059669',
            handleBg: '#ffffff',
            handleShadow: '0 2px 5px rgba(15, 23, 42, 0.28)'
          },
          Button: {
            primaryColor: '#ffffff'
          }
        }
      }}
    >
      <AntApp>
        <ErrorBoundary>
          <DockInner />
        </ErrorBoundary>
      </AntApp>
    </ConfigProvider>
  );
};

export const App: React.FC = () => (
  <ThemeProvider>
    <ThemedRoot />
  </ThemeProvider>
);
