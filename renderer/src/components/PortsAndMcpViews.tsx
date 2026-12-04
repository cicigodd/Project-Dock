import React, { useEffect, useState } from 'react';
import { Input, Select, Switch, Table } from 'antd';
import { RefreshCw, ExternalLink, Copy, Check, FolderOpen, Shield, Cpu } from 'lucide-react';
import { Badge, Button, SectionHeader, TitaniumCard } from '../ui';
import { api, openUrl, pickFolder } from '../api';
import type { DockSettings, McpAuditEntry, McpInfo, PortInspectItem } from '../types';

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
  onUpdateSettings: (patch: Partial<DockSettings>) => Promise<void>;
  notify: (m: string, err?: boolean) => void;
}> = ({ settings, onUpdateSettings, notify }) => {
  const [runtimesDir, setRuntimesDir] = useState(settings?.runtimesDir || '');
  const [port, setPort] = useState(String(settings?.port || 18080));

  useEffect(() => {
    if (settings) {
      setRuntimesDir(settings.runtimesDir);
      setPort(String(settings.port));
    }
  }, [settings]);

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
    </div>
  );
};
