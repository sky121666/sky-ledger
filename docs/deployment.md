# 部署、TLS 与数据运维指南

## 1. PostgreSQL 默认部署

适合仅在家庭局域网或 VPN 内访问的场景：

```sh
cp .env.example .env
# 填入随机的 LEDGER_POSTGRES_PASSWORD 和 LEDGER_JWT_SECRET
# LEDGER_DB_DSN 留空即可，Compose 会自动使用上面的 PostgreSQL 参数
docker compose up -d --build
```

- **权限模型**：镜像内 `docker-entrypoint.sh` 自动准备 `/data` 权限后，以非 root 用户 `ledger`（UID `10001`）启动 `/app/server`。
- **数据持久化**：PostgreSQL 数据库保存在 `sky-ledger-postgres-data`，附件与备份保存在 `sky-ledger-data`。
- **健康检查**：内置 `HEALTHCHECK` 通过 `wget -Y off` 显式绕过容器代理环境变量探测 `127.0.0.1:${LEDGER_PORT}/api/v1/health`，防止代理配置导致误报不健康。
- **跨设备连接**：Web 直接打开 `http://<服务器内网IP>:8088`；桌面端或手机端填写同一地址即可连接。

首次启动会自动创建 PostgreSQL schema。Compose 使用 PostgreSQL 18 镜像，连接串通过 `LEDGER_DB_DSN` 注入。

## 2. SQLite 单机模式

需要零依赖单文件部署时使用 SQLite：

```sh
cp .env.example .env
sed -i '' 's/^LEDGER_DB_DRIVER=.*/LEDGER_DB_DRIVER=sqlite/' .env  # macOS
docker compose -f docker-compose.sqlite.yml up -d --build
```

SQLite 文件位于 `sky-ledger-data:/data/ledger.db`，适合单用户或低并发场景。

## 3. SQLite 迁移到 PostgreSQL

不要直接复制 SQLite 文件到 PostgreSQL。先备份，再启动一个空 PostgreSQL 数据库，然后执行：

```sh
cd backend
go run ./cmd/migrate-db \
  -source /path/to/ledger.db \
  -dsn 'postgres://ledger:密码@127.0.0.1:5432/ledger?sslmode=disable'
```

迁移命令会拒绝写入已有用户的 PostgreSQL 数据库，并在导入后重置自增序列。迁移完成后，将服务配置为 `LEDGER_DB_DRIVER=postgres` 和同一个 `LEDGER_DB_DSN`，再启动服务。

## 4. 公网或内网 CA 的 HTTPS 方案

若将服务暴露到公网，或需要受信任证书，二选一即可：

| 方案 | 配置方式 | Cookie `Secure` 行为 |
| :--- | :--- | :--- |
| **原生 TLS** | 将证书与私钥挂载进容器，并设置 `LEDGER_TLS_CERT_FILE`、`LEDGER_TLS_KEY_FILE` | 检测到 `r.TLS != nil` 自动启用 `Secure`；容器健康检查自动切换 `https://` |
| **反向代理终止 TLS** | 在 Nginx / Caddy / Traefik 配置 HTTPS 并反代到 `http://127.0.0.1:8088`，透传 `X-Forwarded-Proto: https` | 检测到 `X-Forwarded-Proto: https` 自动启用 `Secure` |

> HTTP 仅适用于可信内网；公网部署请务必通过受信任证书启用 HTTPS，并固定 `LEDGER_JWT_SECRET`。

## 5. 安全基线

- **会话密钥**：务必在 `.env` 配置随机 `LEDGER_JWT_SECRET`（`openssl rand -hex 32`）。若留空，每次容器重启会重新生成随机密钥，导致已有登录态全部失效。
- **认证双模**：同源 Web 使用 `HttpOnly; SameSite=Lax` Cookie `ledger_session`；Tauri/Capacitor/API 客户端使用 `Authorization: Bearer <token>`。修改密码后 `epoch` 递增，旧令牌立即失效。
- **失败限流**：`POST /api/v1/auth/login` 与 `POST /api/v1/webhooks/quick-record` 对同一 IP 在 5 分钟内连续失败 5 次返回 `429 Too Many Requests`（带 `Retry-After` 秒数），成功即重置计数。
- **密钥隔离**：`GET /api/v1/ai/providers`、`GET /api/v1/notifications/channels`、`GET /api/v1/webhooks/tokens` 与 `GET /api/v1/backup/export` 均脱敏密钥，不回传明文。
- **代理环境整洁**：重复使用旧容器环境变量重建时，请仅保留 `LEDGER_*` 与 `TZ`，避免累积重复的 `HTTP_PROXY` / `NO_PROXY`。

## 6. 备份、恢复与升级

### PostgreSQL 备份与恢复

Compose 部署不要只依赖 Docker 数据卷。使用仓库脚本生成可移出的 custom-format 备份：

```sh
./scripts/backup-postgres.sh backups/ledger-$(date +%Y%m%d-%H%M%S).dump
```

恢复会清理目标库中的同名对象，必须显式确认：

```sh
./scripts/restore-postgres.sh backups/ledger-20261221-120000.dump --confirm
```

恢复前先停止应用容器，恢复后再启动并检查健康接口。备份文件包含账务数据，必须按敏感凭据保存。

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
