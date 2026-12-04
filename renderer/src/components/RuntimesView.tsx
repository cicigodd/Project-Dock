import React, { useMemo, useState } from 'react';
import { Download, Trash2, XCircle, HardDrive, RefreshCw } from 'lucide-react';
import {
  Badge,
  Button,
  Input,
  MagneticPills,
  Popconfirm,
  Progress,
  SectionHeader,
  Select,
  TitaniumCard
} from '@cicig/vela-ui';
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
    try {
      await api.cancelRuntime(type, version);
      notify(`已取消下载 ${type}@${version}`);
      onRefresh();
    } catch (err: any) {
      notify(err.message || '取消下载失败', true);
    }
  };

  const handleUninstall = async (type: string, version: string) => {
    try {
      await api.uninstallRuntime(type, version);
      notify(`已卸载 ${type}@${version}`);
      onRefresh();
    } catch (err: any) {
      notify(err.message || '卸载失败', true);
    }
  };

  const tabOptions = useMemo(
    () => [
      { key: 'all' as const, label: '全部环境' },
      ...(runtimes?.catalog || []).map((g) => ({ key: g.type, label: g.label }))
    ],
    [runtimes?.catalog]
  );

  const groups = (runtimes?.catalog || []).filter((g) => activeType === 'all' || g.type === activeType);
  const totalBytes = (runtimes?.installed || []).reduce((acc, i) => acc + (i.sizeBytes || 0), 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <TitaniumCard variant="hero" spotlight style={{ padding: '22px 24px' }}>
        <SectionHeader
          eyebrow="RUNTIME HUB · 宝塔式独立隔离环境库"
          title="运行环境中心"
          subtitle="按项目与版本一键下载免安装便携版运行时，完全不依赖宿主机全局环境，多版本共存零冲突"
          rightSlot={
            <div className="dock-row">
              <Select
                size="sm"
                style={{ width: 150 }}
                value={settings?.mirrorMode || 'china'}
                onChange={(v) => onUpdateSettings({ mirrorMode: v as DockSettings['mirrorMode'] })}
                options={[
                  { value: 'china', label: '国内镜像加速' },
                  { value: 'official', label: '官方直连源' },
                  { value: 'custom', label: '自定义镜像' }
                ]}
              />
              <Button variant="soft" size="sm" icon={<RefreshCw size={14} />} onClick={onRefresh}>
                刷新
              </Button>
            </div>
          }
        />

        <div className="dock-between" style={{ paddingTop: 4 }}>
          <div className="dock-row">
            <HardDrive size={15} style={{ color: 'var(--vela-text-secondary)' }} />
            <span style={{ fontSize: 12.5, color: 'var(--vela-text-secondary)' }}>环境存放目录：</span>
            <span className="dock-mono" style={{ fontSize: 12, color: 'var(--vela-text)' }}>
              {runtimes?.runtimesDir || '...'}
            </span>
            <Badge tone="neutral">
              已装 {runtimes?.installed?.length || 0} 个 · 共 {formatBytes(totalBytes)}
            </Badge>
          </div>

          <div className="dock-row">
            <Select
              size="sm"
              style={{ width: 118 }}
              value={customType}
              onChange={(v) => setCustomType(v as RuntimeType)}
              options={[
                { value: 'node', label: 'Node.js' },
                { value: 'python', label: 'Python' },
                { value: 'java', label: 'Java' },
                { value: 'maven', label: 'Maven' },
                { value: 'go', label: 'Go' }
              ]}
            />
            <Input
              mono
              size="sm"
              style={{ width: 185 }}
              placeholder="输入版本号如 20.16.0"
              value={customVer}
              onChange={(e) => setCustomVer(e.target.value)}
            />
            <Button
              variant="primary"
              size="sm"
              disabled={!customVer.trim()}
              icon={<Download size={13} />}
              onClick={() => {
                handleInstall(customType, customVer.trim());
                setCustomVer('');
              }}
            >
              下载指定版本
            </Button>
          </div>
        </div>
      </TitaniumCard>

      <MagneticPills
        options={tabOptions}
        value={activeType}
        onChange={setActiveType}
        variant="dark-pill"
        size="sm"
        ariaLabel="运行环境分类"
      />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {groups.map((grp, gIdx) => (
          <TitaniumCard key={grp.type} staggerIndex={gIdx} style={{ padding: '18px 20px' }}>
            <div style={{ marginBottom: 14 }}>
              <div className="dock-row">
                <strong style={{ fontSize: 16, color: 'var(--vela-text)' }}>{grp.label}</strong>
                <Badge tone="neutral">{grp.category}</Badge>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--vela-text-secondary)', marginTop: 4 }}>{grp.description}</div>
            </div>

            <div className="dock-runtime-grid">
              {grp.versions.map((ver) => {
                const task = liveTasks[ver.key] || ver.task;
                const active = task && ['downloading', 'extracting', 'verifying'].includes(task.status);

                return (
                  <div key={ver.key} className="dock-runtime-tile">
                    <div className="dock-between">
                      <div className="dock-row" style={{ gap: 6 }}>
                        <strong className="dock-mono" style={{ fontSize: 15.5, color: 'var(--vela-text)' }}>
                          {ver.version}
                        </strong>
                        <Badge tone={ver.recommended ? 'ink' : 'neutral'}>{ver.tag}</Badge>
                      </div>
                      {ver.installed ? (
                        <Badge tone="success">已安装 · {formatBytes(ver.sizeBytes)}</Badge>
                      ) : (
                        <Badge tone="neutral">未安装</Badge>
                      )}
                    </div>

                    {active && task && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <Progress percent={task.percent || 5} label={task.message} />
                      </div>
                    )}

                    {task?.status === 'failed' && task.error && (
                      <div style={{ color: 'var(--vela-danger)', fontSize: 11.5 }}>{task.error}</div>
                    )}

                    <div className="dock-between" style={{ marginTop: 'auto' }}>
                      <span style={{ fontSize: 12, color: 'var(--vela-text-muted)' }}>
                        {ver.usedBy.length > 0 ? `被 ${ver.usedBy.length} 个服务引用` : '暂未被引用'}
                      </span>
                      {active ? (
                        <Button variant="danger" size="sm" icon={<XCircle size={13} />} onClick={() => handleCancel(grp.type, ver.version)}>
                          取消
                        </Button>
                      ) : ver.installed ? (
                        <Popconfirm
                          title={`卸载隔离环境 ${grp.label} ${ver.version}？`}
                          confirmText="确认卸载"
                          cancelText="取消"
                          onConfirm={() => handleUninstall(grp.type, ver.version)}
                        >
                          <Button variant="danger" size="sm" icon={<Trash2 size={13} />}>卸载</Button>
                        </Popconfirm>
                      ) : (
                        <Button variant="primary" size="sm" icon={<Download size={13} />} onClick={() => handleInstall(grp.type, ver.version)}>
                          一键下载
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </TitaniumCard>
        ))}
      </div>
    </div>
  );
};
