# 部署、TLS 与数据运维指南

## 1. PostgreSQL 默认部署

适合仅在家庭局域网或 VPN 内访问的场景：

```sh
./scripts/setup.sh
docker compose up -d --build
```

- **权限模型**：镜像内 `docker-entrypoint.sh` 自动准备 `/data` 权限后，以非 root 用户 `ledger`（UID `10001`）启动 `/app/server`。
- **数据持久化**　PostgreSQL 数据库保存在 `sky-ledger-postgres-data`，包括账本内的图片与附件。`sky-ledger-data` 挂载到应用的 `/data`。定时备份另挂载宿主机目录，默认为 `./backups`。
- **连接串安全**：Compose 传递分解的 `LEDGER_POSTGRES_*` 参数，由 Go 端使用 `url.UserPassword` 安全编码拼接 DSN，支持包含 `@:/?#%` 等特殊字符的密码（也可显式指定 `LEDGER_DB_DSN` 覆盖）。
- **健康检查**：内置 `HEALTHCHECK` 通过 `wget -Y off` 显式绕过容器代理环境变量探测 `127.0.0.1:${LEDGER_PORT}/api/v1/health`，防止代理配置导致误报不健康。
- **跨设备连接**：Web 直接打开 `http://<服务器内网IP>:8088`；桌面端或手机端填写同一地址即可连接。

