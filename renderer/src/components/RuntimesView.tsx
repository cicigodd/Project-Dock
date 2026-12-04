import React, { useState } from 'react';
import { Download, Trash2, XCircle, HardDrive, RefreshCw } from 'lucide-react';
import { api } from '../api';
import type { DockSettings, RuntimeOverview, RuntimeTask, RuntimeType } from '../types';

interface Props {
  runtimes: RuntimeOverview | null;
  liveTasks: Record<string, RuntimeTask>;
  settings: DockSettings | null;
  onRefresh: () => void;
  onUpdateSettings: (patch: Partial<DockSettings>) => Promise<void>;
  notify: (msg: string, isError?: boolean) => void;
}

function formatBytes(bytes: number) {
  if (!bytes) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

export const RuntimesView: React.FC<Props> = ({
  runtimes,
  liveTasks,
  settings,
  onRefresh,
  onUpdateSettings,
  notify
}) => {
  const [activeType, setActiveType] = useState<'all' | RuntimeType>('all');
  const [customType, setCustomType] = useState<RuntimeType>('node');
  const [customVer, setCustomVer] = useState('');

  const handleInstall = async (type: string, version: string) => {
    try {
      await api.installRuntime(type, version, false);
      notify(`开始下载隔离环境 ${type}@${version}`);
      onRefresh();
    } catch (err: any) {
      notify(err.message || '启动下载失败', true);
    }
  };

  const handleCancel = async (type: string, version: string) => {
    await api.cancelRuntime(type, version);
    notify(`已取消下载 ${type}@${version}`);
    onRefresh();
  };

  const handleUninstall = async (type: string, version: string) => {
    if (!window.confirm(`确定卸载隔离运行环境 ${type}@${version} 吗？`)) return;
    try {
      await api.uninstallRuntime(type, version);
      notify(`已卸载 ${type}@${version}`);
      onRefresh();
    } catch (err: any) {
      notify(err.message || '卸载失败', true);
    }
  };

  const groups = (runtimes?.catalog || []).filter((g) => activeType === 'all' || g.type === activeType);
  const totalBytes = (runtimes?.installed || []).reduce((acc, i) => acc + (i.sizeBytes || 0), 0);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">运行环境中心</h1>
          <div className="page-sub">
            按需下载独立便携版运行时（Node / Python / Java / Maven / Go），项目级严格隔离，完全不依赖宿主机环境
          </div>
        </div>
        <div className="row">
          <select
            className="select"
            style={{ width: 160 }}
            value={settings?.mirrorMode || 'china'}
            onChange={(e) => onUpdateSettings({ mirrorMode: e.target.value as any })}
          >
            <option value="china">国内镜像加速</option>
            <option value="official">官方直连源</option>
            <option value="custom">自定义镜像</option>
          </select>
          <button className="btn" onClick={onRefresh}>
            <RefreshCw size={14} /> 刷新
          </button>
        </div>
      </div>

      {/* Storage bar + custom version download */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="row">
            <HardDrive size={16} color="var(--primary)" />
            <span>环境存放目录：</span>
            <span className="mono muted">{runtimes?.runtimesDir || '...'}</span>
            <span className="pill">已安装 {runtimes?.installed?.length || 0} 个 · 共 {formatBytes(totalBytes)}</span>
          </div>

          <div className="row">
            <select
              className="select"
              style={{ width: 110 }}
              value={customType}
              onChange={(e) => setCustomType(e.target.value as RuntimeType)}
            >
              <option value="node">Node.js</option>
              <option value="python">Python</option>
              <option value="java">Java</option>
              <option value="maven">Maven</option>
              <option value="go">Go</option>
            </select>
            <input
              className="input mono"
              style={{ width: 130 }}
              placeholder="指定版本如 20.16.0"
              value={customVer}
              onChange={(e) => setCustomVer(e.target.value)}
            />
            <button
              className="btn btn-primary btn-sm"
              disabled={!customVer.trim()}
              onClick={() => {
                handleInstall(customType, customVer.trim());
                setCustomVer('');
              }}
            >
              <Download size={13} /> 下载指定版本
            </button>
          </div>
        </div>
      </div>

      {/* Type filter pills */}
      <div className="row" style={{ marginBottom: 14 }}>
        <button className={`btn btn-sm ${activeType === 'all' ? 'btn-primary' : ''}`} onClick={() => setActiveType('all')}>
          全部环境
        </button>
        {(runtimes?.catalog || []).map((g) => (
          <button
            key={g.type}
            className={`btn btn-sm ${activeType === g.type ? 'btn-primary' : ''}`}
            onClick={() => setActiveType(g.type)}
          >
            {g.label}
          </button>
        ))}
      </div>

      {/* Runtime groups */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {groups.map((grp) => (
          <div key={grp.type} className="card">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
              <div>
                <strong style={{ fontSize: 15.5 }}>{grp.label}</strong>
                <span className="pill" style={{ marginLeft: 8 }}>{grp.category}</span>
                <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>{grp.description}</div>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 10 }}>
              {grp.versions.map((ver) => {
                const task = liveTasks[ver.key] || ver.task;
                const active = task && ['downloading', 'extracting', 'verifying'].includes(task.status);

                return (
                  <div
                    key={ver.key}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 10,
                      padding: 12,
                      background: 'var(--bg)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8
                    }}
                  >
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <div className="row" style={{ gap: 6 }}>
                        <strong className="mono" style={{ fontSize: 15 }}>{ver.version}</strong>
                        <span className="pill">{ver.tag}</span>
                      </div>
                      {ver.installed ? (
                        <span className="pill" style={{ color: 'var(--accent)', borderColor: 'rgba(16,185,129,0.4)' }}>
                          已安装 · {formatBytes(ver.sizeBytes)}
                        </span>
                      ) : (
                        <span className="muted" style={{ fontSize: 12 }}>未安装</span>
                      )}
                    </div>

                    {active && task && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        <div className="progress-track">
                          <div className="progress-fill" style={{ width: `${task.percent || 5}%` }} />
                        </div>
                        <div className="row" style={{ justifyContent: 'space-between', fontSize: 11.5 }}>
                          <span className="muted">{task.message}</span>
                          <span className="mono">{task.percent}%</span>
                        </div>
                      </div>
                    )}

                    {task?.status === 'failed' && task.error && (
                      <div style={{ color: 'var(--danger)', fontSize: 11.5 }}>{task.error}</div>
                    )}

                    <div className="row" style={{ justifyContent: 'space-between', marginTop: 'auto' }}>
                      <span className="muted" style={{ fontSize: 11.5 }}>
                        {ver.usedBy.length > 0 ? `被 ${ver.usedBy.length} 个服务引用` : '暂未被引用'}
                      </span>
                      <div className="row">
                        {active ? (
                          <button className="btn btn-sm btn-danger" onClick={() => handleCancel(grp.type, ver.version)}>
                            <XCircle size={13} /> 取消
                          </button>
                        ) : ver.installed ? (
                          <button className="btn btn-sm btn-danger" onClick={() => handleUninstall(grp.type, ver.version)}>
                            <Trash2 size={13} /> 卸载
                          </button>
                        ) : (
                          <button className="btn btn-sm btn-primary" onClick={() => handleInstall(grp.type, ver.version)}>
                            <Download size={13} /> 一键下载
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
