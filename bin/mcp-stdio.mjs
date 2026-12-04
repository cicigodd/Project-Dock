#!/usr/bin/env node
/**
 * Thin MCP stdio bridge for clients that only support stdio transport.
 * Forwards newline-delimited JSON-RPC messages directly to the running Project Dock HTTP MCP endpoint.
 */
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';

function loadDaemonTarget() {
  let port = Number(process.env.PROJECT_DOCK_PORT || 0);
  let token = process.env.PROJECT_DOCK_TOKEN || '';
  let authEnabled = Boolean(token);

  if (!port || !token) {
    const dataDir =
      process.env.PROJECT_DOCK_DATA_DIR ||
      path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.project-dock'), 'ProjectDock');
    const settingsPath = path.join(dataDir, 'settings.json');
    if (fsSync.existsSync(settingsPath)) {
      try {
        const s = JSON.parse(fsSync.readFileSync(settingsPath, 'utf8'));
        if (!port && s.port) port = Number(s.port);
        if (!token && s.mcpAuthEnabled && s.mcpToken) {
          token = s.mcpToken;
          authEnabled = true;
        }
      } catch {}
    }
  }

  return {
    url: `http://127.0.0.1:${port || 18080}/mcp`,
    token: authEnabled ? token : ''
  };
}

function writeOut(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

async function forwardJsonRpc(rawLine) {
  let msg;
  try {
    msg = JSON.parse(rawLine);
  } catch {
    return;
  }

  const { url, token } = loadDaemonTarget();
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream'
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(msg)
    });

    // Notifications (no id) return 202 Accepted with empty body
    if (res.status === 202 || msg.id === undefined) return;

    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const text = await res.text();

    if (ct.includes('text/event-stream')) {
      for (const line of text.split(/\r?\n/)) {
        if (line.startsWith('data:')) {
          const payload = line.slice(5).trim();
          if (payload) process.stdout.write(`${payload}\n`);
        }
      }
      return;
    }

    if (text.trim()) {
      process.stdout.write(`${text.trim()}\n`);
    }
  } catch (err) {
    if (msg.id !== undefined) {
      writeOut({
        jsonrpc: '2.0',
        id: msg.id,
        error: {
          code: -32001,
          message: `无法连接 Project Dock 母座 (${url})，请确认桌面客户端已启动: ${err.message}`
        }
      });
    }
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  forwardJsonRpc(trimmed);
});
