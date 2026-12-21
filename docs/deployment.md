# 部署、TLS 与数据运维指南

## 1. PostgreSQL 默认部署

适合仅在家庭局域网或 VPN 内访问的场景：

```sh
./scripts/setup.sh
docker compose up -d --build
```

- **权限模型**：镜像内 `docker-entrypoint.sh` 自动准备 `/data` 权限后，以非 root 用户 `ledger`（UID `10001`）启动 `/app/server`。
- **数据持久化**：PostgreSQL 数据库保存在 `sky-ledger-postgres-data`，附件与备份保存在 `sky-ledger-data`。
- **连接串安全**：Compose 传递分解的 `LEDGER_POSTGRES_*` 参数，由 Go 端使用 `url.UserPassword` 安全编码拼接 DSN，支持包含 `@:/?#%` 等特殊字符的密码（也可显式指定 `LEDGER_DB_DSN` 覆盖）。
- **健康检查**：内置 `HEALTHCHECK` 通过 `wget -Y off` 显式绕过容器代理环境变量探测 `127.0.0.1:${LEDGER_PORT}/api/v1/health`，防止代理配置导致误报不健康。
- **跨设备连接**：Web 直接打开 `http://<服务器内网IP>:8088`；桌面端或手机端填写同一地址即可连接。

启动时会在事务级咨询锁内执行待应用的 PostgreSQL 迁移（`schema_migrations`）。从 v5 升级到 v6 时会新增 `duplicate_ignore_rules` 表。先备份数据库，升级后确认 `/api/v1/health` 返回 `schema_version: 6`。JSON 备份格式版本仍为 `1`。Compose 使用 PostgreSQL 18 镜像。

## 2. SQLite 单机模式

需要零依赖单文件部署时使用 SQLite：

```sh
./scripts/setup.sh --driver sqlite
docker compose -f docker-compose.sqlite.yml up -d --build
```

SQLite 文件位于 `sky-ledger-data:/data/ledger.db`，适合单用户或低并发场景。

## 3. SQLite 迁移到 PostgreSQL

不要直接复制 SQLite 文件到 PostgreSQL。镜像内已自带 `/app/migrate-db`，推荐直接通过 Compose 内网执行（无需暴露宿主机 `5432` 端口）。先只读预检，再执行正式迁移：

```sh
# 建议挂载源 SQLite 所在目录（含潜在的 -wal / -shm 文件），避免 WAL 模式读取失败或漏帧
# 1. 只读预检（不修改源 SQLite，也不向 PostgreSQL 执行 DDL 或写入任何数据）
docker compose run --rm \
  -v /path/to/sqlite-dir:/source:ro \
  ledger /app/migrate-db -source /source/ledger.db -dry-run

# 2. 正式事务迁移（要求目标全部业务表为空，自动核对行数/资金总额/平衡恒等式并重置全部 BIGSERIAL 序列）
docker compose run --rm \
  -v /path/to/sqlite-dir:/source:ro \
  ledger /app/migrate-db -source /source/ledger.db
```

也可在宿主机直连目标库运行 `go run ./cmd/migrate-db -source /path/to/ledger.db -dry-run`（通过 `LEDGER_DB_DSN` 或 `LEDGER_POSTGRES_*` 环境变量传入凭据，避免密码暴露在进程参数）。任何约束冲突或校验不匹配都会整事务回滚。

## 4. 公网或内网 CA 的 HTTPS 方案

若将服务暴露到公网，或需要受信任证书，二选一即可：

| 方案 | 配置方式 | Cookie `Secure` 行为 |
| :--- | :--- | :--- |
| **原生 TLS** | 将证书与私钥挂载进容器，并设置 `LEDGER_TLS_CERT_FILE`、`LEDGER_TLS_KEY_FILE` | 检测到 `r.TLS != nil` 自动启用 `Secure`；容器健康检查自动切换 `https://` |
| **反向代理终止 TLS** | 在 Nginx / Caddy / Traefik 配置 HTTPS 并反代到 `http://127.0.0.1:8088`，透传 `X-Forwarded-Proto: https` | 检测到 `X-Forwarded-Proto: https` 自动启用 `Secure` |

> HTTP 仅适用于可信内网；公网部署请务必通过受信任证书启用 HTTPS，并固定 `LEDGER_JWT_SECRET`。

## 5. 安全基线

