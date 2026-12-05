import React, { useMemo, useState } from 'react';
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

type ProjectPreset = 'auto' | 'static' | 'node' | 'python' | 'java' | 'go' | 'fullstack';

const PRESET_OPTIONS: { key: ProjectPreset; label: string }[] = [
  { key: 'auto', label: '自动识别' },
  { key: 'static', label: '前端静态站' },
  { key: 'node', label: 'Node.js' },
  { key: 'python', label: 'Python' },
  { key: 'java', label: 'Java JAR' },
  { key: 'go', label: 'Go / 可执行' },
  { key: 'fullstack', label: '前后端分离' }
];

const FALLBACK_RUNTIME_VERSIONS: Record<RuntimeType, string[]> = {
  node: ['22.14.0', '20.18.3', '18.20.7'],
  python: ['3.12.9', '3.11.11', '3.13.2', '3.10.16'],
  java: ['21', '17', '11', '8'],
  maven: ['3.9.16', '3.9.9'],
  go: ['1.24.0', '1.23.6', '1.22.12']
};

const FALLBACK_RUNTIME_LABEL: Record<RuntimeType, string> = {
  node: 'Node.js',
  python: 'Python',
  java: 'Java',
  maven: 'Maven',
  go: 'Go'
};

function pickDefaultRuntime(runtimes: RuntimeOverview | null, type: RuntimeType) {
  const installed = runtimes?.installed?.find((i) => i.type === type);
  if (installed) return [{ type, version: installed.version }];
  const grp = runtimes?.catalog?.find((g) => g.type === type);
  const rec = grp?.versions.find((v) => v.recommended) || grp?.versions[0];
  return [{ type, version: rec?.version || FALLBACK_RUNTIME_VERSIONS[type][0] }];
}

