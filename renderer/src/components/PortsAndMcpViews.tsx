import React, { useEffect, useRef, useState } from 'react';
import { Alert, Input, Modal, Progress, Select, Switch, Table } from 'antd';
import { RefreshCw, ExternalLink, Copy, Check, FolderOpen, Shield, Cpu, Download, Upload, ArrowRightLeft } from 'lucide-react';
import { Badge, Button, MagneticPills, SectionHeader, TitaniumCard } from '../ui';
import { api, openUrl, pickFolder, pickMigrationFile, saveArchiveFile } from '../api';
import type { DockSettings, McpAuditEntry, McpInfo, MigrationProgress, PortInspectItem, ProjectItem } from '../types';

export const PortsView: React.FC<{ notify: (m: string, err?: boolean) => void }> = ({ notify }) => {
  const [items, setItems] = useState<PortInspectItem[]>([]);
  const [filterPort, setFilterPort] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async (p?: string) => {
    setLoading(true);
    try {
      const num = p && /^\d+$/.test(p.trim()) ? Number(p.trim()) : undefined;
      const res = await api.inspectPorts(num);
      setItems(res.items || []);
    } catch (err: any) {
      notify(err.message || '端口扫描失败', true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <TitaniumCard variant="hero" spotlight style={{ padding: '22px 24px' }}>
        <SectionHeader
          eyebrow="NETWORK · OS 级端口反查"
          title="端口监视器"
          subtitle="实时探测 Windows TCP 监听端口，精准区分母座托管服务与外部占用进程"
          marginBottom={0}
          rightSlot={
            <div className="dock-row">
              <Input
                className="dock-mono"
                allowClear
                style={{ width: 165 }}
                placeholder="排查端口号..."
                value={filterPort}
                onChange={(e) => setFilterPort(e.target.value)}
                onPressEnter={() => load(filterPort)}
              />
              <Button variant="primary" size="sm" loading={loading} icon={<RefreshCw size={14} />} onClick={() => load(filterPort)}>
                刷新扫描
              </Button>
            </div>
          }
        />
      </TitaniumCard>

      <TitaniumCard style={{ padding: 12 }}>
        <Table<PortInspectItem>
          rowKey={(r) => `${r.port}-${r.pid}`}
          dataSource={items}
          loading={loading}
          pagination={{ pageSize: 15, showSizeChanger: false }}
          columns={[
            {
              title: '端口',
              dataIndex: 'port',
              width: 110,
              render: (port: number, r) => (
                <span className="dock-mono" style={{ fontWeight: 800, color: r.managed ? 'var(--tone-down)' : 'var(--text-primary)' }}>
                  :{port}
                </span>
              )
            },
            { title: '监听地址', dataIndex: 'address', width: 140, render: (v) => <span className="dock-mono">{v}</span> },
            {
              title: '归属',
              render: (_, r) =>
                r.managed ? (
                  <Badge tone="down" liveDot>母座托管 · {r.projectName} / {r.serviceName}</Badge>
                ) : (
                  <Badge tone="neutral">外部进程</Badge>
                )
            },
            { title: '进程名', dataIndex: 'processName', render: (v) => <span className="dock-mono">{v}</span> },
            { title: 'PID', dataIndex: 'pid', width: 90, render: (v) => <span className="dock-mono">{v}</span> },
            {
              title: '操作',
              width: 110,
              render: (_, r) => (
                <Button variant="soft" size="sm" icon={<ExternalLink size={12} />} onClick={() => openUrl(r.url)}>
                  访问
                </Button>
              )
            }
          ]}
        />
      </TitaniumCard>
    </div>
  );
};

export const McpView: React.FC<{
  mcpInfo: McpInfo | null;
  liveAudit: McpAuditEntry[];
  settings: DockSettings | null;
  onUpdateSettings: (patch: Partial<DockSettings>) => Promise<void>;
  onRefresh: () => void;
  notify: (m: string, err?: boolean) => void;
}> = ({ mcpInfo, liveAudit, settings, onUpdateSettings, onRefresh, notify }) => {
  const [copied, setCopied] = useState<string | null>(null);

  const copyText = async (label: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(label);
    notify(`已复制 ${label}`);
    setTimeout(() => setCopied(null), 1800);
  };

  const httpJson = JSON.stringify(mcpInfo?.httpConfigSnippet || {}, null, 2);
  const stdioJson = JSON.stringify(mcpInfo?.stdioConfigSnippet || {}, null, 2);
  const auditList = liveAudit.length > 0 ? liveAudit : mcpInfo?.auditLog || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <TitaniumCard variant="hero" spotlight style={{ padding: '22px 24px' }}>
        <SectionHeader
          eyebrow="MCP SERVER · 智能体控制平面"
          title="MCP 智能体接入"
          subtitle="让 Antigravity、Cursor、Claude Desktop 等 AI 智能体直接拉取隔离环境、启停项目、排查日志与端口"
          rightSlot={
            <Button variant="soft" size="sm" icon={<RefreshCw size={14} />} onClick={onRefresh}>
              刷新状态
            </Button>
          }
        />

        <div className="dock-between">
          <div className="dock-row">
            <Cpu size={17} style={{ color: 'var(--tone-down)' }} />
            <span style={{ fontWeight: 600 }}>Streamable HTTP Endpoint：</span>
            <button className="dock-port-pill" onClick={() => copyText('MCP 地址', mcpInfo?.endpoint || '')}>
              {mcpInfo?.endpoint || 'http://127.0.0.1:18080/mcp'}
              <Copy size={11} />
            </button>
          </div>
          <div className="dock-row">
            <Shield size={15} style={{ color: settings?.mcpAuthEnabled ? 'var(--tone-down)' : 'var(--text-muted)' }} />
            <span style={{ fontSize: 13 }}>启用 Bearer Token 鉴权</span>
            <Switch
              checked={Boolean(settings?.mcpAuthEnabled)}
              onChange={(checked) => onUpdateSettings({ mcpAuthEnabled: checked })}
            />
          </div>
        </div>
      </TitaniumCard>

      <div className="dock-form-grid">
        <TitaniumCard style={{ padding: 18 }}>
          <div className="dock-between" style={{ marginBottom: 12 }}>
            <strong style={{ color: 'var(--text-primary)' }}>方式一：Streamable HTTP 配置（推荐）</strong>
            <Button
              variant="primary"
              size="sm"
              icon={copied === 'HTTP MCP 配置' ? <Check size={13} /> : <Copy size={13} />}
              onClick={() => copyText('HTTP MCP 配置', httpJson)}
            >
              复制 JSON
            </Button>
          </div>
          <pre className="dock-code-block">{httpJson}</pre>
        </TitaniumCard>

        <TitaniumCard style={{ padding: 18 }}>
          <div className="dock-between" style={{ marginBottom: 12 }}>
            <strong style={{ color: 'var(--text-primary)' }}>方式二：Stdio 桥接配置（兼容旧客户端）</strong>
            <Button
              variant="soft"
              size="sm"
              icon={copied === 'Stdio MCP 配置' ? <Check size={13} /> : <Copy size={13} />}
              onClick={() => copyText('Stdio MCP 配置', stdioJson)}
            >
              复制 JSON
            </Button>
          </div>
          <pre className="dock-code-block">{stdioJson}</pre>
        </TitaniumCard>
      </div>

      <TitaniumCard style={{ padding: 18 }}>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 12, color: 'var(--text-primary)' }}>
          实时 MCP 工具调用审计（最近 100 条）
        </div>
        <Table<McpAuditEntry>
          rowKey={(r, i) => `${r.ts}-${i}`}
          dataSource={auditList}
          pagination={{ pageSize: 10, showSizeChanger: false }}
          locale={{ emptyText: '暂无智能体调用记录。接入上述配置后，AI 每次操作都会实时显示在这里。' }}
          columns={[
            {
              title: '时间',
              dataIndex: 'ts',
              width: 110,
              render: (v) => <span className="dock-mono">{new Date(v).toLocaleTimeString()}</span>
            },
            {
              title: '工具名',
              dataIndex: 'tool',
              width: 190,
              render: (v) => <strong className="dock-mono">{v}</strong>
            },
            {
              title: '结果',
              dataIndex: 'ok',
              width: 90,
              render: (ok) => <Badge tone={ok ? 'down' : 'up'}>{ok ? '成功' : '失败'}</Badge>
            },
            {
              title: '耗时',
              dataIndex: 'durationMs',
              width: 90,
              render: (v) => <span className="dock-mono">{v}ms</span>
            },
            {
              title: '参数 / 错误',
              render: (_, r) => (
                <span className="dock-mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  {r.error || JSON.stringify(r.args)}
                </span>
              )
            }
          ]}
        />
      </TitaniumCard>
    </div>
  );
};

