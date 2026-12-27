# sky账本 V2 API Contract (`/api/v1`)

> 唯一事实源：Backend (Go)、Client (React 5 端) 与 Native Widgets (iOS SwiftUI / Android Kotlin) 必须严格对齐以下字段与类型。

## 通用约定
- **金额**：一律使用整数分 `int64`（字段名以 `_cents` 结尾），严禁浮点存储或运算。例如 `¥12.34` = `1234`。
- **日期/时间**：业务日期 `YYYY-MM-DD`，月份 `YYYY-MM`，年份 `YYYY`，创建/更新时间戳 RFC3339 (`2026-12-19T06:00:00Z`)。
- **错误响应**：HTTP 4xx/5xx，JSON `{ "error": { "code": string, "message": string } }`。
- **认证**　同源 Web 使用 `HttpOnly; SameSite=Lax` Cookie `ledger_session`，MyGo 桌面端、Capacitor 和 API 客户端使用 `Authorization: Bearer <token>`。显式提供 Authorization 时优先校验该凭据，失败不会回退到 Cookie。`POST /api/v1/auth/init` 与 `POST /api/v1/auth/login` 同时写入 Cookie 并在 JSON 返回 `{ token: string, user: UserProfile }`。
- **请求体**　除另有说明外，JSON 请求上限为 1 MiB，超限返回 `413`。字段标注 `?` 表示可省略，`null` 表示可显式传空值。客户端应原样保留版本、令牌、外部单号及整数精度。
- **幂等**：`POST /api/v1/transactions` 支持可选请求头 `Idempotency-Key` 或字段 `client_key` / `external_source` + `external_ref`（任一命中已存在交易即返回原记录且不重复扣款）。同步操作会持久化 `op_id`、请求摘要及结果，重复提交相同操作返回首次结果。
- **乐观并发控制**：`PUT /api/v1/transactions/:id` 与 `DELETE /api/v1/transactions/:id` 支持查询参数 `base_updated_at` 或请求头 `If-Unmodified-Since`，PUT 也支持请求体中的 `base_updated_at`。版本与服务端 `updated_at` 不一致时返回 `409 Conflict`。批量操作与关联退款删除的必填版本见第 5 节。

导入预检、批次撤销和周期补记的确认值绑定操作类型和当前账本。即使两本账的数据完全相同，也不能互换确认值。提交时作用域或预览状态不符返回 `409`，须重新预检。

## 1. Health & Auth
### `GET /api/v1/health` (public)
```json
{ "status": "ok", "version": "2.2.0", "schema_version": 11, "initialized": false, "db_driver": "postgres", "encryption_enabled": true }
```
`health.schema_version` 表示主数据库结构版本。V7 新增导入批次表 `import_batches`，V8 新增登录会话、账本元数据及业务扩展表，V9 为每本账初始化独立的导入预检标识，V10/V11 为同步实体补充 `sync_uid`。JSON 备份的 `schema_version` 仍为 `1`，兼容规则见第 11 节。

### `GET /api/v1/auth/status` (public)
```json
{ "initialized": true, "authenticated": false, "user": null, "db_driver": "postgres", "encryption_enabled": true }
```
`AuthStatus` 为 `{ initialized: bool, authenticated: bool, user: UserProfile|null, db_driver: "sqlite"|"postgres", encryption_enabled: bool, book?: Book, version?: string, schema_version?: int, jwt_secret_persistent?: bool, secure_transport?: bool }`。仅已登录的家庭成员返回 `book`，见下文「账本选择与家庭成员」。仅已认证所有者返回部署诊断字段：`version`（服务端版本号）、`schema_version`（当前主库结构版本）、`jwt_secret_persistent`（是否配置了持久化 `LEDGER_JWT_SECRET` 而非进程临时密钥）与 `secure_transport`（当前请求是否经直接 TLS 或受信任反代 `X-Forwarded-Proto: https` 到达）。已登录时 `authenticated=true`，`user` 为 `UserProfile = { id: int64, username: string, display_name: string, created_at: string }`。所有者每次登录建立独立的 30 天会话。V8 升级前签发的无会话令牌不能继续使用。令牌过期或撤销后，受保护接口返回 `401`。

### `GET /api/v1/system/update` (owner auth)
查询参数：
- `?channel=stable|beta`（默认 `stable`）。`stable` 拉取 `/releases/latest`；`beta` 将 `LEDGER_RELEASE_API_URL` 中的 `/releases/latest` 替换为 `/releases?per_page=10`，跳过 `draft` 后按 SemVer（含预发布版本）选取最高版本。`stable` 与 `beta` 分别独立维护 6 小时内存缓存。
- `?force=1`（或 `force=true`）可跳过当前通道的 6 小时内存缓存立即重新检查。

受环境变量 `LEDGER_UPDATE_CHECK_ENABLED`（默认 `true`）、`LEDGER_RELEASE_API_URL`（默认 `https://api.github.com/repos/sky121666/sky-ledger/releases/latest`）与可选 `LEDGER_UPDATE_MIRROR_URL`（配置后自动为 GitHub 下载链接添加加速镜像前缀）控制。
```json
{
  "current_version": "2.2.0",
  "latest_version": "2.3.0",
  "has_update": true,
  "channel": "stable",
  "release_url": "https://github.com/sky121666/sky-ledger/releases/tag/v2.3.0",
  "release_notes": "...",
  "published_at": "2026-12-27T01:30:00Z",
  "assets": {
    "android_apk": {
      "name": "sky-ledger-2.3.0-arm64.apk",
      "url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0-arm64.apk",
      "size": 18432000,
      "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    },
    "ios_ipa": {
      "name": "sky-ledger-2.3.0.ipa",
      "url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0.ipa",
      "size": 21504000
    },
    "macos_dmg": {
      "name": "sky-ledger-2.3.0-arm64.dmg",
      "url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0-arm64.dmg",
      "size": 31457280
    },
    "windows_exe": {
      "name": "sky-ledger-2.3.0-setup.exe",
      "url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0-setup.exe",
      "size": 27262976
    }
  },
  "checked_at": "2026-12-27T02:00:00Z",
  "enabled": true
}
```
`assets` 为可选对象，按文件名后缀匹配并省略未命中的平台项：`android_apk` 优先匹配 `-arm64.apk` 否则首个 `.apk`；`ios_ipa` 匹配首个 `.ipa`；`macos_dmg` 匹配首个 `.dmg`；`windows_exe` 优先匹配 `setup.exe` 否则首个 `.exe`。每项包含 `{ name: string, url: string, size: int64, sha256?: string }`，其中 `sha256` 从 GitHub Release 资产 `digest`（`sha256:...` 前缀）提取。关闭更新检查时返回 `200` 且 `enabled: false, has_update: false`。上游网络或接口异常时降级返回 `200`，包含 `has_update: false` 与可选 `error: string`（不返回 `500`，且不缓存失败结果）。

### `POST /api/v1/auth/init` (public, only when `!initialized`)
Request: `{ username: string, password: string, brand_title?: string, device_name?: string, platform?: string }`。密码至少 6 个字符且不超过 72 字节。品牌名称最多 24 个字符。
Response `201`: `{ "token": "...", "user": { "id": 1, "username": "Sky", "display_name": "Sky", "created_at": "..." } }`
初始化时事务内预置纯 Lucide 图标名的常用收支分类（如 `utensils`、`car`、`shopping-bag`、`home`、`stethoscope`、`gamepad-2`、`graduation-cap`、`coffee`、`briefcase`、`gift`、`trending-up`）与默认偏好。

### `POST /api/v1/auth/login` (public)
Request: `{ username: string, password: string, device_name?: string, platform?: string }`。初始化和登录时，设备名和平台去除首尾空白后分别最多 64、32 个字符，含控制字符或双向文本控制符返回 `400`，缺省或留空时按 User-Agent 识别。
Response `200`: `{ "token": "...", "user": UserProfile }`
限流：同一 IP 在 5 分钟内连续失败 5 次返回 `429 Too Many Requests`（带 `Retry-After` 秒数），登录成功重置计数。

### `POST /api/v1/auth/logout` (public/auth)
Response `200`: `{ "ok": true }`。撤销当前会话并清除 Cookie。无有效登录时也可退出。

### 一次性二维码配对登录
- `POST /api/v1/auth/pairing-codes`（需所有者鉴权）-> `200 { "code": string, "expires_at": string }`。生成 3 分钟有效的一次性配对码（`expires_at` 为 UTC RFC3339），服务端仅在内存保存 SHA-256 哈希，最多同时保留 16 个活跃配对码；响应带 `Cache-Control: no-store`。
- `POST /api/v1/auth/pair`（公开接口）-> Request: `{ "code": string, "device_name"?: string, "platform"?: string }` -> `200 { "token": string, "user": UserProfile }`。`device_name` 与 `platform` 校验及 User-Agent 识别规则与登录一致。原子消费 `{ code }`（单次有效，无效、已用或过期返回 `401`），创建独立 30 天 `auth_sessions` 登录设备记录（出现在 `GET /api/v1/auth/devices` 中），写入 `ledger_session` HttpOnly Cookie 并返回 `{ token, user }`。限流：复用登录按 IP 限流（5 分钟内连续失败 5 次返回 `429 Too Many Requests` 并带 `Retry-After` 秒数），配对成功重置计数。

### 登录设备
- `GET /api/v1/auth/devices` -> `200 { items: Device[] }`，仅所有者的有效会话，当前会话排首位，其余按最近活动时间和 ID 降序。响应带 `Cache-Control: no-store`。
- `Device` 为 `{ id: int64, device_name: string, platform: string, is_current: bool, created_at: string, last_active_at: string, last_sync_at: string|null, expires_at: string }`。ID 标识一次登录。时间为 UTC RFC3339，未同步时 `last_sync_at=null`。成功请求后记录活动时间，只有 `POST /api/v1/transactions/sync` 成功且至少一项为 `applied` 或 `duplicate_ignored` 才记录同步时间。
- `DELETE /api/v1/auth/devices/:id` -> `200 { ok: true }`。撤销指定会话，其 Cookie 与 Bearer 令牌同时失效。指定当前会话返回 `400`，不存在或已失效返回 `404`。
- `POST /api/v1/auth/devices/logout-others` -> `200 { ok: true, revoked: int64 }`。保留当前会话，返回撤销的其他有效会话数。远程退出不会删除目标设备的本地数据。

### `GET /api/v1/auth/profile` / `PUT /api/v1/auth/profile`
PUT Request: `{ "display_name": "Sky" }`
Response `200`: `UserProfile`

### `POST /api/v1/auth/password`
Request: `{ "current_password": "...", "new_password": "..." }`
Response `200`: `{ "ok": true, "token": "..." }`。递增 `epoch`，所有者原有会话全部失效。仅为当前设备设置新 Cookie 并返回新令牌。

### `GET /api/v1/auth/preferences` / `PUT /api/v1/auth/preferences`
```json
{
  "theme": "stone",
  "color_mode": "system",
  "accent": "emerald",
  "brand_mode": "both",
  "brand_title": "sky账本",
  "brand_icon": "bento",
  "nav_mode": "top",
  "rail_collapsed": false,
  "hide_amounts": false,
  "bento_widgets": ["budget", "recent", "spending", "monthly_flow", "net_worth", "accounts"],
  "inventory_card_style": "ambient",
  "inventory_bg_opacity": 20,
  "pinned_tools": ["ask", "cards", "bank", "report"],
  "ai_enabled": true,
  "ai_auto_classify": false,
  "ai_auto_create_category": false,
  "ai_auto_create_rules": false
}
```
默认 `color_mode` 为 `system`。原生外观同步时，`mode` 为用户选择的模式，`dark` 为当前实际明暗（布尔值），`theme` 为 `stone` 或 `zinc`。跟随系统时，系统明暗变化也会触发同步。

- 桌面 MyGo 使用 `Desktop.SetAppearance(mode: "system" | "light" | "dark", dark: boolean, theme: "stone" | "zinc")`。
- iOS 使用 `LedgerWidget.setAppearance({ mode, dark, theme })`。
- Android 使用 `LedgerAndroid.setAppearance({ mode?, dark, theme })`，兼容未传 `mode` 的旧调用。

枚举校验：`theme` ∈ `zinc|stone`；`color_mode` ∈ `dark|light|system`；`accent` ∈ `emerald|indigo|mono` 或 6 位小写十六进制色值 `#rrggbb`（`^#[0-9a-f]{6}$`）；`color_theme` 为可选颜色主题对象（缺省/null 表示使用默认语义色板）：`{ id: string(1..32, [a-z0-9-]), name: string(1..24), surface_tint: #rrggbb, accent: #rrggbb, income: #rrggbb, expense: #rrggbb, warn: #rrggbb, chart: #rrggbb }`；`brand_mode` ∈ `both|icon|text`；`brand_icon` 为预设图标 slug（默认 `bento`，小写字母/数字/`-`，最长 32）或安全位图 Data URL（`image/png`、`image/webp`、`image/jpeg`，解码后 `<= 24 KB`，拒绝 SVG）；`nav_mode` ∈ `top|rail`；`rail_collapsed` 为布尔值（默认 `false`）；`brand_title` 长度 1..24 字符；`inventory_card_style` ∈ `ambient|thumb|cover`（缺省回退 `ambient`）；`inventory_bg_opacity` 为整数 `8..34`（缺省回退 `20`）；`pinned_tools` 为功能中心钉选工具键数组（默认 `["ask", "cards", "bank", "report"]`，最多 8 项，允许空数组 `[]`，不可重复，元素须为当前 21 个有效工具键之一：`ask bank report templates recurring shopping cards liabilities sharing goals portfolio fx rules splits history books devices remote catalog webhooks notifications`；旧数据缺省回退默认值）；`ai_enabled` 为全局 AI 功能总开关布尔值（默认 `true`，旧数据缺省回退 `true`；关闭后前端隐藏全站 AI 入口，后端所有 AI 能力停止外发或返回已关闭状态）；`ai_auto_classify`、`ai_auto_create_category`、`ai_auto_create_rules` 为 AI 自动化偏好布尔值（默认均 `false`，旧数据缺省回退 `false`）。可选 widget ID：`monthly_flow`, `budget`, `spending`, `recent`, `net_worth`, `accounts`, `inventory_alerts`, `liabilities_due`, `savings_goals`。

### 账本选择与家庭成员

受保护请求（含同步、退出和账本管理）可传 `X-Book-ID: <Book.id>` 和 `X-Expected-User: <UserProfile.id>`。所有者省略账本头时使用 `main`，家庭成员省略时使用受邀账本。身份头为十进制字符串，所有者为 `1`，成员为成员记录 ID 加一。登录、初始化、加入和首次探测 `auth/status` 时省略这两个头。切换账本只改变后续请求的选择。客户端按服务端地址、身份和账本隔离请求结果、缓存与同步队列。

