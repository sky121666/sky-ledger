# 更新日志（Changelog）

本文件记录 `sky账本 V2` 自 `v2.0.0` 以来的主要功能演进、数据库 Schema 变更与运维升级要点。

## v2.2.0

### 架构与多端运行时
- **MyGo `v1.0.0-beta.16` 零端口同源架构**：桌面端（macOS / Windows）与移动端（iOS / Android）通过原生协议多路复用（`mygo://localhost`）直接承载前端与内嵌 Go 业务核，不再监听 `127.0.0.1` 随机端口，显著提升启动速度与本地隔离安全性。
- **本地优先增量云同步（Local-First Cloud Sync）**：本地离线 SQLite 账本支持随时绑定自建云端服务器，实现增量变更双向同步与冲突可控处理，同时保留直连远程服务器模式。
- **前端体验与性能**：引入流水虚拟滚动列表、移动端自定义金额计算键盘、`PlatformBridge` 统一平台桥接、AI 视觉库存拍照识图与 AI 预算规划、入站 Webhook 截图识图。
- **CLI 与内置 MCP Server**：新增 `skyledger` 命令行工具与基于官方 `modelcontextprotocol/go-sdk` 的内置 MCP Server（详见 [docs/cli-mcp.md](docs/cli-mcp.md)）。

### 数据库 Schema 升级（V9 → V11）
- **V10（`sync_changelog_and_uids`）**：为多端增量云同步引入全局唯一业务标识（UID）与变更日志表。
- **V11（`sync_extended_domains`）**：将增量同步能力扩展至扩展业务域，覆盖完整账本数据同步。

### 部署、运维与工程化
- **版本一致性门禁**：新增 `scripts/verify-version.mjs` 与单元测试，接入 CI 与桌面/容器发布流水线，统一以根目录 `VERSION` 为单一事实源。
- **预构建多架构容器镜像**：新增 `.github/workflows/release-docker.yml`，发布 `linux/amd64` 与 `linux/arm64` 镜像至 GHCR，并注入 OCI 版本标签与 `-ldflags` 构建信息。
- **开箱即用部署模板**：新增 [deploy/](deploy/README.md) 目录，提供 Nginx、Caddy、1Panel/NAS 一键编排与单二进制 systemd 模板；`docker-compose.yml` 强制校验 `LEDGER_POSTGRES_PASSWORD`，`scripts/setup.sh` 新增反代/HTTPS 交互配置与非默认 `--env-file` 提示。
- **桌面端更新源可配置**：`desktop/update.go` 支持通过 `LEDGER_RELEASE_API_URL` 环境变量覆盖默认 GitHub Releases 检查地址。

## v2.1.0（Schema V8 → V9）

### 账务扩展与多账本协作
- **Schema V8（`ledger_extensions`）**：新增多账本与家庭成员协作（独立子账本 schema / `.books/<id>.db`）、独立登录设备会话管理、银行账单对账、交易版本历史与 30 天回收站、一笔多分类与商户分类规则、交易附件、报销与 AA 分摊、预算结转与储蓄/订阅计划、多币种与持仓管理、WebDAV / S3 端到端加密远端备份。
- **Schema V9（`import_revision`）**：在各账本新增 `ledger_import_meta` 元数据表，为账单导入预检、批次撤销与对账提供严格版本修订校验。

## v2.0.0（Schema V1 → V7）

- **单二进制架构**：Go + React 19（Tailwind CSS v4 + Radix UI + `Stone` / `Zinc` Bento 设计基线），全链路金额统一使用整数分 `*_cents`。
- **双数据库支持**：Docker 默认 PostgreSQL 18（含定时备份边车服务），同时支持零配置 SQLite 单机模式与无停机预检迁移工具 `migrate-db`。
- **Schema V1 → V7**：涵盖基础账务与净值核算（V1）、JSON 约束与通知任务状态（V2）、离线同步与去重（V3–V4）、退款冲减与不计入统计标记（V5）、疑似重复忽略规则（V6）、微信/支付宝/CSV 导入批次与可撤销快照（V7）。
- **多端与生态**：桌面托盘与全局极速记账、Capacitor 9 iOS/Android 原生桌面小组件、7 通道通知中心、入站快捷记账 Webhook、家庭库存与药箱管理。
