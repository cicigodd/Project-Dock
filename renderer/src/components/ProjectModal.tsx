import React, { useState } from 'react';
import { FolderOpen, Sparkles, Plus, Trash2, Download, X } from 'lucide-react';
import { api, pickFolder } from '../api';
import type { ProjectItem, RuntimeOverview, RuntimeType, ServiceConfig } from '../types';

interface Props {
  initialProject?: ProjectItem | null;
  runtimes: RuntimeOverview | null;
  onClose: () => void;
  onSaved: () => void;
  onInstallRuntime: (type: string, version: string) => void;
  notify: (msg: string, isError?: boolean) => void;
}

function emptyService(idx: number): ServiceConfig {
  return {
    id: idx === 0 ? 'main' : `service-${idx + 1}`,
    name: idx === 0 ? '主服务' : `服务 ${idx + 1}`,
    role: 'backend',
    cwd: '.',
    mode: 'process',
    command: '',
    installCommand: '',
    buildCommand: '',
    staticDir: 'dist',
    spaFallback: true,
    proxyRules: [],
    runtimes: [],
    isolation: 'strict',
    useProjectVenv: true,
    dependsOn: [],
    expectedPort: null,
    healthCheckUrl: null,
    env: {},
    autoRestart: false
  };
}

function emptyProject(): ProjectItem {
  return {
    id: '',
    name: '',
    description: '',
    group: '默认分组',
    rootDir: '',
    autoStart: false,
    services: [emptyService(0)]
  };
}