- `Book` 为 `{ id: string, name: string, kind: "personal"|"family"|"work"|"other", role: "owner"|"viewer"|"editor" }`。主账本固定为 `main`、`主账本`、`personal`。子账本 ID 为 32 位小写十六进制字符串。所有者的资料、密码与登录设备归主身份库，`auth/preferences` 按账本读写。
- `GET /api/v1/books` -> `200 { items: Book[], current_id: string }`。所有者列表首项为主账本，成员只返回其家庭账本。
- `POST /api/v1/books` -> `{ name: string, kind: Book.kind }` -> `201 Book`。仅所有者可创建。新账本含默认偏好和系统分类，需另建账户。创建后不自动切换。账本名、成员名去首尾空白后均限 1–40 个字符，不接受控制字符或双向文本控制符。
- `Member` 为 `{ id: int64, name: string, role: "viewer"|"editor", status: "pending"|"active"|"expired", created_at: string, expires_at: string }`。成员管理限当前家庭账本的所有者。
- `GET /api/v1/books/members` -> `200 { items: Member[] }`。
- `POST /api/v1/books/invites` -> `{ name: string, role: Member.role }` -> `201 { member: Member, code: string }`。邀请码只在创建时返回，24 小时内有效。
- `POST /api/v1/books/join`（公开，最多 4096 字节）-> `{ code: string }` -> `200 { user: UserProfile, token: string, book: Book }`。一次性兑换为 30 天成员会话，设置同名 Cookie。无效、已用或过期邀请码返回 `400`，同 IP 在 5 分钟内累计 5 次兑换失败后限流，返回 `429` 和 `Retry-After`。成功后重置计数。成员登录期间 `GET /api/v1/auth/status` 额外返回 `book: Book`，资料为成员本人，偏好为默认值。退出会删除成员授权，再加入需新邀请。
- `PUT /api/v1/books/members/:id` -> `{ role: Member.role }` -> `200 Member`。`DELETE /api/v1/books/members/:id` -> `200 { ok: true }`，同时撤销未用邀请或有效会话。路径 ID 使用 `Member.id`。
- `viewer` 可退出，受保护资源只允许读取以下路径（均相对 `GET /api/v1/`）　`auth/status`、`auth/profile`、`auth/preferences`、`books`、`accounts`、`categories`、`tags`、`transactions`、`templates`、`recurring`、`widgets/bundle`、`net-worth`、`budgets`、`analytics/overview`、`analytics/trend`、`analytics/categories`、`analytics/category-trend`、`analytics/tags`、`analytics/net-worth-history`、`sync/status`、`sync/pull`。
- `editor` 另可 `POST /api/v1/transactions`、`POST /api/v1/transactions/sync` 和 `POST /api/v1/sync/push`。同步数组不能为空（`400`），只允许新增交易（`/transactions/sync` 仅 `action: "create"`；`/sync/push` 仅 `entity_type: "transactions", op: "upsert", entity_id: 0`），混入其他动作或实体整批返回 `403`。成员无权读取账户流水、标签统计，不能修改或删除已有交易、改偏好、管理成员、设备、凭据或备份。越权或指定其他账本返回 `403`，受保护请求会话失效或与身份头不符返回 `401`。所有者指定不存在的业务账本返回 `404`。
- `editor` 新增普通收支或转账时，服务端在幂等查重后、写入前核对当前家庭账本的账户状态。收支账户或转账任一端已归档时，普通请求返回 `409`，`error.message` 说明账户已归档。同步请求返回 `200`，对应操作为 `status: "conflict"`，`message` 提供相同提示，其他操作独立处理。已成功的交易仍可按原幂等键或同步操作 ID 重放，关联退款及报销沿用原规则。

## 2. Widgets Bundle (5 端首页 + 双端桌面小组件唯一快照)
### `GET /api/v1/widgets/bundle?month=YYYY-MM`
```json
{
  "month": "2026-12",
  "updated_at": "2026-12-19T07:00:00Z",
  "today_expense_cents": 3600,
  "month_income_cents": 2052850,
  "month_expense_cents": 703200,
  "month_balance_cents": 1349650,
  "prev_month_income_cents": 1800000,
  "prev_month_expense_cents": 650000,
  "active_days": 15,
  "streak_days": 4,
  "goals_preview": [
    { "id": 1, "name": "旅行", "target_cents": 500000, "saved_cents": 120000, "due_on": "", "completed": false }
  ],
  "tx_count": 30,
  "savings_rate_bps": 6575,
  "budget": {
    "monthly_limit_cents": 1000000,
    "spent_cents": 703200,
    "remaining_cents": 296800,
    "usage_percent": 70,
    "month_progress_percent": 61,
    "days_remaining": 13,
    "daily_available_cents": 22831,
    "status": "normal"
  },
  "sparkline_7d": [
    { "date": "2026-12-13", "expense_cents": 12000, "income_cents": 0 }
  ],
  "month_trend": [
    { "date": "2026-12-01", "expense_cents": 12000, "income_cents": 0 }
  ],
  "top_categories": [
    { "category_id": 1, "name": "居住", "icon": "home", "category_color": "indigo", "amount_cents": 408640, "percent": 58.1 }
  ],
  "recent_transactions": [
    { "id": 1, "type": "expense", "amount_cents": 3600, "occurred_on": "2026-12-19", "remark": "小区停车费", "category_name": "交通", "category_icon": "car", "category_color": "blue", "account_name": "现金", "to_account_name": "" }
  ],
  "net_worth": {
    "total_assets_cents": 6382580,
    "total_liabilities_cents": 40080,
    "net_assets_cents": 6342500
  },
  "accounts_preview": [
    { "id": 1, "name": "现金", "type": "cash", "icon": "banknote", "balance_cents": 41820, "is_liability": false }
  ],
  "alerts": {
    "expiring_soon_count": 2,
    "expired_count": 0,
    "restock_count": 1,
    "upcoming_bills_count": 1,
    "upcoming_bills_cents": 150000
  }
}
```
以下字段为向后兼容的可选扩展，旧版服务端可省略。

- `prev_month_income_cents`、`prev_month_expense_cents` 为所选月份的上一自然月收支，统计口径与当月一致。
- `active_days` 为所选月份有交易的不同日期数。`streak_days` 独立于所选月份，从服务器本地今天向前计连续记账天数，今天无记录时从昨天起算，两天均无记录则为 0。
- `goals_preview` 最多返回 3 个储蓄目标，无目标时返回 `[]`。未完成优先，各组按到期日升序（空字符串排最后）、ID 降序排列。`saved_cents` 仅累计未撤回存入，达到目标时 `completed` 为真。

注：`budget.status` ∈ `unset|normal|near|over`（`>=85%` 为 `near`，`>100%` 为 `over`）；`savings_rate_bps` 为万分比（如 `65.75%` = `6575`）；`monthly_limit_cents == 0` 时 `status: "unset"`。

`recent_transactions[]` 和交易列表中的 `client_key` 为可选字符串。离线叠加时，当前响应已有同一非空键的交易，则不再展示对应的本地负 ID 新增，也不重复累计其金额或笔数。

### Android 外观与局域网

仅 Android 注册 Capacitor 插件 `LedgerAndroid`。方法均返回 Promise。

- `setAppearance({ mode?: "system" | "light" | "dark", dark: boolean, theme: "stone" | "zinc" })` 返回 `void`。按应用实际明暗状态和主题同步系统栏背景与图标，兼容未传 `mode` 的旧调用。
- `requestLocalNetwork()` 返回 `{ granted: boolean }`。仅在用户主动检查局域网服务器连接时调用。系统和目标 SDK 均为 API 37 及以上时按需请求 `ACCESS_LOCAL_NETWORK`，其他版本直接返回 `true`。拒绝或取消连接后不发送健康检查请求，授权等待时间不计入 6 秒连接超时。

### Android 支付提醒桥接
`LedgerWidget` 在主用户解锁主账本后绑定，已绑定的监听可在后台及锁屏期间继续采集。作用域 `scope` 由服务地址和用户 ID 确定。旧版无归属的原生缓存不自动归入当前用户。

- `setPendingNotificationScope({ scope: string })` 绑定采集范围，空串解绑。
- `peekPendingNotifications({ scope: string })` 返回 `{ scope, items: [{ hash, amount_cents, merchant, source, created_at }] }`，读取不清空。
- `ackPendingNotifications({ scope: string, hashes: string[] })` 仅在本地存储写入成功后按作用域和哈希确认。重复确认不影响新到记录。每个作用域的原生队列上限为 100 项，满时保留未确认项，拒收的新项不写入去重表。

### Android 与 iOS 触感反馈、文件导出和打印

Capacitor 插件 `LedgerWidget` 的以下方法均返回 Promise，系统调用失败时拒绝。移动端不将浏览器下载链接的点击视为系统回执。

- `haptic({ style?: "light" | "medium" | "success" })` 触发双端原生触感反馈（默认 `"light"`），返回 `void`。
- `saveFile({ name: string, mimeType: string, base64: string })` 接收无路径的文件名、媒体类型和原始字节的标准 Base64（不含 Data URL 前缀）。单次最多 512 KiB，单文件最多 128 MiB，均按解码后字节数计算。
- 超过 512 KiB 时每片独立编码，追加 `{ id: string, index: number, final: boolean }`。同一文件的 `id` 为 32 位小写十六进制字符串，文件名、媒体类型和 `id` 保持不变。`index` 从 0 递增，非末片须等到 `{ status: "pending" }` 才发下一片。仅末片传 `final: true` 并打开系统保存界面。中断时用同一 `id`、空 `base64` 和 `abort: true` 请求清理临时文件，返回 `{ status: "cancelled" }`。
- 单次或末片返回 `{ status: "saved" | "shared" | "cancelled" }`。仅 `saved` 表示系统确认保存，`shared` 仅表示已分享，`cancelled` 表示取消。缺失或不符合阶段的回执视为错误。
- `printPage({ name: string })` 用指定任务名打印当前 WebView 的年度报告，返回 `{ status: "presented" | "cancelled" }`。回执仅反映系统打印界面已打开或操作已取消，不能据此判断 PDF 是否保存或分享。

## 3. Accounts & Net Worth
- `Account` 类型枚举：`cash | bank | credit | wallet | investment | loan | other`。负债账户：`credit | loan`（余额 `balance_cents >= 0` 表示欠款，净值计算时计入 `total_liabilities_cents` 并相减！）。
- `GET /api/v1/accounts?include_archived=false` -> `{ "items": Account[], "net_worth": NetWorthSummary }`
- `POST /api/v1/accounts` -> `{ "name", "type", "icon", "initial_balance_cents", "credit_limit_cents", "note" }` -> `201 Account`
  - 可传请求头 `Idempotency-Key`，去除首尾空白后最多 128 个字符且不超过 256 字节，超限返回 `400`。初始化时同一账户的重试应复用原键和请求内容，返回 `201` 及原账户当前信息，初始余额只记一次。同键改内容或原账户已删除返回 `409`。空键、未传键或不同键允许创建同名账户。账户与交易的幂等键独立。
- `PUT /api/v1/accounts/:id` -> `{ "name", "type", "icon", "credit_limit_cents", "note", "is_archived", "sort_order" }` -> `200 Account`
- `DELETE /api/v1/accounts/:id` -> 若存在交易记录则返回 `409 Conflict`（引导归档）；否则 `200 { "ok": true }`
- `POST /api/v1/accounts/:id/adjust` -> `{ "target_balance_cents", "occurred_on", "remark" }` -> 事务内写入差额 `adjustment` 流水并返回最新 `Account`
- `GET /api/v1/accounts/logs?account_id=&page=1&page_size=20` -> `{ "items": AccountLog[], "total": int64, "page": int, "page_size": int }`
  - `AccountLog`: `{ "id", "account_id", "account_name", "transaction_id", "type", "delta_cents", "balance_after_cents", "occurred_on", "remark", "category_name", "category_icon", "created_at" }`
  - **关键不变量**：严格按 **`occurred_on DESC, id DESC`** 返回，且 `balance_after_cents` 按业务发生序 **`occurred_on ASC, id ASC`** 实时计算或重算（彻底消除补录旧账导致的物理现金负数假象！）；`delta_cents` 对资产账户为入正出负，对负债账户展示欠款变化（还款为负即欠款减少）。
- `GET /api/v1/net-worth` -> `{ "total_assets_cents", "total_liabilities_cents", "net_assets_cents", "lending_receivable_cents", "lending_payable_cents", "by_type": [{ "type", "balance_cents", "is_liability" }] }`

### 多币种与持仓

基币为人民币 `CNY`。`original_cents` 以原币的百分之一为单位。`rate_e8` 为每单位原币对应的人民币汇率乘 10⁸，`quantity_micros` 为份额乘 10⁶。金额、汇率、数量均为整数，绝对值不超过 9007199254740991。换算和成本分摊恰好半分时向上取整。仅记录手动输入的汇率、成交和价格。

