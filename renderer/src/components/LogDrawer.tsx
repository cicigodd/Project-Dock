import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Input, Select } from 'antd';
import { X, Trash2, Copy } from 'lucide-react';
import { Button, MagneticPills } from '../ui';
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
    if (bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [visibleLogs.length]);

  if (!project) return null;

  return (
    <div className="dock-log-drawer">
      <div className="dock-log-head">
        <div className="dock-row">
          <strong style={{ color: 'var(--text-primary)', fontSize: 13 }}>实时日志 · {project.name}</strong>
          <MagneticPills
            options={tabOptions}
            value={activeServiceId || '__all__'}
            onChange={(k) => onSelectService(k === '__all__' ? null : k)}
            variant="white-pill"
            size="sm"
            ariaLabel="切换服务日志"
          />
        </div>

        <div className="dock-row">
          <Select
            size="small"
            style={{ width: 96 }}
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
            style={{ width: 165 }}
            placeholder="过滤关键词..."
            value={grep}
            onChange={(e) => setGrep(e.target.value)}
          />
          <Button
            variant="soft"
            size="sm"
            icon={<Copy size={12} />}
            onClick={async () => {
              await navigator.clipboard.writeText(visibleLogs.map((l) => `[${l.serviceId}] ${l.text}`).join('\n'));
              notify('已复制当前日志');
            }}
          >
            复制
          </Button>
          <Button variant="soft" size="sm" icon={<Trash2 size={12} />} onClick={onClear}>
            清空
          </Button>
          <Button variant="ghost" size="sm" style={{ padding: '4px 6px' }} onClick={onClose}>
            <X size={14} />
          </Button>
        </div>
      </div>

      <div className="dock-log-body" ref={bodyRef}>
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
  );
};
