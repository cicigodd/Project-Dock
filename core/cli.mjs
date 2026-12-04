import { DockDaemon } from './daemon.mjs';

const daemon = new DockDaemon();
const info = await daemon.start({
  port: process.env.PROJECT_DOCK_PORT ? Number(process.env.PROJECT_DOCK_PORT) : undefined,
  autoStartProjects: process.argv.includes('--autostart')
});

console.log(`[Project Dock] Daemon listening on ${info.url}`);
console.log(`[Project Dock] MCP Streamable HTTP endpoint: ${info.mcpUrl}`);

const shutdown = async () => {
  console.log('\n[Project Dock] Shutting down...');
  await daemon.stop({ stopManagedProjects: true });
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
