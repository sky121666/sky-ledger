# sky账本 V2

`v2.2.0` · 单二进制 Go `1.27.5` 同时托管 `/api/v1` 与 React `19` 前端（Tailwind CSS v4 + Radix UI + `Stone` / `Zinc` Bento 设计基线）。数据库支持 PostgreSQL 18（Docker 默认）与 SQLite（零配置单机模式）。一套前端覆盖 Web、macOS / Windows / iOS / Android（纯 Go MyGo `v1.0.0-beta.16` 零端口同源离线架构 + 本地优先增量云同步）以及 Capacitor 9 + WidgetKit / AppWidget 原生桌面小组件。全链路金额一律使用整数分 `*_cents`。

## 核心能力

| 模块 | 说明 |
| :--- | :--- |
| **Bento 工作台与小组件快照** | 统一 `GET /api/v1/widgets/bundle`，聚合当月收支、7 日趋势、储蓄率万分比、净值、预算与临期/待还提醒，并同步至桌面托盘与手机桌面小组件 |
| **账本与成员** | 主账本保留原数据。可另建个人、家庭、工作或其他账本。只有家庭账本支持邀请，成员可设为「只读」或「可记账」 |
| **登录设备** | 每次登录单独列出，可查看最近活动、最后同步和到期时间，退出指定会话或所有其他设备 |
| **记账与周期规则** | 支持 `Idempotency-Key` 幂等防重和常用模板。疑似重复可合并、保留或关闭同类提醒。恢复暂停的周期规则时，可从下期开始或只补记勾选的日期 |
| **同步、批量操作与退款** | 同步冲突确认后只覆盖核对过的版本，期间再次修改需重新确认。批量操作跳过版本冲突项。删除有关联退款或报销的支出时，须在线选择一起删除、改关联到另一笔支出或保留为收入 |
| **账单导入** | 微信、支付宝和标准 CSV 均可预检并按批次查看、撤销未变更的流水。微信和支付宝收支须有有效交易单号，支持逐行指定账户、保留疑似重复项、恢复误删或误跳过的订单。选择变更后须重新预检并确认 |
| **账户与净值核算** | 覆盖现金、银行、钱包、投资、信用、贷款、其他；流水严格按业务发生序 `occurred_on ASC, id ASC` 实时重算 `balance_after_cents`，支持差额调整 |
| **月度与分类预算** | 月度总预算与分类预算并行追踪，`>=85%` 标记临近、`>100%` 标记超支，记账突破 `100%` 时触发实时去重预警 |
| **负债与借贷二合一** | 分期按累计还清的整期数推进到期日。部分还款只提醒本期差额，末期按剩余本金提醒。分期与借入、借出还款均联动账户余额和流水 |
| **信用卡账单** | 按账单日和还款日估算已出账、未出账和最低还款额。短月按月末计算，还款用转账记录，实际应还金额以银行账单为准 |
| **收支统计分析** | 按月/按年查看趋势曲线、分类占比与上期环比 |
| **家庭库存与药箱** | 7 天临期边界、批次数量步进、归零自动转待买并实时推送、`<=256KB` 魔数校验图片与 `ETag` 条件请求（图片不写 HTTP 缓存）、条码与 24h 稍后提醒 |
| **AI 快记与小票识别** | 支持本地中文文本解析和 OpenAI 兼容模型发现。开启「允许发送账单内容」并选用视觉模型后，可上传或粘贴小票与支付截图，核对金额、日期、分类、账户和标签后再保存 |
| **7 通道通知中心** | 企业微信、钉钉、飞书、SMTP 邮件、微信公众号/WxPusher/PushPlus/Server酱、Bark、自定义 Webhook；持久化可靠队列与本地自然日去重 |
| **入站快捷记账 Webhook** | `POST /api/v1/webhooks/quick-record`，数据库仅存 SHA-256 哈希，仅接受 Header 鉴权（Bearer / `X-Webhook-Token`），支持自然语言与结构化直写 |
| **建账与备份** | 首个账户创建失败可按原请求重试，初始余额只记一次。可浏览独立的本地只读示例。JSON 备份包含导入批次，恢复会在单个事务内替换业务数据。本机有未同步记录或冲突时，客户端会阻止清空和恢复。其他设备需先各自同步 |