- `Quote` 为 `{ currency: string, rate_e8: int64, rate_on: string, source: string }`。币种规范为 3 个大写英文字母且不能是 CNY，汇率为正，来源 1–80 字。同币种、日期和来源的组合唯一。`Rate` 在 `Quote` 上增加 `{ id, version }`。
- `GET /api/v1/assets/rates` -> `200 { base_currency: "CNY", items: Rate[] }`，按日期、ID 降序。`POST /api/v1/assets/rates` 提交 `Quote` 和 `version: 0` -> `201 Rate`。`PUT /api/v1/assets/rates/:id` 提交 `Quote` 和原 `version` -> `200 Rate`。`DELETE /api/v1/assets/rates/:id?version=` -> `200 { ok: true }`。修改、删除汇率不改历史折合金额。
- `GET /api/v1/rates/live?base=CNY` -> `200 { base_currency: string, updated_at: string, rates: Record<string, int64> }`（鉴权接口，拉取公开参考汇率 `open.er-api.com` 或 `LEDGER_FX_API_URL` 覆盖地址，6 小时内存缓存，5 秒超时）。`rates` 中各外币值均为 `1 外币 = X 基准币` 的 `rate_e8` 整数（含 `USD`/`HKD`/`JPY`/`EUR`/`GBP` 等）。离线或上游异常返回 `502`，前端保持手动录入可用。
- `GET /api/v1/assets?account_id=` -> `200 { account_id, fx_version, trade_version, totals: AssetTotals, positions: Record<string, Position>, balances: Record<string, CurrencyBalance>, entries: FX[], events: AssetEvent[] }`。账户 ID 必填。`AssetTotals` 为 `{ cost_cents, market_cents, realized_cents, unrealized_cents, fees_cents }`。`Position` 另含 `{ symbol, quantity_micros, price_cents, valued_on }`，按标的索引。`CurrencyBalance` 为 `{ currency, original_cents, cost_cents, realized_cents, updated_on }`，按币种索引。
- `Order` 为 `{ account_id, cash_account_id: int64|null, kind, occurred_on }`。日期不得晚于今天。购汇、兑回和买卖须指定另一个未归档的非负债结算账户，其他情况传 `null`。以下两个 POST 必传相应账户版本，初始为 0，版本冲突返回 `409`。响应均包含 `Order` 和 `{ id, created_at, transaction_id: int64|null, adjustment_id: int64|null, amount_cents, adjustment_cents }`。
- `POST /api/v1/assets/fx` 提交 `Order` 及 `{ version: fx_version, rate_id, rate_version, original_cents, remark?, category_id?: int64|null }` -> `201 FX`，响应另含 `Quote`、`original_cents` 和 `remark`。`kind` 取 `expense|income|exchange|redeem`。原币金额为正，折合至少一分，汇率日期不得晚于交易日。普通收支可指定对应分类，不影响购汇余额。购汇和兑回仅限资产账户，不传分类，同币种按日期非递减记录。兑回按加权平均成本结转，汇差走余额调整。
- `POST /api/v1/assets/trades` 提交 `Order` 及 `{ version: trade_version, symbol, quantity_micros, price_cents, fee_cents }` -> `201 AssetEvent`，响应另含标的、数量、单价和手续费。`kind` 取 `buy|sell|price`。按资产账户和标的顺序记账，日期不得倒退。买入含费计成本，卖出扣费后须为正，按移动加权平均成本分摊，清仓结清尾差。单价为正，交易数量为正，手续费非负。更新持仓价格时数量、费用均为 0，无结算交易。超卖或结算资金不足返回 `400`。
- 兑换和买卖用转账记录结算净额，再用 `adjustment_cents` 调整估值差额。账户余额已含估值，净值不再叠加持仓市值。关联交易禁止删除、变更金额、类型、账户、日期或改为退款。

## 4. Catalog (Categories & Tags)
- `GET /api/v1/categories?type=expense|income` -> `{ "items": Category[] }` (`{ id, name, type, icon, color, sort_order, is_default }`)
- `POST /api/v1/categories` -> `{ name, type, icon, color?, sort_order? }` -> `201 Category`（`color` 允许空串、10 种语义色板名 `rose|amber|orange|emerald|teal|cyan|blue|indigo|purple|stone` 或 `#rrggbb`）
- `PUT /api/v1/categories/:id` -> `{ name, icon, color?, sort_order }` -> `200 Category`
- `DELETE /api/v1/categories/:id` -> `200 { "ok": true }`（有关联交易时返回 `409`）
- `POST /api/v1/categories/seed-defaults` -> `200 { added_categories: int, added_tags: int }`（按名称增量补全缺失的常用默认分类与场景标签，不覆盖已有条目）
- `GET /api/v1/tags` -> `{ "items": Tag[] }` (`{ id, name, color }`)
- `POST /api/v1/tags`（`{ name, color? }`）/ `PUT /api/v1/tags/:id` / `DELETE /api/v1/tags/:id`

## 5. Ledger (Transactions, Templates, Recurring, CSV)
- `Transaction.type` ∈ `expense | income | transfer`
- `GET /api/v1/transactions?month=&start=&end=&type=&account_id=&category_id=&tag=&q=&min_amount_cents=&max_amount_cents=&page=1&page_size=30` -> `{ "items": Transaction[], "total": int64, "income_cents": int64, "expense_cents": int64, "page": int, "page_size": int }`（不传 `month`/`start`/`end` 即跨全历史检索；`category_id=0` 表示未分类，排除转账，普通交易匹配 `t.category_id IS NULL`，退款按原交易分类为空判断，与 `type=expense` 组合时包含这些退款并排除普通收入；`min_amount_cents`/`max_amount_cents` 为非负整数分且 `min <= max`）
- `Transaction`: `{ id, type, amount_cents, account_id, account_name, to_account_id, to_account_name, category_id, category_name, category_icon, category_color?, tags: string[], occurred_on, remark, client_key, external_source, external_ref, exclude_from_stats: bool, refund_of_id: int64|null, refunded_cents: int64, file_count: int, suspect_of_id: int64|null, created_at, updated_at }`
- **统计与冲减不变量**：`exclude_from_stats: true` 仍真实变动账户余额，但不计入收支汇总、趋势、分类统计、预算与预算预警；`refund_of_id != null` 的交易必须为 `type: "income"` 且 `category_id: null`（保证 `t.type = k.type` 全局不变量），账户余额按入账增加（负债账户减欠款），不计入 `income_cents`，而是等额冲减净 `expense_cents` 与原支出分类统计/预算，查询自动继承原支出的 `category_name` / `category_icon` / `category_color`。
- `POST /api/v1/transactions` -> `{ type, amount_cents, account_id, to_account_id?, category_id?, tags?, occurred_on, remark?, client_key?, external_source?, external_ref?, exclude_from_stats?, refund_of_id?, force_duplicate?, use_category_rules?: bool }`（支持 `Idempotency-Key`、`client_key`、`external_source` + `external_ref` 硬去重，以及 ±1 天同额/同账户/备注相似软查重标记 `suspect_of_id`；关联退款跳过软查重并校验剩余可退额）-> `201 Transaction`
- `PUT /api/v1/transactions/:id` -> 支持 `base_updated_at`（请求体或查询参数）/ `If-Unmodified-Since` 乐观锁（过期返回 `409 Conflict`；同秒连续修改自动递增 `updated_at` 1 秒以保证 RFC3339 兼容且不丢冲突检测）；事务内回滚原账目影响并重算新账目影响，保留原有 `client_key` / `suspect_of_id`，`external_source` / `external_ref` 为空时保留原值、非空时更新 -> `200 Transaction`
- `DELETE /api/v1/transactions/:id` -> 支持 `If-Unmodified-Since` / `?base_updated_at=` 乐观锁（过期返回 `409 Conflict`）；事务内回滚账户余额、写 `account_logs` 并清理关联 `requests` 幂等记录 -> `200 { "ok": true }`
- `GET /api/v1/transactions/duplicates` -> `{ "items": [{ "transaction": Transaction, "original": Transaction, "reason": string }] }`
- `POST /api/v1/transactions/:id/resolve-duplicate` -> `200 { "ok": true, "transaction": Transaction, "rule"?: DuplicateIgnoreRule }`。路径中的 `id` 为疑似重复交易 ID。
  - 合并提交 `{ action: "merge", base_updated_at: string, original_updated_at: string }`。两项版本必填，分别取用户核对时的 `transaction.updated_at` 和 `original.updated_at`。任一版本缺失、空白或不匹配，交易已删除或重复关系已变化，均返回 `409`，须刷新后重新确认。
  - 合并按 ID 升序锁定两笔交易，拼接不同的非空备注（`原 / 新`，最多 200 字符）、合并标签并在原记录为空时回填 `external_ref`，再删除重复记录并回滚余额。原有外部订单号作为别名指向保留的交易。按来源和单号重放时优先使用现存同单流水，其次解析有效别名。手动新增、同步、Webhook 及 CSV 对同一有效目标不重复过账。
  - `{ action: "keep"|"ignore_rule" }` 无需版本。`keep` 仅清除 `suspect_of_id`。`ignore_rule` 清除当前及同类待确认项的 `suspect_of_id` 并写入 `duplicate_ignore_rules`，非空备注按 `type + amount_cents + 小写去空白 remark` 匹配，空备注按 `type + account_id + amount_cents` 匹配。
- `GET /api/v1/transactions/duplicate-ignore-rules` -> `{ "items": [{ "id": int64, "type": "expense"|"income"|"transfer", "account_id": int64, "account_name": string, "amount_cents": int64, "remark": string, "created_at": string }] }`
- `DELETE /api/v1/transactions/duplicate-ignore-rules/:id` -> `200 { "ok": true }`

### 离线同步与冲突确认
- `POST /api/v1/transactions/sync` -> `{ operations: [{ op_id: string, action: "create"|"update"|"delete", transaction_id?: int64, client_key?: string, base_updated_at?: string, force?: bool, payload?: Input }] }` -> `200 { results: [{ op_id: string, status: "applied"|"duplicate_ignored"|"conflict"|"error", message?: string, transaction?: Transaction, server_transaction?: Transaction }] }`。
- 单次最多 100 条，批内重复 `op_id` 返回 `400`，逐条用 `SAVEPOINT` 隔离。响应丢失时以相同 `op_id` 和相同内容重试，服务端重放首次结果（包括冲突和错误）。跨请求复用同一 ID 提交不同内容返回单项 `conflict`。
- 修改或删除发生版本冲突时，若目标仍在，返回 `server_transaction`。用户确认覆盖或继续删除后，客户端生成**新的 `op_id`**，以用户核对过的 `server_transaction.updated_at` 作为 `base_updated_at`，不传 `force`。若期间又有修改，再次返回 `conflict`，须重新核对。目标已删除时，`update` 返回 `conflict` 且不含 `server_transaction`，`delete` 幂等返回 `applied`。
- 服务端兼容旧调用的 `force: true`，仅跳过 `update` 或 `delete` 的版本检查，关联退款保护仍生效。创建时允许疑似重复使用 `payload.force_duplicate`，仍执行幂等去重。
- 新增丢失回执后仍有本机修改时，若重放返回 `duplicate_ignored` 且服务端交易与首次提交时的业务字段不一致，客户端保留两份数据进入 `conflict`，不得自动使用回执中的新版本提交后续修改。

### 增量同步协议（Schema V11，覆盖 14 类业务实体）
- 覆盖 5 大核心实体（`accounts`、`categories`、`tags`、`budgets`、`transactions`）与 9 类扩展业务域（`recurring_rules`、`templates`、`category_rules`、`savings_goals`、`liabilities`、`lendings`、`card_settings`、`inventory_items`、`share_plans`）的事实变更（`accounts` 仅同步元信息，不同步派生 `balance_cents`；`card_settings` 对应信用卡账单周期设置表）；各表均具备跨端唯一键（`transactions.client_key` 与其余 13 表 `sync_uid`）。
- `GET /api/v1/sync/status` -> `200 { book_epoch: string, latest_seq: int64, server_time: string }`。
- `GET /api/v1/sync/pull?since_seq=N&limit=200&book_epoch=...` -> `200 { book_epoch: string, changes: SyncChange[], next_seq: int64, has_more: bool }`。
  - `since_seq` 默认 `0`（须 `>= 0`）；`limit` 默认 `200`，上限 `500`。按 `seq > since_seq` 升序分页。
  - 若传入非空 `book_epoch` 与当前账本不一致，返回 `409` 且 `error.code = "reset_required"`（备份恢复、数据重置或迁库会轮换 `book_epoch` 并清空旧 `sync_changes`）。
  - `SyncChange` 为 `{ seq: int64, entity_type: "accounts"|"categories"|"tags"|"budgets"|"transactions"|"recurring_rules"|"templates"|"category_rules"|"savings_goals"|"liabilities"|"lendings"|"card_settings"|"inventory_items"|"share_plans", entity_id: int64, client_key: string, op: "upsert"|"delete", payload: object, updated_at: string, actor_device_id: string }`。
- `POST /api/v1/sync/push` -> `{ book_epoch: string, device_id?: string, operations: [{ op_id: string, entity_type: string, op: "upsert"|"delete", entity_id?: int64, client_key?: string, base_updated_at?: string, payload?: object }] }` -> `200 { book_epoch: string, latest_seq: int64, results: PushOpResult[] }`。
  - 单批最多 `100` 条；`book_epoch` 失配返回 `409`（`error.code = "reset_required"`）；批内重复 `op_id` 返回 `400`。
  - 复用 `sync_operations` 实现 `op_id` 幂等重放，逐条以 `SAVEPOINT sync_op` 隔离。成功应用或幂等去重时更新当前设备 `last_sync_at`。
  - `PushOpResult` 为 `{ op_id: string, status: "applied"|"duplicate_ignored"|"conflict"|"error", entity_type?: string, entity_id?: int64, client_key?: string, message?: string, conflict_preserved?: bool, entity?: object, previous_transaction?: Transaction }`。
  - 当 `transactions` 更新携带的 `base_updated_at` 过期时，服务端先将当前服务端旧版本自动写入 `transaction_history`，再应用新修改，返回 `status: "applied"`、`conflict_preserved: true` 与 `previous_transaction`（不静默丢账，可在历史记录中回滚）。

### 本地运行时（桌面端 / 移动端）同步与反向事件总线（仅 `OpenLocal` / `StartLocal` 本地模式启用）
- `GET /api/v1/local-sync/status` -> `200 LocalSyncStatus`：`{ enabled: bool, configured: bool, state: "unconfigured"|"synced"|"syncing"|"pending"|"conflict"|"error", remote_url: string, book_id: string, book_epoch: string, last_pulled_seq: int64, last_pushed_seq: int64, pending_count: int64, conflict_count: int64, last_synced_at: string, last_error: string }`。非本地模式返回 `{ enabled: false, configured: false, state: "unconfigured", ... }`；绝不返回明文访问令牌。
- `PUT /api/v1/local-sync/config` -> 请求 `{ remote_url?: string, token?: string, pairing_link?: string, book_id?: string, enabled: bool }` -> `200 LocalSyncStatus`。传入 `pairing_link`（`skyledger://pair?server=...&code=...`）时自动调用远端 `POST /api/v1/auth/pair` 换取 Bearer Token 并经本地 `Vault` 加密保存至 `local_sync_state.json`（`0600` 权限）；`enabled: false` 断开同步并清除已保存令牌。
- `POST /api/v1/local-sync/run` -> `200 { status: LocalSyncStatus, pushed: int, pulled: int, conflicts: [{ transaction_id?: int64, message: string }] }`。互斥执行一次 **Push → Pull** 同步循环：拉取变更在本地事务内幂等落库并重算账户余额与维护 `account_logs`（不写本地 `sync_changes` 避免回声循环），遇到 `409 reset_required` 自动从 `since_seq=0` 安全重拉。
- `GET /api/v1/local/events?since_seq=N`（需有效会话鉴权）-> `200 { latest_seq: uint64, events: LocalEvent[] }`。非阻塞拉取容量 32 的本地内存环形事件缓冲中 `seq > since_seq` 的增量事件（用于 WebView 启动或移动端回前台唤醒时防丢补差）；非本地模式返回 `{ latest_seq: 0, events: [] }`。
  - `LocalEvent` 为 `{ seq: uint64, type: "local-sync:status"|"ledger:changed"|"ledger:pending-share"|"ledger:quick-add", book_id?: string, payload?: any, at: string }`（`at` 为 RFC3339 UTC 时间戳）。

