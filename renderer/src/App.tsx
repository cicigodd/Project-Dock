import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutGrid,
  CloudDownload,
  Network,
  Bot,
  Settings,
  Plus,
  RefreshCw,
  Sun,
  Moon,
  PanelLeft,
  AppWindow,
  PanelTop
} from 'lucide-react';
import {
  AppShell,
  type AppShellLayout,
  type MagneticOption,
  SkeletonBlock,
  ThemeToggle,
  TitaniumCard,
  VelaProvider,
  useTheme,
  useToast
} from '@cicig/vela-ui';
import { BrandLogo } from './components/BrandLogo';
import { api, errMsg, getApiBaseUrl, initApiClient } from './api';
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

const LAYOUT_STORAGE_KEY = 'project_dock_layout';

function readInitialLayout(): AppShellLayout {
  try {
    const saved = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (saved === 'sidebar' || saved === 'island' || saved === 'topbar') return saved;
  } catch {}
  return 'sidebar';
}

const DockInner: React.FC = () => {
  const { isDark, toggleTheme, setMode } = useTheme();
  const toast = useToast();

  const [ready, setReady] = useState(false);
  const [layout, setLayoutState] = useState<AppShellLayout>(readInitialLayout);
  const [tab, setTab] = useState<NavTab>('projects');
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [runtimes, setRuntimes] = useState<RuntimeOverview | null>(null);
  const [settings, setSettings] = useState<DockSettings | null>(null);
  const [mcpInfo, setMcpInfo] = useState<McpInfo | null>(null);
  const [liveTasks, setLiveTasks] = useState<Record<string, RuntimeTask>>({});
  const [liveAudit, setLiveAudit] = useState<McpAuditEntry[]>([]);
  const [localGroups, setLocalGroups] = useState<string[]>([]);
  const [migrationProgress, setMigrationProgress] = useState<MigrationProgress | null>(null);
  const [modalProject, setModalProject] = useState<ProjectItem | null | undefined>(undefined);

  const [logProjectId, setLogProjectId] = useState<string | null>(null);
  const [logServiceId, setLogServiceId] = useState<string | null>(null);
  const [drawerLogs, setDrawerLogs] = useState<LogEntry[]>([]);
  const logProjectIdRef = useRef<string | null>(null);
  logProjectIdRef.current = logProjectId;

  const setLayout = useCallback((next: AppShellLayout) => {
    setLayoutState(next);
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, next);
    } catch {}
  }, []);

  const notify = useCallback(
    (msg: string, isError = false) => {
      if (isError) toast.error(msg);
      else toast.success(msg);
    },
    [toast]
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
    if (sRes?.settings) {
      setSettings(sRes.settings);
      if (sRes.settings.theme === 'light' || sRes.settings.theme === 'dark') {
        setMode(sRes.settings.theme);
      }
    }
    if (mRes) setMcpInfo(mRes);
  }, [setMode]);

  useEffect(() => {
    let cancelled = false;
    let es: EventSource | null = null;
    initApiClient().then(async () => {
      await refreshAll();
      if (cancelled) return;
      setReady(true);

      es = new EventSource(`${getApiBaseUrl()}/api/events`);
      es.addEventListener('state', () => {
        api.listProjects().then((r) => !cancelled && setProjects(r.projects || [])).catch(() => {});
      });
      es.addEventListener('projects-changed', () => {
        api.listProjects().then((r) => !cancelled && setProjects(r.projects || [])).catch(() => {});
      });
      es.addEventListener('runtime-task', (e) => {
        const task = JSON.parse((e as MessageEvent).data) as RuntimeTask;
        setLiveTasks((prev) => ({ ...prev, [task.key]: task }));
        if (['completed', 'failed', 'cancelled'].includes(task.status)) {
          api.getRuntimes().then((r) => !cancelled && setRuntimes(r)).catch(() => {});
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
        if (logProjectIdRef.current && entry.projectId === logProjectIdRef.current) {
          setDrawerLogs((prev) => [...prev.slice(-1500), entry]);
        }
      });
    });

    return () => {
      cancelled = true;
      es?.close();
    };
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
      notify(errMsg(err, '保存设置失败'), true);
    }
  };

  const groups = useMemo(() => {
    const out = ['默认分组'];
    const add = (g?: string) => {
      const name = String(g || '').trim();
      if (name && name !== '全部' && !out.includes(name)) out.push(name);
    };
    for (const g of settings?.groups || []) add(g);
    for (const g of localGroups) add(g);
    for (const p of projects) add(p.group);
    return out;
  }, [settings?.groups, localGroups, projects]);

  const handleCreateGroup = async (rawName: string): Promise<string | null> => {
    const name = rawName.trim();
    if (!name || name === '全部') {
      notify('请输入有效的分组名', true);
      return null;
    }
    if (groups.includes(name)) return name;
    const nextGroups = [...groups, name];
    setLocalGroups(nextGroups);
    try {
      const res = await api.updateSettings({ groups: nextGroups });
      setSettings(res.settings);
    } catch {
      // Keep local group usable even when daemon is offline
    }
    notify(`已创建分组「${name}」`);
    return name;
  };

  const handleDeleteGroup = async (name: string) => {
    if (!name || name === '默认分组') return;
    if (projects.some((p) => (p.group || '默认分组') === name)) {
      notify('该分组下还有项目，无法删除', true);
      return;
    }
    const nextGroups = groups.filter((g) => g !== name);
    setLocalGroups(nextGroups);
    setSettings((prev) => (prev ? { ...prev, groups: nextGroups } : prev));
    try {
      const res = await api.updateSettings({ groups: nextGroups });
      setSettings(res.settings);
    } catch {
      // Keep local deletion usable even when daemon is offline
    }
    notify(`已删除分组「${name}」`);
  };

  const runningSvcCount = projects.reduce((a, p) => a + (p.runningServices || 0), 0);

  const navOptions: MagneticOption<NavTab>[] = useMemo(
    () => [
      {
        key: 'projects',
        label: '项目管理',
        icon: <LayoutGrid size={15} />,
        badge: runningSvcCount > 0 ? runningSvcCount : undefined
      },
      {
        key: 'runtimes',
        label: '运行环境中心',
        icon: <CloudDownload size={15} />,
        badge: runtimes?.installed?.length || undefined
      },
      { key: 'ports', label: '端口监视器', icon: <Network size={15} /> },
      { key: 'mcp', label: 'MCP 智能体', icon: <Bot size={15} /> },
      { key: 'settings', label: '系统设置', icon: <Settings size={15} /> }
    ],
    [runningSvcCount, runtimes?.installed?.length]
  );

  const activeLogProject = projects.find((p) => p.id === logProjectId) || null;

  return (
    <AppShell
      layout={layout}
      maxWidth={1280}
      brand={
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, whiteSpace: 'nowrap' }}>
          <BrandLogo size={32} />
          <div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, lineHeight: 1.15 }}>
              <span style={{ fontWeight: 800, fontSize: 15, color: 'var(--vela-text)', letterSpacing: -0.3 }}>
                Project Dock
              </span>
              <span style={{ fontWeight: 700, fontSize: 10, color: 'var(--vela-text-muted)', letterSpacing: '0.06em' }}>
                母座
              </span>
            </div>
          </div>
        </div>
      }
      compactBrand={<BrandLogo size={30} />}
      statusDot="live"
      statusText={`MCP :${settings?.port || 18080}`}
      onStatusClick={() => setTab('mcp')}
      statusTitle="MCP 配置"
      navItems={navOptions}
      activeNav={tab}
      onNavChange={setTab}
      rightSlot={
        <ThemeToggle
          onChange={(next) => {
            api.updateSettings({ theme: next }).then((r) => setSettings(r.settings)).catch(() => {});
          }}
        />
      }
      actions={[
        { id: 'new', label: '新建 / 导入项目', hint: 'Project', icon: <Plus size={14} />, onSelect: () => setModalProject(null) },
        { id: 'refresh', label: '刷新状态', hint: 'Refresh', icon: <RefreshCw size={14} />, onSelect: () => { refreshAll(); notify('已刷新'); } },
        { id: 'lay-side', label: '左侧菜单布局', hint: 'Sidebar', icon: <PanelLeft size={14} />, onSelect: () => setLayout('sidebar') },
        { id: 'lay-isl', label: '顶部悬浮岛布局', hint: 'Island', icon: <AppWindow size={14} />, onSelect: () => setLayout('island') },
        { id: 'lay-top', label: '经典顶栏布局', hint: 'Topbar', icon: <PanelTop size={14} />, onSelect: () => setLayout('topbar') },
        {
          id: 'theme',
          label: isDark ? '切换浅色模式' : '切换深色模式',
          hint: 'Theme',
          icon: isDark ? <Sun size={14} /> : <Moon size={14} />,
          onSelect: () => {
            const next = isDark ? 'light' : 'dark';
            toggleTheme();
            api.updateSettings({ theme: next }).then((r) => setSettings(r.settings)).catch(() => {});
          }
        }
      ]}
    >
      {!ready ? (
        <TitaniumCard style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <SkeletonBlock height={28} width="35%" />
          <div className="dock-bento-kpi" style={{ marginBottom: 0 }}>
            <SkeletonBlock height={76} radius={14} />
            <SkeletonBlock height={76} radius={14} />
            <SkeletonBlock height={76} radius={14} />
            <SkeletonBlock height={76} radius={14} />
          </div>
          <SkeletonBlock height={110} radius={16} />
        </TitaniumCard>
      ) : (
        <>
          {tab === 'projects' && (
            <ProjectsView
              projects={projects}
              runtimes={runtimes}
              groups={groups}
              onCreateGroup={handleCreateGroup}
              onDeleteGroup={handleDeleteGroup}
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
              layout={layout}
              onChangeLayout={setLayout}
              migrationProgress={migrationProgress}
              onUpdateSettings={handleUpdateSettings}
              onRefreshAll={refreshAll}
              notify={notify}
            />
          )}
        </>
      )}

      <LogDrawer
        project={activeLogProject}
        activeServiceId={logServiceId}
        logs={drawerLogs}
        onSelectService={setLogServiceId}
        onClear={async () => {
          if (!logProjectId) return;
          try {
            await api.clearLogs(logProjectId, logServiceId);
            setDrawerLogs([]);
          } catch (err: any) {
            notify(errMsg(err, '清空日志失败'), true);
          }
        }}
        onClose={() => setLogProjectId(null)}
        notify={notify}
      />

      {modalProject !== undefined && (
        <ProjectModal
          initialProject={modalProject}
          runtimes={runtimes}
          groups={groups}
          onCreateGroup={handleCreateGroup}
          onClose={() => setModalProject(undefined)}
          onSaved={refreshAll}
          onInstallRuntime={(type, version) => {
            api.installRuntime(type, version, false).catch((e) => notify(errMsg(e, '下载失败'), true));
          }}
          notify={notify}
        />
      )}
    </AppShell>
  );
};

export const App: React.FC = () => (
  <VelaProvider>
    <DockInner />
  </VelaProvider>
);
