# Project Dock

本地多语言成品项目托管与隔离运行桌面端——统一管理 Python / Java / Node.js / Go 可执行文件与前端静态站，按需下载隔离运行环境，支持多服务按序启停、内置静态托管与接口反代、Windows 进程树托管、端口反查与 **MCP Server**。

## 下载安装

直接前往 [Releases](https://github.com/cicigodd/Project-Dock/releases) 下载 Windows 安装包 `Project-Dock-Setup-x.x.x.exe` 安装即可。

> 安装包目前未签名，首次运行如遇 Windows SmartScreen 提示，点击「更多信息 → 仍要运行」即可。

## 核心特性

- **独立托管，与源码隔离**：导入成品产物目录后复制到托管目录运行（Java 自动提取可执行 `.jar` 并保留自定义启动参数与外置 `application.*`/`config/`，前端自动托管 `dist/`），后续改动原目录不影响已运行实例；支持一键「更新部署」。
- **按需下载隔离运行环境**：内置运行环境中心，按需下载免安装便携版 **Node.js、Python (`python-build-standalone`，自带 `pip`/`venv`)、Java (Temurin JDK)、Apache Maven、Go**，支持国内镜像加速与自定义存储目录，启动时严格隔离宿主机 `PATH`。
- **多服务按序编排 & 内置静态反代**：单项目可挂多个不同目录的服务，支持上下调整启动顺序（按序等待端口就绪、停止时倒序关闭）；前端静态站由内置服务器托管，支持 SPA History 回退与 `/api` 反向代理，无需安装 Nginx。
- **分组管理 & 整包迁移**：支持自定义项目分组持久化与筛选，支持跨机整包导出/还原（`.dockpack.tar.gz` 与轻量 `.json`）。
- **Windows 进程树与端口监视**：整树结束防残留进程，实时扫描监听端口并一键打开浏览器，支持一键打开隔离环境终端。
- **内置 MCP Server（16 个工具 + 3 个 Resources）**：同时提供 **Streamable HTTP (`http://127.0.0.1:18080/mcp`)** 与 **Stdio 桥接 (`bin/mcp-stdio.mjs`)**，方便 AI 智能体直接查询与启停项目。

## 从源码构建

> 说明：渲染层 UI 依赖同级目录组件库 `@cicig/vela-ui`（`file:../vela-ui`）。如果你仅需使用桌面端，直接下载 Releases 安装包即可；从源码构建需在同级目录准备好 `vela-ui`。

```bash
# 安装依赖
npm install

# 生成多尺寸应用图标
node scripts/generate-icon.mjs

# 运行自动化测试
npm test

# 构建前端并启动桌面端
npm run build:renderer
npm start

# 打包 Windows NSIS 安装包（输出在 release/）
npm run dist
```

## 数据目录

- 默认数据目录：`%LOCALAPPDATA%\ProjectDock\`（可在「系统设置」中自定义运行环境与托管目录路径）。
- 卸载或覆盖升级桌面客户端不会删除已有项目配置与已下载运行环境。

## License

[Apache-2.0](LICENSE)
