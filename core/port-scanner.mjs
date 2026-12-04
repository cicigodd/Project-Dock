import { spawn } from 'node:child_process';

function runPowerShellJson(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true }
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d.toString('utf8')));
    child.stderr.on('data', (d) => (stderr += d.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0 && !stdout.trim()) {
        reject(new Error(`Port scan failed (exit ${code}): ${stderr.slice(0, 300)}`));
        return;
      }
      try {
        resolve(stdout.trim() ? JSON.parse(stdout) : { procs: [], conns: [] });
      } catch (err) {
        reject(new Error(`Failed to parse port snapshot: ${err.message}`));
      }
    });
  });
}

const SNAPSHOT_PS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$procs = @(Get-CimInstance Win32_Process | ForEach-Object {
  @{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; name = [string]$_.Name }
})
$conns = @(Get-NetTCPConnection -State Listen | ForEach-Object {
  @{ addr = [string]$_.LocalAddress; port = [int]$_.LocalPort; pid = [int]$_.OwningProcess }
})
@{ procs = $procs; conns = $conns } | ConvertTo-Json -Compress -Depth 4
`;

export class PortScanner {
  constructor() {
    this._cache = null;
    this._cacheTime = 0;
    this._inflight = null;
  }

  async snapshot(force = false) {
    const now = Date.now();
    if (!force && this._cache && now - this._cacheTime < 1500) {
      return this._cache;
    }
    if (this._inflight) return this._inflight;

    this._inflight = runPowerShellJson(SNAPSHOT_PS_SCRIPT)
      .then((data) => {
        const procs = Array.isArray(data.procs) ? data.procs : data.procs ? [data.procs] : [];
        const conns = Array.isArray(data.conns) ? data.conns : data.conns ? [data.conns] : [];

        const procByPid = new Map();
        const childrenByPpid = new Map();
        for (const p of procs) {
          procByPid.set(p.pid, p);
          if (!childrenByPpid.has(p.ppid)) childrenByPpid.set(p.ppid, []);
          childrenByPpid.get(p.ppid).push(p.pid);
        }

        const result = {
          ts: Date.now(),
          procs,
          conns,
          procByPid,
          childrenByPpid
        };
        this._cache = result;
        this._cacheTime = Date.now();
        return result;
      })
      .finally(() => {
        this._inflight = null;
      });

    return this._inflight;
  }

  getDescendantPids(snap, rootPid) {
    const visited = new Set();
    if (!rootPid) return visited;
    const queue = [Number(rootPid)];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (visited.has(cur)) continue;
      visited.add(cur);
      const kids = snap.childrenByPpid.get(cur) || [];
      for (const k of kids) {
        if (!visited.has(k)) queue.push(k);
      }
    }
    return visited;
  }

  async detectPortsForPids(rootPids, force = false) {
    const snap = await this.snapshot(force);
    const map = new Map(); // rootPid -> [{ port, address, pid, processName, url }]

    for (const rootPid of rootPids) {
      if (!rootPid) continue;
      const treePids = this.getDescendantPids(snap, rootPid);
      const seenPort = new Map();

      for (const c of snap.conns) {
        if (!treePids.has(c.pid)) continue;
        // Deduplicate IPv4/IPv6 dual-stack sockets on the same port
        if (!seenPort.has(c.port) || c.addr === '127.0.0.1' || c.addr === '0.0.0.0') {
          const proc = snap.procByPid.get(c.pid);
          seenPort.set(c.port, {
            port: c.port,
            address: c.addr,
            pid: c.pid,
            processName: proc?.name || 'unknown',
            url: `http://127.0.0.1:${c.port}`
          });
        }
      }

      map.set(
        rootPid,
        Array.from(seenPort.values()).sort((a, b) => a.port - b.port)
      );
    }

    return { snapshot: snap, portsByRootPid: map };
  }

  async inspectPorts({ port = null, managedEntries = [], force = true }) {
    const snap = await this.snapshot(force);

    // Map every managed rootPid's full descendant tree -> managed owner info
    const pidOwner = new Map();
    const staticPortOwner = new Map();

    for (const entry of managedEntries) {
      if (entry.mode === 'static' && entry.staticPort) {
        staticPortOwner.set(entry.staticPort, entry);
      } else if (entry.pid) {
        const descendants = this.getDescendantPids(snap, entry.pid);
        for (const p of descendants) pidOwner.set(p, entry);
      }
    }

    const byPort = new Map();
    for (const c of snap.conns) {
      if (port !== null && port !== undefined && Number(c.port) !== Number(port)) continue;
      // Skip OS idle/system noise unless user queried a specific port
      if (port === null && (c.pid === 0 || c.pid === 4)) continue;

      const proc = snap.procByPid.get(c.pid);
      const owner = staticPortOwner.get(c.port) || pidOwner.get(c.pid) || null;
      const key = `${c.port}:${c.pid}`;
      if (!byPort.has(key)) {
        byPort.set(key, {
          port: c.port,
          address: c.addr,
          pid: c.pid,
          processName: proc?.name || 'unknown',
          managed: Boolean(owner),
          projectId: owner?.projectId || null,
          projectName: owner?.projectName || null,
          serviceId: owner?.serviceId || null,
          serviceName: owner?.serviceName || null,
          url: `http://127.0.0.1:${c.port}`
        });
      }
    }

    const items = Array.from(byPort.values()).sort((a, b) => {
      if (a.managed !== b.managed) return a.managed ? -1 : 1;
      return a.port - b.port;
    });

    return {
      queriedPort: port !== null && port !== undefined ? Number(port) : null,
      occupied: items.length > 0,
      items
    };
  }
}
