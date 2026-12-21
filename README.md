# sky账本 V2

`v2.0.0` · 单二进制 Go `1.27.5` 同时托管 `/api/v1` 与 React `19` 前端（Tailwind CSS v4 + Radix UI + `Stone` / `Zinc` Bento 设计基线）。数据库支持 PostgreSQL 18（Docker 默认）与 SQLite（零配置单机模式）。一套前端覆盖 Web、macOS / Windows（Tauri 2）以及 iOS / Android（Capacitor 9 + WidgetKit / AppWidget 原生桌面小组件）。全链路金额一律使用整数分 `*_cents`。

## 核心能力

| 模块 | 说明 |
| :--- | :--- |
| **Bento 工作台与小组件快照** | 统一 `GET /api/v1/widgets/bundle`，聚合当月收支、7 日趋势、储蓄率万分比、净值、预算与临期/待还提醒，并同步至桌面托盘与手机桌面小组件 |
| **记账与账单导入** | 支持 `Idempotency-Key` 幂等防重、常用模板和周期记账。微信、支付宝及标准 CSV 支持预检、账户分流与可选 AI 分类建议。疑似重复由本地规则标记，可合并、保留或关闭同类提醒 |
| **账户与净值核算** | 覆盖现金、银行、钱包、投资、信用、贷款、其他；流水严格按业务发生序 `occurred_on ASC, id ASC` 实时重算 `balance_after_cents`，支持差额调整 |
| **月度与分类预算** | 月度总预算与分类预算并行追踪，`>=85%` 标记临近、`>100%` 标记超支，记账突破 `100%` 时触发实时去重预警 |
| **负债与借贷二合一** | 分期计划与还款提醒、借出/借入往来，还款事务内联动扣减付款账户并生成关联流水 |
| **收支统计分析** | 按月/按年查看趋势曲线、分类占比与上期环比 |
| **家庭库存与药箱** | 7 天临期边界、批次数量步进、归零自动转待买并实时推送、`<=256KB` 魔数校验图片与 `ETag` 缓存、条码与 24h 稍后提醒 |
| **AI 快记与小票识别** | 支持本地中文文本解析和 OpenAI 兼容模型发现。开启「允许发送账单内容」并选用视觉模型后，可上传或粘贴小票与支付截图，核对金额、日期、分类、账户和标签后再保存 |
| **7 通道通知中心** | 企业微信、钉钉、飞书、SMTP 邮件、微信公众号/WxPusher/PushPlus/Server酱、Bark、自定义 Webhook；持久化可靠队列与本地自然日去重 |
| **入站快捷记账 Webhook** | `POST /api/v1/webhooks/quick-record`，数据库仅存 SHA-256 哈希，仅接受 Header 鉴权（Bearer / `X-Webhook-Token`），支持自然语言与结构化直写 |
| **备份与运维** | 全量脱敏 JSON 导出、单事务原子恢复（本机自动回填通知密钥）、12 个月平账演示数据填充、业务数据清空 |

## Docker 快速启动

在仓库根目录执行，默认启动 PostgreSQL 18：

```sh
./scripts/setup.sh
docker compose up -d --build
curl --noproxy "*" -fsS http://localhost:8088/api/v1/health
```

`scripts/setup.sh` 会交互选择 PostgreSQL 18 / SQLite，自动生成随机 `LEDGER_JWT_SECRET`、`LEDGER_ENCRYPTION_KEY`、`LEDGER_POSTGRES_PASSWORD`，并以 `0600` 权限写入 `.env`。打开 `http://localhost:8088` 按 3 步 Web 向导完成管理员与账本初始化。PostgreSQL 数据卷为 `sky-ledger-postgres-data`，附件与备份数据卷为 `sky-ledger-data`。入口脚本以 UID `10001` 运行。升级前请先备份数据，不要执行 `docker compose down -v`。TLS 与运维细节见 [部署与运维指南](docs/deployment.md)。

## 环境变量