Compose 使用 PostgreSQL 18 镜像。启动时会在事务级咨询锁内执行待应用的 PostgreSQL 迁移（`schema_migrations`）。V6 新增 `duplicate_ignore_rules` 表，V7 新增 `import_batches` 表，V8 新增登录会话、账本目录、家庭成员与业务扩展表，V9 在每个账本内创建独立的 `ledger_import_meta` 单行元数据表，V10 新增增量云同步变更日志与全局 UID（`sync_changelog_and_uids`），V11 将增量同步扩展至完整扩展业务域（`sync_extended_domains`）。升级时需建表并插入元数据，运行时应用角色需要 `SELECT` 和 `UPDATE`。已有部署请先按[升级步骤](#升级步骤)备份并核对版本。

如希望跳过本地编译，可在 `docker-compose.yml` 中取消 `image: ghcr.io/sky121666/sky-ledger:latest` 注释并注释 `build: .`，直接拉取官方多架构镜像（`linux/amd64` / `linux/arm64`）。

### 多账本与数据库权限

主账本 `main` 沿用原 schema。主库保存身份、会话和账本目录，子账本各用独立的 `ledger_book_<id>` schema，`id` 是 32 位小写十六进制字符串。子账本连接的 `search_path` 只指向自己的 schema。不要手动追加主库路径。子账本缺失或不可用时，应检查对应 schema 和权限，不能用空 schema 代替原账本。

使用外部 PostgreSQL 时，应用及迁移角色需要连接目标数据库。创建或迁入子账本需要数据库级 `CREATE` 权限。访问和升级已有账本需要相应 schema 的 `USAGE`、`CREATE`、表与序列读写权限，以及执行表结构迁移和 `ALTER SEQUENCE … RESTART` 所需的所有权。可由应用角色持有专用库中的相关对象。还原归档后核对对象所有者。备份角色须能读取所有账本 schema。各账本使用独立连接池，扩充账本数量前请检查连接预算。

## 2. SQLite 单机模式

低并发部署可以使用 SQLite。

```sh
./scripts/setup.sh --driver sqlite
docker compose -f docker-compose.sqlite.yml up -d --build
```

主库默认位于 `sky-ledger-data:/data/ledger.db`。每个子账本存放在 `<主库文件绝对路径>.books/<id>.db`，例如 `/data/ledger.db.books/<id>.db`。目录名保留主库的 `.db` 后缀。持久化整个父目录，并确保应用用户可写。主库改名或迁移时须同步改名或搬迁对应的 `.books` 目录。已有子库缺失时，服务不会自动重建。

完整备份时先停服，再复制主库、整个 `.books` 目录和每个库现存的 `-wal`、`-shm` 文件。还原时使用同一时间点的整套文件，并检查 UID `10001` 的读写权限。只复制主库会留下账本目录记录，却丢失子账本的业务数据。

### 单二进制 + systemd 部署（无 Docker）

在 Linux 服务器上可直接运行编译后的单二进制 `server` 托管前端静态目录与 SQLite 数据库：

```sh
# 1. 构建前端与后端单二进制
pnpm --dir client install --frozen-lockfile && pnpm --dir client build
(cd backend && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o ../dist/server ./cmd/server)

# 2. 部署到 /srv/sky-ledger 并以非 root 用户运行
sudo useradd -r -s /usr/sbin/nologin ledger
sudo mkdir -p /srv/sky-ledger/data /srv/sky-ledger/web
sudo cp dist/server /srv/sky-ledger/server
sudo cp -R client/dist/. /srv/sky-ledger/web/
./scripts/setup.sh -y --driver sqlite --env-file /srv/sky-ledger/.env
sudo chown -R ledger:ledger /srv/sky-ledger
sudo cp deploy/skyledger.service /etc/systemd/system/skyledger.service
sudo systemctl daemon-reload && sudo systemctl enable --now skyledger
```

### 1Panel / NAS 一键编排部署

1Panel、群晖、绿联、飞牛等 NAS 设备可直接使用 [deploy/docker-compose.1panel.yml](../deploy/docker-compose.1panel.yml)，直接拉取 GHCR 预构建镜像 + PostgreSQL 18，无需在设备上现场编译 Node/Go。在编排环境变量中填入三个由 `openssl rand -hex 32` 生成的密钥（`LEDGER_POSTGRES_PASSWORD`、`LEDGER_JWT_SECRET`、`LEDGER_ENCRYPTION_KEY`）即可启动；若通过 1Panel OpenResty 反代开启 HTTPS，请把反代网段加入 `LEDGER_TRUSTED_PROXIES` 并将 `LEDGER_REQUIRE_HTTPS` 设为 `true`。

## 3. SQLite 迁移到 PostgreSQL

默认 Compose 文件固定使用 PostgreSQL。若现有 `.env` 由安装脚本按 SQLite 模式生成，先停服并备份配置和数据库，执行 `./scripts/setup.sh --prepare-postgres`。该命令在原配置中切换驱动，保留已有密钥和密码，补齐空缺的 PostgreSQL 密码。它不会启动服务或复制数据。使用自定义文件时追加 `--env-file PATH`，后续 Compose 命令使用相同配置。

镜像内已自带 `/app/migrate-db`，可通过 Compose 内网执行，无需暴露宿主机 `5432` 端口。停止源端写入和目标端应用，保留原始备份。挂载完整 SQLite 父目录，`-source` 只指定主库。程序按主库 `books` 目录逐本读取子库。目标须为空，包含身份和会话在内的已知表均不能有数据，对应的 `ledger_book_<id>` schema 也不能已存在。

```sh
# /source 下应有 ledger.db、已有的 ledger.db.books/ 和各库现存的 -wal / -shm 文件
# 1. 只读预检（不修改源 SQLite，也不向 PostgreSQL 执行 DDL 或写入任何数据）
docker compose run --rm \
  -v /path/to/sqlite-dir:/source:ro \
  ledger /app/migrate-db -source /source/ledger.db -dry-run

# 2. 逐本核对预检输出后执行正式迁移
docker compose run --rm \
  -v /path/to/sqlite-dir:/source:ro \
  ledger /app/migrate-db -source /source/ledger.db
```

也可在 `backend` 目录运行 `go run ./cmd/migrate-db -source /path/to/ledger.db -dry-run`，通过 `LEDGER_DB_DSN` 或 `LEDGER_POSTGRES_*` 环境变量传入凭据。未提供目标连接时，预检只核对源库。预检不执行建表和建 schema 操作，无法验证全部 DDL 权限。

正式运行先打开并迁移目标主库结构，再在同一事务内复制主库和各子库的数据、创建子 schema 并重置序列。复制或核验失败会回滚该事务。对照两次输出，先看主库，再逐一核对 `book <id>` 下的各表行数、`account_balance`、`tx_amount` 和 `log_delta`。程序还校验外键、分类与余额恒等式。保留原静态加密密钥以读取已加密配置。目标库独立生成导入预检标识，原库的令牌不能用于新库。V7、V8 源库无需先升级，V8 要求扩展表完整，V9 另校验预检元数据。切换客户端前逐本核对余额、交易和成员权限。

## 4. 公网或内网 CA 的 HTTPS 方案

若将服务暴露到公网，或需要受信任证书，二选一即可：

| 方案 | 配置方式 | Cookie `Secure` 行为 |
| :--- | :--- | :--- |
| **原生 TLS** | 将证书与私钥挂载进容器，并设置 `LEDGER_TLS_CERT_FILE`、`LEDGER_TLS_KEY_FILE` | 检测到 `r.TLS != nil` 自动启用 `Secure`；容器健康检查自动切换 `https://` |
| **反向代理终止 TLS** | 在 Nginx / Caddy / Traefik 配置 HTTPS 并反代到 `http://127.0.0.1:8088`，透传 `X-Forwarded-Proto: https`（可直接参考 [deploy/nginx.conf](../deploy/nginx.conf) 与 [deploy/Caddyfile](../deploy/Caddyfile)） | 来自受信代理的 `X-Forwarded-Proto: https` 自动启用 `Secure` |

> HTTP 仅适用于可信内网；公网部署请务必通过受信任证书启用 HTTPS，并固定 `LEDGER_JWT_SECRET`。

## 5. 安全基线

- **会话密钥**：务必在 `.env` 配置随机 `LEDGER_JWT_SECRET`（`openssl rand -hex 32`）。若留空，每次容器重启会重新生成随机密钥并在启动日志输出 `WARNING`。
- **静态密钥加密**：建议配置 `LEDGER_ENCRYPTION_KEY`（64 位十六进制 / 32 字节），启用后 AI 服务商 `api_key` 与通知通道敏感字段均以 AES-256-GCM（`enc:v1:...`）密文落库，存量明文在启动时自动原地升级；未配置时仅在日志告警并在设置页显示「未加密」。
- **生产启动强校验**：设置 `LEDGER_REQUIRE_PRODUCTION_SECURITY=true`（`scripts/setup.sh` 默认开启）后，启动时强制要求固定且 `>=32` 位强 `LEDGER_JWT_SECRET`、非空 `LEDGER_ENCRYPTION_KEY`，并在 PostgreSQL 模式下拒绝空密码或弱占位密码（`change-me` / `postgres` / `password`）。
- **强制 HTTPS 传输**：设置 `LEDGER_REQUIRE_HTTPS=true`（或 `scripts/setup.sh --require-https`）后，服务端会拒绝所有非 HTTPS 请求（仅豁免环回地址访问 `/api/v1/health` 供容器健康检查），并对 HTTPS 响应自动附加 `Strict-Transport-Security`、`X-Content-Type-Options: nosniff`、`Referrer-Policy`。
- **反向代理信任边界**：仅当直连来源命中 `LEDGER_TRUSTED_PROXIES`（默认 `127.0.0.1/32,::1/128`）时才采信 `X-Forwarded-Proto: https`。若反代运行在独立 Docker 网桥，请显式加入其网段。
- **认证与会话**　同源 Web 使用 `HttpOnly; SameSite=Lax` Cookie `ledger_session`。MyGo 桌面端、Capacitor 移动端和 API 客户端使用 `Authorization: Bearer <token>`（服务端默认 CORS 仍兼容保留 `tauri://localhost` 等历史来源）。每次登录独立有效 30 天。修改密码后 `epoch` 递增，所有者旧令牌失效，仅当前设备取得新会话。远程退出不会擦除离线记录。家庭成员授权由所有者在家庭账本中单独撤销。
- **反代请求头**　透传 `X-Book-ID`、`X-Expected-User`、`Authorization`、`Idempotency-Key` 和 `If-Unmodified-Since`。不要把某个账本 ID 写死在代理里。透传 Webhook 的 `X-Webhook-Token` 时避免将凭据写入日志。备份恢复需要代理允许相应请求大小，应用上限为 128 MiB。库存图片和交易附件须遵守 `Cache-Control: private, no-store`，请禁用反代缓存。升级前若缓存过库存图片，请清除这些旧缓存。
- **失败限流**：`POST /api/v1/auth/login` 与 `POST /api/v1/webhooks/quick-record` 对同一 IP 在 5 分钟内连续失败 5 次返回 `429 Too Many Requests`（带 `Retry-After` 秒数），成功即重置计数。
- **密钥隔离**：`GET /api/v1/ai/providers`、`GET /api/v1/notifications/channels`、`GET /api/v1/webhooks/tokens` 与 `GET /api/v1/backup/export` 均脱敏密钥，不回传明文。
- **通知死信队列**：异步通知连续失败 8 次后标记 `status='dead'` 停止无限重试，可查 `notification_jobs` 表定位 `last_error`。
- **代理环境整洁**：重复使用旧容器环境变量重建时，请仅保留 `LEDGER_*` 与 `TZ`，避免累积重复的 `HTTP_PROXY` / `NO_PROXY`。

## 6. 备份、恢复与升级

### PostgreSQL 备份与恢复

在部署主机的仓库内执行脚本，保留 `scripts/postgres-target.sh` 和 `scripts/backup-postgres-daemon.sh` 的只读挂载。脚本使用 Compose 配置生成 custom-format 归档，经 `pg_restore --list` 校验后原子落盘。若已有应用容器，脚本还会比对数据库连接配置，发现差异即停止。

- **外接 PostgreSQL**。优先读取 `LEDGER_DB_DSN`，备份工具接受单主机 `postgres[ql]://user:password@host[:port]/db[?sslmode=...]`，特殊字符须 URL 编码。其他 DSN 参数会被拒绝。留空时使用 `LEDGER_POSTGRES_HOST/PORT/DB/USER/PASSWORD/SSLMODE` 分项配置。请在配置中设置 `LEDGER_BACKUP_TARGET=db.internal:5432/ledger`，替换为实际主机、端口和库名，IPv6 使用方括号。通过 `docker compose up -d --build --no-deps ledger postgres-backup` 启动，避免初始化内置实例。迁移命令同样在 `run` 后加 `--no-deps`。
- 手动备份和恢复均支持 `--env-file PATH` 和 `--target host:port/db`。目标参数只核对应用连接，不会改写连接。外接库缺少确认或任一目标不匹配都会中止。定时备份必须在配置中确认外接目标。

```sh
./scripts/backup-postgres.sh backups/ledger-$(date +%Y%m%d-%H%M%S).dump --keep 14
```

恢复前核对归档和目标。脚本默认拒绝在 `ledger` 容器运行时写入。可追加 `--stop-app` 自动停启，恢复使用 `--single-transaction --exit-on-error`。若重启失败，单独检查应用状态和恢复结果，避免重复执行恢复。

```sh
./scripts/restore-postgres.sh backups/ledger-20261221-120000.dump --confirm --stop-app
```

完整归档应包括主库及全部 `ledger_book_<id>` schema。恢复前核对归档目录中的账本数量，不能只导出 `public`。文件包含账务、身份、会话和敏感配置，须限制访问并加密保存。`LEDGER_ENCRYPTION_KEY` 只保护指定配置字段，需与归档分开保管。还原整个数据库也会还原该时点的会话、授权和导入标识，重新开放服务前请核对设备、家庭成员和 Webhook 令牌，并废弃旧页面中的操作预览。

### 内置定时备份服务（默认随 Compose 启用）

`docker-compose.yml` 已默认包含 `postgres-backup` 边车服务（复用 `postgres:18-alpine` 镜像，运行 [backup-postgres-daemon.sh](../scripts/backup-postgres-daemon.sh)）：

- 默认每天 `03:15`（按 `TZ` 时区）自动执行 `pg_dump --format=custom`、`pg_restore --list` 校验、生成 `.sha256` 校验文件，并以 `0600` 权限原子落盘至 `${LEDGER_BACKUP_DIR:-./backups}`。
- 自动更新 `${LEDGER_BACKUP_DIR:-./backups}/.last_backup_ok` 并按 `LEDGER_BACKUP_KEEP`（默认 `14`）轮转清理过期 `.dump` 与 `.sha256`。
- 可通过 `LEDGER_BACKUP_ENABLED=false` 停用，或通过 `LEDGER_BACKUP_ON_START=true` 在容器启动时立即执行一次备份。
- 手动立即执行一次：`docker compose exec postgres-backup /bin/sh /usr/local/bin/backup-postgres-daemon.sh --once`。

### 定时与异地备份（可选宿主机 cron 示例）

```cron
# 每日凌晨 03:15 备份并保留近 14 份
15 3 * * * cd /srv/sky-ledger && ./scripts/backup-postgres.sh --keep 14 >>/var/log/sky-ledger-backup.log 2>&1
# 可按需追加 rclone/rsync 同步 backups/ 至异地加密存储
```

### WebDAV 与 S3 远端备份

1. 在服务器固定配置 `LEDGER_ENCRYPTION_KEY`。单独备份原密钥，妥善保管完整数据库。远端文件按账本 ID 加密绑定，恢复子账本还需要对应的原账本 ID，新建同名账本无法替代。
2. 所有者通过 HTTPS 打开「功能中心 → 远程备份」。即使在内网，保存凭据也要求 HTTPS。客户端核对账本地址和服务端返回的 `secure_transport`。远端备份接口中，只有保存凭据时强制检查账本访问协议。若希望所有接口都使用 HTTPS，请开启 `LEDGER_REQUIRE_HTTPS`。反代须按第 5 节正确传递协议。远端存储只接受受信任的 HTTPS 证书和最终地址，不跟随跳转。访问私网存储须显式允许，回环与链路本地地址仍不可用。
3. WebDAV 填已有目录及可列目录、上传、下载的账号。S3 使用路径式访问和 SigV4，填服务根地址、已有桶、区域、可选相对前缀及访问密钥。每次保存重新输入凭据。选用专用目录或前缀，点「测试连接」确认可列目录，再点「立即上传」验证写入。
4. 上传只包含当前账本在服务器上已提交的业务快照，JSON 与加密后的整份文件均不能超过 128 MiB，任一步超限时返回 `413` 且不上载。上传由用户手动发起，独立于 Compose 的定时 PostgreSQL 备份。断开连接会删除当前账本保存的远端配置，远端文件保留。
5. 恢复前先同步各设备并暂停写入。选文件预览，核对账本、时间和各表数量，在 10 分钟内用原会话确认。重新预览、切换会话、修改配置或本地数据变化时须重新核对。确认时重新下载并校验，恢复规则与本地 JSON 相同。

### 升级步骤

1. 在每台设备上同步所有账本并处理冲突，再暂停写入。保留升级前的应用版本和完整数据库备份。PostgreSQL 按上文生成并校验归档。SQLite 停服后按第 2 节备份主库、`.books` 目录和各库的附属文件。停服前还可从「设置 → 数据与备份」或 `GET /api/v1/backup/export` 逐本导出 JSON。
2. 拉取新版本并替换容器。以下命令适用于默认 PostgreSQL 部署，SQLite 使用第 2 节的 Compose 文件：
   ```sh
   # 方式 A：使用 GHCR 预构建镜像（推荐）
   docker compose pull && docker compose up -d
   # 方式 B：从本地源码重新构建
   # git pull && docker compose up -d --build
   curl --noproxy "*" -fsS http://127.0.0.1:8088/api/v1/health
   ```
3. 确认 `GET /api/v1/health` 返回 `status: "ok"` 和 `schema_version: 11`。从 V7 或更早版本升级后，旧登录令牌缺少服务端会话，请在各设备重新登录。到「功能中心 → 登录设备」核对会话。健康检查只反映主库，需逐本核对账户余额和交易笔数。从 V6 或更早版本升级时会创建 `import_batches`，保留已有订单去重记录，不追溯生成旧批次。
4. **同时升级前后端**。合并疑似重复交易须传 `base_updated_at`（疑似重复项）和 `original_updated_at`（原交易），撤销导入批次须传批次详情中的 `undo_token`。版本或令牌缺失、失效时返回 `409`，需刷新并重新确认。
   批量修改与删除缺少 `base_versions` 会返回 `400`。直接删除有关联退款的原支出返回 `409`，须在线确认处理方式。新版客户端确认同步冲突时只提交已核对的版本，旧版的 `force: true` 仍会跳过版本检查。直接用 PUT 重新启用周期规则会跳过截至当天的到期项，需要补记时请先预览并勾选日期。
5. 升级至 V9 后重新预检 CSV、银行对账与订单恢复，撤销前重新获取批次详情。清空、恢复备份或从 SQLite 迁移到 PostgreSQL也会使受影响账本的原预检和撤销令牌失效。微信和支付宝收支缺少有效交易单号时，需补全单号或手工记账。标准 CSV 不受此限制。旧版导入调用仍可直接提交，新版确认后原预检令牌失效，响应丢失时请先核对批次历史再操作。
6. 抽查有部分还款的旧分期。读取时按累计已还本金重算期数，并在符合旧推进规则时校正到期日，下次保存或还款才写回。旧数据无法区分正好落在约定还款日的手动改期和自动推进，若与实际账单不符，可编辑计划指定实际日期。

回退时使用升级前的应用和配套数据库备份。旧服务会拒绝更高版本的数据库。**不要执行 `docker compose down -v`**，该命令会删除数据卷。

### 恢复与迁移说明

- 清空账务或恢复备份前，请先在每台设备上完成同步并处理冲突，再暂停其他页面记账。客户端仅检查本机当前账本的队列，正在同步、有未处理记录或无法检查时会阻止提交，无法锁定其他设备或标签页的后续写入。
- 「全量备份」导出当前账本的业务 JSON，格式仍为 `sky-ledger-v2`、`schema_version: 1`。自 V8 起导出的 `book_id` 必须与恢复目标一致，即使同名也不能跨 ID 恢复。仅当旧备份不含任何 V8 扩展表时，才可省略 `book_id` 并恢复到 `main`。JSON 不包含用户、账本目录、成员授权、登录会话、Webhook 令牌、远端配置和预检标识。整站迁移或灾难恢复请保留完整数据库备份。
- `data.import_batches` 及行快照可能含订单号、支付方式和交易备注。V8 还会备份业务扩展数据，包括历史交易、对账明细和交易附件。请按敏感账务资料保管。128 MiB 上限按序列化后的整个 JSON 计算，包含所有图片和附件的 Base64 内容。即使单张图片合规，累积量也可能超限。超限时导出返回 `413`，不会生成下载文件。请改用完整 PostgreSQL 归档或停服后复制整套 SQLite 文件。
- `POST /api/v1/backup/restore`（请求体上限 128 MiB）在单个事务内替换当前账本的业务数据，保留登录身份。兼容旧版缺少 `images`、`notification_channels`、`duplicate_ignore_rules`、`data.import_batches` 或 V8 扩展表的备份。**缺失的批次与扩展表会清空本地对应数据**，恢复后核对 `counts.import_batches` 及各扩展表行数。账本 ID 不符、未知表、表数组为 `null` 或批次快照格式非法会返回 `400` 并回滚。
- 同机恢复按 `(id, base_url)` 回填已有 AI 服务商密钥，仅在通知通道 `(id, type)` 相同且目标、收件人、账号、协议和私网策略等一致时复用本地凭据。备份携带非空通知凭据，或试图改变已有凭据的发送目标时，恢复会失败并回滚。换机后须重新配置缺失的密钥。
- 示例账本在客户端本地只读展示。旧版 `POST /api/v1/backup/seed-demo` 仅能向空账本写入演示数据，已有业务数据返回 `409`。「清空账务」调用独立的 `POST /api/v1/backup/clear-data`，会清除当前账本的业务数据、导入批次和 V8 业务扩展表，保留用户、成员授权、会话、偏好、AI 服务商和收支分类。

## 7. 客户端自动更新与 CI 签名发布

- **本地无密钥构建**：仓库内 [desktop/mygo.json](../desktop/mygo.json) 默认不内置签名私钥，本地执行 `go tool mygo build` 无需额外密钥即可完成构建；未签名的开发版在调用桌面端 `Desktop.InstallUpdate()` 时会自动降级返回 `{ status: "manual", url }`，引导打开 Release 下载页。
- **CI 启用 `mygo.Updater` 签名更新**：
  1. 在可信环境执行 `cd desktop && go tool mygo keygen` 生成 Ed25519 公私钥对（`mygo-update.pub` / `mygo-update.key`）。
  2. 将私钥全文存入 GitHub Actions Secret `MYGO_UPDATE_KEY`（构建时映射给 MyGo 读取的 `MYGO_UPDATER_PRIVATE_KEY` 环境变量）。
  3. 在正式发布构建配置 `updates` 字段：
     ```json
     "updates": {
       "github": "sky121666/sky-ledger",
       "publicKey": "<mygo-update.pub 内容>"
     }
     ```
  4. 签名后的桌面端在首次窗口加载完成时调用 `mygo.Updater.ConfirmStart()` 激活自动回滚保护；若新版本首次启动异常退出，下次启动会自动回退到上一版本并在检查更新结果中通过 `rolled_back` 提示。
- **多端发布产物与通道**：
  - 推送 `v*` 标签会触发 `.github/workflows/release-desktop.yml`，并行构建 `darwin/arm64`（`.dmg`）、`windows/amd64`（`-setup.exe`）与 `android/arm64`（`-arm64.apk`），生成 `SHA256SUMS.txt` 并创建公开正式 Release（含 `-` 后缀的标签自动标记为 `--prerelease` 供 `beta` 通道消费）。
  - Android 端通过内置插件 `skyledger_mobile` 声明 `REQUEST_INSTALL_PACKAGES` 权限，支持在应用内下载 APK、校验可选 SHA-256 并经 `FileProvider` 拉起系统安装器。
  - 国内网络环境可按需配置 `LEDGER_UPDATE_MIRROR_URL` 为 GitHub Release 下载链接附加镜像前缀。
