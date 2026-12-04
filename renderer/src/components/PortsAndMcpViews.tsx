import React, { useEffect, useState } from 'react';
import { RefreshCw, ExternalLink, Copy, Check, FolderOpen, Shield, Cpu } from 'lucide-react';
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
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">端口监视器</h1>
          <div className="page-sub">实时探测 Windows TCP 监听端口，精准区分母座托管服务与外部占用进程</div>
        </div>
        <div className="row">
          <input
            className="input mono"
            style={{ width: 150 }}
            placeholder="排查端口号..."
            value={filterPort}
            onChange={(e) => setFilterPort(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load(filterPort)}
          />
          <button className="btn btn-primary" disabled={loading} onClick={() => load(filterPort)}>
            <RefreshCw size={14} /> {loading ? '扫描中...' : '刷新扫描'}
          </button>
        </div>
      </div>

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <table className="table">
          <thead>
            <tr>
              <th>端口</th>
              <th>监听地址</th>
              <th>归属</th>
              <th>进程名</th>
              <th>PID</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 28 }}>
                  未发现匹配的监听端口
                </td>
              </tr>
            ) : (
              items.map((it) => (
                <tr key={`${it.port}-${it.pid}`}>
                  <td className="mono" style={{ fontWeight: 700, color: it.managed ? 'var(--accent)' : 'var(--text)' }}>
                    :{it.port}
                  </td>
                  <td className="mono muted">{it.address}</td>
                  <td>
                    {it.managed ? (
                      <span className="pill pill-rt">
                        母座托管 · {it.projectName} / {it.serviceName}
                      </span>
                    ) : (
                      <span className="pill">外部进程</span>
                    )}
                  </td>
                  <td className="mono">{it.processName}</td>
                  <td className="mono muted">{it.pid}</td>
                  <td>
                    <button className="btn btn-sm" onClick={() => openUrl(it.url)}>
                      <ExternalLink size={12} /> 访问
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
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
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">MCP 智能体接入</h1>
          <div className="page-sub">支持 Antigravity、Cursor、Claude Desktop 等智能体直接启停项目、拉取隔离环境、查端口与看日志</div>
        </div>
        <button className="btn" onClick={onRefresh}><RefreshCw size={14} /> 刷新</button>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="row">
            <Cpu size={18} color="var(--accent)" />
            <strong>Streamable HTTP Endpoint：</strong>
            <span className="pill pill-port" onClick={() => copyText('MCP 地址', mcpInfo?.endpoint || '')}>
              {mcpInfo?.endpoint || 'http://127.0.0.1:18080/mcp'}
            </span>
          </div>
          <label className="row" style={{ cursor: 'pointer' }}>
            <Shield size={15} color={settings?.mcpAuthEnabled ? 'var(--accent)' : 'var(--text-muted)'} />
            <input
              type="checkbox"
              checked={Boolean(settings?.mcpAuthEnabled)}
              onChange={(e) => onUpdateSettings({ mcpAuthEnabled: e.target.checked })}
            />
            <span>启用 Bearer Token 鉴权</span>
          </label>
        </div>
      </div>

      <div className="form-grid" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
            <strong>方式一：Streamable HTTP 配置（推荐）</strong>
            <button className="btn btn-sm btn-primary" onClick={() => copyText('HTTP MCP 配置', httpJson)}>
              {copied === 'HTTP MCP 配置' ? <Check size={13} /> : <Copy size={13} />} 复制 JSON
            </button>
          </div>
          <pre className="code-block">{httpJson}</pre>
        </div>

        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
            <strong>方式二：Stdio 桥接配置（兼容旧客户端）</strong>
            <button className="btn btn-sm" onClick={() => copyText('Stdio MCP 配置', stdioJson)}>
              {copied === 'Stdio MCP 配置' ? <Check size={13} /> : <Copy size={13} />} 复制 JSON
            </button>
          </div>
          <pre className="code-block">{stdioJson}</pre>
        </div>
      </div>

      <div className="card">
        <strong style={{ display: 'block', marginBottom: 10 }}>实时 MCP 工具调用审计（最近 100 条）</strong>
        {auditList.length === 0 ? (
          <div className="muted" style={{ padding: '16px 0' }}>暂无智能体调用记录。接入上述配置后，AI 每次操作都会实时显示在这里。</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>时间</th>
                <th>工具名</th>
                <th>结果</th>
                <th>耗时</th>
                <th>参数 / 错误</th>
              </tr>
            </thead>
            <tbody>
              {auditList.slice(0, 30).map((a, i) => (
                <tr key={`${a.ts}-${i}`}>
                  <td className="mono muted" style={{ fontSize: 11.5 }}>{new Date(a.ts).toLocaleTimeString()}</td>
                  <td className="mono" style={{ fontWeight: 600 }}>{a.tool}</td>
                  <td>
                    <span className="pill" style={{ color: a.ok ? 'var(--accent)' : 'var(--danger)' }}>
                      {a.ok ? '成功' : '失败'}
                    </span>
                  </td>
                  <td className="mono muted">{a.durationMs}ms</td>
                  <td className="mono muted" style={{ fontSize: 11.5, maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {a.error || JSON.stringify(a.args)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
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

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">系统设置</h1>
          <div className="page-sub">管理开机自启、托盘驻留、隔离运行环境存储目录与下载镜像源</div>
        </div>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 780 }}>
        <label className="row" style={{ justifyContent: 'space-between', cursor: 'pointer' }}>
          <div>
            <strong>开机自动静默启动 Project Dock</strong>
            <div className="muted" style={{ fontSize: 12 }}>Windows 登录后自动启动到系统托盘，并拉起所有勾选了自启的项目</div>
          </div>
          <input
            type="checkbox"
            checked={settings.autoStartApp}
            onChange={(e) => onUpdateSettings({ autoStartApp: e.target.checked })}
          />
        </label>

        <label className="row" style={{ justifyContent: 'space-between', cursor: 'pointer' }}>
          <div>
            <strong>关闭窗口时最小化到系统托盘</strong>
            <div className="muted" style={{ fontSize: 12 }}>保持后台项目、静态反代站点和 MCP 服务持续运行</div>
          </div>
          <input
            type="checkbox"
            checked={settings.minimizeToTray}
            onChange={(e) => onUpdateSettings({ minimizeToTray: e.target.checked })}
          />
        </label>

        <label className="row" style={{ justifyContent: 'space-between', cursor: 'pointer' }}>
          <div>
            <strong>退出母座时自动停止全部托管项目</strong>
            <div className="muted" style={{ fontSize: 12 }}>勾选后彻底退出程序时将整树清理所有由母座启动的子进程</div>
          </div>
          <input
            type="checkbox"
            checked={settings.stopProjectsOnQuit}
            onChange={(e) => onUpdateSettings({ stopProjectsOnQuit: e.target.checked })}
          />
        </label>

        <label className="row" style={{ justifyContent: 'space-between', cursor: 'pointer' }}>
          <div>
            <strong>为隔离运行环境自动注入国内包管理镜像</strong>
            <div className="muted" style={{ fontSize: 12 }}>自动注入 npmmirror、清华 PyPI、goproxy.cn，显著加快装依赖速度</div>
          </div>
          <input
            type="checkbox"
            checked={settings.injectPackageMirrors}
            onChange={(e) => onUpdateSettings({ injectPackageMirrors: e.target.checked })}
          />
        </label>

        <label className="row" style={{ justifyContent: 'space-between', cursor: 'pointer' }}>
          <div>
            <strong>静态站点允许局域网设备访问（绑定 0.0.0.0）</strong>
            <div className="muted" style={{ fontSize: 12 }}>开启后手机或同局域网电脑可直接预览内置托管的前端静态站点</div>
          </div>
          <input
            type="checkbox"
            checked={settings.allowLanStatic}
            onChange={(e) => onUpdateSettings({ allowLanStatic: e.target.checked })}
          />
        </label>

        <div className="field">
          <label>隔离运行环境库存储目录（支持改到 D 盘等大容量盘）</label>
          <div className="row">
            <input className="input mono" style={{ flex: 1 }} value={runtimesDir} onChange={(e) => setRuntimesDir(e.target.value)} />
            <button
              className="btn"
              onClick={async () => {
                const picked = await pickFolder(runtimesDir);
                if (picked) setRuntimesDir(picked);
              }}
            >
              <FolderOpen size={14} /> 选择
            </button>
            <button
              className="btn btn-primary"
              onClick={() => onUpdateSettings({ runtimesDir })}
            >
              保存路径
            </button>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label>运行环境下载源</label>
            <select
              className="select"
              value={settings.mirrorMode}
              onChange={(e) => onUpdateSettings({ mirrorMode: e.target.value as any })}
            >
              <option value="china">国内镜像加速</option>
              <option value="official">官方直连源</option>
              <option value="custom">自定义镜像</option>
            </select>
          </div>
          <div className="field">
            <label>母座监听端口（重启母座生效）</label>
            <div className="row">
              <input className="input mono" style={{ flex: 1 }} value={port} onChange={(e) => setPort(e.target.value)} />
              <button
                className="btn"
                onClick={() => {
                  const n = Number(port);
                  if (n >= 1024 && n <= 65535) onUpdateSettings({ port: n });
                  else notify('端口号须在 1024-65535 之间', true);
                }}
              >
                应用
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