| 变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `LEDGER_PORT` | `8080` | 容器内监听端口 |
| `LEDGER_HOST_PORT` | `8088` | Docker Compose 宿主机映射端口 |
| `LEDGER_MODE` | `release` | 运行模式 |
| `LEDGER_DB_DRIVER` | 直接运行默认为 `sqlite`，Compose 默认为 `postgres` | `postgres` 或 `sqlite` |
| `LEDGER_DB_DSN` | 空 | 可选显式 PostgreSQL 连接串（覆盖 `LEDGER_POSTGRES_*`） |
| `LEDGER_POSTGRES_*` | `postgres:5432 / ledger` | Compose 传递给 Go 端安全编码拼接 DSN（`HOST`/`PORT`/`DB`/`USER`/`PASSWORD`/`SSLMODE`） |
| `LEDGER_DB_PATH` | `ledger.db` | SQLite 数据库路径（SQLite 模式使用，Docker 默认 `/data/ledger.db`） |
| `LEDGER_WEB_DIST` | `web` | 前端静态产物目录（Docker 镜像内默认为 `/app/web`） |
| `LEDGER_JWT_SECRET` | 随机生成 | JWT 签名密钥，生产/常驻部署请固定配置随机值 |
| `LEDGER_ENCRYPTION_KEY` | 空 | 可选 64 位十六进制 AES-256-GCM 密钥，静态加密 AI 与通知通道敏感字段 |
| `LEDGER_TRUSTED_PROXIES` | `127.0.0.1/32,::1/128` | 允许传递 `X-Forwarded-Proto` 的可信代理 CIDR / IP 列表 |
| `LEDGER_CORS_ORIGINS` | Tauri/Capacitor/localhost | 逗号分隔的允许跨域来源列表 |
| `LEDGER_TLS_CERT_FILE` | 空 | 可选原生 TLS 证书路径（与 key 同时配置生效） |
| `LEDGER_TLS_KEY_FILE` | 空 | 可选原生 TLS 私钥路径 |
| `LEDGER_REQUIRE_PRODUCTION_SECURITY` | `false`（`setup.sh` 默认 `true`） | 开启后强制校验固定强 JWT 密钥、静态加密密钥与 PostgreSQL 非占位密码 |
| `LEDGER_REQUIRE_HTTPS` | `false` | 开启后拒绝非 HTTPS 请求（仅豁免本机 `/api/v1/health`）并发送 HSTS 响应头 |
| `LEDGER_BACKUP_ENABLED` / `AT` / `KEEP` | `true` / `03:15` / `14` | Compose `postgres-backup` 定时备份开关、每日执行时间与保留份数 |
| `TZ` | `Asia/Shanghai` | 容器时区，决定自然日业务边界与通知去重日期 |

## 多端构建

前端 `client/src/platform/bridge.ts` 已内置 Tauri `ledger:quick-add` 事件与移动端 `skyledger://quick-add`、`skyledger://ai-quick-entry` 深链监听，以及离线暂存补传与小组件快照同步逻辑。跨设备访问时填写手机或电脑可达的服务端地址（公网环境请使用 HTTPS）。

### macOS / Windows（Tauri 2）

依赖 Node `26.15.0`、pnpm `12.29.0`、Rust 稳定版（macOS 需 Xcode 命令行工具，Windows 需 MSVC C++ 与 WebView2）：

```sh
cd client
pnpm install --frozen-lockfile
pnpm dlx @tauri-apps/cli@2 dev
# 打包安装包（产物位于 client/src-tauri/target/release/bundle）
pnpm dlx @tauri-apps/cli@2 build
```

关闭主窗口后自动驻留托盘/菜单栏；macOS 菜单栏实时显示今日支出，`Cmd/Ctrl + Shift + L` 全局唤起极速记账。

### iOS / Android（Capacitor 9）

在仓库根目录执行。仓库已包含 Capacitor 配置，脚本会创建缺失的宿主工程、同步网页资源并接入原生插件。

```sh
pnpm --dir client install --frozen-lockfile
pnpm --dir client build
node scripts/prepare-mobile.mjs
# 按目标平台选择
pnpm --dir client exec cap open ios
pnpm --dir client exec cap open android
```

前端或原生源码更新后，重新执行构建和接入脚本。脚本会覆盖从 `native/` 复制的文件，`client/ios/` 和 `client/android/` 不入库。iOS 小组件还需在 Xcode 中配置 Widget Extension、App Groups 与签名，详见 [iOS 接入指南](native/ios/README.md) 和 [Android 接入指南](native/android/README.md)。

## 文档索引

- [部署、TLS 与数据运维指南](docs/deployment.md)
- [SQLite → PostgreSQL 迁移说明](docs/deployment.md#sqlite-迁移到-postgresql)
- [AI、快捷记账 Webhook 与多通道通知指南](docs/integrations.md)
- [API 契约（唯一字段事实源）](contracts/api-contract.md)
- [iOS 原生桥接与小组件接入](native/ios/README.md)
- [Android 原生桥接、小组件与支付通知接入](native/android/README.md)

## 本地开发与质量门禁

```sh
node scripts/verify-architecture.mjs
(cd backend && go vet ./... && go test -race ./...)
(cd client && pnpm install --frozen-lockfile && pnpm typecheck && pnpm test && pnpm build)
```

- 前端开发服务器：`pnpm --dir client dev`（默认端口 `5173`，`/api` 代理至 `http://127.0.0.1:8080`）。
- 后端开发服务：`cd backend && go run ./cmd/server`。