function inferRuntimesFromCommand(command: string, runtimes: RuntimeOverview | null) {
  const head = command
    .trim()
    .split(/\s+/)[0]
    ?.replace(/^["']|["']$/g, '')
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.(exe|cmd|bat)$/i, '')
    .toLowerCase();
  if (!head) return null;
  if (['node', 'npm', 'npx', 'pnpm', 'yarn', 'tsx', 'ts-node'].includes(head)) {
    return pickDefaultRuntime(runtimes, 'node');
  }
  if (['python', 'python3', 'py', 'pip', 'uvicorn', 'gunicorn', 'flask', 'fastapi'].includes(head)) {
    return pickDefaultRuntime(runtimes, 'python');
  }
  if (['java', 'javaw'].includes(head)) return pickDefaultRuntime(runtimes, 'java');
  if (['mvn', 'mvnw'].includes(head)) {
    return [...pickDefaultRuntime(runtimes, 'java'), ...pickDefaultRuntime(runtimes, 'maven')];
  }
  if (head === 'go') return pickDefaultRuntime(runtimes, 'go');
  return null;
}

function buildPresetServices(preset: ProjectPreset, runtimes: RuntimeOverview | null): ServiceConfig[] {
  if (preset === 'static') {
    return [
      {
        ...emptyService(0),
        id: 'web',
        name: '前端站点',
        role: 'static',
        mode: 'static',
        staticDir: '.',
        spaFallback: true
      }
    ];
  }
  if (preset === 'node') {
    return [
      {
        ...emptyService(0),
        id: 'node-app',
        name: 'Node 服务',
        role: 'backend',
        mode: 'process',
        command: 'node index.js',
        installCommand: 'npm install --omit=dev',
        runtimes: pickDefaultRuntime(runtimes, 'node'),
        expectedPort: 3000
      }
    ];
  }
  if (preset === 'python') {
    return [
      {
        ...emptyService(0),
        id: 'python-app',
        name: 'Python 服务',
        role: 'backend',
        mode: 'process',
        command: 'python -m uvicorn main:app --host 127.0.0.1 --port 8000',
        installCommand: 'pip install -r requirements.txt',
        runtimes: pickDefaultRuntime(runtimes, 'python'),
        expectedPort: 8000
      }
    ];
  }
  if (preset === 'java') {
    return [
      {
        ...emptyService(0),
        id: 'java-app',
        name: 'Java 服务',
        role: 'backend',
        mode: 'process',
        command: 'java -jar app.jar',
        runtimes: pickDefaultRuntime(runtimes, 'java'),
        expectedPort: 8080
      }
    ];
  }
  if (preset === 'go') {
    return [
      {
        ...emptyService(0),
        id: 'go-app',
        name: '可执行服务',
        role: 'backend',
        mode: 'process',
        command: '.\\app.exe',
        runtimes: pickDefaultRuntime(runtimes, 'go'),
        expectedPort: 8080
      }
    ];
  }
  if (preset === 'fullstack') {
    return [
      {
        ...emptyService(0),
        id: 'backend',
        name: '后端服务',
        role: 'backend',
        cwd: 'backend',
        mode: 'process',
        command: 'python -m uvicorn main:app --host 127.0.0.1 --port 8000',
        installCommand: 'pip install -r requirements.txt',
        runtimes: pickDefaultRuntime(runtimes, 'python'),
        expectedPort: 8000
      },
      {
        ...emptyService(1),
        id: 'frontend',
        name: '前端静态站',
        role: 'frontend',
        cwd: 'frontend',
        mode: 'static',
        staticDir: 'dist',
        spaFallback: true,
        proxyRules: [{ prefix: '/api', target: 'service:backend', stripPrefix: false }],
        dependsOn: [{ serviceId: 'backend', waitFor: 'port' }]
      }
    ];
  }
  return [emptyService(0)];
}

export const ProjectModal: React.FC<Props> = ({
  initialProject,
  runtimes,
  onClose,
  onSaved,
  onInstallRuntime,
  notify
}) => {
  const [preset, setPreset] = useState<ProjectPreset>('auto');
  const [form, setForm] = useState<ProjectItem>(() =>
    initialProject ? structuredClone(initialProject) : emptyProject()
  );
  const [buildFromSource, setBuildFromSource] = useState(false);
  const [installDepsAfterDeploy, setInstallDepsAfterDeploy] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [topologyHint, setTopologyHint] = useState<string>('');

  const installedSet = useMemo(
    () => new Set((runtimes?.installed || []).map((i) => i.key)),
    [runtimes]
  );
  const missingRts = useMemo(() => {
    if (!runtimes) return [];
    const seen = new Set<string>();
    const out: { type: string; version: string; key: string }[] = [];
    for (const svc of form.services) {
      for (const rt of svc.runtimes) {
        const key = `${rt.type}@${rt.version}`;
        if (!installedSet.has(key) && !seen.has(key)) {
          seen.add(key);
          out.push({ type: rt.type, version: rt.version, key });
        }
      }
    }
    return out;
  }, [form.services, installedSet, runtimes]);
  const isNew = !initialProject;
  const lockedRuntimeType: RuntimeType | null =
    isNew && (preset === 'node' || preset === 'python' || preset === 'java' || preset === 'go') ? preset : null;

  const applyPreset = (next: ProjectPreset) => {
    setPreset(next);
    setTopologyHint('');
    if (next === 'auto') {
      if ((form.sourceDir || form.rootDir).trim()) {
        runDetect(form.sourceDir || form.rootDir);
      }
      return;
    }
    const presetServices = buildPresetServices(next, runtimes);
    setForm((prev) => ({
      ...prev,
      deployMode: 'managed',
      services: presetServices
    }));
  };

  const runDetect = async (dirPath: string) => {
    if (!dirPath.trim()) return;
    setDetecting(true);
    try {
      const res = await api.detectProject(dirPath.trim());
      setForm({
        ...res.draft,
        deployMode: 'managed',
        sourceDir: dirPath.trim(),
        id: initialProject?.id || res.draft.id,
        services: (res.draft.services || []).map((s) => ({ ...s, isolation: 'strict' }))
      });
      setTopologyHint(
        res.topology === 'fullstack-separated'
          ? `已识别为前后端分离（${res.draft.services.length} 服务）`
          : `已识别（${res.draft.services.length} 服务）`
      );
    } catch (err: any) {
      notify(err.message || '自动识别失败', true);
    } finally {
      setDetecting(false);
    }
  };

  const handleBrowseRoot = async () => {
    const picked = await pickFolder(form.sourceDir || form.rootDir || undefined);
    if (!picked) return;
    const folderName = picked.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
    setForm((prev) => ({
      ...prev,
      name: prev.name.trim() ? prev.name : folderName,
      sourceDir: picked,
      rootDir: initialProject ? prev.rootDir : picked
    }));
    if (isNew && preset === 'auto') {
      await runDetect(picked);
    }
  };

  const updateService = (idx: number, patch: Partial<ServiceConfig>) => {
    setForm((prev) => {
      const services = [...prev.services];
      const next = { ...services[idx], ...patch };
      if (patch.mode === 'static') {
        next.runtimes = [];
      } else if (patch.command !== undefined && next.mode === 'process' && !lockedRuntimeType) {
        const inferred = inferRuntimesFromCommand(next.command, runtimes);
        if (inferred) next.runtimes = inferred;
      }
      services[idx] = next;
      return { ...prev, services };
    });
  };

  const handleRuntimeChange = (idx: number, val: string) => {
    if (!val) {
      updateService(idx, { runtimes: [] });
      return;
    }
    const [type, version] = val.split('@');
    if (!type || !version) return;
    setForm((prev) => {
      const services = [...prev.services];
      const cur = services[idx].runtimes;
      const hasSame = cur.some((r) => r.type === type);
      const nextRuntimes = hasSame
        ? cur.map((r) => (r.type === type ? { type: type as RuntimeType, version } : r))
        : [{ type: type as RuntimeType, version }];
      services[idx] = { ...services[idx], runtimes: nextRuntimes };
      return { ...prev, services };
    });
  };

  const runtimeSelectOptions = useMemo(() => {
    const allowNone = !lockedRuntimeType || lockedRuntimeType === 'go';
    const noneOpt = { value: '', label: '无需运行环境' };
    const catalog = runtimes?.catalog || [];

    if (lockedRuntimeType) {
      const grp = catalog.find((g) => g.type === lockedRuntimeType);
      const versions = grp
        ? grp.versions.map((v) => ({
            value: v.key,
            label: `${grp.label} ${v.version} ${v.installed ? '[已安装]' : '[可下载]'}`
          }))
        : FALLBACK_RUNTIME_VERSIONS[lockedRuntimeType].map((ver) => ({
            value: `${lockedRuntimeType}@${ver}`,
            label: `${FALLBACK_RUNTIME_LABEL[lockedRuntimeType]} ${ver}`
          }));
      return allowNone ? [noneOpt, ...versions] : versions;
    }

    if (catalog.length > 0) {
      return [
        noneOpt,
        ...catalog.map((grp) => ({
          label: grp.label,
          options: grp.versions.map((v) => ({
            value: v.key,
            label: `${grp.label} ${v.version} ${v.installed ? '[已安装]' : '[可下载]'}`
          }))
        }))
      ];
    }
    return [
      noneOpt,
      ...(Object.entries(FALLBACK_RUNTIME_VERSIONS) as [RuntimeType, string[]][]).map(([type, vers]) => ({
        label: FALLBACK_RUNTIME_LABEL[type],
        options: vers.map((ver) => ({
          value: `${type}@${ver}`,
          label: `${FALLBACK_RUNTIME_LABEL[type]} ${ver}`
        }))
      }))
    ];
  }, [runtimes, lockedRuntimeType]);

  const knownRuntimeKeys = useMemo(() => {
    const keys = new Set<string>(['']);
    for (const entry of runtimeSelectOptions) {
      if ('options' in entry) {
        for (const opt of entry.options) keys.add(opt.value);
      } else {
        keys.add(entry.value);
      }
    }
    return keys;
  }, [runtimeSelectOptions]);

  const handleSave = async () => {
    if (!form.name.trim()) return notify('请填写项目名称', true);
    const chosenDir = (form.sourceDir || form.rootDir || '').trim();
    if (!chosenDir) return notify('请选择产物目录', true);
    if (form.services.length === 0) return notify('至少需要一个服务', true);
    const strictServices = form.services.map((s) => ({ ...s, isolation: 'strict' as const }));
    setSaving(true);
    try {
      if (isNew) {
        await api.deployProject({
          project: { ...form, sourceDir: chosenDir, rootDir: chosenDir, deployMode: 'managed', services: strictServices },
          buildFromSource,
          installDepsAfterDeploy
        });
        notify('已部署到独立托管目录');
      } else {
        await api.saveProject({ ...form, services: strictServices });
        notify('已保存');
      }
      onSaved();
      onClose();
    } catch (err: any) {
      notify(err.message || '部署失败', true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      width={860}
      maximizable
      title={initialProject ? `编辑 · ${initialProject.name}` : '导入项目'}
      onClose={onClose}
      footer={
        <div className="dock-row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="soft" onClick={onClose}>取消</Button>
          <Button variant="primary" loading={saving} onClick={handleSave}>
            {isNew ? '部署并保存' : '保存'}
          </Button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {isNew && (
          <div className="dock-field">
            <span className="dock-field-label">项目类型</span>
            <MagneticPills
              options={PRESET_OPTIONS}
              value={preset}
              onChange={applyPreset}
              variant="dark-pill"
              size="sm"
              ariaLabel="选择项目类型"
            />
          </div>
        )}

        <div className="dock-field">
          <span className="dock-field-label">{isNew ? '产物目录' : '托管目录'}</span>
          <div className="dock-row">
            <Input
              mono
              style={{ flex: 1 }}
              placeholder="如 D:\builds\my-app"
              value={isNew ? (form.sourceDir || form.rootDir) : form.rootDir}
              onChange={(e) => {
                const v = e.target.value;
                setForm((prev) =>
                  isNew ? { ...prev, sourceDir: v, rootDir: v } : { ...prev, rootDir: v }
                );
              }}
            />
            <Button variant="soft" icon={<FolderOpen size={14} />} onClick={handleBrowseRoot}>
              浏览
            </Button>
            <Button
              variant="primary"
              loading={detecting}
              disabled={!(form.sourceDir || form.rootDir).trim()}
              icon={<Sparkles size={14} />}
              onClick={() => runDetect(form.sourceDir || form.rootDir)}
            >
              识别
            </Button>
          </div>
          {isNew && (
            <div className="dock-row" style={{ marginTop: 6, gap: 16 }}>
              <Switch size="sm" checked={buildFromSource} onChange={setBuildFromSource} label="部署前先 Build" />
              <Switch size="sm" checked={installDepsAfterDeploy} onChange={setInstallDepsAfterDeploy} label="部署后自动装依赖" />
            </div>
          )}
          {topologyHint && <Alert tone="success" title={topologyHint} />}
        </div>

        {missingRts.length > 0 && (
          <Alert
            tone="warn"
            title="缺少运行环境"
            description={
              <div className="dock-between" style={{ marginTop: 6 }}>
                <div className="dock-row">
                  {missingRts.map((m) => (
                    <Badge key={m.key} tone={installedSet.has(m.key) ? 'success' : 'warn'}>
                      {m.key} {installedSet.has(m.key) ? '✓' : '未安装'}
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
                    notify('已开始后台下载缺失环境');
                  }}
                >
                  全部下载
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
              placeholder="如 my-shop"
            />
          </div>
          <div className="dock-field">
            <span className="dock-field-label">分组</span>
            <Input
              value={form.group}
              onChange={(e) => setForm({ ...form, group: e.target.value })}
              placeholder="默认分组"
            />
          </div>
        </div>

        <div className="dock-between">
          <Switch
            checked={form.autoStart}
            onChange={(checked) => setForm({ ...form, autoStart: checked })}
            label="开机自启"
          />
          <Button
            variant="soft"
            size="sm"
            icon={<Plus size={14} />}
            onClick={() => setForm({ ...form, services: [...form.services, emptyService(form.services.length)] })}
          >
            添加服务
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
                <span className="dock-field-label">子目录</span>
                <Input mono value={svc.cwd} onChange={(e) => updateService(idx, { cwd: e.target.value })} placeholder="如 backend 或 ." />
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
                    { value: 'process', label: '命令行进程' },
                    { value: 'static', label: '静态托管 + /api 反代' }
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

            <div className="dock-form-grid">
              <div className="dock-field">
                <span className="dock-field-label">预期端口（可选）</span>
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
              {svc.mode === 'process' && (() => {
                const currentKey = svc.runtimes[0] ? `${svc.runtimes[0].type}@${svc.runtimes[0].version}` : '';
                const opts =
                  currentKey && !knownRuntimeKeys.has(currentKey)
                    ? [{ value: currentKey, label: currentKey }, ...runtimeSelectOptions]
                    : runtimeSelectOptions;
                return (
                  <div className="dock-field">
                    <span className="dock-field-label">运行环境</span>
                    <Select
                      value={currentKey}
                      onChange={(val) => handleRuntimeChange(idx, val)}
                      options={opts}
                      ariaLabel="选择运行环境"
                    />
                  </div>
                );
              })()}
              {form.services.length > 1 && (
                <div className="dock-field">
                  <span className="dock-field-label">前置依赖</span>
                  <Select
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
                </div>
              )}
            </div>
          </TitaniumCard>
        ))}
      </div>
    </Modal>
  );
};
