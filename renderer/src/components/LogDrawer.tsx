import React, { useEffect, useRef, useState } from 'react';
import { X, Trash2, Copy } from 'lucide-react';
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
    <div className="log-drawer">
      <div className="log-drawer-header">
        <div className="row">
          <strong style={{ color: '#f8fafc', fontSize: 13 }}>实时日志 · {project.name}</strong>
          <button
            className={`btn btn-sm ${activeServiceId === null ? 'btn-primary' : ''}`}
            onClick={() => onSelectService(null)}
          >
            全部合并
          </button>
          {project.services.map((s) => (
            <button
              key={s.id}
              className={`btn btn-sm ${activeServiceId === s.id ? 'btn-primary' : ''}`}
              onClick={() => onSelectService(s.id)}
            >
              {s.name}
            </button>
          ))}
        </div>

        <div className="row">
          <select
            className="select"
            style={{ width: 92, padding: '4px 6px', fontSize: 12 }}
            value={streamFilter}
            onChange={(e) => setStreamFilter(e.target.value as any)}
          >
            <option value="all">全部流</option>
            <option value="stdout">stdout</option>
            <option value="stderr">仅错误</option>
          </select>
          <input
            className="input"
            style={{ width: 150, padding: '4px 8px', fontSize: 12 }}
            placeholder="过滤关键词..."
            value={grep}
            onChange={(e) => setGrep(e.target.value)}
          />
          <button
            className="btn btn-sm"
            onClick={async () => {
              await navigator.clipboard.writeText(visibleLogs.map((l) => `[${l.serviceId}] ${l.text}`).join('\n'));
              notify('已复制当前日志');
            }}
          >
            <Copy size={12} /> 复制
          </button>
          <button className="btn btn-sm" onClick={onClear}>
            <Trash2 size={12} /> 清空
          </button>
          <button className="btn btn-sm btn-icon" onClick={onClose}>
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="log-body" ref={bodyRef}>
        {visibleLogs.length === 0 ? (
          <div className="muted">暂无日志输出...</div>
        ) : (
          visibleLogs.map((l, idx) => (
            <div key={idx} className={l.stream === 'stderr' ? 'log-line-err' : undefined}>
              <span className="log-line-meta">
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
