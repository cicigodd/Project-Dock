import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Input, Modal, Select, Switch } from 'antd';
import { Trash2, Copy, Maximize2, Minimize2, Terminal } from 'lucide-react';
import { Badge, Button, MagneticPills } from '../ui';
import type { LogEntry, ProjectItem } from '../types';

interface Props {
  project: ProjectItem | null;
  activeServiceId: string | null;
  logs: LogEntry[];
  onSelectService: (serviceId: string | null) => void;
  onClear: () => void;
  onClose: () => void;
  notify: (m: string) => void;
}

export const LogDrawer: React.FC<Props> = ({
  project,
  activeServiceId,
  logs,
  onSelectService,
  onClear,
  onClose,
  notify
}) => {
  const [streamFilter, setStreamFilter] = useState<'all' | 'stdout' | 'stderr'>('all');
  const [grep, setGrep] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [maximized, setMaximized] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const tabOptions = useMemo(() => {
    if (!project) return [];
    return [
      { key: '__all__', label: '全部合并' },
      ...project.services.map((s) => ({ key: s.id, label: s.name }))
    ];
  }, [project]);

  const visibleLogs = logs.filter((l) => {
    if (activeServiceId && l.serviceId !== activeServiceId) return false;
    if (streamFilter !== 'all' && l.stream !== streamFilter) return false;
    if (grep.trim() && !l.text.toLowerCase().includes(grep.trim().toLowerCase())) return false;
    return true;
  });

  useEffect(() => {
    if (autoScroll && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [visibleLogs.length, autoScroll]);

  return (
    <Modal
      open={Boolean(project)}
      centered
      width={maximized ? '94vw' : 980}
      onCancel={onClose}
      footer={null}
      title={
        project ? (
          <div className="dock-between" style={{ paddingRight: 28 }}>
            <div className="dock-row">
              <Terminal size={16} style={{ color: 'var(--text-primary)' }} />
              <span>实时运行日志 · {project.name}</span>
              <Badge tone="neutral">{visibleLogs.length} 行</Badge>
            </div>
            <Button
              variant="ghost"
              size="sm"
              icon={maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              onClick={() => setMaximized((v) => !v)}
            >
              {maximized ? '还原窗口' : '放大全屏'}
            </Button>
          </div>
        ) : null
      }
    >
      {project && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 4 }}>
          <div className="dock-between">
            <MagneticPills
              options={tabOptions}
              value={activeServiceId || '__all__'}
              onChange={(k) => onSelectService(k === '__all__' ? null : k)}
              variant="white-pill"
              size="sm"
              ariaLabel="切换服务日志"
            />

            <div className="dock-row">
              <Select
                size="small"
                style={{ width: 98 }}
                value={streamFilter}
                onChange={(v) => setStreamFilter(v)}
                options={[
                  { value: 'all', label: '全部流' },
                  { value: 'stdout', label: 'stdout' },
                  { value: 'stderr', label: '仅错误' }
                ]}
              />
              <Input
                size="small"
                allowClear
                style={{ width: 185 }}
                placeholder="搜索日志关键词..."
                value={grep}
                onChange={(e) => setGrep(e.target.value)}
              />
              <div className="dock-row" style={{ gap: 5 }}>
                <Switch size="small" checked={autoScroll} onChange={setAutoScroll} />
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>自动滚底</span>
              </div>
              <Button
                variant="soft"
                size="sm"
                icon={<Copy size={12} />}
                onClick={async () => {
                  await navigator.clipboard.writeText(
                    visibleLogs.map((l) => `${l.ts} [${l.serviceId}/${l.stream}] ${l.text}`).join('\n')
                  );
                  notify('已复制当前日志');
                }}
              >
                复制
              </Button>
              <Button variant="soft" size="sm" icon={<Trash2 size={12} />} onClick={onClear}>
                清空
              </Button>
            </div>
          </div>

          <div
            className="dock-log-body"
            ref={bodyRef}
            style={{
              height: maximized ? '72vh' : '54vh',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-subtle)'
            }}
          >
            {visibleLogs.length === 0 ? (
              <div style={{ color: '#64748b' }}>暂无日志输出...</div>
            ) : (
              visibleLogs.map((l, idx) => (
                <div key={idx} className={l.stream === 'stderr' ? 'dock-log-err' : undefined}>
                  <span className="dock-log-meta">
                    {new Date(l.ts).toLocaleTimeString()} [{l.serviceId}]
                  </span>
                  {l.text}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </Modal>
  );
};
