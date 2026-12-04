// Curated isolated portable runtimes catalog for Windows x64
// Every runtime is downloaded as a self-contained portable archive (no registry/host pollution).

export const RUNTIME_TYPES = {
  node: {
    type: 'node',
    label: 'Node.js',
    category: 'JavaScript / Frontend / Backend',
    description: '官方 Windows 便携版，内置 npm 与 corepack（支持 pnpm / yarn）',
    archiveExt: '.zip',
    verifyRelExe: 'node.exe',
    verifyArgs: ['-v'],
    binRelDirs: ['.'],
    versions: [
      { version: '22.14.0', tag: 'LTS', recommended: true },
      { version: '20.18.3', tag: 'LTS', recommended: true },
      { version: '18.20.7', tag: 'LTS (Legacy)', recommended: false }
    ],
    resolveUrls(version, mirrorMode = 'china', customMirrors = {}) {
      const file = `node-v${version}-win-x64.zip`;
      const china = `https://npmmirror.com/mirrors/node/v${version}/${file}`;
      const official = `https://nodejs.org/dist/v${version}/${file}`;
      const custom = customMirrors?.node ? `${customMirrors.node.replace(/\/+$/, '')}/v${version}/${file}` : null;
      if (mirrorMode === 'custom' && custom) return [custom, china, official];
      return mirrorMode === 'official' ? [official, china] : [china, official];
    }
  },

  python: {
    type: 'python',
    label: 'Python',
    category: 'Backend / AI / Scripts',
    description: 'python-build-standalone 独立发行版，自带完整 pip、venv、SSL 与 SQLite',
    archiveExt: '.tar.gz',
    verifyRelExe: 'python.exe',
    verifyArgs: ['--version'],
    binRelDirs: ['.', 'Scripts'],
    versions: [
      { version: '3.14.10', releaseTag: '20261201', tag: 'Latest', recommended: false },
      { version: '3.13.2', releaseTag: '20250212', tag: 'Stable', recommended: false },
      { version: '3.12.9', releaseTag: '20250212', tag: 'Recommended', recommended: true },
      { version: '3.11.11', releaseTag: '20250212', tag: 'AI / Stable', recommended: true },
      { version: '3.10.16', releaseTag: '20250212', tag: 'Legacy AI', recommended: false }
    ],
    resolveUrls(version, mirrorMode = 'china', customMirrors = {}) {
      const meta = this.versions.find((v) => v.version === version);
      const releaseTag = meta?.releaseTag || '20250212';
      const file = `cpython-${version}+${releaseTag}-x86_64-pc-windows-msvc-install_only.tar.gz`;
      const npmmirror = `https://registry.npmmirror.com/-/binary/python-build-standalone/${releaseTag}/${file}`;
      const official = `https://github.com/astral-sh/python-build-standalone/releases/download/${releaseTag}/${file}`;
      const ghproxy = `https://gh-proxy.com/${official}`;
      const custom = customMirrors?.python ? `${customMirrors.python.replace(/\/+$/, '')}/${releaseTag}/${file}` : null;
      if (mirrorMode === 'custom' && custom) return [custom, npmmirror, ghproxy, official];
      return mirrorMode === 'official' ? [official, npmmirror] : [npmmirror, ghproxy, official];
    }
  },

  java: {
    type: 'java',
    label: 'Java (Temurin JDK)',
    category: 'Backend / Spring Boot',
    description: 'Eclipse Adoptium Temurin OpenJDK 便携版，多版本共存无冲突',
    archiveExt: '.zip',
    verifyRelExe: 'bin/java.exe',
    verifyArgs: ['-version'],
    binRelDirs: ['bin'],
    versions: [
      { version: '21', major: 21, tag: 'LTS', recommended: true },
      { version: '17', major: 17, tag: 'Spring Boot 3 LTS', recommended: true },
      { version: '11', major: 11, tag: 'LTS', recommended: false },
      { version: '8', major: 8, tag: 'Legacy LTS', recommended: false }
    ],
    async resolveUrls(version, mirrorMode = 'china', customMirrors = {}) {
      const major = parseInt(String(version).replace(/^1\./, ''), 10) || 17;
      const adoptium = `https://api.adoptium.net/v3/binary/latest/${major}/ga/windows/x64/jdk/hotspot/normal/eclipse?project=jdk`;
      const custom = customMirrors?.java ? `${customMirrors.java.replace(/\/+$/, '')}/${version}.zip` : null;

      // Dynamically pick latest Temurin Windows x64 zip from Tsinghua TUNA mirror (never rots on patch updates)
      let tunaZip = null;
      if (mirrorMode !== 'official') {
        try {
          const dirUrl = `https://mirrors.tuna.tsinghua.edu.cn/Adoptium/${major}/jdk/x64/windows/`;
          const res = await fetch(dirUrl, { signal: AbortSignal.timeout(8000) });
          if (res.ok) {
            const html = await res.text();
            const zips = [...html.matchAll(/href="([^"]+\.zip)"/g)].map((m) => m[1]);
            if (zips.length > 0) {
              tunaZip = `${dirUrl}${zips[zips.length - 1]}`;
            }
          }
        } catch {}
      }

      if (mirrorMode === 'custom' && custom) return [custom, ...(tunaZip ? [tunaZip] : []), adoptium];
      return mirrorMode === 'official'
        ? [adoptium, ...(tunaZip ? [tunaZip] : [])]
        : [...(tunaZip ? [tunaZip] : []), adoptium];
    }
  },

  maven: {
    type: 'maven',
    label: 'Apache Maven',
    category: 'Java Build Tool',
    description: 'Java 项目构建工具便携版，配合隔离 JDK 直接运行 mvn',
    archiveExt: '.zip',
    verifyRelExe: 'bin/mvn.cmd',
    verifyArgs: ['-v'],
    binRelDirs: ['bin'],
    versions: [
      { version: '3.9.16', tag: 'Recommended', recommended: true },
      { version: '3.9.9', tag: 'Archive LTS', recommended: false }
    ],
    resolveUrls(version, mirrorMode = 'china', customMirrors = {}) {
      const file = `apache-maven-${version}-bin.zip`;
      const tuna = `https://mirrors.tuna.tsinghua.edu.cn/apache/maven/maven-3/${version}/binaries/${file}`;
      const aliyun = `https://mirrors.aliyun.com/apache/maven/maven-3/${version}/binaries/${file}`;
      const official = `https://archive.apache.org/dist/maven/maven-3/${version}/binaries/${file}`;
      const custom = customMirrors?.maven ? `${customMirrors.maven.replace(/\/+$/, '')}/${file}` : null;
      if (mirrorMode === 'custom' && custom) return [custom, tuna, aliyun, official];
      return mirrorMode === 'official' ? [official, tuna, aliyun] : [tuna, aliyun, official];
    }
  },

  go: {
    type: 'go',
    label: 'Go',
    category: 'Backend / CLI',
    description: 'Go 官方 Windows 便携版，独立 GOROOT 与模块缓存',
    archiveExt: '.zip',
    verifyRelExe: 'bin/go.exe',
    verifyArgs: ['version'],
    binRelDirs: ['bin'],
    versions: [
      { version: '1.24.0', tag: 'Latest', recommended: true },
      { version: '1.23.6', tag: 'Stable', recommended: true },
      { version: '1.22.12', tag: 'Legacy', recommended: false }
    ],
    resolveUrls(version, mirrorMode = 'china', customMirrors = {}) {
      const file = `go${version}.windows-amd64.zip`;
      const china1 = `https://golang.google.cn/dl/${file}`;
      const china2 = `https://mirrors.aliyun.com/golang/${file}`;
      const official = `https://go.dev/dl/${file}`;
      const custom = customMirrors?.go ? `${customMirrors.go.replace(/\/+$/, '')}/${file}` : null;
      if (mirrorMode === 'custom' && custom) return [custom, china1, official];
      return mirrorMode === 'official' ? [official, china1] : [china1, china2, official];
    }
  }
};

