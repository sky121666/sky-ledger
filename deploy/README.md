# sky账本 部署模板索引

本目录提供常见生产环境的开箱即用模板，完整说明、TLS 要求与数据运维请见 [部署与运维指南](../docs/deployment.md)。

| 文件 | 适用场景 | 核心要点 |
| :--- | :--- | :--- |
| [docker-compose.1panel.yml](docker-compose.1panel.yml) | 1Panel / 群晖 / 绿联 / 飞牛 NAS 一键编排 | 直接拉取 `ghcr.io/sky121666/sky-ledger:latest` + PostgreSQL 18，无需在低配设备上现场编译 |
| [nginx.conf](nginx.conf) | Nginx / OpenResty HTTPS 反向代理 | 透传 `X-Forwarded-Proto/For/Host`、`client_max_body_size 128m`、禁止 `/api/v1/attachments` 与库存图片缓存 |
| [Caddyfile](Caddyfile) | Caddy 自动申请 TLS 证书反向代理 | 自动 HTTPS、128 MiB 请求体上限、附件禁用缓存 |
| [skyledger.service](skyledger.service) | Linux 无 Docker 单二进制 + SQLite 常驻 | 独立非 root 用户 `ledger`、`EnvironmentFile` 隔离密钥、最小权限加固 |

## 部署方式速查

1. **Docker Compose（PostgreSQL 18 默认，含定时备份）**
   ```sh
   ./scripts/setup.sh
   docker compose up -d --build
   ```
   如需跳过源码编译，可在根目录 [docker-compose.yml](../docker-compose.yml) 中取消 `image: ghcr.io/sky121666/sky-ledger:latest` 注释并注释 `build: .`。
2. **Docker Compose（SQLite 轻量单机）**
   ```sh
   ./scripts/setup.sh --driver sqlite
   docker compose -f docker-compose.sqlite.yml up -d --build
   ```
3. **1Panel / NAS**
   直接使用 [docker-compose.1panel.yml](docker-compose.1panel.yml)，填入三个由 `openssl rand -hex 32` 生成的强密钥后启动。
4. **单二进制 + systemd**
   编译或下载 `server` 二进制与 `web/` 前端静态资源至 `/srv/sky-ledger/`，配合 [skyledger.service](skyledger.service) 启动。

## 升级命令

升级前请先在各端完成同步并备份完整数据库，**切勿执行 `docker compose down -v`**。

- **GHCR 预构建镜像升级**：
  ```sh
  docker compose pull && docker compose up -d
  curl --noproxy "*" -fsS http://127.0.0.1:8088/api/v1/health
  ```
- **源码构建升级**：
  ```sh
  git pull && docker compose up -d --build
  curl --noproxy "*" -fsS http://127.0.0.1:8088/api/v1/health
  ```
- **升级核验**：确认 `/api/v1/health` 返回 `"status":"ok"`、期望版本号及 `"schema_version":11`。