**导入时的 AI 分类**仅处理微信、支付宝预检中可入账且未分类的收支。允许向默认服务商发送账单内容并确认分析范围后，可分批获取建议，逐项采纳后重新预检。服务商接收收支类型、分类白名单、临时行号及过滤后的描述。描述仍可能包含个人信息。

**升级到当前数据库 V11** 前，请在各设备同步并处理冲突，再备份完整数据库。SQLite 要一起保存主库和同名 `.books` 目录，PostgreSQL 要包含所有账本 schema。同步升级前后端。从 V7 或更早版本升级时，各设备需重新登录。从 V9 之前升级、迁移或恢复后须重新预检导入、对账和批次操作。合并疑似重复交易和撤销导入批次仍须校验双方版本和撤销令牌。JSON 备份版本仍为 `1`，每份只含当前账本。导出文件超过 128 MiB 时，请按[部署指南](docs/deployment.md#6-备份恢复与升级)备份完整数据库。仅不含 V8 扩展表的旧备份可缺少 `book_id`，且只能恢复到主账本。备份中缺少的批次和扩展表会清空。详见[升级步骤](docs/deployment.md#升级步骤)与[更新日志](CHANGELOG.md)。

## 功能中心

在导航打开「功能中心」（`#/tools`）或用命令搜索。仅显示当前客户端已接入的工具。带 `?account=` 或 `?tx=` 的链接用于预选当前账本的账户或交易，不能跨账本复用编号。

- **账本与成员**（`#/tools/books`）创建后点「切换」，再添加账户。切换只影响当前标签页，请先完成草稿、同步本机记录并处理冲突。家庭账本的邀请码 24 小时内有效，只能兑换一次。「可记账」成员可新增交易，不能修改或删除已有交易。成员退出或到期后需重新邀请。
- **登录设备**（`#/tools/devices`）显示所有者的登录会话。远程退出会使该次登录的 Cookie 和令牌失效，设备上的本地记录仍需单独管理。修改密码后仅当前设备保留新会话。
- **信用卡账单**（`#/tools/cards`）选择未归档的信用卡账户。也可以从账户详情进入，如 `#/tools/cards?account=3`。手填最低还款额只用于当期估算。
- **银行账单与对账**（`#/tools/bank`）导入 CSV 或 XLSX，核对账户、期间和期末余额，再逐行关联已有流水、补录或忽略。可在原报告解除关联。
- **交易历史与回收站**（`#/tools/history`）查看版本、回滚修改或从回收站恢复 30 天内的删除。合并和撤销产生的删除不能单独恢复。
- **一笔多分类、商户分类规则**（`#/tools/splits`、`#/tools/rules`）将一笔收支分给多个分类。退款按剩余份额冲减，账户只记一次。规则只补充未指定分类的收支，历史变更先预览再确认。
- **交易附件、报销与 AA 分摊**（`#/tools/files`、`#/tools/sharing`）给交易附上图片或静态 PDF。支出可跟踪垫付、报销和 AA 回款，部分收款后显示剩余金额。
- **预算与储蓄计划**（`#/tools/plans`）确认预算结转、记录储蓄目标或从历史支出选择订阅。储蓄进度不增加账户余额，订阅只在站内提醒。
- **智能查账与月报、年度报告**（`#/tools/insights`、`#/tools/yearly`）试问“近 15 天餐饮支出多少”，查看异常、月报和月底余额估算。在年度报告选择年份，点「导出 PDF」后在系统打印中选择另存为 PDF。
- **小票商品识别**（`#/tools/shopping`）识图或手工录入，复核行金额、整单优惠和实付，再勾选入库商品。一次确认完成记账、分类拆分和入库。
- **多币种与持仓**（`#/tools/assets`）手填汇率来源、价格和费用，查看原币余额、持仓、已实现与未实现收益。更新汇率不改历史折合金额。
- **远程备份**（`#/tools/remote`）经 HTTPS 配置 WebDAV 或 S3，手动上传当前账本。恢复前核对文件和预览，另行保管服务器加密密钥。详见[远端备份说明](docs/deployment.md#webdav-与-s3-远端备份)。

## Docker 快速启动

在仓库根目录执行，默认启动 PostgreSQL 18：

```sh
./scripts/setup.sh
docker compose up -d --build
curl --noproxy "*" -fsS http://localhost:8088/api/v1/health
```

`scripts/setup.sh` 会交互选择 PostgreSQL 18 / SQLite 及可选 HTTPS 反代参数，自动生成随机 `LEDGER_JWT_SECRET`、`LEDGER_ENCRYPTION_KEY`、`LEDGER_POSTGRES_PASSWORD`，并以 `0600` 权限写入 `.env`。打开 `http://localhost:8088` 按 3 步 Web 向导完成管理员与账本初始化。PostgreSQL 数据卷为 `sky-ledger-postgres-data`，定时归档默认写入宿主机 `./backups`。SQLite 使用 `sky-ledger-data` 持久化 `/data`。入口脚本以 UID `10001` 运行。如需使用 GHCR 预构建镜像、1Panel / NAS 一键编排、Nginx / Caddy 反代或无 Docker 单二进制 systemd 部署，请见 [部署模板目录](deploy/README.md) 与 [部署与运维指南](docs/deployment.md)。升级前请先备份数据，不要执行 `docker compose down -v`。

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
| `LEDGER_ENCRYPTION_KEY` | 空 | 可选 64 位十六进制 AES-256-GCM 密钥，静态加密 AI 与通知通道敏感字段。WebDAV / S3 备份及远端配置依赖此密钥 |
| `LEDGER_TRUSTED_PROXIES` | `127.0.0.1/32,::1/128` | 允许传递 `X-Forwarded-Proto` 的可信代理 CIDR / IP 列表 |
| `LEDGER_CORS_ORIGINS` | MyGo/Tauri/Capacitor/localhost | 逗号分隔的允许跨域来源列表 |
| `LEDGER_TLS_CERT_FILE` | 空 | 可选原生 TLS 证书路径（与 key 同时配置生效） |
| `LEDGER_TLS_KEY_FILE` | 空 | 可选原生 TLS 私钥路径 |
| `LEDGER_REQUIRE_PRODUCTION_SECURITY` | `false`（`setup.sh` 默认 `true`） | 开启后强制校验固定强 JWT 密钥、静态加密密钥与 PostgreSQL 非占位密码 |
| `LEDGER_REQUIRE_HTTPS` | `false` | 开启后拒绝非 HTTPS 请求（仅豁免本机 `/api/v1/health`）并发送 HSTS 响应头 |
| `LEDGER_BACKUP_TARGET` | 内置库无需设置 | 外接 PostgreSQL 须以 `host:port/db` 确认备份和恢复目标，详见[部署说明](docs/deployment.md#postgresql-备份与恢复) |
| `LEDGER_BACKUP_ENABLED` / `AT` / `KEEP` | `true` / `03:15` / `14` | Compose `postgres-backup` 定时备份开关、每日执行时间与保留份数 |
| `TZ` | `Asia/Shanghai` | 容器时区，决定自然日业务边界与通知去重日期 |

## 多端构建

前端 `client/src/platform/bridge.ts` 已内置 MyGo `ledger:quick-add` 事件与移动端 `skyledger://quick-add`、`skyledger://ai-quick-entry` 深链监听，以及离线暂存补传与小组件快照同步逻辑。跨设备访问时填写手机或电脑可达的服务端地址（公网环境请使用 HTTPS）。

### macOS / Windows / 移动端（纯 Go MyGo `v1.0.0-beta.16`）

桌面端与 MyGo 移动端采用 `MyGo v1.0.0-beta.16` **零端口同源架构**（`mygo://localhost`），通过原生协议多路复用直接调度内嵌 Go 业务核，不再监听 `127.0.0.1` 随机端口。支持**本地优先（Local-First）离线 SQLite 账本 + 可选增量云同步**，断网也能完整记账，随时可绑定自建服务器双向同步变更；也支持直接切换为直连远程服务器模式。本地数据库与密钥保存在应用用户数据目录下的 `local-ledger/`，备份时请在退出后一起保存，敏感凭据使用 AES-256-GCM 静态加密。

准备 Go `1.27.5`、Node `26.15.0` 和 pnpm `12.29.0`。Windows 需要 WebView2，macOS 打包需要 Xcode 命令行工具。

```sh
pnpm --dir client install --frozen-lockfile
cd desktop
export CGO_ENABLED=0
go tool mygo dev
# 结束开发进程后打包，产物位于 desktop/dist/
go tool mygo build
```

关闭主窗口后应用驻留托盘或菜单栏。左键恢复主窗口，右键打开菜单并可退出。macOS 菜单栏显示今日支出，`Cmd/Ctrl + Shift + L` 全局唤起极速记账。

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

前端或原生源码更新后，重新执行构建和接入脚本。脚本会覆盖从 `native/` 复制的文件，`client/ios/` 和 `client/android/` 不入库。脚本会自动嵌入 iOS 小组件并配置共享组，真机安装前需为两个目标配置签名和 App Groups 授权。详见 [iOS 接入指南](native/ios/README.md) 和 [Android 接入指南](native/android/README.md)。

## 文档索引

- [更新日志（Changelog）](CHANGELOG.md)
- [部署模板索引（Nginx / Caddy / 1Panel / systemd）](deploy/README.md)
- [部署、TLS 与数据运维指南](docs/deployment.md)
- [SQLite → PostgreSQL 迁移说明](docs/deployment.md#3-sqlite-迁移到-postgresql)
- [skyledger CLI 与内置 MCP Server 指南](docs/cli-mcp.md)
- [AI、快捷记账 Webhook 与多通道通知指南](docs/integrations.md)
- [API 契约（唯一字段事实源）](contracts/api-contract.md)
- [iOS 原生桥接与小组件接入](native/ios/README.md)
- [Android 原生桥接、小组件与支付通知接入](native/android/README.md)

## 本地开发与质量门禁

架构检查使用前端锁文件中的 TypeScript 解析运行时导入和再导出。首次运行须先安装客户端依赖。

```sh
pnpm --dir client install --frozen-lockfile
node --test scripts/verify-architecture.test.mjs
node scripts/verify-architecture.mjs
sh scripts/test-postgres-ops.sh
(cd backend && go vet ./... && go test -race ./...)
(cd client && pnpm typecheck && pnpm test && pnpm build)
```

- 前端开发服务器：`pnpm --dir client dev`（默认端口 `5173`，`/api` 代理至 `http://127.0.0.1:8080`）。
- 后端开发服务：`cd backend && go run ./cmd/server`。
- 浏览器回归先构建客户端，再运行 `pnpm --dir e2e install --frozen-lockfile`、`pnpm --dir e2e exec playwright install chromium` 和 `pnpm --dir e2e test`。默认使用 SQLite。PostgreSQL 作业设置 `LEDGER_E2E_REQUIRE_POSTGRES=true` 和 `LEDGER_E2E_POSTGRES_DSN`，使用独立测试实例的 PostgreSQL 连接 URL 和具备 `CREATEDB` 的测试角色。每次启动会创建独立数据库，校验健康接口的驱动，退出时清理。强制中止时检查是否残留 `ledger_e2e_` 前缀的临时库。