export const SettingsView: React.FC<{
  settings: DockSettings | null;
  projects: ProjectItem[];
  migrationProgress: MigrationProgress | null;
  onUpdateSettings: (patch: Partial<DockSettings>) => Promise<void>;
  onRefreshAll: () => Promise<void>;
  notify: (m: string, err?: boolean) => void;
}> = ({ settings, projects, migrationProgress, onUpdateSettings, onRefreshAll, notify }) => {
  const [runtimesDir, setRuntimesDir] = useState(settings?.runtimesDir || '');
  const [appsDir, setAppsDir] = useState(settings?.appsDir || '');
  const [port, setPort] = useState(String(settings?.port || 18080));

  // Migration state (supports both Full Project Archive .dockpack.tar.gz and Config JSON)
  const [exportMode, setExportMode] = useState<'full' | 'config'>('full');
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [excludeHeavyDirs, setExcludeHeavyDirs] = useState(true);
  const [includeGit, setIncludeGit] = useState(true);
  const [includeRuntimes, setIncludeRuntimes] = useState(false);
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);

  const [pendingFilePath, setPendingFilePath] = useState<string | null>(null);
  const [pendingFileSize, setPendingFileSize] = useState<number>(0);
  const [pendingBundle, setPendingBundle] = useState<Record<string, unknown> | null>(null);
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof api.previewMigration>>['preview'] | null>(null);

  const [targetProjectsDir, setTargetProjectsDir] = useState('');
  const [pathFrom, setPathFrom] = useState('');
  const [pathTo, setPathTo] = useState('');
  const [conflictStrategy, setConflictStrategy] = useState<'overwrite' | 'skip'>('overwrite');
  const [importSettingsFlag, setImportSettingsFlag] = useState(true);
  const [restoreBundledRts, setRestoreBundledRts] = useState(true);
  const [autoInstallRts, setAutoInstallRts] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (settings) {
      setRuntimesDir(settings.runtimesDir);
      setAppsDir(settings.appsDir || '');
      setPort(String(settings.port));
    }
  }, [settings]);

  const handleExportMigration = async () => {
    setExporting(true);
    try {
      const dateStr = new Date().toISOString().slice(0, 10);
      if (exportMode === 'full') {
        const defaultName = `project-dock-full-${dateStr}.dockpack.tar.gz`;
        const outPath = await saveArchiveFile(defaultName);
        if (!outPath) return;
        const res = await api.exportFullArchive({
          outputPath: outPath,
          projectIds: selectedProjectIds.length > 0 ? selectedProjectIds : null,
          includeSecrets,
          excludeHeavyDirs,
          includeGit,
          includeRuntimes
        });
        const mb = (res.sizeBytes / (1024 * 1024)).toFixed(1);
        notify(`整包迁移归档已保存 (${mb} MB，打包 ${res.packedProjectsCount} 个项目源码)`);
      } else {
        const { bundle } = await api.exportMigration(includeSecrets);
        const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `project-dock-config-${dateStr}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        notify('轻量迁移配置 JSON 已导出');
      }
    } catch (err: any) {
      notify(err.message || '导出失败', true);
    } finally {
      setExporting(false);
    }
  };

  const refreshImportPreview = async (
    filePath: string | null,
    bundle: Record<string, unknown> | null,
    nextTargetDir: string,
    from: string,
    to: string
  ) => {
    const replacements = from.trim() && to.trim() ? [{ from: from.trim(), to: to.trim() }] : [];
    if (filePath) {
      const res = await api.inspectMigrationFile({
        filePath,
        targetProjectsDir: nextTargetDir.trim() || null,
        pathReplacements: replacements
      });
      setPreview(res.preview);
      setPendingFileSize(res.fileSizeBytes);
    } else if (bundle) {
      const res = await api.previewMigration(bundle, replacements);
      setPreview(res.preview);
    }
  };

  const handlePickNativeMigrationFile = async () => {
    const picked = await pickMigrationFile();
    if (!picked) return;
    try {
      const res = await api.inspectMigrationFile({ filePath: picked });
      setPendingFilePath(res.filePath);
      setPendingFileSize(res.fileSizeBytes);
      setPendingBundle(res.bundle);
      setPreview(res.preview);
      setTargetProjectsDir(res.preview.suggestedTargetDir || '');
      setPathFrom(res.preview.sourceUserHome || '');
      setPathTo('');
    } catch (err: any) {
      notify(err.message || '读取迁移包失败', true);
    }
  };

  const handleJsonBrowserFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await api.previewMigration(parsed, []);
      setPendingFilePath(null);
      setPendingFileSize(file.size);
      setPendingBundle(parsed);
      setPreview(res.preview);
      setPathFrom(res.preview.sourceUserHome || '');
      setPathTo('');
    } catch (err: any) {
      notify(err.message || '解析迁移文件失败', true);
    }
  };

  const closeImportModal = () => {
    setPendingFilePath(null);
    setPendingBundle(null);
    setPreview(null);
  };

  const handleConfirmImport = async () => {
    if (!pendingFilePath && !pendingBundle) return;
    setImporting(true);
    try {
      const replacements = pathFrom.trim() && pathTo.trim() ? [{ from: pathFrom.trim(), to: pathTo.trim() }] : [];
      const res = pendingFilePath
        ? await api.importMigrationFile({
            filePath: pendingFilePath,
            targetProjectsDir: targetProjectsDir.trim() || null,
            pathReplacements: replacements,
            conflictStrategy,
            importSettings: importSettingsFlag,
            restoreIncludedRuntimes: restoreBundledRts,
            autoInstallMissingRuntimes: autoInstallRts
          })
        : await api.importMigration({
            bundle: pendingBundle!,
            pathReplacements: replacements,
            conflictStrategy,
            importSettings: importSettingsFlag,
            autoInstallMissingRuntimes: autoInstallRts
          });

      const parts = [`导入 ${res.importedCount} 个项目`];
      if (res.skippedCount > 0) parts.push(`跳过 ${res.skippedCount} 个`);
      if (res.restoredRuntimes?.length > 0) parts.push(`离线恢复 ${res.restoredRuntimes.length} 个运行环境`);
      if (res.startedRuntimeDownloads.length > 0) parts.push(`正在下载 ${res.startedRuntimeDownloads.length} 个缺失环境`);
      notify(`迁移完成：${parts.join('，')}`);
      closeImportModal();
      await onRefreshAll();
    } catch (err: any) {
      notify(err.message || '导入失败', true);
    } finally {
      setImporting(false);
    }
  };

  if (!settings) return null;

  const toggleRows: { title: string; desc: string; key: keyof DockSettings }[] = [
    {
      title: '开机自动静默启动 Project Dock',
      desc: 'Windows 登录后自动启动到系统托盘，并拉起所有勾选了自启的项目',
      key: 'autoStartApp'
    },
    {
      title: '关闭窗口时最小化到系统托盘',
      desc: '保持后台项目、静态反代站点和 MCP 服务持续运行',
      key: 'minimizeToTray'
    },
    {
      title: '退出母座时自动停止全部托管项目',
      desc: '彻底退出桌面程序时自动整树清理所有由母座启动的子进程',
      key: 'stopProjectsOnQuit'
    },
    {
      title: '为隔离运行环境自动注入国内包管理镜像',
      desc: '自动注入 npmmirror、清华 PyPI、goproxy.cn，加快依赖安装速度',
      key: 'injectPackageMirrors'
    },
    {
      title: '静态站点允许局域网设备访问（绑定 0.0.0.0）',
      desc: '开启后手机或同局域网电脑可直接预览内置托管的前端静态站点',
      key: 'allowLanStatic'
    }
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <TitaniumCard variant="hero" spotlight style={{ padding: '22px 24px' }}>
        <SectionHeader
          eyebrow="PREFERENCES · 系统偏好"
          title="系统设置"
          subtitle="管理 Windows 开机自启、托盘驻留、隔离运行环境存储路径与镜像加速"
          marginBottom={0}
        />
      </TitaniumCard>

      <TitaniumCard style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 18 }}>
        {toggleRows.map((row) => (
          <div
            key={row.key}
            className="dock-between"
            style={{ paddingBottom: 14, borderBottom: '1px solid var(--border-subtle)' }}
          >
            <div>
              <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{row.title}</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>{row.desc}</div>
            </div>
            <Switch
              checked={Boolean(settings[row.key])}
              onChange={(checked) => onUpdateSettings({ [row.key]: checked })}
            />
          </div>
        ))}

        <div className="dock-field">
          <span className="dock-field-label">托管应用部署目录（母座独立存放已部署项目产物的文件夹，可改到 D 盘）</span>
          <div className="dock-row">
            <Input className="dock-mono" style={{ flex: 1 }} value={appsDir} onChange={(e) => setAppsDir(e.target.value)} />
            <Button
              variant="soft"
              icon={<FolderOpen size={14} />}
              onClick={async () => {
                const picked = await pickFolder(appsDir);
                if (picked) setAppsDir(picked);
              }}
            >
              选择目录
            </Button>
            <Button variant="primary" onClick={() => onUpdateSettings({ appsDir })}>
              保存路径
            </Button>
          </div>
        </div>

        <div className="dock-field">
          <span className="dock-field-label">隔离运行环境库存储目录（支持改到 D 盘等大容量盘）</span>
          <div className="dock-row">
            <Input className="dock-mono" style={{ flex: 1 }} value={runtimesDir} onChange={(e) => setRuntimesDir(e.target.value)} />
            <Button
              variant="soft"
              icon={<FolderOpen size={14} />}
              onClick={async () => {
                const picked = await pickFolder(runtimesDir);
                if (picked) setRuntimesDir(picked);
              }}
            >
              选择目录
            </Button>
            <Button variant="primary" onClick={() => onUpdateSettings({ runtimesDir })}>
              保存路径
            </Button>
          </div>
        </div>

        <div className="dock-form-grid">
          <div className="dock-field">
            <span className="dock-field-label">运行环境下载源</span>
            <Select
              value={settings.mirrorMode}
              onChange={(v) => onUpdateSettings({ mirrorMode: v })}
              options={[
                { value: 'china', label: '国内镜像加速' },
                { value: 'official', label: '官方直连源' },
                { value: 'custom', label: '自定义镜像' }
              ]}
            />
          </div>
          <div className="dock-field">
            <span className="dock-field-label">母座监听端口（重启母座生效）</span>
            <div className="dock-row">
              <Input className="dock-mono" style={{ flex: 1 }} value={port} onChange={(e) => setPort(e.target.value)} />
              <Button
                variant="soft"
                onClick={() => {
                  const n = Number(port);
                  if (n >= 1024 && n <= 65535) onUpdateSettings({ port: n });
                  else notify('端口号须在 1024-65535 之间', true);
                }}
              >
                应用
              </Button>
            </div>
          </div>
        </div>
      </TitaniumCard>

      {/* Cross-computer Migration Export & Import */}
      <TitaniumCard style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="dock-between">
          <div>
            <div className="dock-row">
              <ArrowRightLeft size={16} style={{ color: 'var(--text-primary)' }} />
              <strong style={{ fontSize: 15.5, color: 'var(--text-primary)' }}>跨电脑整包迁移 · 连项目一起搬家</strong>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
              支持将「全部/指定项目源码 + 编排配置 + 可选独立运行环境」打成一个归档包（.dockpack.tar.gz），到新电脑一键解压还原并自动接管
            </div>
          </div>
          <MagneticPills
            options={[
              { key: 'full', label: '整包迁移（含项目代码）' },
              { key: 'config', label: '仅导配置 (.json)' }
            ]}
            value={exportMode}
            onChange={(v) => setExportMode(v as 'full' | 'config')}
            variant="white-pill"
            size="sm"
            ariaLabel="切换迁移导出模式"
          />
        </div>

        {migrationProgress && (
          <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--surface-subtle)', border: '1px solid var(--border-subtle)' }}>
            <div className="dock-between" style={{ fontSize: 12, marginBottom: 4 }}>
              <strong>{migrationProgress.message}</strong>
              <span className="dock-mono">{migrationProgress.percent}%</span>
            </div>
            <Progress percent={migrationProgress.percent} size="small" status="active" showInfo={false} />
          </div>
        )}

        <div className="dock-form-grid">
          <div className="dock-runtime-tile">
            <strong style={{ color: 'var(--text-primary)' }}>
              1. 旧电脑导出（{exportMode === 'full' ? '整包归档 .dockpack.tar.gz' : '轻量配置 .json'}）
            </strong>

            {exportMode === 'full' ? (
              <>
                <Select
                  mode="multiple"
                  allowClear
                  style={{ width: '100%' }}
                  placeholder={`选择要打包的项目（留空默认打包全部 ${projects.length} 个项目）`}
                  value={selectedProjectIds}
                  onChange={setSelectedProjectIds}
                  options={projects.map((p) => ({ value: p.id, label: `${p.name} (${p.services.length} 服务)` }))}
                />
                <div className="dock-row">
                  <Switch size="small" checked={excludeHeavyDirs} onChange={setExcludeHeavyDirs} />
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>自动跳过 node_modules / .venv / target 等缓存（推荐）</span>
                </div>
                <div className="dock-row">
                  <Switch size="small" checked={includeGit} onChange={setIncludeGit} />
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>保留项目 .git 仓库记录</span>
                </div>
                <div className="dock-row">
                  <Switch size="small" checked={includeRuntimes} onChange={setIncludeRuntimes} />
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>连同已下载的隔离运行环境一起打包（纯离线搬家，体积较大）</span>
                </div>
              </>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                仅导出项目配置、前后端编排、所需运行环境清单与面板设置，不包含项目源码文件。
              </div>
            )}

            <div className="dock-row">
              <Switch size="small" checked={includeSecrets} onChange={setIncludeSecrets} />
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>包含敏感环境变量与 MCP Token（默认脱敏）</span>
            </div>

            <div style={{ marginTop: 'auto', paddingTop: 6 }}>
              <Button variant="primary" size="sm" loading={exporting} icon={<Download size={14} />} onClick={handleExportMigration}>
                {exportMode === 'full' ? '选择保存位置并整包导出' : '导出配置文件 (.json)'}
              </Button>
            </div>
          </div>

          <div className="dock-runtime-tile">
            <strong style={{ color: 'var(--text-primary)' }}>2. 新电脑一键解包导入</strong>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              直接选择旧电脑导出的 <strong>.dockpack.tar.gz 整包</strong>（或 .json 轻包）：
              整包会自动把项目源码解压到你选定的总目录，同时恢复离线运行环境或自动拉取缺失环境。
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={handleJsonBrowserFileChosen}
            />
            <div className="dock-row" style={{ marginTop: 'auto', paddingTop: 6 }}>
              <Button variant="primary" size="sm" icon={<Upload size={14} />} onClick={handlePickNativeMigrationFile}>
                选择迁移包 (.dockpack.tar.gz / .json)
              </Button>
              <Button variant="soft" size="sm" onClick={() => fileInputRef.current?.click()}>
                浏览器上传 JSON
              </Button>
            </div>
          </div>
        </div>
      </TitaniumCard>

      {/* Migration Import Preview Modal */}
      <Modal
        open={Boolean((pendingFilePath || pendingBundle) && preview)}
        width={840}
        title={preview?.archiveMode === 'full' ? '导入整包迁移归档（含项目源码）· 预览与还原' : '导入迁移配置 · 预览与路径映射'}
        onCancel={closeImportModal}
        footer={
          <div className="dock-row" style={{ justifyContent: 'flex-end' }}>
            <Button variant="soft" onClick={closeImportModal}>取消</Button>
            <Button variant="primary" loading={importing} onClick={handleConfirmImport}>
              {preview?.archiveMode === 'full'
                ? `一键解压并导入 (${preview?.projectsCount || 0} 个项目)`
                : `确认导入 (${preview?.projectsCount || 0} 个项目)`}
            </Button>
          </div>
        }
        styles={{ body: { maxHeight: '74vh', overflowY: 'auto' } }}
      >
        {preview && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 6 }}>
            <div className="dock-row">
              <Badge tone={preview.archiveMode === 'full' ? 'down' : 'info'}>
                {preview.archiveMode === 'full' ? '整包归档（含项目源码）' : '纯配置迁移'}
              </Badge>
              <Badge tone="info">共 {preview.projectsCount} 个项目</Badge>
              {pendingFileSize > 0 && (
                <Badge tone="neutral">{(pendingFileSize / (1024 * 1024)).toFixed(1)} MB</Badge>
              )}
              {preview.conflictCount > 0 && <Badge tone="warn">同名冲突 {preview.conflictCount} 个</Badge>}
              {preview.includedRuntimes.length > 0 && (
                <Badge tone="down">内含离线环境 {preview.includedRuntimes.length} 个</Badge>
              )}
              {preview.missingRuntimes.length > 0 && (
                <Badge tone="warn">待下载环境 {preview.missingRuntimes.length} 个</Badge>
              )}
            </div>

            {importing && migrationProgress && (
              <div>
                <div className="dock-between" style={{ fontSize: 12, marginBottom: 4 }}>
                  <strong>{migrationProgress.message}</strong>
                  <span className="dock-mono">{migrationProgress.percent}%</span>
                </div>
                <Progress percent={migrationProgress.percent} size="small" status="active" showInfo={false} />
              </div>
            )}

            {preview.archiveMode === 'full' ? (
              <TitaniumCard style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <strong style={{ fontSize: 13 }}>新电脑项目解压存放总目录（所有打包的项目源码将自动解压到此目录下）</strong>
                <div className="dock-row">
                  <Input
                    className="dock-mono"
                    style={{ flex: 1 }}
                    placeholder="例如 D:\Projects"
                    value={targetProjectsDir}
                    onChange={(e) => setTargetProjectsDir(e.target.value)}
                  />
                  <Button
                    variant="soft"
                    size="sm"
                    icon={<FolderOpen size={13} />}
                    onClick={async () => {
                      const picked = await pickFolder(targetProjectsDir || undefined);
                      if (picked) {
                        setTargetProjectsDir(picked);
                        await refreshImportPreview(pendingFilePath, pendingBundle, picked, pathFrom, pathTo);
                      }
                    }}
                  >
                    选择目录
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => refreshImportPreview(pendingFilePath, pendingBundle, targetProjectsDir, pathFrom, pathTo)}
                  >
                    刷新预览
                  </Button>
                </div>
              </TitaniumCard>
            ) : (
              <TitaniumCard style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <strong style={{ fontSize: 13 }}>路径前缀批量替换（可选：新电脑用户名或盘符不同时使用）</strong>
                <div className="dock-row">
                  <Input
                    className="dock-mono"
                    style={{ flex: 1 }}
                    placeholder="旧电脑路径前缀，如 C:\Users\oldname"
                    value={pathFrom}
                    onChange={(e) => setPathFrom(e.target.value)}
                  />
                  <span style={{ color: 'var(--text-muted)' }}>→</span>
                  <Input
                    className="dock-mono"
                    style={{ flex: 1 }}
                    placeholder="新电脑路径前缀，如 D:\code"
                    value={pathTo}
                    onChange={(e) => setPathTo(e.target.value)}
                  />
                  <Button
                    variant="soft"
                    size="sm"
                    icon={<FolderOpen size={13} />}
                    onClick={async () => {
                      const picked = await pickFolder(pathTo || undefined);
                      if (picked) {
                        setPathTo(picked);
                        await refreshImportPreview(pendingFilePath, pendingBundle, targetProjectsDir, pathFrom, picked);
                      }
                    }}
                  >
                    选目录
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => refreshImportPreview(pendingFilePath, pendingBundle, targetProjectsDir, pathFrom, pathTo)}
                  >
                    刷新预览
                  </Button>
                </div>
              </TitaniumCard>
            )}

            {preview.includedRuntimes.length > 0 && (
              <Alert
                type="success"
                showIcon
                message="归档内已包含以下离线独立运行环境（可直接解压使用，无需联网下载）"
                description={
                  <div className="dock-between" style={{ marginTop: 6 }}>
                    <div className="dock-row">
                      {preview.includedRuntimes.map((r) => (
                        <Badge key={r.key} tone="down">{r.key}</Badge>
                      ))}
                    </div>
                    <div className="dock-row">
                      <Switch size="small" checked={restoreBundledRts} onChange={setRestoreBundledRts} />
                      <span style={{ fontSize: 12 }}>恢复包内离线环境</span>
                    </div>
                  </div>
                }
              />
            )}

            {preview.missingRuntimes.length > 0 && (
              <Alert
                type="warning"
                showIcon
                message="目标电脑尚未安装以下隔离运行环境"
                description={
                  <div className="dock-between" style={{ marginTop: 6 }}>
                    <div className="dock-row">
                      {preview.missingRuntimes.map((r) => (
                        <Badge key={r.key} tone="warn">{r.key}</Badge>
                      ))}
                    </div>
                    <div className="dock-row">
                      <Switch size="small" checked={autoInstallRts} onChange={setAutoInstallRts} />
                      <span style={{ fontSize: 12 }}>导入后自动后台下载缺失环境</span>
                    </div>
                  </div>
                }
              />
            )}

            <Table
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={preview.projects}
              columns={[
                { title: '项目', dataIndex: 'name', width: 155, render: (v, r) => <strong>{v} ({r.servicesCount} 服务)</strong> },
                { title: preview.archiveMode === 'full' ? '解压后目录' : '导入后根目录', dataIndex: 'newRootDir', render: (v) => <span className="dock-mono" style={{ fontSize: 11.5 }}>{v}</span> },
                {
                  title: '状态',
                  width: 175,
                  render: (_, r) => (
                    <div className="dock-row" style={{ gap: 4 }}>
                      {r.hasBundledFiles ? (
                        <Badge tone="down">含项目源码</Badge>
                      ) : (
                        <Badge tone={r.existsOnDisk ? 'down' : 'warn'}>{r.existsOnDisk ? '目录存在' : '目录未找到'}</Badge>
                      )}
                      {r.conflict && <Badge tone="warn">同名冲突</Badge>}
                    </div>
                  )
                }
              ]}
            />

            <div className="dock-between">
              <div className="dock-row">
                <span style={{ fontSize: 12.5 }}>同名项目/目录冲突处理：</span>
                <Select
                  size="small"
                  style={{ width: 150 }}
                  value={conflictStrategy}
                  onChange={(v) => setConflictStrategy(v)}
                  options={[
                    { value: 'overwrite', label: '覆盖同名项目' },
                    { value: 'skip', label: '跳过已存在项目' }
                  ]}
                />
              </div>
              <div className="dock-row">
                <Switch size="small" checked={importSettingsFlag} onChange={setImportSettingsFlag} />
                <span style={{ fontSize: 12.5 }}>同时恢复面板设置（镜像源/主题等）</span>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
