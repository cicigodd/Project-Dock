# Project Dock (项目母座)

本地开发版「迷你宝塔」桌面应用——统一托管多语言项目、按需下载隔离运行环境、一键编排前后端分离项目、实时反查 Windows 监听端口，并内置 **MCP Server** 供 AI 智能体直接调用。

## 核心特性

- **可安装 Windows 桌面程序**：Electron + NSIS 安装包，支持自定义安装路径、单实例锁、系统托盘后台常驻与 Windows 开机静默自启。
- **独立隔离运行环境中心（不依赖本机环境）**：按需下载免安装便携版 **Node.js、Python (`python-build-standalone`，自带 `pip`/`venv`)、Java (Temurin JDK)、Apache Maven、Go**，支持国内镜像加速与自定义存储目录（可放到 D 盘），运行项目时自动重建严格隔离 `PATH`，杜绝多版本冲突。
- **原生支持前端与前后端分离项目**：统一「项目 → 多服务单元」模型，自动扫描前后端多子目录与版本声明（`.nvmrc` / `.python-version` / `pyproject.toml` / `pom.xml` / `go.mod`），支持后端先行、前端等待端口就绪后再启动；内置类宝塔 **静态前端托管 + `/api` 反向代理**（支持 SPA History 回退，无需安装 Nginx）。
- **Windows 进程树托管 & OS 级端口反查**：整树强杀防僵尸进程残留，基于进程父子树实时探测真实监听端口并一键打开浏览器，支持端口冲突排查与「一键打开隔离终端」。
- **内置 MCP Server（15 个工具 + 3 个 Resources）**：同时提供 **Streamable HTTP (`http://127.0.0.1:18080/mcp`)** 与 **Stdio 桥接 (`bin/mcp-stdio.mjs`)**，AI 智能体可直接探测项目、拉取缺失隔离环境、装依赖、启停/重启单个或全部服务、排查日志与端口。

## 开发与构建

```bash
# 安装依赖
npm install

# 生成应用图标
node scripts/generate-icon.mjs

# 运行自动化测试
npm test

# 构建前端并启动桌面客户端
npm run build:renderer
npm start

# 打包 Windows NSIS 安装包（输出在 release/）
npm run dist
```

## 数据与运行环境目录

- 默认数据目录：`%LOCALAPPDATA%\ProjectDock\`（可在软件「系统设置」中自定义隔离运行环境库存放路径）。
- 卸载或升级桌面软件不会删除你的项目配置和已下载的运行环境。
