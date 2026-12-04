import React, { useMemo, useState } from 'react';
import {
  Play, Square, RotateCw, Plus, Search, Terminal, FolderOpen,
  FileText, Edit3, Trash2, ExternalLink, ChevronDown, ChevronRight,
  Package, Hammer, Power, Layers
} from 'lucide-react';
import { api, openFolder, openUrl } from '../api';
import type { ProjectItem, RuntimeOverview } from '../types';

interface Props {
  projects: ProjectItem[];
  runtimes: RuntimeOverview | null;
  onRefresh: () => void;
  onCreateNew: () => void;
  onEditProject: (p: ProjectItem) => void;
  onOpenLogs: (projectId: string, serviceId?: string | null) => void;
  notify: (msg: string, isError?: boolean) => void;
}

const ROLE_LABELS: Record<string, string> = {
  frontend: '前端',
  backend: '后端',
  static: '静态站',
  worker: '任务',
  custom: '服务'
};

export const ProjectsView: React.FC<Props> = ({
  projects,
  runtimes,
  onRefresh,
  onCreateNew,
  onEditProject,
  onOpenLogs,
  notify
}) => {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('全部');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const groups = useMemo(() => {
    const set = new Set<string>(['全部']);
    for (const p of projects) set.add(p.group || '默认分组');
    return Array.from(set);
  }, [projects]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      if (group !== '全部' && (p.group || '默认分组') !== group) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.rootDir.toLowerCase().includes(q) ||
        p.services.some((s) => s.name.toLowerCase().includes(q) || s.command.toLowerCase().includes(q))
      );
    });
  }, [projects, query, group]);

  const totalRunningServices = projects.reduce((a, p) => a + (p.runningServices || 0), 0);
  const totalActivePorts = projects.reduce((a, p) => a + (p.ports?.length || 0), 0);

  const runAction = async (key: string, fn: () => Promise<unknown>, okMsg?: string) => {
    setBusyKey(key);
    try {
      await fn();
      if (okMsg) notify(okMsg);
      onRefresh();
    } catch (err: any) {
      notify(err.message || '操作失败', true);
    } finally {
      setBusyKey(null);
    }
  };

  const toggleExpand = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: prev[id] === undefined ? false : !prev[id] }));
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">项目管理</h1>
          <div className="page-sub">支持 Python / Node / Java / Go / 前端及前后端分离项目一键编排与端口反查</div>
        </div>
        <button className="btn btn-primary" onClick={onCreateNew}>
          <Plus size={16} /> 导入 / 新建项目
        </button>
      </div>

      {/* KPI Cards */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">托管项目</div>
          <div className="kpi-value">{projects.length}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">运行中服务</div>
          <div className="kpi-value" style={{ color: 'var(--accent)' }}>{totalRunningServices}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">实时监听端口</div>
          <div className="kpi-value" style={{ color: 'var(--primary)' }}>{totalActivePorts}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">已装隔离环境</div>
          <div className="kpi-value">{runtimes?.installed?.length || 0}</div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="row" style={{ marginBottom: 14, justifyContent: 'space-between' }}>
        <div className="row">
          {groups.map((g) => (
            <button
              key={g}
              className={`btn btn-sm ${group === g ? 'btn-primary' : ''}`}
              onClick={() => setGroup(g)}
            >
              {g}
            </button>
          ))}
        </div>
        <div className="row" style={{ width: 260 }}>
          <Search size={15} className="muted" />
          <input
            className="input"
            style={{ flex: 1 }}
            placeholder="搜索项目名、路径、命令..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {/* Empty state */}
      {filtered.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '44px 20px' }}>
          <Layers size={36} className="muted" />
          <h3 style={{ margin: '12px 0 6px' }}>还没有托管的项目</h3>
          <p className="muted" style={{ margin: '0 0 16px' }}>
            点击「导入 / 新建项目」，选择任意本地代码文件夹即可自动识别单项目或前后端分离结构，并按需拉取独立运行环境。
          </p>
          <button className="btn btn-primary" onClick={onCreateNew}>
            <Plus size={15} /> 立即导入第一个项目
          </button>
        </div>
      ) : (
        <div className="project-list">
          {filtered.map((proj) => {
            const isMulti = proj.services.length > 1;
            const isExpanded = expanded[proj.id] ?? isMulti;
            const anyRunning = (proj.runningServices || 0) > 0 || proj.status === 'starting';

            return (
              <div key={proj.id} className="project-card">
                <div className="project-header">
                  <div className="row" style={{ minWidth: 0, flex: 1 }}>
                    <button
                      className="btn btn-sm btn-icon"
                      onClick={() => toggleExpand(proj.id)}
                      title="展开/收起服务列表"
                    >
                      {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    </button>
                    <span className={`status-dot ${proj.status || 'stopped'}`} />
                    <div style={{ minWidth: 0 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <strong style={{ fontSize: 15 }}>{proj.name}</strong>
                        <span className="pill">{proj.group}</span>
                        {isMulti && <span className="pill pill-rt">前后端 / {proj.services.length} 服务</span>}
                        {proj.autoStart && <span className="pill" style={{ color: 'var(--accent)' }}>开机自启</span>}
                      </div>
                      <div className="muted mono" style={{ fontSize: 11.5, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {proj.rootDir}
                      </div>
                    </div>
                  </div>

                  {/* Live detected port pills */}
                  <div className="row">
                    {(proj.ports || []).map((pt) => (
                      <button
                        key={`${pt.serviceId}-${pt.port}`}
                        className="pill pill-port"
                        onClick={() => openUrl(pt.url)}
                        title={`打开 ${pt.url} (${pt.processName}, PID ${pt.pid})`}
                      >
                        {pt.role ? `${ROLE_LABELS[pt.role] || ''} ` : ''}:{pt.port}
                        <ExternalLink size={11} />
                      </button>
                    ))}
                  </div>

                  {/* Project-level actions */}
                  <div className="row">
                    {!anyRunning ? (
                      <button
                        className="btn btn-sm btn-success"
                        disabled={busyKey === `start:${proj.id}`}
                        onClick={() => runAction(`start:${proj.id}`, () => api.startProject(proj.id), `已启动 ${proj.name}`)}
                      >
                        <Play size={13} /> {isMulti ? '一键全启' : '启动'}
                      </button>
                    ) : (
                      <>
                        <button
                          className="btn btn-sm btn-danger"
                          disabled={busyKey === `stop:${proj.id}`}
                          onClick={() => runAction(`stop:${proj.id}`, () => api.stopProject(proj.id), `已停止 ${proj.name}`)}
                        >
                          <Square size={13} /> {isMulti ? '全部停止' : '停止'}
                        </button>
                        <button
                          className="btn btn-sm"
                          disabled={busyKey === `restart:${proj.id}`}
                          onClick={() => runAction(`restart:${proj.id}`, () => api.restartProject(proj.id), `已重启 ${proj.name}`)}
                        >
                          <RotateCw size={13} /> 重启
                        </button>
                      </>
                    )}
                    <button
                      className="btn btn-sm"
                      title="切换随母座开机自启"
                      onClick={() =>
                        runAction(
                          `auto:${proj.id}`,
                          () => api.saveProject({ ...proj, autoStart: !proj.autoStart }),
                          proj.autoStart ? '已关闭开机自启' : '已开启开机自启'
                        )
                      }
                    >
                      <Power size={13} color={proj.autoStart ? '#10b981' : undefined} />
                    </button>
                    <button className="btn btn-sm" onClick={() => onOpenLogs(proj.id, null)} title="查看实时日志">
                      <FileText size={13} /> 日志
                    </button>
                    <button className="btn btn-sm btn-icon" onClick={() => openFolder(proj.rootDir)} title="打开目录">
                      <FolderOpen size={13} />
                    </button>
                    <button className="btn btn-sm btn-icon" onClick={() => onEditProject(proj)} title="编辑项目">
                      <Edit3 size={13} />
                    </button>
                    <button
                      className="btn btn-sm btn-icon btn-danger"
                      title="移除项目（不会删除源码）"
                      onClick={() => {
                        if (window.confirm(`确定从母座移除「${proj.name}」吗？（不会删除硬盘代码文件）`)) {
                          runAction(`del:${proj.id}`, () => api.deleteProject(proj.id), '已移除项目');
                        }
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                {/* Expanded service rows */}
                {isExpanded && (
                  <div className="services-box">
                    {proj.services.map((svc) => {
                      const st = svc.runtimeState;
                      const running = st?.status === 'running' || st?.status === 'starting';
                      return (
                        <div key={svc.id} className="service-row">
                          <div className="row" style={{ minWidth: 0, flex: 1 }}>
                            <span className={`status-dot ${st?.status || 'stopped'}`} />
                            <span className="pill">{ROLE_LABELS[svc.role] || svc.role}</span>
                            <strong>{svc.name}</strong>
                            {svc.mode === 'static' ? (
                              <span className="pill pill-static">静态托管 · {svc.staticDir}</span>
                            ) : (
                              <span className="muted mono" style={{ fontSize: 12 }}>
                                {svc.command || '(未配置命令)'}
                              </span>
                            )}
                            {svc.runtimes.map((r) => (
                              <span key={`${r.type}@${r.version}`} className="pill pill-rt">
                                {r.type}@{r.version}
                              </span>
                            ))}
                            {(st?.ports || []).map((p) => (
                              <button
                                key={p.port}
                                className="pill pill-port"
                                onClick={() => openUrl(p.url)}
                              >
                                :{p.port} <ExternalLink size={10} />
                              </button>
                            ))}
                            {st?.lastError && (
                              <span style={{ color: 'var(--danger)', fontSize: 12 }}>{st.lastError}</span>
                            )}
                          </div>

                          <div className="row">
                            {!running ? (
                              <button
                                className="btn btn-sm btn-success"
                                disabled={busyKey === `s:${proj.id}:${svc.id}`}
                                onClick={() =>
                                  runAction(`s:${proj.id}:${svc.id}`, () => api.startProject(proj.id, svc.id))
                                }
                              >
                                <Play size={12} /> 启动
                              </button>
                            ) : (
                              <button
                                className="btn btn-sm btn-danger"
                                disabled={busyKey === `x:${proj.id}:${svc.id}`}
                                onClick={() =>
                                  runAction(`x:${proj.id}:${svc.id}`, () => api.stopProject(proj.id, svc.id))
                                }
                              >
                                <Square size={12} /> 停止
                              </button>
                            )}
                            {svc.installCommand && (
                              <button
                                className="btn btn-sm"
                                title={`安装依赖: ${svc.installCommand}`}
                                disabled={busyKey === `inst:${proj.id}:${svc.id}`}
                                onClick={() => {
                                  onOpenLogs(proj.id, svc.id);
                                  runAction(
                                    `inst:${proj.id}:${svc.id}`,
                                    () => api.prepareProject(proj.id, svc.id, 'install'),
                                    `${svc.name} 依赖安装完成`
                                  );
                                }}
                              >
                                <Package size={12} /> 装依赖
                              </button>
                            )}
                            {svc.buildCommand && (
                              <button
                                className="btn btn-sm"
                                title={`打包构建: ${svc.buildCommand}`}
                                disabled={busyKey === `bld:${proj.id}:${svc.id}`}
                                onClick={() => {
                                  onOpenLogs(proj.id, svc.id);
                                  runAction(
                                    `bld:${proj.id}:${svc.id}`,
                                    () => api.prepareProject(proj.id, svc.id, 'build'),
                                    `${svc.name} 构建完成`
                                  );
                                }}
                              >
                                <Hammer size={12} /> Build
                              </button>
                            )}
                            {svc.mode === 'process' && (
                              <button
                                className="btn btn-sm"
                                title="打开已注入该项目独立隔离环境的终端"
                                onClick={() =>
                                  runAction(`term:${proj.id}:${svc.id}`, () => api.openTerminal(proj.id, svc.id))
                                }
                              >
                                <Terminal size={12} /> 隔离终端
                              </button>
                            )}
                            <button className="btn btn-sm" onClick={() => onOpenLogs(proj.id, svc.id)}>
                              日志
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
