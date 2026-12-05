export type RuntimeType = 'node' | 'python' | 'java' | 'maven' | 'go';
export type ServiceRole = 'frontend' | 'backend' | 'static' | 'worker' | 'custom';
export type ServiceMode = 'process' | 'static';

export interface RuntimeBinding {
  type: RuntimeType;
  version: string;
}

export interface ServiceDependency {
  serviceId: string;
  waitFor: 'port' | 'health' | 'started';
}

export interface ProxyRule {
  prefix: string;
  target: string;
  stripPrefix: boolean;
}

export interface DetectedPort {
  port: number;
  address: string;
  pid: number;
  processName: string;
  url: string;
  serviceId?: string;
  serviceName?: string;
  role?: ServiceRole;
}

export interface ServiceRuntimeState {
  projectId: string;
  serviceId: string;
  status: 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed' | 'error';
  mode: ServiceMode;
  pid: number | null;
  ports: DetectedPort[];
  startedAt: string | null;
  uptimeSec: number;
  lastExitCode: number | null;
  lastError: string | null;
}

export interface ServiceConfig {
  id: string;
  name: string;
  role: ServiceRole;
  cwd: string;
  sourceCwd?: string;
  artifactPath?: string;
  buildBeforeDeploy?: boolean;
  mode: ServiceMode;
  command: string;
  installCommand: string;
  buildCommand: string;
  staticDir: string;
  spaFallback: boolean;
  proxyRules: ProxyRule[];
  runtimes: RuntimeBinding[];
  isolation: 'strict' | 'hybrid';
  useProjectVenv: boolean;
  dependsOn: ServiceDependency[];
  expectedPort: number | null;
  healthCheckUrl: string | null;
  env: Record<string, string>;
  autoRestart: boolean;
  detectedFramework?: string;
  detectedVersionHint?: string | null;
  runtimeState?: ServiceRuntimeState;
}

export interface ProjectItem {
  id: string;
  name: string;
  description: string;
  group: string;
  deployMode?: 'managed' | 'linked';
  sourceDir?: string;
  rootDir: string;
  deployedAt?: string | null;
  autoStart: boolean;
  createdAt?: string;
  updatedAt?: string;
  status?: 'stopped' | 'starting' | 'running' | 'partial' | 'crashed';
  runningServices?: number;
  totalServices?: number;
  ports?: DetectedPort[];
  services: ServiceConfig[];
}

export interface LogEntry {
  ts: string;
  stream: 'stdout' | 'stderr';
  text: string;
  projectId: string;
  serviceId: string;
}

export interface RuntimeTask {
  key: string;
  type: RuntimeType;
  version: string;
  status: 'downloading' | 'extracting' | 'verifying' | 'completed' | 'failed' | 'cancelled';
  percent: number;
  receivedBytes?: number;
  totalBytes?: number;
  speedBps?: number;
  url?: string;
  message: string;
  error: string | null;
}

export interface RuntimeCatalogVersion {
  version: string;
  tag: string;
  recommended: boolean;
  key: string;
  installed: boolean;
  installDir: string | null;
  sizeBytes: number;
  usedBy: { projectId: string; projectName: string; serviceId: string; serviceName: string }[];
  task: Pick<RuntimeTask, 'status' | 'percent' | 'message' | 'error'> | null;
}

export interface RuntimeCatalogGroup {
  type: RuntimeType;
  label: string;
  category: string;
  description: string;
  versions: RuntimeCatalogVersion[];
}

export interface RuntimeOverview {
  runtimesDir: string;
  installed: {
    type: RuntimeType;
    version: string;
    key: string;
    rootDir: string;
    sizeBytes: number;
    detectedVersion?: string | null;
    usedBy: { projectId: string; projectName: string; serviceId: string; serviceName: string }[];
  }[];
  catalog: RuntimeCatalogGroup[];
  tasks: RuntimeTask[];
}

export interface PortInspectItem {
  port: number;
  address: string;
  pid: number;
  processName: string;
  managed: boolean;
  projectId: string | null;
  projectName: string | null;
  serviceId: string | null;
  serviceName: string | null;
  url: string;
}

export interface DockSettings {
  port: number;
  host: string;
  runtimesDir: string;
  appsDir: string;
  mirrorMode: 'china' | 'official' | 'custom';
  customMirrors: Record<string, string>;
  injectPackageMirrors: boolean;
  mcpAuthEnabled: boolean;
  mcpToken: string;
  minimizeToTray: boolean;
  stopProjectsOnQuit: boolean;
  theme: 'dark' | 'light';
  autoStartApp: boolean;
  allowLanStatic: boolean;
  groups?: string[];
}

export interface McpAuditEntry {
  ts: string;
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  durationMs: number;
  error?: string;
}

export interface McpInfo {
  endpoint: string;
  port: number;
  authEnabled: boolean;
  token: string;
  stdioScript: string;
  httpConfigSnippet: Record<string, unknown>;
  stdioConfigSnippet: Record<string, unknown>;
  auditLog: McpAuditEntry[];
}

export interface MigrationProgress {
  phase: string;
  message: string;
  percent: number;
}

declare global {
  interface Window {
    dockBridge?: {
      isDesktop: boolean;
      getBootstrap: () => Promise<{ apiBaseUrl: string; mcpUrl: string; version: string; isPackaged: boolean; platform: string }>;
      pickDirectory: (defaultPath?: string) => Promise<string | null>;
      pickFile?: (opts?: { title?: string; defaultPath?: string; filters?: { name: string; extensions: string[] }[] }) => Promise<string | null>;
      saveFile?: (opts?: { title?: string; defaultPath?: string; filters?: { name: string; extensions: string[] }[] }) => Promise<string | null>;
      openExternal: (url: string) => Promise<boolean>;
      openPath: (dirPath: string) => Promise<boolean>;
    };
  }
}