### 批量修改与删除
- `POST /api/v1/transactions/batch-delete` -> `{ ids: int64[], base_versions: Record<string, string> }` -> `200 { deleted: int, conflicts: BatchConflict[] }`
- `POST /api/v1/transactions/batch-update` -> `{ ids: int64[], base_versions: Record<string, string>, account_id?: int64, category_id?: int64, clear_category?: bool, add_tags?: string[], remove_tags?: string[], exclude_from_stats?: bool }` -> `200 { updated: int, conflicts: BatchConflict[] }`
- `ids` 为 1–200 个正整数，重复 ID 按一笔处理。`base_versions` 必填，键为十进制交易 ID 字符串，值为勾选时的 `updated_at`。缺少整个版本对象或 ID 列表非法返回 `400`。
- `BatchConflict` 为 `{ id: int64, message: string, server_transaction?: Transaction }`。单项版本缺失、空白、过期或交易已删除时跳过该笔，仍存在的交易附带当前值。批删也跳过有关联退款或报销的支出及与原支出一同勾选的退款。其余项在同一事务内执行，成功数不含冲突项。
- 修改至少指定一项变更。设置和清空分类互斥，均不支持混合类型、转账或关联退款。改账户重算余额。违反这些约束或导致负债余额为负时返回 `400`，整批回滚。

### 删除有退款或报销的支出
- 普通 `DELETE /api/v1/transactions/:id` 遇到关联退款返回 `409`。同步 `delete` 即使传 `force: true` 也返回单项 `status: "conflict"`。关联处理须在线确认，失败时不得降级为普通删除或离线排队。
- `GET /api/v1/transactions/:id/delete-preview` -> `200 { transaction: Transaction, refunds: Transaction[] }`，含所有月份的关联退款和报销。
- `POST /api/v1/transactions/:id/delete-with-refunds` -> `{ base_updated_at: string, refund_versions: Record<string, string>, action: "delete"|"relink"|"keep_income", target_id?: int64, target_updated_at?: string }` -> `200 { deleted: int }`。提交预览中原支出版本及全部退款的十进制 ID 到 `updated_at` 映射。
  - `delete` 一起删除，计数包含退款。`relink` 把全部退款改挂到另一笔普通支出，须提供目标 ID 与版本。`keep_income` 将退款保留为普通收入，沿用各自的 `exclude_from_stats`。后两项只删除原支出，并更新保留交易的版本。
  - `refund_versions` 为空、动作非法、目标参数不合法、目标类型错误或剩余可退额不足（含不计统计的退款）返回 `400`。仅 `relink` 允许指定目标。原支出、关联集合或目标变化，以及任一所需版本缺失、空白或过期，返回 `409`，须重新预览。删除、关联变更与余额调整在同一事务完成。

### CSV 预检与确认
- `POST /api/v1/transactions/import/csv`（请求体上限 16 MiB）-> `{ csv_content: string, default_account_id?: int64, auto_match_account?: bool, skip_manual_duplicates?: bool, dry_run?: bool, force_row_keys?: string[], restore_row_keys?: string[], account_overrides?: Record<string, int64>, category_overrides?: Record<string, int64>, preview_token?: string }` -> `200 CsvImportResult`。微信、支付宝必传兜底账户，标准 CSV 可在文件内指定账户。
- 先传 `dry_run: true`，不持久化流水或批次。文件、兜底账户、匹配选项、保留或恢复项、逐行账户或分类改变时重新预检。用户核对最新结果后，保持其余参数不变，传 `dry_run: false` 和最新 `preview_token`。
- 新批次提交成功后旧令牌失效，即使收支相抵、余额不变也不能重放。预检失效、账户仍待确认，或指定逐行账户或恢复项却缺少令牌，返回 `409`，整单不写，须重新预检并确认。兼容未使用新增字段的旧调用直接提交。
- 升级到 V9、从 SQLite 迁移到 PostgreSQL、清空账务、恢复本地或远端备份后，受影响账本的 CSV、批次恢复、批次撤销和银行对账旧令牌均失效。令牌校验失败返回 `409`，原账户或批次不存在时可先返回 `404`。失败回滚不更换标识。银行预览还会在服务进程重启后失效。
- `CsvImportResult` 为 `{ dry_run: bool, source: "sky"|"wechat"|"alipay", preview_token?: string, batch_id?: int64, ready_count: int, imported: int, skipped: int, duplicated: int, unresolved_count: int, matched_accounts: int, account_breakdown: CsvAccountBreakdown[], preview_rows: CsvPreviewRow[], conflicts: CsvConflictItem[], errors: string[] }`。预检返回令牌，提交后返回批次 ID。`ready_count` 为可入账数，`imported` 为实际入账数，`skipped` 包含重复、无效和其他跳过行，待确认账户单计入 `unresolved_count`。
- `CsvAccountBreakdown` 为 `{ account_id: int64, account_name: string, count: int, amount_cents: int64, income_cents: int64, expense_cents: int64 }`。仅统计可入账行，`amount_cents` 为金额绝对值合计。
- `CsvPreviewRow` 为 `{ row_key: string, line_no: int, occurred_on: string, type: "expense"|"income"|"transfer"|"", amount_cents: int64, remark: string, pay_method: string, account_id: int64, account_name: string, account_match: "auto"|"default"|"manual"|"ambiguous"|"file"|"", category_id?: int64, category_name: string, status: string, reason: string, transaction_id?: int64, original_batch_id?: int64 }`。`status` 取值见下表。未选账户时 `account_id` 为 0，无效或跳过行的日期、类型等可为空。
- `CsvConflictItem` 为 `{ row_key: string, occurred_on: string, type: "expense"|"income"|"transfer", amount_cents: int64, remark: string, pay_method: string, account_name: string, existing_id: int64, existing_remark: string, existing_account_name: string, score: int, reason: string }`。用服务端返回的 `row_key` 原值关联选择和冲突详情，`conflicts` 包含本次已选保留的疑似重复行。
- 微信和支付宝要求 `default_account_id > 0`，`auto_match_account` 和 `skip_manual_duplicates` 默认开启。收支行须有有效平台交易单号。空白、`/`、`--`、`无`、`N/A`、`null` 等占位值不作单号，没有可用单号时标为 `invalid`，提示补全或手工记录，不占用手工流水的匹配名额。标准 CSV 无此要求。标准 CSV 重复行命中同一外部订单后，用已入账交易的日期和金额补全缺项或零金额，不能以零金额新建交易。
- 微信和支付宝按支付信息匹配未归档账户，银行、卡种或尾号有歧义时须逐行确认。疑似重复按同日、同类型、同额一对一匹配，已抵消的手工流水用 `bill:reconciled:<id>` 标记。保留项释放本次匹配名额，须复核其他行。分类覆盖在去重后应用。AI 分类见第 10 节。

| `status` | 含义与处理 |
| --- | --- |
| `ready` / `imported` | 可入账 / 已写入，后者含 `transaction_id` |
| `account_required` | 用 `account_overrides` 指定未归档账户后重新预检 |
| `duplicate` | 本次疑似重复，可用 `force_row_keys` 选择保留 |
| `recoverable` | 历史误删或误跳过的订单，可用 `restore_row_keys` 显式恢复 |
| `existing` | 已核实的标准 CSV 流水，或已有/文件内重复的外部订单，不能强制保留或恢复 |
| `skipped` / `invalid` | 不入账或行数据无效，查看 `reason` 与 `errors` |

标准 `sky-ledger.csv` 保留 `exclude_from_stats`、`tx_id`、`refund_of_tx_id` 列，末尾追加可选的 `sky_origin`。该列是每笔流水的来源摘要，绑定账本、当前数据库导入版本、交易编号和创建时间。导出不包含原始导入版本或 `client_key`。若 `tx_id`、`refund_of_tx_id` 或 `sky_origin` 的列名重复，预检和提交均返回 `400`。

- 本账本同来源流水、或本账本曾从该来源导入且当前指纹仍吻合的流水，在日期、类型、整数分金额、转出和转入账户、分类、备注、标签、外部来源和单号、统计选项及退款关联均吻合时标为 `existing`。同一来源保留过多个版本时优先识别完全吻合的版本，包括自动补分类前的原始输入。删除或撤销一个版本后，其余版本继续参与核对。已删除或撤销的目标不能凭历史导入标记直接跳过。有效外部订单仍按既有订单规则校验。
- 同来源流水发生变化，或带 `tx_id` 的旧文件、其他账本文件、恢复前文件缺少可核实来源但完整内容吻合时，标为 `duplicate` 并返回 `conflicts`。文件未指定分类时，先匹配原始内容，再尝试按当前自动分类规则匹配。按已有流水一对一匹配，不合并文件内编号不同的同额交易。默认跳过，使用 `force_row_keys` 保留时须重新预检并携带匹配的 `preview_token` 确认。标准 CSV 不通过 `skip_manual_duplicates` 绕过此检查。无 `tx_id` 且无外部单号的通用 CSV 可重复导入。
- 先处理原支出，再根据文件内 `tx_id` 将退款关联到本次新增或已确认的支出。文件内同一非空编号仅首行可参与导入，重复行及引用该编号的退款均为 `invalid`。原支出仅疑似匹配或其外部单号改指其他流水时，新增退款不能自动关联。外部退款订单的实际关联与文件指定支出冲突时，该退款为 `invalid`。
- 只导出退款时，须能核实来源、原文件的支出编号和当前账本的退款关联。跨账本编号可能不同，缺少原始关联凭据时须一并导入原支出。非法布尔值或无法关联的 `refund_of_tx_id` 返回行级错误。

### 导入批次
- `GET /api/v1/transactions/import/batches?page=1&page_size=30` -> `200 { items: CsvBatch[], total: int64, page: int, page_size: int }`，从新到旧。`CsvBatch` 为 `{ id: int64, source: "wechat"|"alipay"|"sky", created_at: string, imported: int, skipped: int, duplicated: int, undone: int }`，`undone` 为累计撤销笔数。
- `GET /api/v1/transactions/import/batches/:id` -> `200`，返回 `CsvBatch` 全部字段及必填的 `undo_token: string`、`preview_rows: CsvBatchRow[]`。`CsvBatchRow` 保留导入时的 `CsvPreviewRow`，另按当前流水状态返回 `{ can_restore: bool, can_undo: bool, current_reason: string }`。仍在银行对账中的流水和受其约束的关联组标为不可撤销。
- `POST /api/v1/transactions/import/batches/:id/restore` -> `{ row_key: string, account_id?: int64, dry_run: bool, preview_token?: string }` -> `200 CsvImportResult`。仅支持有订单号的微信、支付宝历史行。先预检再带令牌确认，恢复时生成新批次，`original_batch_id` 指向原批次（如有）。空行键或非正账户 ID 返回 `400`，找不到批次或行返回 `404`，重复恢复、已不可恢复或确认令牌缺失或失效返回 `409`。
- `POST /api/v1/transactions/import/batches/:id/undo` -> `{ undo_token: string }` -> `200 { undone: int, skipped: int, errors: string[] }`。必须提交用户核对该批次详情时返回的 `undo_token`。令牌缺失或失效（如银行对账关联或解除、可撤销集合变化）返回 `409`，整批不撤销，须重新获取详情并确认。
  - 仅撤销本批次实际新增且未变更的流水。同批次内有关联的退款、报销或疑似重复流水成组处理。已修改、已删除、已撤销、关联组不完整或撤销会使负债为负、金额越界的记录跳过并说明原因。计数只反映本次操作，完成后重新获取批次详情。

### 导出、模板与周期记账
- `GET /api/v1/transactions/export/csv?month=&start=&end=&type=&account_id=&category_id=&tag=&q=&min_amount_cents=&max_amount_cents=` -> `text/csv` attachment。所有筛选参数可选，校验、组合条件与排序同交易列表，导出全部匹配记录，不分页。
- `GET|POST /api/v1/templates`、`PUT /api/v1/templates/:id`、`DELETE /api/v1/templates/:id`。PUT 合并提交的字段并校验，返回含 `id` 的完整模板。`POST /api/v1/templates/:id/apply` 按模板创建一笔流水，默认使用服务器当天，可在请求体中覆盖交易字段。
- `GET|POST /api/v1/recurring`、`PUT|DELETE /api/v1/recurring/:id`。规则支持 `frequency: "daily"|"weekly"|"monthly"`（默认按月）、`anchor_day: int`（1–31，短月取月末，下月仍按原锚点）、`auto_enabled: bool`（默认开启）、`next_run_on: string`、`last_run_on?: string`。
- 后台每 15 分钟调度，`POST /api/v1/recurring/run-due` 执行已启用的到期规则，`POST /api/v1/recurring/:id/execute` 手动记一笔。自动、手动与补记均设置 `force_duplicate`。用 PUT 提交 `{ "auto_enabled": false }` 暂停，暂停期间手动执行不推进计划。用 PUT 重新启用时跳过截至服务器当天的到期项，从下一计划日开始。
- `GET /api/v1/recurring/:id/resume-preview?page=1` -> `200 { name: string, type: "expense"|"income"|"transfer", account_id: int64, to_account_id: int64|null, preview_token: string, next_run_on: string, page: int, page_size: int, total: int, items: [{ occurred_on: string, amount_cents: int64, possible_duplicate: bool }] }`。仅限已暂停规则。自原 `next_run_on` 至服务器当天（含）按计划日升序，每页 60 条，各页共用同一预览版本。`next_run_on` 为恢复后的首次自动执行日。已有同日、同额、同类型、同账户流水时提示可能重复，转账还须转入账户一致。
- `POST /api/v1/recurring/:id/resume` -> `{ preview_token: string, dates: string[] }` -> `200 { executed: int, next_run_on: string }`。按日期升序用服务端规则补记已选项，跳过其余项，`dates: []` 直接从下期开始。仅实际补记时将 `last_run_on` 更新为最后补记日。补记、账户变更与规则恢复在同一事务内完成。
  - 缺少令牌或日期数组、重复或无效日期、选择未到期或计划外日期返回 `400`。规则已启用、重复提交或预览过期（跨日、规则或重复匹配数变化）返回 `409`，需刷新核对。

### 银行账单与对账

下列接口均返回 `200`。文件请求上限 7 MiB，`content` 为原始 CSV（UTF-8 或 GBK）或 XLSX 的 Base64 字符串，解码后最多 4 MiB、64 列、3000 行明细。同一账户所选期间最多核对 5000 笔账本流水。