export function getRuntimeSpec(type) {
  return RUNTIME_TYPES[String(type || '').toLowerCase()] || null;
}

export function listCatalog() {
  return Object.values(RUNTIME_TYPES).map((spec) => ({
    type: spec.type,
    label: spec.label,
    category: spec.category,
    description: spec.description,
    versions: spec.versions.map((v) => ({
      version: v.version,
      tag: v.tag,
      recommended: Boolean(v.recommended)
    }))
  }));
}

/**
 * Given a loose version constraint (e.g. "20", ">=18", "3.11", "^20.10", "17"),
 * pick the closest recommended version from catalog (or return preferred installed version).
 */
export function matchCatalogVersion(type, constraint, installedVersions = []) {
  const spec = getRuntimeSpec(type);
  if (!spec) return null;
  const clean = String(constraint || '').trim().replace(/^[v=^~<>]+/, '');

  const parseParts = (ver) =>
    String(ver)
      .split(/[.+-]/)
      .map((n) => parseInt(n, 10))
      .filter((n) => !Number.isNaN(n));

  if (clean) {
    const want = parseParts(clean);
    const matches = (candidate) => {
      const cand = parseParts(candidate);
      if (want.length === 0) return false;
      if (want.length === 1) return cand[0] === want[0];
      return cand[0] === want[0] && cand[1] === want[1];
    };

    const instExact = installedVersions.find((v) => v === clean);
    if (instExact) return instExact;
    const instPrefix = installedVersions.find(matches);
    if (instPrefix) return instPrefix;

    const catExact = spec.versions.find((v) => v.version === clean);
    if (catExact) return catExact.version;
    const catPrefix = spec.versions.find((v) => matches(v.version));
    if (catPrefix) return catPrefix.version;
  }

  // Fallback to first installed or first recommended catalog version
  if (installedVersions.length > 0) return installedVersions[0];
  const rec = spec.versions.find((v) => v.recommended) || spec.versions[0];
  return rec ? rec.version : null;
}
