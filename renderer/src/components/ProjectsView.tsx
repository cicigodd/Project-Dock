import React, { useMemo, useState } from 'react';
import {
  Play, Square, RotateCw, Plus, Search, Terminal, FolderOpen,
  FileText, Edit3, Trash2, ExternalLink, ChevronDown, ChevronRight,
  Package, Hammer, UploadCloud
} from 'lucide-react';
import {
  Badge,
  Button,
  Empty,
  Input,
  MagneticPills,
  NumberTicker,
  Popconfirm,
  SectionHeader,
  StatCard,
  Switch,
  TitaniumCard,
  Tooltip
} from '@cicig/vela-ui';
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

function statusBadge(status?: string) {
  if (status === 'running') return <Badge tone="success" liveDot>运行中</Badge>;
  if (status === 'starting' || status === 'partial') {
    return <Badge tone="warn" liveDot>{status === 'partial' ? '部分运行' : '启动中'}</Badge>;
  }
  if (status === 'crashed' || status === 'error') return <Badge tone="danger">异常</Badge>;
  return <Badge tone="neutral">已停止</Badge>;
}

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

  const groupOptions = useMemo(() => {
    const set = new Set<string>(['全部']);
    for (const p of projects) set.add(p.group || '默认分组');
    return Array.from(set).map((g) => ({ key: g, label: g }));
  }, [projects]);

  const activeGroup = groupOptions.some((g) => g.key === group) ? group : '全部';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      if (activeGroup !== '全部' && (p.group || '默认分组') !== activeGroup) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.rootDir.toLowerCase().includes(q) ||
        p.services.some((s) => s.name.toLowerCase().includes(q) || s.command.toLowerCase().includes(q))
      );
    });
  }, [projects, query, activeGroup]);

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

  const toggleExpand = (id: string, defaultOpen: boolean) => {
    setExpanded((prev) => ({ ...prev, [id]: !(prev[id] ?? defaultOpen) }));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <TitaniumCard variant="hero" spotlight style={{ padding: '22px 24px' }}>
        <SectionHeader
          eyebrow="WORKSPACE · 项目母座控制台"
          title="本地项目管理"
          subtitle="一键编排 Python / Node / Java / Go / 前端及前后端分离项目，实时反查 Windows 监听端口"
          rightSlot={
            <Button variant="primary" icon={<Plus size={15} />} onClick={onCreateNew}>
              导入 / 新建项目
            </Button>
          }
        />

        <div className="dock-bento-kpi" style={{ marginBottom: 0 }}>
          <StatCard
            label="托管项目"
            value={<NumberTicker value={projects.length} decimals={0} />}
            subtext="含单服务与前后端分离"
          />
          <StatCard
            label="运行中服务"
            value={<NumberTicker value={totalRunningServices} decimals={0} />}
            tone={totalRunningServices > 0 ? 'success' : 'default'}
            subtext="进程树整树托管"
          />
          <StatCard
            label="实时监听端口"
            value={<NumberTicker value={totalActivePorts} decimals={0} />}
            tone={totalActivePorts > 0 ? 'success' : 'default'}
            subtext="OS 级 PID 树自动识别"
          />
          <StatCard
            label="已装隔离环境"
            value={<NumberTicker value={runtimes?.installed?.length || 0} decimals={0} />}
            subtext="独立运行不污染本机"
          />
        </div>
      </TitaniumCard>

      <div className="dock-between">
        <MagneticPills
          options={groupOptions}
          value={activeGroup}
          onChange={setGroup}
          variant="dark-pill"
          size="sm"
          ariaLabel="项目分组筛选"
        />
        <Input
          allowClear
          prefix={<Search size={14} />}
          placeholder="搜索项目名、路径、启动命令..."
          style={{ width: 280 }}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {filtered.length === 0 ? (
        <TitaniumCard style={{ padding: '28px 20px' }}>
          <Empty
            title="还没有托管的项目"
            description="点击「导入 / 新建项目」，选择任意本地代码目录即可按特征文件自动识别单项目或前后端分离架构，并一键拉取缺失的独立运行环境。"
            action={
              <Button variant="primary" icon={<Plus size={15} />} onClick={onCreateNew}>
                立即导入第一个项目
              </Button>
            }
          />
        </TitaniumCard>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {filtered.map((proj, pIdx) => {
            const isMulti = proj.services.length > 1;
            const isExpanded = expanded[proj.id] ?? isMulti;
            const anyRunning = (proj.runningServices || 0) > 0 || proj.status === 'starting';

            return (
              <TitaniumCard key={proj.id} staggerIndex={pIdx} style={{ padding: '16px 20px' }}>
                <div className="dock-between">
                  <div className="dock-row" style={{ flex: 1, minWidth: 260 }}>
                    <Button
                      variant="ghost"
                      size="sm"
                      style={{ padding: '4px 6px' }}
                      onClick={() => toggleExpand(proj.id, isMulti)}
                      aria-label="展开或收起服务列表"
                    >
                      {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    </Button>
                    <div style={{ minWidth: 0 }}>
                      <div className="dock-row" style={{ gap: 7 }}>
                        <span style={{ fontWeight: 800, fontSize: 15.5, color: 'var(--vela-text)' }}>
                          {proj.name}
                        </span>
                        {statusBadge(proj.status)}
                        <Badge tone={proj.deployMode === 'managed' ? 'success' : 'neutral'}>
                          {proj.deployMode === 'managed' ? '母座独立托管' : '直连目录'}
                        </Badge>
                        <Badge tone="neutral">{proj.group}</Badge>
                        {isMulti && <Badge tone="ink">前后端 · {proj.services.length} 服务</Badge>}
                      </div>
                      <div
                        className="dock-mono"
                        style={{
                          fontSize: 11.5,
                          color: 'var(--vela-text-muted)',
                          marginTop: 3,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis'
                        }}
                      >
                        运行目录：{proj.rootDir}
                      </div>
                    </div>
                  </div>

                  <div className="dock-row">
                    {(proj.ports || []).map((pt) => (
                      <Tooltip key={`${pt.serviceId}-${pt.port}`} title={`打开 ${pt.url} (${pt.processName}, PID ${pt.pid})`}>
                        <button type="button" className="dock-port-pill" onClick={() => openUrl(pt.url)}>
                          {pt.role ? `${ROLE_LABELS[pt.role] || ''} ` : ''}:{pt.port}
                          <ExternalLink size={11} />
                        </button>
                      </Tooltip>
                    ))}
                  </div>

                  <div className="dock-row">
                    {!anyRunning ? (
                      <Button
                        variant="primary"
                        size="sm"
                        loading={busyKey === `start:${proj.id}`}
                        icon={<Play size={13} />}
                        onClick={() => runAction(`start:${proj.id}`, () => api.startProject(proj.id), `已启动 ${proj.name}`)}
                      >
                        {isMulti ? '一键全启' : '启动'}
                      </Button>
                    ) : (
                      <>
                        <Button
                          variant="danger"
                          size="sm"
                          loading={busyKey === `stop:${proj.id}`}
                          icon={<Square size={13} />}
                          onClick={() => runAction(`stop:${proj.id}`, () => api.stopProject(proj.id), `已停止 ${proj.name}`)}
                        >
                          {isMulti ? '全部停止' : '停止'}
                        </Button>
                        <Button
                          variant="soft"
                          size="sm"
                          loading={busyKey === `restart:${proj.id}`}
                          icon={<RotateCw size={13} />}
                          onClick={() => runAction(`restart:${proj.id}`, () => api.restartProject(proj.id), `已重启 ${proj.name}`)}
                        >
                          重启
                        </Button>
                      </>
                    )}

                    <Tooltip title="开机随母座自启">
                      <span style={{ display: 'inline-flex' }}>
                        <Switch
                          size="sm"
                          ariaLabel="开机随母座自启"
                          checked={proj.autoStart}
                          onChange={(checked) =>
                            runAction(
                              `auto:${proj.id}`,
                              () => api.saveProject({ ...proj, autoStart: checked }),
                              checked ? '已开启随母座自启' : '已关闭随母座自启'
                            )
                          }
                        />
                      </span>
                    </Tooltip>

                    {proj.deployMode === 'managed' && proj.sourceDir && (
                      <Tooltip title={`从来源目录重新同步最新打包产物到母座：${proj.sourceDir}`}>
                        <Button
                          variant="soft"
                          size="sm"
                          loading={busyKey === `redep:${proj.id}`}
                          icon={<UploadCloud size={13} />}
                          onClick={() =>
                            runAction(
                              `redep:${proj.id}`,
                              () => api.redeployProject(proj.id, { buildFromSource: false, restartAfter: anyRunning }),
                              `已从来源目录更新「${proj.name}」的部署版本`
                            )
                          }
                        >
                          更新部署
                        </Button>
                      </Tooltip>
                    )}

                    <Button variant="soft" size="sm" icon={<FileText size={13} />} onClick={() => onOpenLogs(proj.id, null)}>
                      日志
                    </Button>
                    <Tooltip title="打开目录">
                      <Button variant="ghost" size="sm" style={{ padding: '4px 7px' }} onClick={() => openFolder(proj.rootDir)}>
                        <FolderOpen size={14} />
                      </Button>
                    </Tooltip>
                    <Tooltip title="编辑配置">
                      <Button variant="ghost" size="sm" style={{ padding: '4px 7px' }} onClick={() => onEditProject(proj)}>
                        <Edit3 size={14} />
                      </Button>
                    </Tooltip>
                    <Popconfirm
                      title={`移除「${proj.name}」？`}
                      description="仅从母座移除配置，不会删除磁盘上的任何项目源码。"
                      confirmText="确认移除"
                      cancelText="取消"
                      onConfirm={() => runAction(`del:${proj.id}`, () => api.deleteProject(proj.id), '已移除项目')}
                    >
                      <Button variant="ghost" size="sm" style={{ padding: '4px 7px', color: 'var(--vela-danger)' }}>
                        <Trash2 size={14} />
                      </Button>
                    </Popconfirm>
                  </div>
                </div>

                {isExpanded && (
                  <div className="dock-services-panel">
                    {proj.services.map((svc) => {
                      const st = svc.runtimeState;
                      const running = st?.status === 'running' || st?.status === 'starting';
                      return (
                        <div key={svc.id} className="dock-service-item">
                          <div className="dock-row" style={{ flex: 1, minWidth: 240 }}>
                            {statusBadge(st?.status)}
                            <Badge tone="neutral">{ROLE_LABELS[svc.role] || svc.role}</Badge>
                            <strong style={{ color: 'var(--vela-text)' }}>{svc.name}</strong>
                            {svc.mode === 'static' ? (
                              <Badge tone="brand">静态反代 · {svc.staticDir}</Badge>
                            ) : (
                              <span className="dock-mono" style={{ fontSize: 12, color: 'var(--vela-text-secondary)' }}>
                                {svc.command || '(未配置命令)'}
                              </span>
                            )}
                            {svc.runtimes.map((r) => (
                              <Badge key={`${r.type}@${r.version}`} tone="neutral">
                                {r.type}@{r.version}
                              </Badge>
                            ))}
                            {(st?.ports || []).map((p) => (
                              <button type="button" key={p.port} className="dock-port-pill" onClick={() => openUrl(p.url)}>
                                :{p.port} <ExternalLink size={10} />
                              </button>
                            ))}
                            {st?.lastError && (
                              <span style={{ color: 'var(--vela-danger)', fontSize: 12 }}>{st.lastError}</span>
                            )}
                          </div>

                          <div className="dock-row">
                            {!running ? (
                              <Button
                                variant="primary"
                                size="sm"
                                loading={busyKey === `s:${proj.id}:${svc.id}`}
                                icon={<Play size={12} />}
                                onClick={() => runAction(`s:${proj.id}:${svc.id}`, () => api.startProject(proj.id, svc.id))}
                              >
                                启动
                              </Button>
                            ) : (
                              <Button
                                variant="danger"
                                size="sm"
                                loading={busyKey === `x:${proj.id}:${svc.id}`}
                                icon={<Square size={12} />}
                                onClick={() => runAction(`x:${proj.id}:${svc.id}`, () => api.stopProject(proj.id, svc.id))}
                              >
                                停止
                              </Button>
                            )}
                            {svc.installCommand && (
                              <Button
                                variant="soft"
                                size="sm"
                                loading={busyKey === `inst:${proj.id}:${svc.id}`}
                                icon={<Package size={12} />}
                                onClick={() => {
                                  onOpenLogs(proj.id, svc.id);
                                  runAction(
                                    `inst:${proj.id}:${svc.id}`,
                                    () => api.prepareProject(proj.id, svc.id, 'install'),
                                    `${svc.name} 依赖安装完成`
                                  );
                                }}
                              >
                                装依赖
                              </Button>
                            )}
                            {svc.buildCommand && (
                              <Button
                                variant="soft"
                                size="sm"
                                loading={busyKey === `bld:${proj.id}:${svc.id}`}
                                icon={<Hammer size={12} />}
                                onClick={() => {
                                  onOpenLogs(proj.id, svc.id);
                                  runAction(
                                    `bld:${proj.id}:${svc.id}`,
                                    () => api.prepareProject(proj.id, svc.id, 'build'),
                                    `${svc.name} 构建完成`
                                  );
                                }}
                              >
                                Build
                              </Button>
                            )}
                            {svc.mode === 'process' && (
                              <Tooltip title="打开已注入该项目独立隔离运行环境（Node/Python/JDK/venv）的 PowerShell 终端，敲命令不影响宿主机环境">
                                <Button
                                  variant="soft"
                                  size="sm"
                                  icon={<Terminal size={12} />}
                                  onClick={() => runAction(`term:${proj.id}:${svc.id}`, () => api.openTerminal(proj.id, svc.id), '已打开隔离终端窗口')}
                                >
                                  隔离终端
                                </Button>
                              </Tooltip>
                            )}
                            <Button variant="ghost" size="sm" onClick={() => onOpenLogs(proj.id, svc.id)}>
                              日志
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </TitaniumCard>
            );
          })}
        </div>
      )}
    </div>
  );
};