- `POST /api/v1/bank/inspect` -> `{ content: string, header_row?: int }` -> `{ format, header_row, headers: string[], columns: Record<string, int>, payment_channel?: "wechat"|"alipay", start_on?: string, end_on?: string }`。表头行、映射列均从 1 起，表头行传 0 或省略时自动识别；支持识别 `payment_method`（支付方式 / 收/付款方式 / 付款方式）。
- `POST /api/v1/bank/preview` -> `BankRequest = { content, header_row?, columns?, account_id, start_on, end_on, closing_cents, positive_expense?: bool }` -> `BankReport`。日期含首尾，期末余额必填，负债账户填非负欠款。`columns` 缺省用识别结果，映射列不得重复。须有 `date` 和一种金额方案，可选 `remark`、`reference`、`payment_method`。单列 `amount` 默认负数为支出，传 `positive_expense=true` 反转，有 `direction` 列时按方向列判定。拆列用 `income` 和/或 `expense`，每行只有一方非零。预览不写入交易。
- `BankSummary` 为 `{ id, account_id, account_name, start_on, end_on, closing_cents, ledger_cents, difference_cents, imported: int, created_at }`。`BankReport` 在此基础上增加 `{ format, payment_channel?, is_debt: bool, before_cents, outside_count: int, lines: BankLine[], transactions: BankTx[], preview_token?: string, expires_at?: string }`。`before_cents` 为补录前账本期末余额，`difference_cents = closing_cents - ledger_cents`，`outside_count` 为期间外行数。
- `BankLine` 和 `BankTx` 共有 `{ occurred_on, type: "expense"|"income", amount_cents, remark, reference, prior_report_id?: int64 }`。前者另含 `{ line_no, status: "matched"|"missing"|"duplicate", reason, locked: bool, recommended_id?, transaction_id?, category_id?, category_name?, payment_method?, payment_channel?, suggested_account_id?, account_id?, action?, released_at? }`。后者另含 `{ id, source, updated_at, status: "matched"|"extra"|"duplicate"|"previous"|"linked" }`。
- `POST /api/v1/bank/confirm` -> 完整复用 `BankRequest` 并追加 `{ preview_token: string, decisions: [{ line_no, action: "link"|"create"|"ignore", transaction_id?: int64, account_id?: int64, payment_channel?: string }] }` -> `BankReport`。逐行确认，已锁定行只能忽略。只有关联现有交易才传 `transaction_id`，须为同一账户所选期间内方向、金额相同、日期相差不超过 3 天且尚未分配的交易。只有 `create` 补录流水，支持按行指定 `account_id` 路由到对应未归档账户（缺省回退顶层 `account_id`）及 `payment_channel`。令牌有效 15 分钟。预览过期、已使用或核对数据变化返回 `409`，需重新预览。确认结果与关联一并提交，不保存原始文件。
- `GET /api/v1/bank/reports?account_id=&page=1&page_size=12` -> `{ items: BankSummary[], total, page, page_size }`。`GET /api/v1/bank/reports/:id` -> `BankReport`。
- `POST /api/v1/bank/reports/:id/unlink` -> `{ transaction_id: int64 }` -> `BankReport`，更新 `released_at`，保留原交易和报告快照。删除或改变已对账交易的金额、账户、日期、类型或外部单号前须解除关联，否则返回 `409`。

### 交易历史与回收站
- `GET /api/v1/transactions/:id/history?page=1&page_size=20` 与 `GET /api/v1/transactions/trash?page=1&page_size=20` -> `200 { current: Transaction|null, items: HistoryEvent[], total, page, page_size }`。按事件 ID 倒序，每页最多 100 条。回收站的 `current=null`，只列仍处于删除状态且未过期的最新事件。
- `HistoryEvent` 为 `{ id, transaction_id, action: "create"|"update"|"delete"|"rollback"|"restore"|"merge"|"undo", before: Transaction|null, after: Transaction|null, changes: string[], recorded_at, expires_at, preview_token, can_rollback: bool, can_restore: bool }`。删除后 30 天内可按标志操作，无期限时 `expires_at=""`。合并和撤销产生的删除记录不能单独恢复。
- 以下三个 POST 均提交 `{ version_id: int64, preview_token: string, base_updated_at: string, confirm: string }`。路径 ID 取 `transaction_id`，`version_id` 取事件 `id`，`confirm` 等于路径末段。缺少确认或版本字段返回 `400`，预览、版本、关联或状态变化及已过期返回 `409`。
- `POST /api/v1/transactions/:id/rollback` -> `200 Transaction`。传 `current.updated_at`，按所选事件的 `before` 回滚交易字段，生成新版本。保留当前疑似重复关系。历史快照不包含附件原件或拆分明细。
- `POST /api/v1/transactions/:id/restore` -> `200 Transaction`。传 `before.updated_at`，按原 ID 恢复并重新计算余额。原账户、分类和关联交易须仍可用，关联退款应先恢复原支出。
- `POST /api/v1/transactions/:id/purge` -> `200 { ok: true }`。传 `before.updated_at`，永久清除这笔已删除交易的历史记录，随后不能恢复。

### 一笔多分类
- `GET /api/v1/splits?split_only=0&page=1&page_size=20` -> `200 { items: (Transaction & { split_count: int })[], total, page, page_size }`。沿用交易列表筛选，仅列金额至少 2 分的普通收支。`split_only=1` 仅列已拆分项。
- `GET /api/v1/transactions/:id/splits` -> `200 SplitDetail`，即 `{ transaction: Transaction, items: SplitItem[], refund_versions: Record<string, string> }`。`SplitItem` 为 `{ category_id: int64, amount_cents: int64 }`，按分类 ID 升序返回。
- `PUT /api/v1/transactions/:id/splits` -> `{ base_updated_at, refund_versions, items: SplitItem[] }` -> `200 SplitDetail`。仅普通收支，2–100 个不重复的同类型分类，金额均为正且合计等于原金额。`DELETE /api/v1/transactions/:id/splits` -> `{ base_updated_at, refund_versions }` -> `200 SplitDetail`。两者均原样回传交易版本及全部退款版本映射，无退款传 `{}`，缺少或不匹配返回 `409`。
- 实际变更推进交易版本，无额外扣款。删除或改金额、类型、原分类、退款关联前须先取消拆分。分类统计、分类预算和预警按拆分份额归集，转账及排除统计项不参与。退款按到账日和 ID 依次冲减各分类剩余份额，余分按余数从大到小、再按分类 ID 从小到大分配。总额和账户仍按原交易计算。

### 商户分类规则
- `RuleInput` 为 `{ field: "merchant"|"description", mode: "exact"|"contains", pattern: string, type: "expense"|"income", category_id: int64, priority: int, enabled: bool }`。`Rule` 另含 `{ id, category_name, updated_at }`。模式文本去首尾空白后 1–120 字，匹配忽略大小写，优先级 1–9999，分类须与收支类型一致。
- `GET /api/v1/rules` -> `200 { items: Rule[] }`。`POST /api/v1/rules` 提交 `RuleInput` -> `201 Rule`。`PUT /api/v1/rules/:id` 提交全部输入字段及 `base_updated_at` -> `200 Rule`。`DELETE /api/v1/rules/:id` 提交 `{ base_updated_at }` -> `200 { ok: true }`。缺版本返回 `400`，版本过期返回 `409`。
- 启用的规则按优先级降序、ID 升序取首个匹配。新建普通收支（含同步 `create`）未选分类时可匹配，有分类时只有 `use_category_rules=true` 才允许重选。备注按 `商户 · 描述` 分隔，无分隔符时两个字段均使用整段。微信和支付宝预检使用原商户及描述，先判断重复，再匹配规则，逐行指定分类优先。编辑、关联退款、转账、历史恢复和回滚不自动套用。
- `GET /api/v1/rules/preview` -> `200 { items: [{ id, updated_at, occurred_on, type, amount_cents, account_name, remark, rule_id, pattern, category_id, category_name, preview_token }], next_before_id: int64 }`。仅列命中的未分类、未拆分普通收支，按交易 ID 倒序，每页至多 100 笔。可用 `?tx=` 指定交易。`next_before_id` 非零时以 `?before_id=` 翻页。
- `POST /api/v1/rules/apply` -> `{ confirm: true, items: [{ id, base_updated_at, preview_token }] }` -> `200 { updated: int }`。一次选择 1–100 笔不重复的交易，规则或交易变化整批返回 `409`。
- `POST /api/v1/rules/ai-apply` -> `{ create_categories: bool, create_rules: bool, apply_to_uncategorized: bool, items: [{ pattern, field, mode, type, category_id?, new_category?: { name, icon }, priority? }] }`（1–30 项）-> `200 { created_categories: int, created_rules: int, classified_transactions: int }`。单事务内幂等创建缺失分类（重名复用已有同类型分类，图标须在安全白名单内）、写入去重规则并仅按本次提交的规则归类未分类未拆单普通收支（同步修改历史与账户流水分类名/图标）。仅限账本所有者。

### 交易附件
- `GET /api/v1/transactions/:id/files` -> `200 FileList`，即 `{ transaction: Transaction, items: [{ id, mime_type, size_bytes, created_at }], used_bytes, used_count, max_total_bytes, max_total_count, max_file_bytes, max_per_transaction }`。按附件 ID 倒序，`used_*` 为整本用量。
- `POST /api/v1/transactions/:id/files` -> `201 FileList`。请求体直接传单个文件的原始字节，禁止 multipart 和 `Content-Disposition`。`Content-Type` 为 `image/jpeg`、`image/png`、`image/webp` 或 `application/pdf`。仅支持可校验的静态 PDF。位图最长边 8192 像素，最多 2000 万像素。单件上限 8 MiB，超限 `413`，内容或类型非法 `400`。每笔最多 8 件，每本最多 1000 件、原始字节共 48 MiB，超配额 `409`。
- `GET /api/v1/transactions/:id/files/:fileID` -> `200 application/octet-stream`，以 `attachment` 下载，`Cache-Control: private, no-store`，文件名为 `receipt-<fileID>.<扩展名>`。附件不属于当前交易返回 `404`。
- `DELETE /api/v1/transactions/:id/files/:fileID` -> `200 FileList`。上传和删除均须传 `If-Unmodified-Since: <transaction.updated_at>`，缺少返回 `400`，过期返回 `409`。成功后推进交易版本。删除附件不进入回收站。删除、合并或撤销带附件的交易前须先移除附件。

### 报销与 AA 分摊
- `GET /api/v1/transactions/sharing?status=all&page=1&page_size=20` -> `200 { items: [{ transaction_id, remark, category_name, occurred_on, account_name, mode, expected_cents, received_cents, remaining_cents }], total, page, page_size }`。`status` 可选 `all|open|settled`。
- `GET /api/v1/transactions/:id/sharing` -> `200 ShareDetail`，仅普通支出。`ShareDetail` 为 `{ transaction: Transaction, other_refunded_cents, basis_cents, self_cents, plan: SharePlan|null }`。`SharePlan` 为 `{ mode, expected_cents, received_cents, remaining_cents, participants: [{ name, amount_cents, received_cents, remaining_cents }], receipts: [{ refund_id, name, amount_cents, account_id, account_name, occurred_on }] }`。分摊基数为支出扣除其他退款后的金额，扣除计划应收后为本人承担额。
- 以下写入均另传 `{ base_updated_at: string, base_refunded_cents: int64 }`，取原交易的 `updated_at` 和 `refunded_cents`。成功均返回 `200 ShareDetail`，版本或已退金额变化返回 `409`。
- `PUT /api/v1/transactions/:id/sharing` 提交 `{ mode: "reimbursement"|"advance"|"equal"|"custom", participants: [{ name, amount_cents }] }`。名单不含本人，1–99 人，名称 1–40 字且忽略大小写不重复。均分时金额省略或传 0，按本人、名单顺序分余分。其他模式每人至少 1 分，合计不超过基数。已有回款的对象不能删除或把应收降到实收以下。
- `POST /api/v1/transactions/:id/sharing/receive` 提交 `{ name, amount_cents, account_id, occurred_on, confirmed: true }`。必传 `Idempotency-Key`，匹配 `^[a-zA-Z0-9._:-]{1,120}$`。同一有效回款按原键和内容重试不重复入账。每次收款为正且不得超过该对象的待收金额，生成关联退款，继承原交易的统计开关。普通退款不得占用计划应收。
- `POST /api/v1/transactions/:id/sharing/reverse` 提交 `{ refund_id, confirmed: true }`，撤销指定回款并冲回余额。`POST /api/v1/transactions/:id/sharing/cancel` 提交 `{ confirmed: true }`，取消计划，保留已入账的普通关联退款。

## 6. Budgets
- `GET /api/v1/budgets?month=YYYY-MM` -> `{ "month", "monthly": { "id", "limit_cents", "spent_cents", "remaining_cents", "usage_percent", "month_progress_percent", "days_remaining", "daily_available_cents", "status" }, "categories": [{ "id", "category_id", "category_name", "category_icon", "category_color"?, "limit_cents", "spent_cents", "remaining_cents", "usage_percent", "status" }] }`
- `PUT /api/v1/budgets/monthly` -> `{ "month": "YYYY-MM", "limit_cents": int64 }`
- `PUT /api/v1/budgets/categories` -> `{ "month": "YYYY-MM", "category_id": int64, "limit_cents": int64 }`
- `DELETE /api/v1/budgets/:id` -> `200 { "ok": true }`

### 储蓄与订阅

本组金额输入为正整数分，最高 9007199254740991。`client_key` 匹配 `^[a-zA-Z0-9_-]{1,100}$`。新增时使用新键，修改时使用已读 `version`。重复键、版本冲突或预览失效返回 `409`，非法输入返回 `400`。

