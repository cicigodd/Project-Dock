import React, { useState } from 'react';
import { FolderOpen, Sparkles, Plus, Trash2, Download } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Input,
  MagneticPills,
  Modal,
  Select,
  Switch,
  TitaniumCard
} from '@cicig/vela-ui';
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
    deployMode: 'managed',
    sourceDir: '',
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
  const [buildFromSource, setBuildFromSource] = useState(false);
  const [installDepsAfterDeploy, setInstallDepsAfterDeploy] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [topologyHint, setTopologyHint] = useState<string>('');
  const [missingRts, setMissingRts] = useState<{ type: string; version: string; key: string }[]>([]);

  const installedSet = new Set((runtimes?.installed || []).map((i) => i.key));
  const isManaged = (form.deployMode || 'managed') === 'managed';
  const isNewOrRedeploy = !initialProject && isManaged;

  const runDetect = async (dirPath: string) => {
    if (!dirPath.trim()) return;
    setDetecting(true);
    try {
      const res = await api.detectProject(dirPath.trim());
      setForm({
        ...res.draft,
        deployMode: form.deployMode || 'managed',
        sourceDir: dirPath.trim(),
        id: initialProject?.id || res.draft.id
      });
      setTopologyHint(
        res.topology === 'fullstack-separated'
          ? `已根据特征文件识别为前后端分离结构（共 ${res.draft.services.length} 个服务，已自动编排依赖与 /api 反代）`
          : `已根据特征文件识别（共 ${res.draft.services.length} 个服务）`
      );
      setMissingRts(res.missingRuntimes || []);
    } catch (err: any) {
      notify(err.message || '自动识别失败', true);
    } finally {
      setDetecting(false);
    }
  };

  const handleBrowseRoot = async () => {
    const picked = await pickFolder(form.sourceDir || form.rootDir || undefined);
    if (!picked) return;
    setForm((prev) => ({
      ...prev,
      sourceDir: picked,
      rootDir: initialProject ? prev.rootDir : picked
    }));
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
    const chosenDir = (form.sourceDir || form.rootDir || '').trim();
    if (!chosenDir) return notify('请选择项目产物或来源目录', true);
    if (form.services.length === 0) return notify('至少需要一个服务单元', true);
    setSaving(true);
    try {
      if (isNewOrRedeploy) {
        await api.deployProject({
          project: { ...form, sourceDir: chosenDir, rootDir: chosenDir, deployMode: 'managed' },
          buildFromSource,
          installDepsAfterDeploy
        });
        notify('项目已独立部署到母座托管目录，原目录后续改动不会影响运行');
      } else {
        await api.saveProject(form);
        notify(initialProject ? '项目配置已更新' : '项目已添加到母座');
      }
      onSaved();
      onClose();
    } catch (err: any) {
      notify(err.message || '保存/部署失败', true);
    } finally {
      setSaving(false);
    }
  };

  const runtimeSelectOptions = (runtimes?.catalog || []).map((grp) => ({
    label: grp.label,
    options: grp.versions.map((v) => ({
      value: v.key,
      label: `${grp.label} ${v.version} ${v.installed ? '[已安装]' : '[可下载]'}`
    }))
  }));

  return (
    <Modal
      open
      width={860}
      maximizable
      title={initialProject ? `编辑项目 · ${initialProject.name}` : '导入 / 新建项目'}
      onClose={onClose}
      footer={
        <div className="dock-row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="soft" onClick={onClose}>取消</Button>
          <Button variant="primary" loading={saving} onClick={handleSave}>
            {isNewOrRedeploy ? '部署到母座目录并保存' : '保存项目'}
          </Button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {!initialProject && (
          <div className="dock-between">
            <MagneticPills
              options={[
                { key: 'managed', label: '独立部署到母座目录（推荐 · 源码隔离）' },
                { key: 'linked', label: '直连原目录运行（调试模式）' }
              ]}
              value={form.deployMode || 'managed'}
              onChange={(v) => setForm({ ...form, deployMode: v as 'managed' | 'linked' })}
              variant="dark-pill"
              size="sm"
              ariaLabel="选择部署模式"
            />
          </div>
        )}

        {isManaged && !initialProject && (
          <Alert
            tone="info"
            title="独立部署模式：母座会把你选中的打包产物（dist / .jar / .exe / 应用包）复制到母座专属 apps 目录中运行"
            description="你之后在源码目录改代码、切分支甚至删掉源码，都不会影响母座里正在运行的稳定版本；需要升级时点卡片上的「更新部署」即可。"
          />
        )}

        <div className="dock-field">
          <span className="dock-field-label">
            {isManaged
              ? '打包产物目录 / 来源目录（支持已打包的 dist / .jar / .exe，也支持选源码目录后自动打包再部署）'
              : '项目根目录（直连运行）'}
          </span>
          <div className="dock-row">
            <Input
              mono
              style={{ flex: 1 }}
              placeholder="例如 D:\builds\my-shop 或 D:\code\my-shop"
              value={isManaged && !initialProject ? (form.sourceDir || form.rootDir) : form.rootDir}
              onChange={(e) => {
                const v = e.target.value;
                setForm((prev) =>
                  isManaged && !initialProject ? { ...prev, sourceDir: v, rootDir: v } : { ...prev, rootDir: v }
                );
              }}
            />
            <Button variant="soft" icon={<FolderOpen size={14} />} onClick={handleBrowseRoot}>
              选择目录
            </Button>
            <Button
              variant="primary"
              loading={detecting}
              disabled={!(form.sourceDir || form.rootDir).trim()}
              icon={<Sparkles size={14} />}
              onClick={() => runDetect(form.sourceDir || form.rootDir)}
            >
              智能识别
            </Button>
          </div>
          {isManaged && !initialProject && (
            <div className="dock-row" style={{ marginTop: 6, gap: 16 }}>
              <Switch
                size="sm"
                checked={buildFromSource}
                onChange={setBuildFromSource}
                label="部署前先在源目录执行 Build 构建（导入已打包产物保持关闭）"
              />
              <Switch
                size="sm"
                checked={installDepsAfterDeploy}
                onChange={setInstallDepsAfterDeploy}
                label="部署后在母座目录自动装依赖"
              />
            </div>
          )}
          {topologyHint && <Alert tone="success" title={topologyHint} />}
        </div>

        {missingRts.length > 0 && (
          <Alert
            tone="warn"
            title="检测到项目所需的隔离运行环境尚未下载"
            description={
              <div className="dock-between" style={{ marginTop: 6 }}>
                <div className="dock-row">
                  {missingRts.map((m) => (
                    <Badge key={m.key} tone={installedSet.has(m.key) ? 'success' : 'warn'}>
                      {m.key} {installedSet.has(m.key) ? '✓ 已安装' : '待下载'}
                    </Badge>
                  ))}
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  icon={<Download size={13} />}
                  onClick={() => {
                    for (const m of missingRts) {
                      if (!installedSet.has(m.key)) onInstallRuntime(m.type, m.version);
                    }
                    notify('已开始后台下载缺失的隔离运行环境，可在「运行环境中心」查看进度');
                  }}
                >
                  一键拉取全部缺失环境
                </Button>
              </div>
            }
          />
        )}

        <div className="dock-form-grid">
          <div className="dock-field">
            <span className="dock-field-label">项目名称</span>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="例如 电商全栈平台"
            />
          </div>
          <div className="dock-field">
            <span className="dock-field-label">分组标签</span>
            <Input
              value={form.group}
              onChange={(e) => setForm({ ...form, group: e.target.value })}
              placeholder="例如 全栈项目 / 前端 / AI工具"
            />
          </div>
        </div>

        <div className="dock-between">
          <Switch
            checked={form.autoStart}
            onChange={(checked) => setForm({ ...form, autoStart: checked })}
            label="随项目母座开机自动启动"
          />
          <Button
            variant="soft"
            size="sm"
            icon={<Plus size={14} />}
            onClick={() => setForm({ ...form, services: [...form.services, emptyService(form.services.length)] })}
          >
            添加子服务（如前后端分离）
          </Button>
        </div>

        {form.services.map((svc, idx) => (
          <TitaniumCard key={idx} variant="recessed" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="dock-between">
              <strong style={{ color: 'var(--vela-text)' }}>
                服务 #{idx + 1} · {svc.name || svc.id}
              </strong>
              {form.services.length > 1 && (
                <Button
                  variant="danger"
                  size="sm"
                  icon={<Trash2 size={13} />}
                  onClick={() => setForm({ ...form, services: form.services.filter((_, i) => i !== idx) })}
                >
                  移除服务
                </Button>
              )}
            </div>

            <div className="dock-form-grid">
              <div className="dock-field">
                <span className="dock-field-label">服务名称</span>
                <Input value={svc.name} onChange={(e) => updateService(idx, { name: e.target.value })} />
              </div>
              <div className="dock-field">
                <span className="dock-field-label">子目录（相对项目根目录，如 frontend / backend / .）</span>
                <Input mono value={svc.cwd} onChange={(e) => updateService(idx, { cwd: e.target.value })} />
              </div>
              <div className="dock-field">
                <span className="dock-field-label">角色</span>
                <Select
                  value={svc.role}
                  onChange={(v) => updateService(idx, { role: v as ServiceConfig['role'] })}
                  options={[
                    { value: 'backend', label: '后端 (Backend)' },
                    { value: 'frontend', label: '前端 (Frontend)' },
                    { value: 'static', label: '静态站点 (Static)' },
                    { value: 'worker', label: '后台任务 (Worker)' },
                    { value: 'custom', label: '自定义' }
                  ]}
                />
              </div>
              <div className="dock-field">
                <span className="dock-field-label">运行模式</span>
                <Select
                  value={svc.mode}
                  onChange={(v) => updateService(idx, { mode: v as ServiceConfig['mode'] })}
                  options={[
                    { value: 'process', label: '命令行进程（Dev / API 服务）' },
                    { value: 'static', label: '内置静态前端托管 + /api 反代（类宝塔）' }
                  ]}
                />
              </div>
            </div>

            {svc.mode === 'process' ? (
              <>
                <div className="dock-field">
                  <span className="dock-field-label">启动命令</span>
                  <Input
                    mono
                    value={svc.command}
                    onChange={(e) => updateService(idx, { command: e.target.value })}
                    placeholder="例如 npm run dev / python -m uvicorn main:app --port 8000"
                  />
                </div>
                <div className="dock-form-grid">
                  <div className="dock-field">
                    <span className="dock-field-label">依赖安装命令（可选）</span>
                    <Input
                      mono
                      value={svc.installCommand}
                      onChange={(e) => updateService(idx, { installCommand: e.target.value })}
                      placeholder="npm install / pip install -r requirements.txt"
                    />
                  </div>
                  <div className="dock-field">
                    <span className="dock-field-label">打包构建命令（前端可选）</span>
                    <Input
                      mono
                      value={svc.buildCommand}
                      onChange={(e) => updateService(idx, { buildCommand: e.target.value })}
                      placeholder="npm run build"
                    />
                  </div>
                </div>
              </>
            ) : (
              <div className="dock-form-grid">
                <div className="dock-field">
                  <span className="dock-field-label">静态托管目录（相对服务目录，如 dist / build / .）</span>
                  <Input
                    mono
                    value={svc.staticDir}
                    onChange={(e) => updateService(idx, { staticDir: e.target.value })}
                  />
                </div>
                <div className="dock-field">
                  <span className="dock-field-label">反代规则（前缀 -&gt; 目标，如 /api -&gt; service:backend）</span>
                  <div className="dock-row">
                    <Input
                      mono
                      style={{ width: 96 }}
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
                    <Input
                      mono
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

            <div className="dock-field">
              <span className="dock-field-label">绑定的独立隔离运行环境（完全不依赖宿主机全局版本）</span>
              <div className="dock-row">
                {svc.runtimes.map((rt) => {
                  const key = `${rt.type}@${rt.version}`;
                  const ok = installedSet.has(key);
                  return (
                    <Badge key={key} tone={ok ? 'success' : 'warn'}>
                      {key} {ok ? '✓' : '未下载'}
                      {!ok && (
                        <button
                          type="button"
                          onClick={() => onInstallRuntime(rt.type, rt.version)}
                          style={{
                            border: 'none',
                            background: 'var(--vela-ink-bg)',
                            color: 'var(--vela-ink-fg)',
                            borderRadius: 6,
                            padding: '1px 6px',
                            fontSize: 11,
                            cursor: 'pointer',
                            marginLeft: 4
                          }}
                        >
                          下载
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => removeRuntimeBinding(idx, rt.type)}
                        style={{ border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: '0 2px' }}
                      >
                        ×
                      </button>
                    </Badge>
                  );
                })}
                <Select
                  style={{ width: 240 }}
                  placeholder="+ 绑定独立运行环境..."
                  value=""
                  options={runtimeSelectOptions}
                  onChange={(val: string) => {
                    const [t, v] = String(val || '').split('@');
                    if (t && v) addRuntimeBinding(idx, t as RuntimeType, v);
                  }}
                />
              </div>
            </div>

            <div className="dock-form-grid">
              <div className="dock-field">
                <span className="dock-field-label">预期端口（可选，静态模式留空自动分配）</span>
                <Input
                  mono
                  type="number"
                  min={1}
                  max={65535}
                  value={svc.expectedPort ?? ''}
                  onChange={(e) => {
                    const raw = e.target.value.trim();
                    if (!raw) {
                      updateService(idx, { expectedPort: null });
                      return;
                    }
                    const n = Math.trunc(Number(raw));
                    if (Number.isFinite(n) && n >= 1) {
                      updateService(idx, { expectedPort: Math.min(65535, n) });
                    }
                  }}
                  placeholder="例如 5173 / 8000"
                />
              </div>
              <div className="dock-field">
                <span className="dock-field-label">隔离模式 & 前置启动依赖</span>
                <div className="dock-row">
                  <Select
                    style={{ flex: 1 }}
                    value={svc.isolation}
                    onChange={(v) => updateService(idx, { isolation: v as ServiceConfig['isolation'] })}
                    options={[
                      { value: 'strict', label: '严格隔离（屏蔽宿主机）' },
                      { value: 'hybrid', label: '兼容模式（宿主机兜底）' }
                    ]}
                  />
                  {form.services.length > 1 && (
                    <Select
                      style={{ flex: 1 }}
                      value={svc.dependsOn[0]?.serviceId || ''}
                      onChange={(v) =>
                        updateService(idx, {
                          dependsOn: v ? [{ serviceId: v, waitFor: 'port' }] : []
                        })
                      }
                      options={[
                        { value: '', label: '无前置依赖' },
                        ...form.services
                          .filter((_, j) => j !== idx)
                          .map((other) => ({ value: other.id, label: `先等「${other.name}」就绪` }))
                      ]}
                    />
                  )}
                </div>
              </div>
            </div>
          </TitaniumCard>
        ))}
      </div>
    </Modal>
  );
};
