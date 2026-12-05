import React, { useMemo, useState } from 'react';
import { FolderOpen, Plus, Trash2, Download, ArrowUp, ArrowDown } from 'lucide-react';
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
} from '@cicigodd/vela-ui';
import { api, errMsg, pickFolder } from '../api';
import type { ProjectItem, RuntimeOverview, RuntimeType, ServiceConfig } from '../types';

interface Props {
  initialProject?: ProjectItem | null;
  runtimes: RuntimeOverview | null;
  groups: string[];
  onCreateGroup: (name: string) => Promise<string | null>;
  onClose: () => void;
  onSaved: () => void;
  onInstallRuntime: (type: string, version: string) => void;
  notify: (msg: string, isError?: boolean) => void;
}

type ServiceKind = 'python' | 'java' | 'node' | 'go' | 'static';

const SERVICE_KIND_OPTIONS: { key: ServiceKind; label: string }[] = [
  { key: 'python', label: 'Python' },
  { key: 'java', label: 'Java' },
  { key: 'node', label: 'Node.js' },
  { key: 'go', label: 'Go / 可执行' },
  { key: 'static', label: '前端静态站' }
];

const DEFAULT_SERVICE_NAMES = new Set([
  'Python 服务',
  'Java 服务',
  'Node 服务',
  '可执行服务',
  '前端站点',
  '主服务'
]);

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

function inferServiceKind(svc: ServiceConfig): ServiceKind {
  if (svc.mode === 'static') return 'static';
  const rt = svc.runtimes[0]?.type;
  if (rt === 'python' || rt === 'java' || rt === 'node' || rt === 'go') return rt;
  const cmd = (svc.command || '').trim().toLowerCase();
  if (cmd.startsWith('java')) return 'java';
  if (cmd.startsWith('node') || cmd.startsWith('npm')) return 'node';
  if (cmd.startsWith('python') || cmd.startsWith('uvicorn') || cmd.startsWith('gunicorn')) return 'python';
  return 'go';
}

function nextServiceId(existing: ServiceConfig[]): string {
  const used = new Set(existing.map((s) => s.id));
  for (let i = 1; i <= 99; i++) {
    const id = `service-${i}`;
    if (!used.has(id)) return id;
  }
  return `service-${Date.now().toString(36)}`;
}

function createServiceByKind(
  kind: ServiceKind,
  runtimes: RuntimeOverview | null,
  base?: Partial<ServiceConfig>
): ServiceConfig {
  const keepName = base?.name && !DEFAULT_SERVICE_NAMES.has(base.name) ? base.name : null;
  const common: ServiceConfig = {
    id: base?.id || 'service-1',
    name: keepName || 'Python 服务',
    role: 'backend',
    cwd: base?.cwd ?? '',
    sourceCwd: base?.sourceCwd,
    mode: 'process',
    command: '',
    installCommand: '',
    buildCommand: '',
    staticDir: '.',
    spaFallback: true,
    proxyRules: [],
    runtimes: [],
    isolation: 'strict',
    useProjectVenv: false,
    dependsOn: [],
    expectedPort: null,
    healthCheckUrl: null,
    env: base?.env || {},
    autoRestart: base?.autoRestart || false
  };

  if (kind === 'python') {
    return {
      ...common,
      name: keepName || 'Python 服务',
      command: 'python -m uvicorn main:app --host 127.0.0.1 --port 8000',
      installCommand: 'pip install -r requirements.txt',
      runtimes: pickDefaultRuntime(runtimes, 'python'),
      useProjectVenv: true,
      expectedPort: 8000
    };
  }
  if (kind === 'java') {
    return {
      ...common,
      name: keepName || 'Java 服务',
      command: 'java -jar app.jar',
      runtimes: pickDefaultRuntime(runtimes, 'java'),
      expectedPort: 8080
    };
  }
  if (kind === 'node') {
    return {
      ...common,
      name: keepName || 'Node 服务',
      command: 'node index.js',
      runtimes: pickDefaultRuntime(runtimes, 'node'),
      expectedPort: 3000
    };
  }
  if (kind === 'go') {
    return {
      ...common,
      name: keepName || '可执行服务',
      command: '.\\app.exe',
      runtimes: [],
      expectedPort: 8080
    };
  }
  return {
    ...common,
    name: keepName || '前端站点',
    role: 'static',
    mode: 'static',
    staticDir: '.',
    spaFallback: true
  };
}

function emptyProject(runtimes: RuntimeOverview | null): ProjectItem {
  return {
    id: '',
    name: '',
    description: '',
    group: '默认分组',
    deployMode: 'managed',
    sourceDir: '',
    rootDir: '',
    autoStart: false,
    services: [createServiceByKind('python', runtimes, { id: 'service-1' })]
  };
}