- `GET /api/v1/budgets/plans/goals` -> `200 { items: Goal[] }`。`Goal` 为 `{ id, name, target_cents, due_on, version, saved_cents, completed: bool, entries: [{ id, goal_id, amount_cents, occurred_on, note, revoked: bool }] }`。
- `POST /api/v1/budgets/plans/goals` -> `{ client_key, name, target_cents, due_on? }` -> `201 Goal`。`PUT /api/v1/budgets/plans/goals/:id` -> `{ version, name, target_cents, due_on? }` -> `200 Goal`。名称 1–60 字，到期日可空。目标不能低于已存金额。
- `POST /api/v1/budgets/plans/goals/:id/entries` -> `{ version, client_key, amount_cents, occurred_on, note? }` -> `201 Goal`。日期不能晚于今天，备注最多 120 字。`POST /api/v1/budgets/plans/goals/:id/revoke` -> `{ version, entry_id }` -> `200 Goal`。存满自动完成，撤回有效进度后重开，不可超额或重复撤回。仅跟踪进度，不产生交易或改变账户余额。
- `GET /api/v1/budgets/plans/subscriptions` -> `200 { today, items: Subscription[] }`。`Subscription` 为 `{ id, name, amount_cents, frequency: "weekly"|"monthly"|"yearly", anchor_on, reminder_days: int, status: "active"|"paused"|"cancelled", version, next_on, remind: bool, has_recurring: bool }`。
- `POST /api/v1/budgets/plans/subscriptions` -> `{ client_key, name, amount_cents, frequency, anchor_on, reminder_days, status: "active" }` -> `201 Subscription`。`PUT /api/v1/budgets/plans/subscriptions/:id` 用 `version` 替代 `client_key`，提交全部业务字段及目标状态 -> `200 Subscription`。名称 1–80 字，未取消的名称忽略大小写唯一，取消后不可再编辑。按原锚日推算，短月取月末。提前 0–30 天站内提醒。今日到期且本账本已有同额支出、备注与订阅名相同（去首尾空白、忽略大小写）时，按原锚日推算下一期。订阅不绑定账户，部分退款不重复提醒。暂停或取消后 `next_on=""`、`remind=false`。`has_recurring` 标识已有同名同额自动周期支出。订阅本身不扣款、不发送外部通知。
- `GET /api/v1/budgets/plans/candidates` -> `200 { items: [{ name, amount_cents, frequency, anchor_on, last_on, next_on }] }`。从近两年最多 5000 笔有效支出中识别同账户、同备注、同金额的周期候选，最多返回 30 条，确认创建后才成为订阅。

## 7. Liabilities & Lendings (二合一精简版)
- `GET /api/v1/liabilities/overview` -> `{ "active_plans_count", "total_remaining_debt_cents", "monthly_due_cents", "receivable_cents", "payable_cents" }`
- `GET /api/v1/liabilities/plans` -> `{ items: Plan[] }`。分期计划 `Plan` 为 `{ id: int64, name: string, account_id: int64|null, account_name: string, total_cents: int64, remaining_cents: int64, installment_cents: int64, total_periods: int, paid_periods: int, due_day: int, next_due_date: string, status: "active"|"paid", note: string }`。
- `POST /api/v1/liabilities/plans` -> `201 Plan`，`PUT /api/v1/liabilities/plans/:id` -> `200 Plan`，`DELETE /api/v1/liabilities/plans/:id`。总额和每期金额须为正。新建时余额默认等于总额，提供到期日且未指定 `due_day` 时取该日的日号。修改总额且未传余额时保留累计已还额。总期数缺省、≤1 或超过按总额除以每期金额向上取整的期数时，取该向上取整值。
- `POST /api/v1/liabilities/plans/:id/pay` -> `{ amount_cents: int64, from_account_id: int64, occurred_on: string, remark: string }` -> `200 Plan`。仅 `active` 计划可还款，要求 `0 < amount_cents <= remaining_cents`，否则返回 `400`。事务内扣款、冲减关联负债账户欠款并记录 `payment` 账户流水。
  - 累计已还额为 `total_cents - remaining_cents`。未结清时，`paid_periods` 为已付整期数，上限为 `total_periods - 1`。超出本期差额的部分依次抵扣后续期数。每付清一期，尚未结清的计划将 `next_due_date` 推进一个月，以 `due_day`（1–31）为准，短月取月末。结清后 `status="paid"`、已还期数等于总期数，应还为零。
  - 非末期应还为 `min(remaining_cents, installment_cents - (total_cents - remaining_cents) % installment_cents)`，末期取全部余额。每期 10000 分，已付 2000 分时，原到期日仍应还 8000 分。尾款 5000 分只计 5000 分。
  - 旧计划按金额重算期数。仅在已有还款且未结清、原已还期数大于零且与重算值不同、原到期日符合约定还款日（含短月月末）时，按期数差校正月份。无日期或结果超出有效范围时保留原值。读取不改库，下次保存或还款时写回，显式指定的日期优先。
  - 仅汇总有到期日的未结清有效计划，每个计划只计当前一期。`monthly_due_cents` 统计服务器当月，`widgets/bundle.alerts` 的 `upcoming_bills_count` 和 `upcoming_bills_cents` 统计今天至月底，`liability_due` 通知统计截至今天后第 3 天（含逾期）。
- `GET|POST /api/v1/liabilities/lendings` -> `{ id, direction: "lent"|"borrowed", counterparty, principal_cents, remaining_cents, due_date, status: "open"|"settled", note, records: LendingRecord[] }`
- `PUT|DELETE /api/v1/liabilities/lendings/:id`
- `POST /api/v1/liabilities/lendings/:id/repay` -> `{ "amount_cents", "account_id", "occurred_on", "remark" }`

### 信用卡账单
- `GET /api/v1/liabilities/cards/:id?as_of=YYYY-MM-DD` -> `200 CardStatement`。仅未归档 `credit` 账户。查询日期默认服务器今天，未来日期返回 `400`。无配置时使用 `version=0`、每月 1 日结账、20 日还款、最低比例 1000 基点、保底 0、账户初始欠款。
- `PUT /api/v1/liabilities/cards/:id` -> `CardSettings` -> `200 CardStatement`。提交所读版本，保存后递增并按今天重算，版本过期返回 `409`。只更新估算设置。实际还款按第 5 节新增转入该卡的 `transfer`。
- `CardSettings` 为 `{ version: int64, statement_day: int, due_day: int, minimum_bps: int, minimum_floor_cents: int64, opening_cents: int64, manual_minimum_cents: int64|null }`。日号均为 1–31，金额非负，比例为 0–10000 基点，比例与保底至少一项为正。手填最低额仅绑定当期，`null` 恢复估算。
- `CardStatement` 为 `{ account_id, settings: CardSettings, as_of, statement_start, statement_on, next_statement_on, due_on, days_until_due: int, carry_cents, billed_cents, paid_cents, offset_cents, remaining_cents, unbilled_cents, debt_cents, available_cents, minimum_cents, minimum_remaining_cents, items: CardItem[] }`。账单日当天计入本期，短月取月末，下月恢复原日号。还款日取严格晚于账单日的首个约定日。
- `CardItem` 为 `{ transaction_id: int64|null, refund_of_id: int64|null, kind: "expense"|"transfer_out"|"payment"|"refund"|"income"|"adjustment"|"installment"|"lending", occurred_on, remark, delta_cents, applied_cents }`。欠款增加为正，`applied_cents` 为出账后实际抵扣已出账金额。转入计入已还，其他入账计入抵扣，本卡未出账消费的退款只冲未出账。最低额取已出账乘比例向上取分与保底的较大值，可由手填值覆盖，封顶已出账。剩余最低额再减已还和抵扣，最低为零。

## 8. Analytics

以下五个接口（`overview`、`categories`、`trend`、`net-worth-history`、`tags`）除下列自然月、自然年参数外，均支持 `period=custom&start=YYYY-MM-DD&end=YYYY-MM-DD`。起止日期必须合法，且 `start <= end`，含首尾最多 366 天，否则返回 `400`。自定义区间响应均包含 `period: "custom"` 和 `value: "<start>~<end>"`。`overview` 的 `prev_income_cents` 和 `prev_expense_cents` 取紧邻的前一个等长区间 `[start - spanDays, start - 1d]`。`trend` 和 `net-worth-history` 在 62 天以内（含）按日返回 `YYYY-MM-DD`，超过 62 天按月返回 `YYYY-MM`，首尾月仅统计区间内的变动。

- `GET /api/v1/analytics/overview?period=month|year&value=YYYY-MM|YYYY` -> `{ "period", "value", "income_cents", "expense_cents", "balance_cents", "savings_rate_bps", "tx_count", "prev_income_cents", "prev_expense_cents" }`
- `GET /api/v1/analytics/categories?period=month|year&value=...&type=expense|income` -> `{ "total_cents", "items": [{ "category_id", "name", "icon", "category_color"?, "amount_cents", "percent", "tx_count" }] }`（跨月退款导致某支出分类净额为负时保留该分类项，`amount_cents < 0` 且 `percent: 0`，确保 `sum(items.amount_cents) == total_cents == overview.expense_cents`；正支出分类 `percent` 按正支出合计归一化）
- `GET /api/v1/analytics/trend?period=month|year&value=...` -> `{ "items": [{ "label": "2026-12-01" | "2026-01", "income_cents", "expense_cents", "balance_cents", "tx_count" }] }`
- `GET /api/v1/analytics/net-worth-history?period=month|year&value=YYYY-MM|YYYY` -> `{ "period": "month"|"year"|"custom", "value": string, "start_net_cents": int64, "end_net_cents": int64, "change_cents": int64, "items": [{ "label": "YYYY-MM-DD"|"YYYY-MM", "assets_cents": int64, "liabilities_cents": int64, "net_assets_cents": int64 }] }`（基于未归档账户 `is_archived=0` 的 `initial_balance_cents` 与截至各统计点累计 `account_logs.delta_cents` 精确重建，不含无历史时间戳的借贷 `lendings` 余额；`exclude_from_stats: true` 真实影响账户余额故自然反映在净资产曲线中；负债账户余额为正向欠款，`net_assets_cents = assets_cents - liabilities_cents`）
- `GET /api/v1/analytics/tags?period=month|year&value=YYYY-MM|YYYY&type=expense|income` -> `{ "total_cents": int64, "items": [{ "tag": string, "amount_cents": int64, "percent": float64, "tx_count": int64 }] }`（排除 `exclude_from_stats=1`；`type=income` 仅统计普通收入排除退款；`type=expense` 统计普通支出并按退款冲减，退款自身无标签时自动继承原支出标签，单笔交易内重复标签去重计数；跨月负净额标签保留且 `percent: 0`，正数标签 `percent` 按正额合计归一化）

### 单分类多月趋势

`GET /api/v1/analytics/category-trend?category_id=<int>&type=expense|income&months=6|12&end_month=YYYY-MM` 返回 `{ category_id, name, icon, category_color?, type, months, end_month, total_cents, avg_cents, items: [{ month, amount_cents, tx_count }] }`。

- `category_id` 必填，`0` 表示未分类（返回 `category_id: null`、`name: "未分类"`、`icon: ""`）。未知正整数 ID 返回 `404`。负数、缺少必填参数或格式、取值非法返回 `400`。
- `type` 默认 `expense`，`months` 仅允许 6（默认）或 12，`end_month` 默认当月。含结束月，按自然月升序返回，空月金额和笔数补零。`avg_cents = total_cents / months` 按整数向零截断。
- 与分类统计共用 `ledger.CategoryAllocations`，按拆单份额计入分类，退款按到账月冲减原支出分类且不增加笔数。

### 查账、月报与年报

以下接口只读，限当前账本所有者。日期区间含首尾，按服务器本地日历计算。查账、月报与年报共用 `Totals = { income_cents, expense_cents, balance_cents, tx_count, refund_count }`。排除转账和不计统计项。普通收支每笔只计一次，关联退款按到账日冲减支出并单列笔数。`balance_cents` 为收入减去净支出。

- `POST /api/v1/analytics/insights/query` 提交 `Intent = { metric: "income"|"expense"|"balance", keyword: string, start_on, end_on }`，请求体至多 4096 字节，关键词最多 64 字，日期最晚今天、最多 366 天。可先用第 10 节的意图解析。返回 `200`，含 `Totals` 全部字段和 `{ match: "all"|"category"|"keyword", amount_cents, items: Detail[] }`。空关键词查全部，精确匹配分类时按拆分份额计算，否则按备注、原支出备注、标签或账户名匹配。金额为全部命中项合计，按日期和 ID 倒序最多返回 10 条明细。
- `Detail` 为 `{ id, type: "expense"|"income", amount_cents, occurred_on, remark, account_name, refund_of_id: int64|null }`。退款的 `type` 为 `expense`，金额为负。
- `GET /api/v1/analytics/insights?month=YYYY-MM` 默认当月，禁止未来月份。返回 `200 { current: Period, previous: Period, last_year: Period, limit_cents, fixed_cents, fixed_count, categories: Change[], alerts: Alert[], alert_count, sample_count }`。`Period` 在 `Totals` 上增加 `{ start_on, end_on }`。未完月与上月、去年同月按同日截止，短月取月末。完整月对比整月。订阅按同名备注、自动周期支出按同额且同名或同备注估算固定开支，关联退款冲减。
- `Change` 为 `{ category_id: int64|null, name, expense_cents, previous_cents, change_cents, limit_cents }`，按支出增量降序。未设预算时额度为 0。`Alert` 为 `{ kind: "duplicate"|"price_rise"|"large", transaction: Detail, reference_cents, reference_id }`，分别提示同日同账户同额同备注的重复支出（排除长期忽略项）、在用订阅涨价、达到此前三个月单笔支出中位数 3 倍的大额支出。大额判断至少需要 5 笔样本。无对照流水时 `reference_id=0`，`alert_count` 为总数，`alerts` 返回最近 50 条。
- `GET /api/v1/analytics/yearly?year=YYYY` 默认当年，显式年份 0001–9999，空、非法或重复参数返回 `400`。返回 `200 { current, previous, months, income_categories, expense_categories }`。`current`、`previous` 分别为所选自然年和上一自然年的 `Totals` 加 `year: string`。`months` 按 1–12 月返回 `Totals` 加 `label: "YYYY-MM"`，空月补零。两类分类汇总与 `/analytics/categories` 的年度结果同形。PDF 由客户端调用系统打印生成。