export const ProjectModal: React.FC<Props> = ({
  initialProject,
  runtimes,
  onClose,
  onSaved,
  onInstallRuntime,
  notify
}) => {
  const [form, setForm] = useState<ProjectItem>(() =>
    initialProject ? structuredClone(initialProject) : emptyProject()
  );
  const [detecting, setDetecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [topologyHint, setTopologyHint] = useState<string>('');
  const [missingRts, setMissingRts] = useState<{ type: string; version: string; key: string }[]>([]);

  const installedSet = new Set((runtimes?.installed || []).map((i) => i.key));

  const runDetect = async (dirPath: string) => {
    if (!dirPath.trim()) return;
    setDetecting(true);
    try {
      const res = await api.detectProject(dirPath.trim());
      setForm((prev) => ({
        ...res.draft,
        id: initialProject?.id || res.draft.id
      }));
      setTopologyHint(
        res.topology === 'fullstack-separated'
          ? `已自动识别为前后端分离项目（共 ${res.draft.services.length} 个服务，已自动配置依赖顺序与 /api 反代规则）`
          : `已自动识别（${res.draft.services.length} 个服务）`
      );
      setMissingRts(res.missingRuntimes || []);
    } catch (err: any) {
      notify(err.message || '自动识别失败', true);
    } finally {
      setDetecting(false);
    }
  };

  const handleBrowseRoot = async () => {
    const picked = await pickFolder(form.rootDir || undefined);
    if (!picked) return;
    setForm((prev) => ({ ...prev, rootDir: picked }));
    if (!initialProject) {
      await runDetect(picked);
    }
  };

  const updateService = (idx: number, patch: Partial<ServiceConfig>) => {
    setForm((prev) => {
      const services = [...prev.services];
      services[idx] = { ...services[idx], ...patch };
      return { ...prev, services };
    });
  };

  const addRuntimeBinding = (svcIdx: number, type: RuntimeType, version: string) => {
    if (!type || !version) return;
    setForm((prev) => {
      const services = [...prev.services];
      const cur = services[svcIdx].runtimes.filter((r) => r.type !== type);
      cur.push({ type, version });
      services[svcIdx] = { ...services[svcIdx], runtimes: cur };
      return { ...prev, services };
    });
  };

  const removeRuntimeBinding = (svcIdx: number, type: RuntimeType) => {
    setForm((prev) => {
      const services = [...prev.services];
      services[svcIdx] = {
        ...services[svcIdx],
        runtimes: services[svcIdx].runtimes.filter((r) => r.type !== type)
      };
      return { ...prev, services };
    });
  };

  const handleSave = async () => {
    if (!form.name.trim()) return notify('请填写项目名称', true);
    if (!form.rootDir.trim()) return notify('请选择项目根目录', true);
    if (form.services.length === 0) return notify('至少需要一个服务单元', true);
    setSaving(true);
    try {
      await api.saveProject(form);
      notify(initialProject ? '项目配置已更新' : '项目已添加到母座');
      onSaved();
      onClose();
    } catch (err: any) {
      notify(err.message || '保存失败', true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong>{initialProject ? `编辑项目 · ${initialProject.name}` : '导入 / 新建项目'}</strong>
          <button className="btn btn-sm btn-icon" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body">
          {/* Root dir + auto detect */}
          <div className="field">
            <label>项目根目录（选择文件夹自动识别单项目或前后端分离结构）</label>
            <div className="row">
              <input
                className="input"
                style={{ flex: 1 }}
                placeholder="例如 D:\code\my-fullstack-app"
                value={form.rootDir}
                onChange={(e) => setForm({ ...form, rootDir: e.target.value })}
              />
              <button className="btn" onClick={handleBrowseRoot}>
                <FolderOpen size={15} /> 选择目录
              </button>
              <button
                className="btn btn-primary"
                disabled={detecting || !form.rootDir.trim()}
                onClick={() => runDetect(form.rootDir)}
              >
                <Sparkles size={15} /> {detecting ? '识别中...' : '智能识别'}
              </button>
            </div>
            {topologyHint && <div style={{ color: 'var(--accent)', fontSize: 12 }}>{topologyHint}</div>}
          </div>

          {/* Missing runtimes alert */}
          {missingRts.length > 0 && (
            <div className="card" style={{ borderColor: 'var(--warn)', padding: 12 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <div>
                  <strong style={{ color: 'var(--warn)' }}>检测到项目所需的隔离运行环境尚未下载：</strong>
                  <div className="row" style={{ marginTop: 6 }}>
                    {missingRts.map((m) => (
                      <span key={m.key} className="pill pill-rt">
                        {m.key} {installedSet.has(m.key) ? '✓ 已安装' : '(待下载)'}
                      </span>
                    ))}
                  </div>
                </div>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    for (const m of missingRts) {
                      if (!installedSet.has(m.key)) onInstallRuntime(m.type, m.version);
                    }
                    notify('已开始后台下载缺失的隔离运行环境，可在「运行环境中心」查看进度');
                  }}
                >
                  <Download size={14} /> 一键拉取全部缺失环境
                </button>
              </div>
            </div>
          )}

          {/* Basic info */}
          <div className="form-grid">
            <div className="field">
              <label>项目名称</label>
              <input
                className="input"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="例如 电商全栈平台"
              />
            </div>
            <div className="field">
              <label>分组标签</label>
              <input
                className="input"
                value={form.group}
                onChange={(e) => setForm({ ...form, group: e.target.value })}
                placeholder="例如 全栈项目 / 前端 / AI工具"
              />
            </div>
          </div>

          <div className="row" style={{ justifyContent: 'space-between' }}>
            <label className="row" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={form.autoStart}
                onChange={(e) => setForm({ ...form, autoStart: e.target.checked })}
              />
              <span>随项目母座开机自动启动</span>
            </label>
            <button
              className="btn btn-sm"
              onClick={() => setForm({ ...form, services: [...form.services, emptyService(form.services.length)] })}
            >
              <Plus size={14} /> 添加子服务（如前后端分离）
            </button>
          </div>

          {/* Services editor */}
          {form.services.map((svc, idx) => (
            <div key={idx} className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <strong>服务 #{idx + 1}: {svc.name || svc.id}</strong>
                {form.services.length > 1 && (
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={() => setForm({ ...form, services: form.services.filter((_, i) => i !== idx) })}
                  >
                    <Trash2 size={13} /> 移除服务
                  </button>
                )}
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>服务名称</label>
                  <input className="input" value={svc.name} onChange={(e) => updateService(idx, { name: e.target.value })} />
                </div>
                <div className="field">
                  <label>子目录（相对项目根目录，如 frontend / backend / .）</label>
                  <input className="input" value={svc.cwd} onChange={(e) => updateService(idx, { cwd: e.target.value })} />
                </div>
                <div className="field">
                  <label>角色</label>
                  <select className="select" value={svc.role} onChange={(e) => updateService(idx, { role: e.target.value as any })}>
                    <option value="backend">后端 (Backend)</option>
                    <option value="frontend">前端 (Frontend)</option>
                    <option value="static">静态站点 (Static)</option>
                    <option value="worker">后台任务 (Worker)</option>
                    <option value="custom">自定义</option>
                  </select>
                </div>
                <div className="field">
                  <label>运行模式</label>
                  <select className="select" value={svc.mode} onChange={(e) => updateService(idx, { mode: e.target.value as any })}>
                    <option value="process">命令行进程（Dev / API 服务）</option>
                    <option value="static">内置静态前端托管 + /api 反向代理（类宝塔）</option>
                  </select>
                </div>
              </div>

              {svc.mode === 'process' ? (
                <>
                  <div className="field">
                    <label>启动命令</label>
                    <input
                      className="input mono"
                      value={svc.command}
                      onChange={(e) => updateService(idx, { command: e.target.value })}
                      placeholder="例如 npm run dev / python -m uvicorn main:app --port 8000"
                    />
                  </div>
                  <div className="form-grid">
                    <div className="field">
                      <label>依赖安装命令（可选）</label>
                      <input
                        className="input mono"
                        value={svc.installCommand}
                        onChange={(e) => updateService(idx, { installCommand: e.target.value })}
                        placeholder="npm install / pip install -r requirements.txt"
                      />
                    </div>
                    <div className="field">
                      <label>打包构建命令（前端可选）</label>
                      <input
                        className="input mono"
                        value={svc.buildCommand}
                        onChange={(e) => updateService(idx, { buildCommand: e.target.value })}
                        placeholder="npm run build"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div className="form-grid">
                  <div className="field">
                    <label>静态托管目录（相对服务目录，如 dist / build / .）</label>
                    <input
                      className="input mono"
                      value={svc.staticDir}
                      onChange={(e) => updateService(idx, { staticDir: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>反代规则（前缀 -&gt; 后端目标，如 /api -&gt; service:backend）</label>
                    <div className="row">
                      <input
                        className="input mono"
                        style={{ width: 95 }}
                        placeholder="/api"
                        value={svc.proxyRules[0]?.prefix || ''}
                        onChange={(e) => {
                          const v = e.target.value;
                          updateService(idx, {
                            proxyRules: v
                              ? [{ prefix: v, target: svc.proxyRules[0]?.target || 'service:backend', stripPrefix: false }]
                              : []
                          });
                        }}
                      />
                      <input
                        className="input mono"
                        style={{ flex: 1 }}
                        placeholder="service:backend 或 http://127.0.0.1:8000"
                        value={svc.proxyRules[0]?.target || ''}
                        onChange={(e) => {
                          const v = e.target.value;
                          updateService(idx, {
                            proxyRules: v
                              ? [{ prefix: svc.proxyRules[0]?.prefix || '/api', target: v, stripPrefix: false }]
                              : []
                          });
                        }}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Isolated Runtime bindings */}
              <div className="field">
                <label>绑定的独立隔离运行环境（不依赖本机全局环境）</label>
                <div className="row">
                  {svc.runtimes.map((rt) => {
                    const key = `${rt.type}@${rt.version}`;
                    const ok = installedSet.has(key);
                    return (
                      <span key={key} className="pill pill-rt">
                        {key} {ok ? '✓' : '(未下载)'}
                        {!ok && (
                          <button
                            className="btn btn-sm"
                            style={{ padding: '0 4px', marginLeft: 4 }}
                            onClick={() => onInstallRuntime(rt.type, rt.version)}
                          >
                            下载
                          </button>
                        )}
                        <button
                          style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: '0 2px' }}
                          onClick={() => removeRuntimeBinding(idx, rt.type)}
                        >
                          ×
                        </button>
                      </span>
                    );
                  })}

                  <select
                    className="select"
                    style={{ width: 220 }}
                    value=""
                    onChange={(e) => {
                      const [t, v] = e.target.value.split('@');
                      if (t && v) addRuntimeBinding(idx, t as RuntimeType, v);
                    }}
                  >
                    <option value="">+ 绑定独立运行环境...</option>
                    {(runtimes?.catalog || []).map((grp) => (
                      <optgroup key={grp.type} label={grp.label}>
                        {grp.versions.map((v) => (
                          <option key={v.key} value={v.key}>
                            {grp.label} {v.version} {v.installed ? '[已安装]' : '[可下载]'}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>预期端口（可选，静态模式留空自动分配）</label>
                  <input
                    className="input mono"
                    type="number"
                    value={svc.expectedPort ?? ''}
                    onChange={(e) => updateService(idx, { expectedPort: e.target.value ? Number(e.target.value) : null })}
                    placeholder="如 5173 / 8000"
                  />
                </div>
                <div className="field">
                  <label>隔离模式 / 依赖启动顺序</label>
                  <div className="row">
                    <select
                      className="select"
                      style={{ flex: 1 }}
                      value={svc.isolation}
                      onChange={(e) => updateService(idx, { isolation: e.target.value as any })}
                    >
                      <option value="strict">严格隔离（屏蔽宿主机环境）</option>
                      <option value="hybrid">兼容模式（优先隔离 + 宿主机兜底）</option>
                    </select>
                    {form.services.length > 1 && (
                      <select
                        className="select"
                        style={{ flex: 1 }}
                        value={svc.dependsOn[0]?.serviceId || ''}
                        onChange={(e) =>
                          updateService(idx, {
                            dependsOn: e.target.value ? [{ serviceId: e.target.value, waitFor: 'port' }] : []
                          })
                        }
                      >
                        <option value="">无前置依赖</option>
                        {form.services
                          .filter((_, j) => j !== idx)
                          .map((other) => (
                            <option key={other.id} value={other.id}>
                              先等「{other.name}」就绪
                            </option>
                          ))}
                      </select>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn btn-primary" disabled={saving} onClick={handleSave}>
            {saving ? '保存中...' : '保存项目'}
          </button>
        </div>
      </div>
    </div>
  );
};
