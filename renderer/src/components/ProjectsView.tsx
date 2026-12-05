import React, { useMemo, useState } from 'react';
import {
  Play, Square, RotateCw, Plus, Search, Terminal, FolderOpen,
  FileText, Edit3, Trash2, ExternalLink, ChevronDown, ChevronRight,
  Package, UploadCloud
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
} from '@cicigodd/vela-ui';
import { api, errMsg, openFolder, openUrl } from '../api';
import type { ProjectItem, RuntimeOverview } from '../types';

interface Props {
  projects: ProjectItem[];
  runtimes: RuntimeOverview | null;
  groups: string[];
  onCreateGroup: (name: string) => Promise<string | null>;
  onDeleteGroup: (name: string) => Promise<void>;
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
  groups,
  onCreateGroup,
  onDeleteGroup,
  onRefresh,
  onCreateNew,
  onEditProject,
  onOpenLogs,
  notify
}) => {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('全部');
  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const groupOptions = useMemo(() => {
    const set = new Set<string>(['全部', ...groups]);
    for (const p of projects) set.add(p.group || '默认分组');
    return Array.from(set).map((g) => ({ key: g, label: g }));
  }, [groups, projects]);

  const submitNewGroup = async () => {
    const created = await onCreateGroup(newGroupName);
    if (created) {
      setGroup(created);
      setNewGroupName('');
      setAddingGroup(false);
    }
  };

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
      notify(errMsg(err, '操作失败'), true);
    } finally {
      setBusyKey(null);
    }
  };

  const toggleExpand = (id: string, defaultOpen: boolean) => {
    setExpanded((prev) => ({ ...prev, [id]: !(prev[id] ?? defaultOpen) }));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <TitaniumCard variant="hero" spotlight style={{ padding: '20px 24px' }}>
        <SectionHeader
          title="项目管理"
          rightSlot={
            <Button variant="primary" icon={<Plus size={15} />} onClick={onCreateNew}>
              导入项目
            </Button>
          }
        />

        <div className="dock-bento-kpi" style={{ marginBottom: 0 }}>
          <StatCard label="托管项目" value={<NumberTicker value={projects.length} decimals={0} />} />
          <StatCard
            label="运行中服务"
            value={<NumberTicker value={totalRunningServices} decimals={0} />}
            tone={totalRunningServices > 0 ? 'success' : 'default'}
          />
          <StatCard
            label="监听端口"
            value={<NumberTicker value={totalActivePorts} decimals={0} />}
            tone={totalActivePorts > 0 ? 'success' : 'default'}
          />
          <StatCard label="已装环境" value={<NumberTicker value={runtimes?.installed?.length || 0} decimals={0} />} />
        </div>
      </TitaniumCard>

      <div className="dock-toolbar">
        <div className="dock-row" style={{ gap: 8 }}>
          <MagneticPills
            options={groupOptions}
            value={activeGroup}
            onChange={setGroup}
            variant="dark-pill"
            size="sm"
            ariaLabel="项目分组筛选"
          />
          {addingGroup ? (
            <div className="dock-row" style={{ gap: 6 }}>
              <Input
                allowClear
                style={{ width: 148 }}
                placeholder="新分组名"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitNewGroup();
                  if (e.key === 'Escape') {
                    setAddingGroup(false);
                    setNewGroupName('');
                  }
                }}
                autoFocus
              />
              <Button variant="primary" size="sm" onClick={submitNewGroup}>确定</Button>
              <Button
                variant="soft"
                size="sm"
                onClick={() => {
                  setAddingGroup(false);
                  setNewGroupName('');
                }}
              >
                取消
              </Button>
            </div>
          ) : (
            <>
              <Button variant="soft" size="sm" icon={<Plus size={13} />} onClick={() => setAddingGroup(true)}>
                新建分组
              </Button>
              {activeGroup !== '全部' &&
                activeGroup !== '默认分组' &&
                !projects.some((p) => (p.group || '默认分组') === activeGroup) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    style={{ color: 'var(--vela-danger)' }}
                    icon={<Trash2 size={13} />}
                    onClick={async () => {
                      const target = activeGroup;
                      setGroup('全部');
                      await onDeleteGroup(target);
                    }}
                  >
                    删除分组
                  </Button>
                )}
            </>
          )}
        </div>
        <Input
          allowClear
          prefix={<Search size={14} />}
          placeholder="搜索项目、路径或命令..."
          style={{ width: 260 }}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {filtered.length === 0 ? (
        <TitaniumCard style={{ padding: '28px 20px' }}>
          <Empty
            title="暂无项目"
            description="点击导入项目，按服务分别托管运行。"
            action={
              <Button variant="primary" icon={<Plus size={15} />} onClick={onCreateNew}>
                导入项目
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
              <TitaniumCard key={proj.id} staggerIndex={pIdx} className="dock-proj-card">
                <div className="dock-proj-head">
                  <div className="dock-proj-row1">
                    <div className="dock-proj-title-left">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="dock-proj-expand"
                        onClick={() => toggleExpand(proj.id, isMulti)}
                        aria-label="展开或收起服务列表"
                      >
                        {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      </Button>
                      <span className="dock-proj-name" title={proj.name}>
                        {proj.name}
                      </span>
                      {statusBadge(proj.status)}
                    </div>

                    <div className="dock-proj-actions">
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

                      <span className="dock-vsep" />

                      <div className="dock-icon-group">
                        <Tooltip title="打开目录">
                          <Button variant="ghost" size="sm" className="dock-icon-btn" onClick={() => openFolder(proj.rootDir)}>
                            <FolderOpen size={14} />
                          </Button>
                        </Tooltip>
                        <Tooltip title="编辑配置">
                          <Button variant="ghost" size="sm" className="dock-icon-btn" onClick={() => onEditProject(proj)}>
                            <Edit3 size={14} />
                          </Button>
                        </Tooltip>
                        <Popconfirm
                          title={`移除「${proj.name}」？`}
                          description="仅移除配置，不删本地源码。"
                          confirmText="移除"
                          cancelText="取消"
                          onConfirm={() => runAction(`del:${proj.id}`, () => api.deleteProject(proj.id), '已移除')}
                        >
                          <Button variant="ghost" size="sm" className="dock-icon-btn" style={{ color: 'var(--vela-danger)' }}>
                            <Trash2 size={14} />
                          </Button>
                        </Popconfirm>
                      </div>
                    </div>
                  </div>

                  <div className="dock-proj-row2">
                    <div className="dock-proj-meta-bar">
                      <span className="dock-proj-meta">
                        {proj.group || '默认分组'}
                        {isMulti ? ` · ${proj.services.length} 服务` : ''}
                        {proj.deployMode !== 'managed' ? ' · 直连' : ''}
                      </span>
                      <span className="dock-vsep" />
                      <span className="dock-proj-path" title={proj.rootDir}>
                        {proj.rootDir}
                      </span>
                      {!isExpanded &&
                        (proj.ports || []).map((pt) => (
                          <Tooltip key={`${pt.serviceId}-${pt.port}`} title={`打开 ${pt.url} (${pt.processName}, PID ${pt.pid})`}>
                            <button type="button" className="dock-port-pill" onClick={() => openUrl(pt.url)}>
                              {pt.role ? `${ROLE_LABELS[pt.role] || ''} ` : ''}:{pt.port}
                              <ExternalLink size={11} />
                            </button>
                          </Tooltip>
                        ))}
                    </div>

                    <div className="dock-proj-actions">
                      <Switch
                        size="sm"
                        label="自启"
                        ariaLabel="开机自启"
                        checked={proj.autoStart}
                        onChange={(checked) =>
                          runAction(
                            `auto:${proj.id}`,
                            () => api.saveProject({ ...proj, autoStart: checked }),
                            checked ? '已开启自启' : '已关闭自启'
                          )
                        }
                      />
                      {proj.deployMode === 'managed' && proj.sourceDir && (
                        <Tooltip title={`同步最新产物：${proj.sourceDir}`}>
                          <Button
                            variant="soft"
                            size="sm"
                            loading={busyKey === `redep:${proj.id}`}
                            icon={<UploadCloud size={13} />}
                            onClick={() => {
                              const needPyInstall = proj.services.some(
                                (s) => s.runtimes.some((r) => r.type === 'python') && Boolean(s.installCommand?.trim())
                              );
                              runAction(
                                `redep:${proj.id}`,
                                () =>
                                  api.redeployProject(proj.id, {
                                    buildFromSource: false,
                                    installDepsAfterDeploy: needPyInstall,
                                    restartAfter: anyRunning
                                  }),
                                '已更新部署'
                              );
                            }}
                          >
                            更新
                          </Button>
                        </Tooltip>
                      )}
                      <Button variant="soft" size="sm" icon={<FileText size={13} />} onClick={() => onOpenLogs(proj.id, null)}>
                        日志
                      </Button>
                    </div>
                  </div>
                </div>

                {isExpanded && (
                  <div className="dock-services-panel">
                    {proj.services.map((svc, sIdx) => {
                      const st = svc.runtimeState;
                      const running = st?.status === 'running' || st?.status === 'starting';
                      const proxySummary =
                        svc.mode === 'static' && svc.proxyRules?.[0]
                          ? `反代 ${svc.proxyRules[0].prefix} → ${svc.proxyRules[0].target}`
                          : '';
                      const subLine = svc.mode === 'static' ? proxySummary : svc.command || '未配置启动命令';
                      return (
                        <div key={svc.id} className="dock-service-item">
                          <div className="dock-service-info">
                            <div className="dock-service-top">
                              {isMulti && <span className="dock-service-idx">#{sIdx + 1}</span>}
                              {statusBadge(st?.status)}
                              <span className="dock-service-name" title={svc.name}>
                                {svc.name}
                              </span>
                              {(st?.ports || []).map((p) => (
                                <Tooltip key={p.port} title={`打开 ${p.url}`}>
                                  <button type="button" className="dock-port-pill" onClick={() => openUrl(p.url)}>
                                    :{p.port} <ExternalLink size={10} />
                                  </button>
                                </Tooltip>
                              ))}
                            </div>
                            {(svc.mode === 'static' || svc.runtimes.length > 0 || subLine) && (
                              <div className="dock-service-sub">
                                {svc.mode === 'static' ? (
                                  <span className="dock-rt-tag">静态托管</span>
                                ) : (
                                  svc.runtimes.map((r) => (
                                    <span key={`${r.type}@${r.version}`} className="dock-rt-tag">
                                      {r.type}@{r.version}
                                    </span>
                                  ))
                                )}
                                {subLine && (
                                  <span className="dock-service-cmd" title={subLine}>
                                    {subLine}
                                  </span>
                                )}
                              </div>
                            )}
                            {st?.lastError && (
                              <div className="dock-service-err" title={st.lastError}>
                                {st.lastError}
                              </div>
                            )}
                          </div>

                          <div className="dock-service-actions">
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
                            {svc.mode === 'process' && (
                              <Tooltip title="在隔离环境中打开终端">
                                <Button
                                  variant="soft"
                                  size="sm"
                                  icon={<Terminal size={12} />}
                                  onClick={() => runAction(`term:${proj.id}:${svc.id}`, () => api.openTerminal(proj.id, svc.id), '已打开终端')}
                                >
                                  终端
                                </Button>
                              </Tooltip>
                            )}
                            <Button
                              variant="soft"
                              size="sm"
                              icon={<FileText size={12} />}
                              onClick={() => onOpenLogs(proj.id, svc.id)}
                            >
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