## 9. Inventory (7 天临期边界 + 药箱 + 待买清单 + 条码)
- 批次状态由服务端按业务日 `today` 实时计算：`status` ∈ `expired` (`expires_on < today`) | `expiring_soon` (`0 <= days <= 7`) | `future` (`days > 7`) | `no_expiry` (`expires_on == ""`)。
- `GET /api/v1/inventory?tab=all|medicine|expiring|restock&q=` -> `{ "items": InventoryItem[], "counts": { "all", "medicine", "expiring", "expired", "restock" } }`
- `InventoryItem`: `{ id, name, category, is_medicine, barcode, unit, needs_restock, snoozed_until, note, image_url, total_quantity, earliest_expiry, urgency_status, batches: InventoryBatch[] }`
- `InventoryBatch`: `{ id, item_id, quantity, unit, opened_on, expires_on, days_until_expiry, status, location, note }`
- `POST /api/v1/inventory/items` -> `{ name, category, is_medicine, barcode?, unit?, needs_restock?, note?, initial_batch?: { quantity, opened_on?, expires_on?, location?, note? } }`
- `PUT|DELETE /api/v1/inventory/items/:id`
- `GET /api/v1/inventory/items/:id/image` -> 返回图片二进制流，携带 `ETag`、`Cache-Control: private, no-store`、`X-Content-Type-Options: nosniff`，每次请求须带当前账本和身份信息。经鉴权后，`If-None-Match` 与当前账本图像摘要一致时返回 `304`，保留 `ETag` 和 `private, no-store`，不返回图片内容。
- `PUT /api/v1/inventory/items/:id/image` -> `{ "image_base64": string, "mime_type"?: string }`（解码后 `<= 256 KB`，服务端按魔数校验 `image/webp | image/jpeg | image/png`）-> `200 InventoryItem`
- `DELETE /api/v1/inventory/items/:id/image` -> `200 InventoryItem`
- `POST /api/v1/inventory/items/:id/restock` -> `{ quantity, unit?, opened_on?, expires_on?, location?, note? }`（同一事务新增批次 + 将 `needs_restock = false`！）
- `PATCH /api/v1/inventory/batches/:id` -> `{ quantity?, opened_on?, expires_on?, location?, note? }`（支持数量步进，归零可选自动标记待买）
- `DELETE /api/v1/inventory/batches/:id`
- `POST /api/v1/inventory/items/:id/snooze` -> `{ "hours": 24 }`（将 `snoozed_until` 设为当前时间 + 24h）

### 购物小票
- `POST /api/v1/inventory/shopping` 必传 `Idempotency-Key`（1–100 个英文字母、数字或 `._:-`）。提交 `ShoppingReceipt = { account_id, occurred_on, merchant, amount_cents, discount_cents, image_sha256, items: [{ name, quantity, unit, amount_cents, category_id, stock: bool, item_id, expires_on }] }`。商户最多 80 字，商品 1–100 行，每行名称 1–100 字、单位最多 16 字，数量大于 0 且不超过 1000000，最多三位小数。手工票摘要为空字符串，识别票回传 64 位小写十六进制摘要。
- 行额含数量和行优惠，允许为零。合计至多 9007199254740991 分，减非负整单优惠后须等于正实付。按支出分类汇总后按比例分配实付，余分按余数降序、同余按小票顺序分配。`stock=false` 时 `item_id=0`、`expires_on=""`。入库时可填有效期，`item_id=0` 新建物品，已有物品须匹配单位。
- 成功返回 `201 { transaction_id, stock_count, allocations: [{ category_id, amount_cents }], replayed: bool }`。同事务创建一笔支出，按正金额分类份额拆分，只给勾选商品新增批次。相同键或非空图片摘要的相同内容重试返回原结果，`replayed=true`。内容变化或原交易已删除返回 `409`。
- `GET /api/v1/inventory/shopping?page=1&page_size=10` -> `200 { page, page_size, total, items: [{ id, transaction_id, created_at, active: bool, receipt: ShoppingReceipt }] }`。最新在前，每页最多 50。历史小票只读，删除原交易后 `active=false`。

## 10. AI Quick Entry (支持外部 OpenAI 兼容 API + 本地智能中文兜底)

当当前账本 `ai_enabled=false` 时：`/ai/quick-entry` 仅走本地正则（绝不外发）、`/ai/report-summary` 仅返回本地规则简评（绝不外发）、`/ai/classify-categories` 返回 `available: false`、`/ai/insight-intent` 忽略 `use_ai` 仅本地解析、`/ai/analyze-rules`、`/ai/shopping`、`/ai/inventory-item` 与 `/ai/budget-plan` 返回 `403`。
- `GET /api/v1/ai/providers` -> `{ "items": AIProvider[] }`（绝不回传明文 `api_key`，仅返回 `has_api_key: bool`、`api_key_preview: "sk-***1234"`，以及 `is_default`、`is_vision`、`allow_data_upload`、`allow_private_ip`）
- `POST /api/v1/ai/providers` -> `{ name, base_url, model, api_key, is_default, is_vision?, allow_data_upload, allow_private_ip }`。新服务商默认不发送账单内容，也不允许访问本机或内网地址；设置 `is_vision: true` 后，图片识别（支付截图、物品包装）优先使用该视觉模型，未设时自动复用默认服务商。
- `PUT /api/v1/ai/providers/:id`（`api_key` 为空字符串表示保留原密钥）
- `POST /api/v1/ai/providers/discover` -> `{ base_url, api_key?, provider_id?, kind?: "chat"|"all", allow_private_ip? }`，从兼容服务商的 `GET {base_url}/models` 获取 `{ "models": [{ "id": string, "name"?: string }] }`。`kind` 默认是 `chat`，兼容 Magpie 的服务商可用 `all` 查看全部类型。编辑已有服务商时，`api_key` 留空会复用已保存密钥，地址改变时不会复用旧密钥。
- `DELETE /api/v1/ai/providers/:id`
- `POST /api/v1/ai/providers/:id/test` -> `{ "ok": bool, "latency_ms": int, "message": string }`（失败时 `message` 返回不含密钥的安全诊断信息，如私网拦截、密钥无效、模型或地址不存在、请求限流、超时）
- `POST /api/v1/ai/quick-entry` -> `{ "text"?: string, "image_base64"?: string, "mime_type"?: "image/jpeg"|"image/png"|"image/webp"|"image/gif" }`（单接口 HTTP 请求体上限 `8 MB`，`mime_type` 兼容移动端 `image/jpg` / `image/pjpeg` 别名并归一化为 `image/jpeg`，也允许留空由服务端按魔数与真实解码校验位图格式与尺寸上限；解码后上限 `4 MB`，拒绝 `image/svg+xml`、伪造魔数与非法 base64 并返回 `400`）
  - Response `200`: `{ "source": "ai"|"local", "message"?: string, "draft": { "type": "expense"|"income"|"transfer", "amount_cents": int64, "occurred_on": "YYYY-MM-DD", "remark": string, "suggested_category_id": int64|null, "suggested_category_name": string, "suggested_account_id": int64|null, "suggested_account_name"?: string, "suggested_tags"?: string[], "confidence": float64 }, "drafts"?: Draft[] }`
  - 支持「一句话记多笔」并保持 100% 向后兼容：单笔场景省略 `drafts`，响应与既有结构完全一致；当本地解析或外部模型从一句话中识别出 `>= 2` 笔有效账单（每笔 `amount_cents` 严格整数分且 `> 0`，最多 20 笔）时，额外返回 `drafts` 数组并将首笔同步填入 `draft`。共享日期与账户自动继承到各笔。
  - 调用默认且已开启 `allow_data_upload` 的服务商时，自动传入当前账本分类白名单、未归档账户白名单与常用标签；视觉识别优先提取**实付金额**（兼容 `amount_yuan` 纯十进制精确转整数分，千分位须符合三位分组）、商户与核心商品摘要、支付账户、日期与最多 3 个推荐标签；剥离 `<think>` 推理块与 Markdown 代码围栏，仅采纳白名单内同类型分类与未归档账户（转账置空分类）。
  - 无外部 Provider、未开启 `allow_data_upload`、上游不支持视觉或解析失败时，不抛 `500`：图片请求在 `message` 返回不含密钥的安全诊断文案并回退本地解析；纯文本请求静默回退本地解析（省略 `message`）。
- `POST /api/v1/ai/classify-categories` -> `{ "type": "expense"|"income", "items": [{ "row_key": string, "text": string }] }` -> `{ "available": bool, "suggestions": [{ "row_key": string, "category_id": int64, "category_name": string, "confidence": float64 }], "message"?: string }`（只返回当前账本白名单内的分类建议，不参与账单重复判断，不直接写入交易；未配置默认服务商、未开启 `allow_data_upload` 或上游失败时，均返回 `available: false` 并在 `message` 给出安全诊断文案）
  - 每次 1–64 项，去除首尾空白后 `row_key` 必须非空且批内唯一，`text` 为 1–512 字符，非法返回 `400`。用户确认分析范围后，导入客户端仅处理微信或支付宝预检中 `ready` 且未分类的收支，按类型分组，每批最多 50 项。分类请求使用临时行键和过滤后的描述，不附加订单号、支付方式或账户信息。仅将用户逐项采纳的建议按原行键写入 `category_overrides`，随后重新预检。
  - 服务端用请求内临时编号替换原行键，过滤描述中可识别的订单号、数字、邮箱和支付信息。外部服务商接收收支类型、同类型分类白名单、临时编号及过滤后的描述。响应映射回原 `row_key`。自由文本仍可能含个人信息。

- `POST /api/v1/ai/report-summary`（只读）-> `{ "scope": "month"|"year", "month"?: "YYYY-MM", "year"?: "YYYY" }` -> `200 { "source": "ai"|"local", "scope": "month"|"year", "period": string, "headline": string, "highlights": string[], "suggestions": string[], "message"?: string }`。
- `POST /api/v1/ai/theme`（只读）-> `{ "prompt": string(1..200), "color_mode"?: "light"|"dark"|"system" }` -> `200 { "source": "ai"|"local", "theme": ColorTheme, "rationale": string, "message"?: string }`；未配置默认 AI 服务或远程调用失败时自动回退本地关键词协调色板，`ai_enabled=false` 时返回 `400`。
  - `scope="month"` 默认当月（禁止未来月份，非法返回 `400`），`scope="year"` 默认当年（合法范围 `0001–9999`，非法返回 `400`）。
  - 严格由后端先查出精确整数分 `*_cents` 统计汇总（总收入、总支出、净结余、环比/同比、Top 支出分类、预算执行与年度峰值月），**仅将脱敏汇总数字与分类占比喂给 AI**（绝不上传明细备注、商户或账户名）。当 `ai_enabled=false`、未配置默认服务商、未开启 `allow_data_upload`、无流水或上游失败时，自动降级为纯规则本地简评（`source: "local"`），不返回错误。
- `POST /api/v1/ai/analyze-rules` -> `{ "use_ai"?: bool, "allow_create_category"?: bool }` -> `200 { "source": "ai"|"local", "message"?: string, "analyzed_transactions": int, "uncategorized_count": int, "proposals": RuleProposal[] }`。`RuleProposal` 为 `{ pattern, field: "merchant"|"description", mode: "contains"|"exact", type: "expense"|"income", category_id: int64, category_name: string, new_category: { name, icon, type }|null, confidence: float64, reason: string, matched_uncategorized_count: int, matched_total_count: int, sample_remarks: string[] }`。扫描未分类及未覆盖高频商户并经脱敏处理；缺省参数读取当前账本偏好 `ai_auto_classify` 与 `ai_auto_create_category`；仅在 `use_ai=true` 且默认服务商允许上传时调用外部模型，失败自动降级本地智能引擎。

### 查账意图与商品识别
- `POST /api/v1/ai/insight-intent` -> `{ question: string, use_ai?: bool }` -> `200 { source: "local"|"ai", intent: Intent, message?: string }`。`Intent` 见第 8 节。请求体至多 4096 字节，问题去首尾空白后 1–200 字。支持单一时段的收支、结余和一个关键词，默认本月至今。支持今天、昨天、本周、上周、本月、上月、今年、去年、近 1–366 天和指定年月日。拒绝写入、未来日期和不支持的查询（`400`）。
- 默认本地解析。仅本次 `use_ai=true` 且默认服务商允许上传时发送原问题和固定语法，不附加账本数据。外部结果仅接受约定指标、相对时段和来自原文的关键词。显式时间优先。无授权、服务不可用或响应无效时尝试本地解析并附提示。
- `POST /api/v1/ai/shopping` -> `{ confirmed: true, provider_id, base_url, model, image_base64, mime_type }`。使用服务端默认视觉配置。未确认或未授权上传返回 `403`，提交的服务商 ID、地址或模型与当前配置不符返回 `409`。请求体和位图限制同 `/ai/quick-entry`，仅发送图片与固定提示，不附加分类、账户或库存。
- `POST /api/v1/ai/inventory-item`（只读，`8 MB` 上限）-> `{ "image_base64": string, "mime_type"?: string }` -> `200 { "name": string, "category": string, "unit": string, "quantity": number, "is_medicine": bool, "expires_on": string, "note": string }`。识别居家物品/日用品/药品包装图；仅发送图片与固定提示，未配置默认视觉模型或未开启 `allow_data_upload` 返回 `403`。
- `POST /api/v1/ai/budget-plan`（只读）-> `{ "month"?: "YYYY-MM", "strategy"?: "strict"|"balanced"|"relaxed" }` -> `200 { "source": "ai"|"local", "month": string, "strategy": string, "monthly_limit_cents": int64, "summary": string, "months_analyzed": int, "categories": [{ "category_id": int64, "category_name": string, "category_icon": string, "avg_spent_cents": int64, "limit_cents": int64, "reason": string }], "message"?: string }`。仅聚合近 3 个月分类月均支出、活跃订阅与储蓄目标余额（不发送明细备注），未配置外部模型或调用失败自动回退本地测算。
- 成功返回 `200 { merchant, occurred_on, amount_cents: int64|null, discount_cents, image_sha256, items: [{ name, quantity, unit, amount_cents: int64|null, category_name }] }`。日期不明返回空字符串。识别失败返回 `400`，可手工录入。图片不入库，核对后另调第 9 节的小票保存接口。

## 11. Backup & Restore
- 本节接口仅限所有者，作用于当前账本。客户端在确认前和提交前检查本机当前服务器、当前用户、当前账本的同步队列。正在同步、有待上传、冲突或失败记录，或无法核对队列时，不提交恢复或清空请求。该检查仅覆盖本机，其他设备需先各自同步，操作期间暂停其他页面记账。
- `GET /api/v1/backup/export` -> `200 { format: "sky-ledger-v2", schema_version: 1, book_id: string, exported_at: string, data: Record<string, object[]>, images: [{ item_id, mime_type, data, updated_at }], notification_channels: object[], duplicate_ignore_rules: object[] }`。每份仅含一个账本。AI 服务商和通知通道密钥脱敏，用户、会话、账本目录、成员授权、Webhook 令牌、远端配置和预检标识不导出。历史、票据和明细仍属敏感数据。
  - 按最终序列化字节数限制为 128 MiB，含 Base64 图片和 JSON 字段，等于上限可导出。超限返回 `413`，不发送附件。请使用完整数据库备份。
  - `data` 必含数组 `preferences`（恰好一行）、`accounts`、`categories`、`tags`、`transactions`、`requests`、`account_logs`、`templates`、`recurring`、`budgets`、`plans`、`lendings`、`records`、`inventory_items`、`batches`、`providers`。`data.import_batches` 为 `ImportBatchBackup[]`。V8 另按表名导出 `asset_rates`、`asset_fx`、`asset_events`、`bank_reports`、`bank_links`、`card_settings`、`transaction_files`、`transaction_history`、`budget_rollovers`、`savings_goals`、`savings_entries`、`subscriptions`、`category_rules`、`share_plans`、`share_receipts`、`shopping_receipts`、`transaction_splits` 数组。请原样传递归档字节，保留行内 JSON 文本和 64 位整数。
  - `ImportBatchBackup` 包含第 5 节的 `CsvBatch` 全部字段，另含 `details: string`，即行快照对象数组的 JSON 文本，须原样保留。每行含 `CsvPreviewRow` 字段及可选的 `order_id: string`、`fingerprint: string`、`undone: bool`。行快照另含可选字段 `sky_match_id?: int64`。仅标准 `sky` 来源且状态为 `duplicate` 的行须提供正整数 `sky_match_id`，其余来源或状态不得提供非零值，违反上述规则返回 `400`。该字段仅作历史核对证据，不作为撤销或恢复凭据。批内行号、行键各自唯一，已入账行须有交易 ID 和指纹，历史交易可能已删除。批次各计数须与行快照相符，`duplicated` 合计 `duplicate`、`recoverable` 和 `existing` 三种状态。