- **会话密钥**：务必在 `.env` 配置随机 `LEDGER_JWT_SECRET`（`openssl rand -hex 32`）。若留空，每次容器重启会重新生成随机密钥并在启动日志输出 `WARNING`。
- **静态密钥加密**：建议配置 `LEDGER_ENCRYPTION_KEY`（64 位十六进制 / 32 字节），启用后 AI 服务商 `api_key` 与通知通道敏感字段均以 AES-256-GCM（`enc:v1:...`）密文落库，存量明文在启动时自动原地升级；未配置时仅在日志告警并在设置页显示「未加密」。
- **生产启动强校验**：设置 `LEDGER_REQUIRE_PRODUCTION_SECURITY=true`（`scripts/setup.sh` 默认开启）后，启动时强制要求固定且 `>=32` 位强 `LEDGER_JWT_SECRET`、非空 `LEDGER_ENCRYPTION_KEY`，并在 PostgreSQL 模式下拒绝空密码或弱占位密码（`change-me` / `postgres` / `password`）。
- **强制 HTTPS 传输**：设置 `LEDGER_REQUIRE_HTTPS=true`（或 `scripts/setup.sh --require-https`）后，服务端会拒绝所有非 HTTPS 请求（仅豁免环回地址访问 `/api/v1/health` 供容器健康检查），并对 HTTPS 响应自动附加 `Strict-Transport-Security`、`X-Content-Type-Options: nosniff`、`Referrer-Policy`。
- **反向代理信任边界**：仅当直连来源命中 `LEDGER_TRUSTED_PROXIES`（默认 `127.0.0.1/32,::1/128`）时才采信 `X-Forwarded-Proto: https`。若反代运行在独立 Docker 网桥，请显式加入其网段。
- **认证双模**：同源 Web 使用 `HttpOnly; SameSite=Lax` Cookie `ledger_session`；Tauri/Capacitor/API 客户端使用 `Authorization: Bearer <token>`。修改密码后 `epoch` 递增，旧令牌立即失效。
- **失败限流**：`POST /api/v1/auth/login` 与 `POST /api/v1/webhooks/quick-record` 对同一 IP 在 5 分钟内连续失败 5 次返回 `429 Too Many Requests`（带 `Retry-After` 秒数），成功即重置计数。
- **密钥隔离**：`GET /api/v1/ai/providers`、`GET /api/v1/notifications/channels`、`GET /api/v1/webhooks/tokens` 与 `GET /api/v1/backup/export` 均脱敏密钥，不回传明文。
- **通知死信队列**：异步通知连续失败 8 次后标记 `status='dead'` 停止无限重试，可查 `notification_jobs` 表定位 `last_error`。
- **代理环境整洁**：重复使用旧容器环境变量重建时，请仅保留 `LEDGER_*` 与 `TZ`，避免累积重复的 `HTTP_PROXY` / `NO_PROXY`。

## 6. 备份、恢复与升级

### PostgreSQL 备份与恢复

Compose 部署不要只依赖 Docker 数据卷。使用仓库脚本生成经 `pg_restore --list` 校验并原子落盘的 custom-format 备份（自动读取 `.env` 中的库名/用户名）：

```sh
./scripts/backup-postgres.sh backups/ledger-$(date +%Y%m%d-%H%M%S).dump --keep 14
```

恢复前先验证归档，并默认拒绝在 `ledger` 容器运行时写入（可追加 `--stop-app` 自动停启；`--single-transaction --exit-on-error` 保证失败即回滚）：

```sh
./scripts/restore-postgres.sh backups/ledger-20261221-120000.dump --confirm --stop-app
```

备份文件包含账务数据，必须按敏感凭据保存（建议配合 `LEDGER_ENCRYPTION_KEY` 与异地同步）。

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

### 升级步骤

1. 在「设置 → 数据备份」点击导出，或调用 `GET /api/v1/backup/export` 保存全量 JSON（包含账务表、库存图片与脱敏后的通知通道结构）。
2. 拉取新版本后重新构建并替换容器：
   ```sh
   docker compose up -d --build
   curl --noproxy "*" -fsS http://127.0.0.1:8088/api/v1/health
   ```
3. **禁止**在保留数据时执行 `docker compose down -v`（会删除 `sky-ledger-data` 卷）。

### 恢复与迁移说明

- `POST /api/v1/backup/restore` 在**单个数据库事务内**原子替换业务账务数据，兼容旧版不含 `images` / `notification_channels` 的备份文件，并保留当前登录密码。
- 同机恢复会按 `(id, type)` 自动回填本机原有通知密钥；**跨新机器恢复**后，请在设置页重新填写 AI 服务商 API Key 与各通知通道密钥。
- 「填充演示数据」（`POST /api/v1/backup/seed-demo`）会重置业务账务表并生成 12 个月平账数据，保留 `users`、`preferences` 与 `providers`；「清空数据」（`POST /api/v1/backup/clear-data`）同理并保留默认收支分类。