export const ProjectModal: React.FC<Props> = ({
  initialProject,
  runtimes,
  groups,
  onCreateGroup,
  onClose,
  onSaved,
  onInstallRuntime,
  notify
}) => {
  const isNew = !initialProject;
  const initialServiceIds = useMemo(
    () => new Set((initialProject?.services || []).map((s) => s.id)),
    [initialProject]
  );
  const [form, setForm] = useState<ProjectItem>(() =>
    initialProject ? structuredClone(initialProject) : emptyProject(runtimes)
  );
  const [saving, setSaving] = useState(false);
  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');

  const hasAddedServices = !isNew && form.services.some((s) => !initialServiceIds.has(s.id));
  const needsDeploy = isNew || hasAddedServices;

  const groupSelectOptions = useMemo(() => {
    const set = new Set<string>(['默认分组', ...groups]);
    if (form.group?.trim()) set.add(form.group.trim());
    return Array.from(set).map((g) => ({ value: g, label: g }));
  }, [groups, form.group]);

  const submitNewGroup = async () => {
    const created = await onCreateGroup(newGroupName);
    if (created) {
      setForm((prev) => ({ ...prev, group: created }));
      setNewGroupName('');
      setAddingGroup(false);
    }
  };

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

  const updateService = (idx: number, patch: Partial<ServiceConfig>) => {
    setForm((prev) => {
      const services = [...prev.services];
      services[idx] = { ...services[idx], ...patch };
      return { ...prev, services };
    });
  };

  const handleKindChange = (idx: number, kind: ServiceKind) => {
    setForm((prev) => {
      const services = [...prev.services];
      services[idx] = createServiceByKind(kind, runtimes, services[idx]);
      return { ...prev, services };
    });
  };

  const handleBrowseServiceDir = async (idx: number) => {
    const current = form.services[idx]?.cwd || form.sourceDir || undefined;
    const picked = await pickFolder(current);
    if (!picked) return;
    const folderName = picked.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
    setForm((prev) => {
      const services = [...prev.services];
      services[idx] = { ...services[idx], cwd: picked, sourceCwd: picked };
      return {
        ...prev,
        name: prev.name.trim() ? prev.name : folderName,
        services
      };
    });
  };

  const getRuntimeOptionsForKind = (kind: ServiceKind, currentKey: string) => {
    if (kind === 'static') return [];
    const rtType: RuntimeType = kind;
    const grp = (runtimes?.catalog || []).find((g) => g.type === rtType);
    const versions = grp
      ? grp.versions.map((v) => ({
          value: v.key,
          label: `${grp.label} ${v.version} ${v.installed ? '[已安装]' : '[可下载]'}`
        }))
      : FALLBACK_RUNTIME_VERSIONS[rtType].map((ver) => ({
          value: `${rtType}@${ver}`,
          label: `${FALLBACK_RUNTIME_LABEL[rtType]} ${ver}`
        }));

    const options = kind === 'go' ? [{ value: '', label: '无需运行环境' }, ...versions] : versions;
    if (currentKey && !options.some((o) => o.value === currentKey)) {
      return [{ value: currentKey, label: currentKey }, ...options];
    }
    return options;
  };

  const handleRuntimeChange = (idx: number, val: string) => {
    if (!val) {
      updateService(idx, { runtimes: [] });
      return;
    }
    const [type, version] = val.split('@');
    if (!type || !version) return;
    updateService(idx, { runtimes: [{ type: type as RuntimeType, version }] });
  };

  const moveService = (idx: number, delta: -1 | 1) => {
    setForm((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.services.length) return prev;
      const services = [...prev.services];
      [services[idx], services[target]] = [services[target], services[idx]];
      return { ...prev, services };
    });
  };

  const handleAddService = () => {
    setForm((prev) => {
      const nextKind: ServiceKind = prev.services.some((s) => inferServiceKind(s) === 'static')
        ? 'python'
        : 'static';
      const id = nextServiceId(prev.services);
      return {
        ...prev,
        services: [...prev.services, createServiceByKind(nextKind, runtimes, { id })]
      };
    });
  };

  const handleSave = async () => {
    if (!form.name.trim()) return notify('请填写项目名称', true);
    if (form.services.length === 0) return notify('至少需要一个服务', true);

    for (const svc of form.services) {
      const isNewSvc = isNew || !initialServiceIds.has(svc.id);
      if (isNewSvc && !svc.cwd.trim()) {
        return notify(`请选择「${svc.name || svc.id}」的服务目录`, true);
      }
    }

    let finalGroup = form.group || '默认分组';
    if (addingGroup && newGroupName.trim()) {
      const created = await onCreateGroup(newGroupName);
      if (created) {
        finalGroup = created;
        setForm((prev) => ({ ...prev, group: created }));
        setNewGroupName('');
        setAddingGroup(false);
      }
    }

    const strictServices: ServiceConfig[] = form.services.map((s) => {
      const kind = inferServiceKind(s);
      const isNewSvc = isNew || !initialServiceIds.has(s.id);
      const dir = s.cwd.trim();
      return {
        ...s,
        cwd: dir || '.',
        sourceCwd: isNewSvc ? dir : s.sourceCwd,
        isolation: 'strict',
        dependsOn: [],
        buildCommand: '',
        installCommand: kind === 'python' ? s.installCommand.trim() : '',
        useProjectVenv: kind === 'python',
        runtimes: kind === 'static' || kind === 'go' ? [] : s.runtimes
      };
    });

    const needPythonInstall = strictServices.some(
      (s) => inferServiceKind(s) === 'python' && s.installCommand.length > 0
    );

    setSaving(true);
    try {
      if (needsDeploy) {
        const primaryDir = isNew ? strictServices[0].cwd : form.sourceDir || form.rootDir || strictServices[0].cwd;
        await api.deployProject({
          project: {
            ...form,
            group: finalGroup,
            sourceDir: primaryDir,
            rootDir: isNew ? primaryDir : form.rootDir,
            deployMode: 'managed',
            services: strictServices
          },
          buildFromSource: false,
          installDepsAfterDeploy: needPythonInstall
        });
        notify('已部署到独立托管目录');
      } else {
        await api.saveProject({ ...form, group: finalGroup, services: strictServices });
        notify('已保存');
      }
      onSaved();
      onClose();
    } catch (err: any) {
      notify(errMsg(err, '部署失败'), true);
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
            {needsDeploy ? '部署并保存' : '保存'}
          </Button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="dock-form-grid">
          <div className="dock-field">
            <span className="dock-field-label">项目名称</span>
            <Input
              allowClear
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="如 my-shop"
            />
          </div>
          <div className="dock-field">
            <span className="dock-field-label">分组</span>
            {addingGroup ? (
              <div className="dock-row" style={{ gap: 6 }}>
                <Input
                  allowClear
                  style={{ flex: 1 }}
                  placeholder="新分组名"
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submitNewGroup();
                    if (e.key === 'Escape') {
                      setAddingGroup(false);
                      setNewGroupName('');
                    }
                  }}
                  autoFocus
                />
                <Button variant="primary" size="sm" onClick={submitNewGroup}>确定</Button>
                <Button
                  variant="soft"
                  size="sm"
                  onClick={() => {
                    setAddingGroup(false);
                    setNewGroupName('');
                  }}
                >
                  取消
                </Button>
              </div>
            ) : (
              <div className="dock-row" style={{ gap: 6 }}>
                <Select
                  style={{ flex: 1 }}
                  value={form.group || '默认分组'}
                  onChange={(v) => setForm({ ...form, group: v })}
                  options={groupSelectOptions}
                  ariaLabel="选择分组"
                />
                <Button variant="soft" icon={<Plus size={14} />} onClick={() => setAddingGroup(true)}>
                  新建
                </Button>
              </div>
            )}
          </div>
        </div>

        <div className="dock-between">
          <Switch
            checked={form.autoStart}
            onChange={(checked) => setForm({ ...form, autoStart: checked })}
            label="开机自启"
          />
          <Button variant="soft" size="sm" icon={<Plus size={14} />} onClick={handleAddService}>
            添加服务
          </Button>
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

        {form.services.map((svc, idx) => {
          const kind = inferServiceKind(svc);
          const isNewSvc = isNew || !initialServiceIds.has(svc.id);
          const currentRtKey = svc.runtimes[0] ? `${svc.runtimes[0].type}@${svc.runtimes[0].version}` : '';
          return (
            <TitaniumCard
              key={svc.id || idx}
              variant="recessed"
              style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}
            >
              <div className="dock-between">
                <strong style={{ color: 'var(--vela-text)' }}>
                  #{idx + 1} · {svc.name || svc.id}
                </strong>
                {form.services.length > 1 && (
                  <div className="dock-row" style={{ gap: 6 }}>
                    <Button
                      variant="soft"
                      size="sm"
                      disabled={idx === 0}
                      icon={<ArrowUp size={13} />}
                      onClick={() => moveService(idx, -1)}
                      aria-label={`上移服务 ${idx + 1}`}
                    >
                      上移
                    </Button>
                    <Button
                      variant="soft"
                      size="sm"
                      disabled={idx === form.services.length - 1}
                      icon={<ArrowDown size={13} />}
                      onClick={() => moveService(idx, 1)}
                      aria-label={`下移服务 ${idx + 1}`}
                    >
                      下移
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      icon={<Trash2 size={13} />}
                      onClick={() => setForm({ ...form, services: form.services.filter((_, i) => i !== idx) })}
                    >
                      移除
                    </Button>
                  </div>
                )}
              </div>

              <div className="dock-field">
                <span className="dock-field-label">服务类型</span>
                <MagneticPills
                  options={SERVICE_KIND_OPTIONS}
                  value={kind}
                  onChange={(next) => handleKindChange(idx, next)}
                  variant="dark-pill"
                  size="sm"
                  ariaLabel={`服务 ${idx + 1} 类型`}
                />
              </div>

              <div className="dock-form-grid">
                <div className="dock-field">
                  <span className="dock-field-label">服务名称</span>
                  <Input allowClear value={svc.name} onChange={(e) => updateService(idx, { name: e.target.value })} />
                </div>
                <div className="dock-field">
                  <span className="dock-field-label">{isNewSvc ? '服务目录' : '托管子目录'}</span>
                  <div className="dock-row">
                    <Input
                      allowClear
                      mono
                      style={{ flex: 1 }}
                      value={svc.cwd}
                      onChange={(e) => updateService(idx, { cwd: e.target.value })}
                      placeholder={isNewSvc ? '如 D:\\builds\\api' : '.'}
                    />
                    {isNewSvc && (
                      <Button variant="soft" icon={<FolderOpen size={14} />} onClick={() => handleBrowseServiceDir(idx)}>
                        浏览
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              {kind === 'static' ? (
                <div className="dock-form-grid">
                  <div className="dock-field">
                    <span className="dock-field-label">预期端口</span>
                    <Input
                      allowClear
                      mono
                      type="number"
                      min={1}
                      max={65535}
                      value={svc.expectedPort ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        if (!raw) return updateService(idx, { expectedPort: null });
                        const n = Math.trunc(Number(raw));
                        if (Number.isFinite(n) && n >= 1) updateService(idx, { expectedPort: Math.min(65535, n) });
                      }}
                      placeholder="留空自动分配"
                    />
                  </div>
                  <div className="dock-field">
                    <span className="dock-field-label">接口反代（可选）</span>
                    <div className="dock-row">
                      <Input
                        allowClear
                        mono
                        style={{ width: 96 }}
                        placeholder="/api"
                        value={svc.proxyRules[0]?.prefix || ''}
                        onChange={(e) => {
                          const v = e.target.value;
                          updateService(idx, {
                            proxyRules: v
                              ? [{ prefix: v, target: svc.proxyRules[0]?.target || 'http://127.0.0.1:8000', stripPrefix: false }]
                              : []
                          });
                        }}
                      />
                      <Input
                        allowClear
                        mono
                        style={{ flex: 1 }}
                        placeholder="http://127.0.0.1:8000"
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
              ) : (
                <>
                  <div className="dock-form-grid">
                    {kind !== 'go' && (
                      <div className="dock-field">
                        <span className="dock-field-label">运行环境</span>
                        <Select
                          value={currentRtKey}
                          onChange={(val) => handleRuntimeChange(idx, val)}
                          options={getRuntimeOptionsForKind(kind, currentRtKey)}
                          ariaLabel="选择运行环境"
                        />
                      </div>
                    )}
                    <div className="dock-field">
                      <span className="dock-field-label">预期端口</span>
                      <Input
                        allowClear
                        mono
                        type="number"
                        min={1}
                        max={65535}
                        value={svc.expectedPort ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          if (!raw) return updateService(idx, { expectedPort: null });
                          const n = Math.trunc(Number(raw));
                          if (Number.isFinite(n) && n >= 1) updateService(idx, { expectedPort: Math.min(65535, n) });
                        }}
                        placeholder="如 8000"
                      />
                    </div>
                  </div>

                  <div className="dock-field">
                    <span className="dock-field-label">启动命令</span>
                    <Input
                      allowClear
                      mono
                      value={svc.command}
                      onChange={(e) => updateService(idx, { command: e.target.value })}
                      placeholder={
                        kind === 'java'
                          ? 'java -jar app.jar'
                          : kind === 'node'
                            ? 'node index.js'
                            : kind === 'go'
                              ? '.\\app.exe'
                              : 'python -m uvicorn main:app --port 8000'
                      }
                    />
                  </div>

                  {kind === 'python' && (
                    <div className="dock-field">
                      <span className="dock-field-label">依赖安装命令</span>
                      <Input
                        allowClear
                        mono
                        value={svc.installCommand}
                        onChange={(e) => updateService(idx, { installCommand: e.target.value })}
                        placeholder="pip install -r requirements.txt"
                      />
                    </div>
                  )}
                </>
              )}
            </TitaniumCard>
          );
        })}
      </div>
    </Modal>
  );
};
