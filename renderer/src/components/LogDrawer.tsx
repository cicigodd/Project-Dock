import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Trash2, Copy, Terminal } from 'lucide-react';
import { Badge, Button, Input, MagneticPills, Modal, Select, Switch } from '@cicig/vela-ui';
import type { LogEntry, ProjectItem } from '../types';

interface Props {
  project: ProjectItem | null;
  activeServiceId: string | null;
  logs: LogEntry[];
  onSelectService: (serviceId: string | null) => void;
  onClear: () => void;
  onClose: () => void;
  notify: (m: string, isError?: boolean) => void;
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
      width={980}
      maximizable
      onClose={onClose}
      title={
        project ? (
          <div className="dock-row">
            <Terminal size={16} style={{ color: 'var(--vela-text)' }} />
            <span>实时运行日志 · {project.name}</span>
            <Badge tone="neutral">{visibleLogs.length} 行</Badge>
          </div>
        ) : undefined
      }
    >
      {project && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, height: '100%' }}>
          <div className="dock-between">
            <MagneticPills
              options={tabOptions}
              value={activeServiceId || '__all__'}
              onChange={(k) => onSelectService(k === '__all__' ? null : k)}
              variant="dark-pill"
              size="sm"
              ariaLabel="切换服务日志"
            />

            <div className="dock-row">
              <Select
                size="sm"
                style={{ width: 98 }}
                value={streamFilter}
                onChange={(v) => setStreamFilter(v as 'all' | 'stdout' | 'stderr')}
                options={[
                  { value: 'all', label: '全部流' },
                  { value: 'stdout', label: 'stdout' },
                  { value: 'stderr', label: '仅错误' }
                ]}
              />
              <Input
                size="sm"
                allowClear
                style={{ width: 185 }}
                placeholder="搜索日志关键词..."
                value={grep}
                onChange={(e) => setGrep(e.target.value)}
              />
              <Switch size="sm" checked={autoScroll} onChange={setAutoScroll} label="自动滚底" />
              <Button
                variant="soft"
                size="sm"
                icon={<Copy size={12} />}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      visibleLogs.map((l) => `${l.ts} [${l.serviceId}/${l.stream}] ${l.text}`).join('\n')
                    );
                    notify('已复制当前日志');
                  } catch {
                    notify('复制失败，请检查剪贴板权限', true);
                  }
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
            style={{ minHeight: '54vh', maxHeight: '72vh' }}
          >
            {visibleLogs.length === 0 ? (
              <div style={{ color: '#71717a' }}>暂无日志输出...</div>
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