- `POST /api/v1/backup/restore` 接收导出 JSON（请求体上限 128 MiB），在单个事务内替换业务数据，返回 `200 { counts: Record<string, int> }`。保留当前登录密码，按 `(id, base_url)` 回填本机 AI 密钥，仅为相同 `(id, type)` 的通知通道回填本机凭据。备份中敏感字段只能为空字符串或省略。已配置凭据的通道若目标、收件人、账号、协议或私网权限等变化，拒绝复用并返回 `400`。
  - `book_id` 必须与当前账本 ID 完全一致，仅完全不含 V8 扩展表的旧备份可省略此字段并恢复到 `main`。账本不符返回 `400`。恢复不创建账本、不修改成员与登录会话，会清除该账本的 `sync_operations`。
  - 新归档总是输出 `images`、`notification_channels`、`duplicate_ignore_rules` 数组，`[]` 清空对应集合，显式 `null` 返回 `400`。旧归档缺少通知通道时保留本地通道，远端预览和恢复计数反映保留数量。旧归档缺少图片或忽略规则时按空数组处理。缺少的批次和扩展表按空数组恢复，覆盖本地同表数据，响应 `counts` 对应值为 0。未知表、表数组显式 `null`、非法批次计数或无效快照格式返回 `400`，整次恢复回滚。PostgreSQL 无法立即取得业务表写锁时返回 `409`。
  - 旧交易缺省补齐 `client_key=""`、`external_source=""`、`external_ref=""`、`suspect_of_id=null`、`refund_of_id=null`、`exclude_from_stats=false`。旧服务商缺省 `allow_data_upload=false`、`allow_private_ip=false`。
- 初始化与设置中的示例账本仅在客户端本地只读展示。兼容接口 `POST /api/v1/backup/seed-demo` 只允许在空账本写入 12 个月演示数据，返回 `200 { "ok": true, "months": 12, "transactions": int }`。已有业务数据（含归档账户、自定义分类或导入批次）返回 `409`，不清空数据。
- `POST /api/v1/backup/clear-data` -> 单事务清空当前账本的账务表、导入批次、同步操作及 V8 业务扩展表，保留用户、会话、账本目录、成员授权、偏好、AI 服务商与收支分类，返回 `200 { "ok": true }`。示例写入的空账本检查也覆盖 V8 业务扩展表。

### WebDAV 与 S3 远端备份

请求上限 12 KiB，成功均返回 `200`，禁止缓存。所有操作要求所有者会话和已配置的 `LEDGER_ENCRYPTION_KEY`。保存凭据要求通过 HTTPS 访问账本服务。远端始终必须为 HTTPS，禁止重定向。每个账本独立保存一份加密配置，清空或恢复业务数据时保留。

- `GET /api/v1/backup/remote/config` -> `Config = { revision: string, kind: "webdav"|"s3", endpoint: string, bucket: string, region: string, prefix: string, allow_private_ip: bool, secure_transport: bool }`。空 `revision` 表示未配置。只读 `secure_transport` 标识本次账本请求是否通过 TLS 或可信代理的 HTTPS。账号和凭据不回传。
- `PUT /api/v1/backup/remote/config` 提交除 `secure_transport` 外的全部字段及 `{ username, secret }`，每次重新输入，返回新 `Config`。WebDAV 填已有目录地址，其余桶、区域和前缀留空。S3 填服务根地址、桶、区域和可选相对前缀，路径式访问，账号与密钥对应 Access Key ID 和 Secret Access Key。`DELETE /api/v1/backup/remote/config` 提交 `{ revision }`，返回未配置状态，保留远端文件。
- `POST /api/v1/backup/remote/test`、`POST /api/v1/backup/remote/list`、`POST /api/v1/backup/remote/upload` 均传 `{ revision }`，依次返回 `{ ok: true }`、`{ items: RemoteFile[] }` 和 `RemoteFile = { name, exported_at, size_bytes, sha256 }`。测试仅验证可列目录。列表按时间倒序，只列本账本。上传当前服务器快照，JSON 和最终密文均不得超过 128 MiB。超限返回 `413`，不上传文件，建议完整数据库备份。`sha256` 为密文摘要。
- `POST /api/v1/backup/remote/preview` 提交 `{ revision, name }`，下载后校验摘要、认证解密、核对账本和格式，返回 `{ file: RemoteFile, book_id, counts: Record<string, int>, token, expires_at }`。仅保留当前配置最新预览，有效 10 分钟。
- `POST /api/v1/backup/remote/restore` 提交 `{ revision, name, token, confirm: true }`，须为发起预览的会话。重新下载核验，同事务消费令牌和恢复，返回 `{ counts: Record<string, int> }`。配置或本地数据变化、预览失效、重放返回 `409`。文件损坏、跨账本或缺少确认返回 `400`。远端文件不存在返回 `404`，超限 `413`，连接失败 `502`，请求超时 `504`。

### 本地 SQLite 快照（时光机）

所有接口仅限所有者会话并禁止缓存。快照文件通过 `VACUUM INTO` 原子生成于 `<dataDir>/snapshots/snap-<timestamp>-<reason>.db`（多账本隔离在 `<dataDir>/snapshots/<book_id>/`），自动保留最近 10 份并清理更早快照。

- `GET /api/v1/ops/snapshots` -> SQLite 返回 `200 { supported: true, items: SnapshotItem[] }`（按时间倒序），PostgreSQL 返回 `200 { supported: false, items: [] }`。`SnapshotItem = { id: string, reason: string, size_bytes: int64, created_at: string }`。
- `POST /api/v1/ops/snapshots` -> 可选请求体 `{ reason?: string }`（默认 `"manual"`，自动规范为小写字母/数字/连字符/下划线，最长 32 字符）。SQLite 返回 `201 SnapshotItem`；PostgreSQL 返回 `501`。
- `POST /api/v1/ops/snapshots/:id/restore` -> 校验快照完整性后，先自动创建一份 `pre-restore` 安全快照，再在单事务内恢复业务与配置数据（保留 `users` 与 `auth_sessions` 确保当前会话不中断），返回 `200 { ok: true, restored: SnapshotItem, safety_snapshot: SnapshotItem }`。快照不存在返回 `404`，标识无效或文件损坏返回 `400`，PostgreSQL 返回 `501`。
- `DELETE /api/v1/ops/snapshots/:id` -> 删除指定快照文件，返回 `200 { ok: true }`。不存在返回 `404`，标识无效返回 `400`，PostgreSQL 返回 `501`。

## 12. Notifications (多通道消息通知)
- 支持通道 `type` ∈ `wecom | dingtalk | feishu | email | wechat_mp | bark | webhook | telegram`；订阅事件 `events` ⊆ `budget_alert | inventory_expiry | liability_due | daily_summary`；`schedule_hour` ∈ `-1`（关闭自动推送）或 `0..23`。
- `NotificationChannel`: `{ "id", "type", "name", "enabled", "events": string[], "schedule_hour": int, "config": object, "has_secret": bool, "secret_preview": string, "last_status": ""|"sent"|"failed", "last_error": string, "last_sent_at": string, "created_at", "updated_at" }`。
  - 敏感字段（`webhook_url`、`secret`、`corp_secret`、`password`、`app_secret`、`push_token`、`device_key`、`bot_token`、`bearer_token`、`custom_headers`）读取时置空，更新时留空表示保留原密钥。
  - `wecom`：`mode: "webhook"`（`webhook_url`, `mention_all?`）或 `mode: "app"`（`corp_id`, `agent_id`, `corp_secret`, `to_user`）。
  - `dingtalk`：`webhook_url`, `secret?`（HMAC-SHA256 加签）。
  - `feishu`：`webhook_url`, `secret?`（秒级时间戳 + HMAC-SHA256 飞书签名校验）。
  - `email`：`smtp_host`, `smtp_port`, `use_tls`, `username?`, `password?`, `from_addr?`, `to_addrs`（逗号分隔）, `allow_private_ip?`（默认禁止访问本机/私网/链路本地/CGNAT 地址，显式设为 `true` 才放行）。
  - `wechat_mp`：`mode: "official"`（`app_id`, `app_secret`, `template_id`, `open_id`, `jump_url?`）或 `mode: "bridge"`（`bridge_provider`: `wxpusher|pushplus|serverchan`, `push_token`, `uid?`）。
  - `bark`：`server_url`（默认 `https://api.day.app`）, `device_key`, `group?`, `sound?`, `level?`。
  - `webhook`：`webhook_url`, `method`（`POST|GET`）, `bearer_token?`, `custom_headers?`, `body_template?`（支持 `{{title}}`/`{{content}}`/`{{event}}`/`{{timestamp}}`）, `allow_private_ip?`（默认禁止访问本机/私网/链路本地/CGNAT 地址，显式设为 `true` 才放行）。
  - `telegram`：`bot_token`（BotFather 令牌）, `chat_id`（数字 ID 或 `@channel`）, `api_base?`（可选自定义 HTTPS 反代域名，默认 `https://api.telegram.org`，强制 HTTPS 且禁止访问本机/私网/保留地址）。
- 实时通知仅在有匹配的已启用订阅时入队。预算检查、库存归零和周期执行通知随业务事务提交，回滚不投递。恢复或清空账本时在同一事务内丢弃旧账本的待处理任务。
- 后台进程启动后可继续领取已到期或租约过期的任务。投递失败退避重试，连续 8 轮失败转入 `dead`，后续同键事件可重新入队。外部服务已接收而本地尚未提交投递记录时中断，仍可能重发。
- 摘要巡检与实时预警：
  - `budget_alert` 同时检查月度总预算与分类预算（`>=85%` 接近上限、`>100%` 已超支）；记账突破 `100%` 实时异步推送（按「通道 + 事件键 + 当日」去重）。
  - 库存批次更新或删除导致总库存归零时自动置 `needs_restock = true`，并按日去重实时推送。
  - 周期记账后台自动执行成功后推送汇总通知（按日去重）。
- `GET /api/v1/notifications/channels` -> `{ "items": NotificationChannel[] }`
- `POST /api/v1/notifications/channels` -> `201 NotificationChannel`
- `PUT /api/v1/notifications/channels/:id` -> `200 NotificationChannel`
- `DELETE /api/v1/notifications/channels/:id` -> `200 { "ok": true }`
- `POST /api/v1/notifications/channels/:id/test` -> `{ "ok": bool, "latency_ms": int, "message": string }`
- `POST /api/v1/notifications/dispatch` -> `{ "total": int, "sent": int, "failed": int, "skipped": int }`
- `GET /api/v1/notifications/logs` -> `{ "items": NotificationLog[] }`（默认返回最近 `50` 条，支持 `?limit=1..200&status=sent|failed`，非法参数返回 `400`；库内审计留存最近 `1000` 条：`{ "id", "channel_id", "channel_name", "channel_type", "event", "title", "status", "error", "latency_ms", "created_at" }`）

## 13. Inbound Webhooks (快捷记账开放接口)
- `WebhookToken`: `{ "id", "name", "token_preview", "default_account_id", "enabled", "last_used_at", "use_count", "created_at" }`（数据库仅存 SHA-256 `token_hash`，明文 `sky_wh_...` 仅在创建响应返回一次）。
- `GET /api/v1/webhooks/tokens` -> `{ "items": WebhookToken[] }`
- `POST /api/v1/webhooks/tokens` -> `{ "name", "default_account_id"? }` -> `201 { "token": "sky_wh_...", "item": WebhookToken }`
- `PATCH /api/v1/webhooks/tokens/:id` -> `{ "name"?, "default_account_id"?, "enabled"? }` -> `200 WebhookToken`
- `DELETE /api/v1/webhooks/tokens/:id` -> `200 { "ok": true }`
- `POST /api/v1/webhooks/quick-record` (public, Token 鉴权：`Authorization: Bearer <token>` 或 `X-Webhook-Token: <token>`；不接受 URL 查询参数 Token；失败限流同登录接口 `429`)
  - 主账本可省略 `X-Book-ID`，子账本必须传 `X-Book-ID: <Book.id>`。令牌与账本不匹配返回 `401`。每进程每本账每枚令牌每分钟最多准入 60 次，含幂等重试和后续校验失败的请求。超限返回 `429` 和 `Retry-After`。`use_count` 仅计实际新增。
  - Request：自然语言 `{ "text": "午饭麻辣烫28元", "account_id"?, "account_name"?, "occurred_on"?, "tags"?, "client_key"?, "external_source"?, "external_ref"? }`、截屏/小票 AI 识图（JSON `{ "image_base64": "...", "mime_type"?: "image/jpeg", "text"?, ... }` 或 `multipart/form-data` 文件字段 `image`/`file` + 可选 `text`，单图 ≤ 4 MB，支持 JPG/PNG/WebP/GIF）或结构化直写 `{ "type"?: "expense"|"income"|"transfer", "amount_cents"?: int64, "amount"?: "28.50", "account_id"?, "account_name"?, "to_account_id"?, "category_id"?, "category_name"?, "occurred_on"?, "remark"?, "tags"?, "client_key"?, "external_source"?, "external_ref"? }`（支持 `Idempotency-Key`、`client_key`、`external_source` + `external_ref` 幂等去重）。
  - 显式账户 ID 必须为可用账户的正整数 ID。`account_name` 必须匹配可用账户，同名时须同时给出对应的 `account_id`。无匹配、名称有歧义或 ID 与名称不符返回 `400`。
  - 自然语言请求先查幂等键与外部单号，命中已有交易时 `source` 为 `local`，不再调用 AI。解析不占用数据库写事务，写入时重新核对令牌和重复交易。
  - Response `201`: `{ "ok": true, "source": "direct"|"ai"|"local", "transaction": Transaction }`
