# sky账本 V2 API Contract (`/api/v1`)

> 唯一事实源：Backend (Go)、Client (React 5 端) 与 Native Widgets (iOS SwiftUI / Android Kotlin) 必须严格对齐以下字段与类型。

## 通用约定
- **金额**：一律使用整数分 `int64`（字段名以 `_cents` 结尾），严禁浮点存储或运算。例如 `¥12.34` = `1234`。
- **日期/时间**：业务日期 `YYYY-MM-DD`，月份 `YYYY-MM`，年份 `YYYY`，创建/更新时间戳 RFC3339 (`2026-12-19T06:00:00Z`)。
- **错误响应**：HTTP 4xx/5xx，JSON `{ "error": { "code": string, "message": string } }`。
- **认证**：双模支持——同源 Web 使用 `HttpOnly; SameSite=Lax` Cookie `ledger_session`；Tauri/Capacitor/API 客户端使用 `Authorization: Bearer <token>`。`POST /auth/init` 与 `POST /auth/login` 同时写入 Cookie 并在 JSON 返回 `{ "token": string, "user": UserProfile }`。
- **幂等**：`POST /api/v1/transactions` 支持可选请求头 `Idempotency-Key` 或字段 `client_key` / `external_source` + `external_ref`（任一命中已存在交易即返回原记录且不重复扣款）。同步操作会持久化成功的 `op_id` 及请求摘要，重复提交相同操作返回首次结果。
- **乐观并发控制**：`PUT /api/v1/transactions/:id` 与 `DELETE /api/v1/transactions/:id` 支持 `base_updated_at`（请求体/查询参数）或请求头 `If-Unmodified-Since`；与服务端 `updated_at` 不一致时返回 `409 Conflict`。

## 1. Health & Auth
### `GET /api/v1/health` (public)
```json
{ "status": "ok", "version": "2.0.0", "schema_version": 6, "initialized": false, "db_driver": "postgres", "encryption_enabled": true }
```
注：`health.schema_version` 为数据库结构版本（当前 `6`）；JSON 备份文件的 `backup.schema_version` 仍保持 `1` 以兼容历史备份（恢复旧备份时自动补齐 `client_key=""`、`external_source=""`、`external_ref=""`、`suspect_of_id=null`、`refund_of_id=null`、`exclude_from_stats=false`）。

### `GET /api/v1/auth/status` (public)
```json
{ "initialized": true, "authenticated": false, "user": null, "db_driver": "postgres", "encryption_enabled": true }
```

### `POST /api/v1/auth/init` (public, only when `!initialized`)
Request: `{ "username": "Sky", "password": "string (>=6 chars)", "brand_title"?: "string (1..24 chars)" }`
Response `201`: `{ "token": "...", "user": { "id": 1, "username": "Sky", "display_name": "Sky", "created_at": "..." } }`
初始化时事务内预置纯 Lucide 图标名的常用收支分类（如 `utensils`、`car`、`shopping-bag`、`home`、`stethoscope`、`gamepad-2`、`graduation-cap`、`coffee`、`briefcase`、`gift`、`trending-up`）与默认偏好。

### `POST /api/v1/auth/login` (public)
Request: `{ "username": "Sky", "password": "..." }`
Response `200`: `{ "token": "...", "user": UserProfile }`
限流：同一 IP 在 5 分钟内连续失败 5 次返回 `429 Too Many Requests`（带 `Retry-After` 秒数），登录成功重置计数。

### `POST /api/v1/auth/logout` (public/auth)
Response `200`: `{ "ok": true }`

### `GET /api/v1/auth/profile` / `PUT /api/v1/auth/profile`
PUT Request: `{ "display_name": "Sky" }`
Response `200`: `UserProfile`

### `POST /api/v1/auth/password`
Request: `{ "current_password": "...", "new_password": "..." }`
Response `200`: `{ "ok": true, "token": "..." }`（递增 `epoch` 并同步签发新 Bearer Token）

### `GET /api/v1/auth/preferences` / `PUT /api/v1/auth/preferences`
```json
{
  "theme": "stone",
  "color_mode": "light",
  "accent": "emerald",
  "brand_mode": "both",
  "brand_title": "sky账本",
  "brand_icon": "bento",
  "nav_mode": "top",
  "rail_collapsed": false,
  "hide_amounts": false,
  "bento_widgets": ["monthly_flow", "budget", "spending", "recent", "net_worth", "accounts"],
  "inventory_card_style": "ambient",
  "inventory_bg_opacity": 20
}
```
枚举校验：`theme` ∈ `zinc|stone`；`color_mode` ∈ `dark|light|system`；`accent` ∈ `emerald|indigo|mono`；`brand_mode` ∈ `both|icon|text`；`brand_icon` 为预设图标 slug（默认 `bento`，小写字母/数字/`-`，最长 32）或安全位图 Data URL（`image/png`、`image/webp`、`image/jpeg`，解码后 `<= 24 KB`，拒绝 SVG）；`nav_mode` ∈ `top|rail`；`rail_collapsed` 为布尔值（默认 `false`）；`brand_title` 长度 1..24 字符；`inventory_card_style` ∈ `ambient|thumb|cover`（缺省回退 `ambient`）；`inventory_bg_opacity` 为整数 `8..34`（缺省回退 `20`）。可选 widget ID：`monthly_flow`, `budget`, `spending`, `recent`, `net_worth`, `accounts`, `inventory_alerts`, `liabilities_due`。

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
  "top_categories": [
    { "category_id": 1, "name": "居住", "icon": "home", "amount_cents": 408640, "percent": 58.1 }
  ],
  "recent_transactions": [
    { "id": 1, "type": "expense", "amount_cents": 3600, "occurred_on": "2026-12-19", "remark": "小区停车费", "category_name": "交通", "category_icon": "car", "account_name": "现金", "to_account_name": "" }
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
注：`budget.status` ∈ `unset|normal|near|over`（`>=85%` 为 `near`，`>100%` 为 `over`）；`savings_rate_bps` 为万分比（如 `65.75%` = `6575`）；`monthly_limit_cents == 0` 时 `status: "unset"`。

## 3. Accounts & Net Worth
- `Account` 类型枚举：`cash | bank | credit | wallet | investment | loan | other`。负债账户：`credit | loan`（余额 `balance_cents >= 0` 表示欠款，净值计算时计入 `total_liabilities_cents` 并相减！）。
- `GET /api/v1/accounts?include_archived=false` -> `{ "items": Account[], "net_worth": NetWorthSummary }`
- `POST /api/v1/accounts` -> `{ "name", "type", "icon", "initial_balance_cents", "credit_limit_cents", "note" }` -> `201 Account`
- `PUT /api/v1/accounts/:id` -> `{ "name", "type", "icon", "credit_limit_cents", "note", "is_archived", "sort_order" }` -> `200 Account`
- `DELETE /api/v1/accounts/:id` -> 若存在交易记录则返回 `409 Conflict`（引导归档）；否则 `200 { "ok": true }`
- `POST /api/v1/accounts/:id/adjust` -> `{ "target_balance_cents", "occurred_on", "remark" }` -> 事务内写入差额 `adjustment` 流水并返回最新 `Account`
- `GET /api/v1/accounts/logs?account_id=&page=1&page_size=20` -> `{ "items": AccountLog[], "total": int64, "page": int, "page_size": int }`
  - `AccountLog`: `{ "id", "account_id", "account_name", "transaction_id", "type", "delta_cents", "balance_after_cents", "occurred_on", "remark", "category_name", "category_icon", "created_at" }`
  - **关键不变量**：严格按 **`occurred_on DESC, id DESC`** 返回，且 `balance_after_cents` 按业务发生序 **`occurred_on ASC, id ASC`** 实时计算或重算（彻底消除补录旧账导致的物理现金负数假象！）；`delta_cents` 对资产账户为入正出负，对负债账户展示欠款变化（还款为负即欠款减少）。
- `GET /api/v1/net-worth` -> `{ "total_assets_cents", "total_liabilities_cents", "net_assets_cents", "lending_receivable_cents", "lending_payable_cents", "by_type": [{ "type", "balance_cents", "is_liability" }] }`

## 4. Catalog (Categories & Tags)
- `GET /api/v1/categories?type=expense|income` -> `{ "items": Category[] }` (`{ id, name, type, icon, sort_order, is_default }`)
- `POST /api/v1/categories` -> `{ name, type, icon, sort_order? }` -> `201 Category`
- `PUT /api/v1/categories/:id` -> `{ name, icon, sort_order }` -> `200 Category`
- `DELETE /api/v1/categories/:id` -> `200 { "ok": true }`（有关联交易时返回 `409`）
- `GET /api/v1/tags` -> `{ "items": Tag[] }` (`{ id, name }`)
- `POST /api/v1/tags` / `PUT /api/v1/tags/:id` / `DELETE /api/v1/tags/:id`

## 5. Ledger (Transactions, Templates, Recurring, CSV)
- `Transaction.type` ∈ `expense | income | transfer`
- `GET /api/v1/transactions?month=&start=&end=&type=&account_id=&category_id=&tag=&q=&min_amount_cents=&max_amount_cents=&page=1&page_size=30` -> `{ "items": Transaction[], "total": int64, "income_cents": int64, "expense_cents": int64, "page": int, "page_size": int }`（不传 `month`/`start`/`end` 即跨全历史检索；`min_amount_cents`/`max_amount_cents` 为非负整数分且 `min <= max`）
- `Transaction`: `{ id, type, amount_cents, account_id, account_name, to_account_id, to_account_name, category_id, category_name, category_icon, tags: string[], occurred_on, remark, client_key, external_source, external_ref, exclude_from_stats: bool, refund_of_id: int64|null, refunded_cents: int64, suspect_of_id: int64|null, created_at, updated_at }`
- **统计与冲减不变量**：`exclude_from_stats: true` 仍真实变动账户余额，但不计入收支汇总、趋势、分类统计、预算与预算预警；`refund_of_id != null` 的交易必须为 `type: "income"` 且 `category_id: null`（保证 `t.type = k.type` 全局不变量），账户余额按入账增加（负债账户减欠款），不计入 `income_cents`，而是等额冲减净 `expense_cents` 与原支出分类统计/预算，查询自动继承原支出的 `category_name` / `category_icon`。
- `POST /api/v1/transactions` -> `{ type, amount_cents, account_id, to_account_id?, category_id?, tags?, occurred_on, remark?, client_key?, external_source?, external_ref?, exclude_from_stats?, refund_of_id?, force_duplicate? }`（支持 `Idempotency-Key`、`client_key`、`external_source` + `external_ref` 硬去重，以及 ±1 天同额/同账户/备注相似软查重标记 `suspect_of_id`；关联退款跳过软查重并校验剩余可退额）-> `201 Transaction`
- `PUT /api/v1/transactions/:id` -> 支持 `base_updated_at`（请求体或查询参数）/ `If-Unmodified-Since` 乐观锁（过期返回 `409 Conflict`；同秒连续修改自动递增 `updated_at` 1 秒以保证 RFC3339 兼容且不丢冲突检测）；事务内回滚原账目影响并重算新账目影响，保留原有 `client_key` / `suspect_of_id`，`external_source` / `external_ref` 为空时保留原值、非空时更新 -> `200 Transaction`
- `DELETE /api/v1/transactions/:id` -> 支持 `If-Unmodified-Since` / `?base_updated_at=` 乐观锁（过期返回 `409 Conflict`）；事务内回滚账户余额、写 `account_logs` 并清理关联 `requests` 幂等记录 -> `200 { "ok": true }`
- `GET /api/v1/transactions/duplicates` -> `{ "items": [{ "transaction": Transaction, "original": Transaction, "reason": string }] }`
- `POST /api/v1/transactions/:id/resolve-duplicate` -> `{ "action": "merge"|"keep"|"ignore_rule" }` -> `200 { "ok": true, "transaction": Transaction, "rule"?: DuplicateIgnoreRule }`（`merge` 按升序锁住原记录与重复记录避免 PG 死锁，拼接不同非空备注（`原 / 新`，最多 200 字符）、合并标签并在原记录为空时回填 `external_ref`，再删除重复记录回滚余额；`keep` 仅清除 `suspect_of_id`；`ignore_rule` 清除当前及同类待确认项的 `suspect_of_id` 并写入 `duplicate_ignore_rules` 规则：非空备注按 `type + amount_cents + 小写去空白 remark` 匹配，空备注按 `type + account_id + amount_cents` 匹配）
- `GET /api/v1/transactions/duplicate-ignore-rules` -> `{ "items": [{ "id": int64, "type": "expense"|"income"|"transfer", "account_id": int64, "account_name": string, "amount_cents": int64, "remark": string, "created_at": string }] }`
- `DELETE /api/v1/transactions/duplicate-ignore-rules/:id` -> `200 { "ok": true }`
- `POST /api/v1/transactions/sync` -> `{ "operations": [{ "op_id": string, "action": "create"|"update"|"delete", "transaction_id"?: int64, "client_key"?: string, "base_updated_at"?: string, "force"?: bool, "payload"?: Input }] }`（单次最多 100 条、拒绝重复 `op_id`，成功结果持久化并按请求摘要校验重放，逐条 `SAVEPOINT` 隔离；`force: true` 仅绕过 `update`/`delete` 乐观锁，`create` 去重覆写使用 `payload.force_duplicate`；`update` 目标已删返回 `status: "conflict"` 且不含 `server_transaction`；`delete` 目标已删幂等返回 `status: "applied"`）-> `200 { "results": [{ "op_id": string, "status": "applied"|"duplicate_ignored"|"conflict"|"error", "message"?: string, "transaction"?: Transaction, "server_transaction"?: Transaction }] }`
- `POST /api/v1/transactions/batch-delete` -> `{ "ids": int64[] }` -> `200 { "deleted": int }`
- `POST /api/v1/transactions/batch-update` -> `{ "ids": int64[], "account_id"?: int64, "category_id"?: int64, "clear_category"?: bool, "add_tags"?: string[], "remove_tags"?: string[], "exclude_from_stats"?: bool }` -> `200 { "updated": int }`（单事务最多 200 笔，若改账户则自动重算涉及账户余额并校负债非负；若改分类则拒绝混合类型/转账/退款）
- `POST /api/v1/transactions/import/csv` -> `{ "csv_content": string, "default_account_id": int64, "auto_match_account"?: bool, "skip_manual_duplicates"?: bool, "dry_run"?: bool, "force_row_keys"?: string[], "category_overrides"?: { [row_key: string]: int64 } }` -> `200 { "dry_run"?: bool, "ready_count"?: int, "imported": int, "skipped": int, "duplicated"?: int, "matched_accounts"?: int, "source"?: "sky"|"wechat"|"alipay", "account_breakdown"?: [{ "account_id": int64, "account_name": string, "count": int, "amount_cents": int64 }], "preview_rows"?: [{ "row_key": string, "occurred_on": string, "type": string, "amount_cents": int64, "remark": string, "pay_method": string, "account_name": string, "category_id"?: int64, "category_name": string }], "conflicts"?: [{ "row_key": string, "occurred_on": string, "type": string, "amount_cents": int64, "remark": string, "pay_method": string, "account_name": string, "existing_id": int64, "existing_remark": string, "existing_account_name": string, "score": int, "reason": string }], "errors": string[] }`（自动识别标准 `sky-ledger.csv`、微信支付账单明细及支付宝交易明细；标准 `sky-ledger.csv` 含 `exclude_from_stats`、`tx_id`、`refund_of_tx_id` 列，导出后重新导入按文件内 `tx_id` 映射还原退款关联，非法布尔值或无法解析的 `refund_of_tx_id` 返回行级错误；`dry_run` 只读预检返回分流统计、可选分类状态与撞车清单，`force_row_keys` 放行用户确认保留的疑似撞车项；哈希分桶一对一槽位守恒并锁定 `bill:reconciled:<id>` 防跨账单重复抵消，分类覆盖只在去重判定后应用）
- `GET /api/v1/transactions/export/csv?start=&end=` -> `text/csv` attachment
- `GET|POST /api/v1/templates`, `POST /api/v1/templates/:id/apply`, `DELETE /api/v1/templates/:id`
- `GET|POST|PUT /api/v1/recurring`, `POST /api/v1/recurring/:id/execute`, `POST /api/v1/recurring/run-due`, `DELETE /api/v1/recurring/:id`（规则支持可选字段 `auto_enabled: bool`、`next_run_on: "YYYY-MM-DD"`、`last_run_on?: "YYYY-MM-DD"`，后台 15 分钟调度器自动执行到期规则并推进 `next_run_on`；自动执行与手动执行均设置 `force_duplicate`，固定周期消费不误报疑似重复）

## 6. Budgets
- `GET /api/v1/budgets?month=YYYY-MM` -> `{ "month", "monthly": { "id", "limit_cents", "spent_cents", "remaining_cents", "usage_percent", "month_progress_percent", "days_remaining", "daily_available_cents", "status" }, "categories": [{ "id", "category_id", "category_name", "category_icon", "limit_cents", "spent_cents", "remaining_cents", "usage_percent", "status" }] }`
- `PUT /api/v1/budgets/monthly` -> `{ "month": "YYYY-MM", "limit_cents": int64 }`
- `PUT /api/v1/budgets/categories` -> `{ "month": "YYYY-MM", "category_id": int64, "limit_cents": int64 }`
- `DELETE /api/v1/budgets/:id` -> `200 { "ok": true }`

## 7. Liabilities & Lendings (二合一精简版)
- `GET /api/v1/liabilities/overview` -> `{ "active_plans_count", "total_remaining_debt_cents", "monthly_due_cents", "receivable_cents", "payable_cents" }`
- `GET|POST /api/v1/liabilities/plans` -> 分期计划与还款提醒 (`{ id, name, account_id, account_name, total_cents, remaining_cents, installment_cents, total_periods, paid_periods, due_day, next_due_date, status, note }`)
- `PUT|DELETE /api/v1/liabilities/plans/:id`
- `POST /api/v1/liabilities/plans/:id/pay` -> `{ "amount_cents", "from_account_id", "occurred_on", "remark" }`（事务内扣减付款账户、增加期数/扣减待还，并可写入支出或转账流水）
- `GET|POST /api/v1/liabilities/lendings` -> `{ id, direction: "lent"|"borrowed", counterparty, principal_cents, remaining_cents, due_date, status: "open"|"settled", note, records: LendingRecord[] }`
- `PUT|DELETE /api/v1/liabilities/lendings/:id`
- `POST /api/v1/liabilities/lendings/:id/repay` -> `{ "amount_cents", "account_id", "occurred_on", "remark" }`

## 8. Analytics
- `GET /api/v1/analytics/overview?period=month|year&value=YYYY-MM|YYYY` -> `{ "period", "value", "income_cents", "expense_cents", "balance_cents", "savings_rate_bps", "tx_count", "prev_income_cents", "prev_expense_cents" }`
- `GET /api/v1/analytics/categories?period=month|year&value=...&type=expense|income` -> `{ "total_cents", "items": [{ "category_id", "name", "icon", "amount_cents", "percent", "tx_count" }] }`（跨月退款导致某支出分类净额为负时保留该分类项，`amount_cents < 0` 且 `percent: 0`，确保 `sum(items.amount_cents) == total_cents == overview.expense_cents`；正支出分类 `percent` 按正支出合计归一化）
- `GET /api/v1/analytics/trend?period=month|year&value=...` -> `{ "items": [{ "label": "2026-12-01" | "2026-01", "income_cents", "expense_cents", "balance_cents", "tx_count" }] }`
- `GET /api/v1/analytics/net-worth-history?period=month|year&value=YYYY-MM|YYYY` -> `{ "period": "month"|"year", "value": string, "start_net_cents": int64, "end_net_cents": int64, "change_cents": int64, "items": [{ "label": "YYYY-MM-DD"|"YYYY-MM", "assets_cents": int64, "liabilities_cents": int64, "net_assets_cents": int64 }] }`（基于未归档账户 `is_archived=0` 的 `initial_balance_cents` 与截至各统计点累计 `account_logs.delta_cents` 精确重建，不含无历史时间戳的借贷 `lendings` 余额；`exclude_from_stats: true` 真实影响账户余额故自然反映在净资产曲线中；负债账户余额为正向欠款，`net_assets_cents = assets_cents - liabilities_cents`）
- `GET /api/v1/analytics/tags?period=month|year&value=YYYY-MM|YYYY&type=expense|income` -> `{ "total_cents": int64, "items": [{ "tag": string, "amount_cents": int64, "percent": float64, "tx_count": int64 }] }`（排除 `exclude_from_stats=1`；`type=income` 仅统计普通收入排除退款；`type=expense` 统计普通支出并按退款冲减，退款自身无标签时自动继承原支出标签，单笔交易内重复标签去重计数；跨月负净额标签保留且 `percent: 0`，正数标签 `percent` 按正额合计归一化）

## 9. Inventory (7 天临期边界 + 药箱 + 待买清单 + 条码)
- 批次状态由服务端按业务日 `today` 实时计算：`status` ∈ `expired` (`expires_on < today`) | `expiring_soon` (`0 <= days <= 7`) | `future` (`days > 7`) | `no_expiry` (`expires_on == ""`)。
- `GET /api/v1/inventory?tab=all|medicine|expiring|restock&q=` -> `{ "items": InventoryItem[], "counts": { "all", "medicine", "expiring", "expired", "restock" } }`
- `InventoryItem`: `{ id, name, category, is_medicine, barcode, unit, needs_restock, snoozed_until, note, image_url, total_quantity, earliest_expiry, urgency_status, batches: InventoryBatch[] }`
- `InventoryBatch`: `{ id, item_id, quantity, unit, opened_on, expires_on, days_until_expiry, status, location, note }`
- `POST /api/v1/inventory/items` -> `{ name, category, is_medicine, barcode?, unit?, needs_restock?, note?, initial_batch?: { quantity, opened_on?, expires_on?, location?, note? } }`
- `PUT|DELETE /api/v1/inventory/items/:id`
- `GET /api/v1/inventory/items/:id/image` -> 返回图片二进制流，携带 `ETag`、`Cache-Control: private, max-age=31536000, immutable`、`X-Content-Type-Options: nosniff`，匹配 `If-None-Match` 时返回 `304`。
- `PUT /api/v1/inventory/items/:id/image` -> `{ "image_base64": string, "mime_type"?: string }`（解码后 `<= 256 KB`，服务端按魔数校验 `image/webp | image/jpeg | image/png`）-> `200 InventoryItem`
- `DELETE /api/v1/inventory/items/:id/image` -> `200 InventoryItem`
- `POST /api/v1/inventory/items/:id/restock` -> `{ quantity, unit?, opened_on?, expires_on?, location?, note? }`（同一事务新增批次 + 将 `needs_restock = false`！）
- `PATCH /api/v1/inventory/batches/:id` -> `{ quantity?, opened_on?, expires_on?, location?, note? }`（支持数量步进，归零可选自动标记待买）
- `DELETE /api/v1/inventory/batches/:id`
- `POST /api/v1/inventory/items/:id/snooze` -> `{ "hours": 24 }`（将 `snoozed_until` 设为当前时间 + 24h）

## 10. AI Quick Entry (支持外部 OpenAI 兼容 API + 本地智能中文兜底)
- `GET /api/v1/ai/providers` -> `{ "items": AIProvider[] }`（绝不回传明文 `api_key`，仅返回 `has_api_key: bool`、`api_key_preview: "sk-***1234"`，以及 `allow_data_upload`、`allow_private_ip`）
- `POST /api/v1/ai/providers` -> `{ name, base_url, model, api_key, is_default, allow_data_upload, allow_private_ip }`。新服务商默认不发送账单内容，也不允许访问本机或内网地址。
- `PUT /api/v1/ai/providers/:id`（`api_key` 为空字符串表示保留原密钥）
- `POST /api/v1/ai/providers/discover` -> `{ base_url, api_key?, provider_id?, kind?: "chat"|"all", allow_private_ip? }`，从兼容服务商的 `GET {base_url}/models` 获取 `{ "models": [{ "id": string, "name"?: string }] }`。`kind` 默认是 `chat`，兼容 Magpie 的服务商可用 `all` 查看全部类型。编辑已有服务商时，`api_key` 留空会复用已保存密钥，地址改变时不会复用旧密钥。
- `DELETE /api/v1/ai/providers/:id`
- `POST /api/v1/ai/providers/:id/test` -> `{ "ok": bool, "latency_ms": int, "message": string }`（失败时 `message` 返回不含密钥的安全诊断信息，如私网拦截、密钥无效、模型或地址不存在、请求限流、超时）
- `POST /api/v1/ai/quick-entry` -> `{ "text"?: string, "image_base64"?: string, "mime_type"?: "image/jpeg"|"image/png"|"image/webp"|"image/gif" }`（单接口 HTTP 请求体上限 `8 MB`，`mime_type` 兼容移动端 `image/jpg` / `image/pjpeg` 别名并归一化为 `image/jpeg`，也允许留空由服务端按魔数与真实解码校验位图格式与尺寸上限；解码后上限 `4 MB`，拒绝 `image/svg+xml`、伪造魔数与非法 base64 并返回 `400`）
  - Response `200`: `{ "source": "ai"|"local", "message"?: string, "draft": { "type": "expense"|"income"|"transfer", "amount_cents": int64, "occurred_on": "YYYY-MM-DD", "remark": string, "suggested_category_id": int64|null, "suggested_category_name": string, "suggested_account_id": int64|null, "suggested_account_name"?: string, "suggested_tags"?: string[], "confidence": float64 } }`
  - 调用默认且已开启 `allow_data_upload` 的服务商时，自动传入当前账本分类白名单、未归档账户白名单与常用标签；视觉识别优先提取**实付金额**（兼容 `amount_yuan` 纯十进制精确转整数分，千分位须符合三位分组）、商户与核心商品摘要、支付账户、日期与最多 3 个推荐标签；剥离 `<think>` 推理块与 Markdown 代码围栏，仅采纳白名单内同类型分类与未归档账户（转账置空分类）。
  - 无外部 Provider、未开启 `allow_data_upload`、上游不支持视觉或解析失败时，不抛 `500`：图片请求在 `message` 返回不含密钥的安全诊断文案并回退本地解析；纯文本请求静默回退本地解析（省略 `message`）。
- `POST /api/v1/ai/classify-categories` -> `{ "type": "expense"|"income", "items": [{ "row_key": string, "text": string }] }` -> `{ "available": bool, "suggestions": [{ "row_key": string, "category_id": int64, "category_name": string, "confidence": float64 }], "message"?: string }`（只返回当前账本白名单内的分类建议，不参与账单重复判断，不直接写入交易；未配置默认服务商、未开启 `allow_data_upload` 或上游失败时，均返回 `available: false` 并在 `message` 给出安全诊断文案）

## 11. Backup & Restore
- `GET /api/v1/backup/export` -> 导出全量 JSON 快照（`{ "format": "sky-ledger-v2", "schema_version": 1, "exported_at": "...", "data": { ... }, "images"?: [{ "item_id", "mime_type", "data", "updated_at" }], "notification_channels"?: [...], "duplicate_ignore_rules"?: [...] }`；`notification_channels` 脱敏所有密钥字段）
- `POST /api/v1/backup/restore` -> 接收导出 JSON（兼容无 `images` / 无 `notification_channels` / 无 `duplicate_ignore_rules` 的旧备份），校验格式与版本后在**单个数据库事务内原子替换用户全部账务数据**（保留当前登录密码，按 `(id, type)` 回填本机原有通知密钥），返回各表导入计数。
- `POST /api/v1/backup/seed-demo` -> 单事务重置业务账务表并填充过去 12 个月（截至今日）严格平账的演示数据（保留 `users`、`preferences` 与 `providers`），返回 `{ "ok": true, "months": 12, "transactions": int }`。
- `POST /api/v1/backup/clear-data` -> 单事务清空业务账务表（保留 `users`、`preferences`、`providers` 与默认收支分类），返回 `{ "ok": true }`。

## 12. Notifications (多通道消息通知)
- 支持通道 `type` ∈ `wecom | dingtalk | feishu | email | wechat_mp | bark | webhook`；订阅事件 `events` ⊆ `budget_alert | inventory_expiry | liability_due | daily_summary`；`schedule_hour` ∈ `-1`（关闭自动推送）或 `0..23`。
- `NotificationChannel`: `{ "id", "type", "name", "enabled", "events": string[], "schedule_hour": int, "config": object, "has_secret": bool, "secret_preview": string, "last_status": ""|"sent"|"failed", "last_error": string, "last_sent_at": string, "created_at", "updated_at" }`。
  - 敏感字段（`webhook_url`、`secret`、`corp_secret`、`password`、`app_secret`、`push_token`、`device_key`、`bearer_token`）读取时置空，更新时留空表示保留原密钥。
  - `wecom`：`mode: "webhook"`（`webhook_url`, `mention_all?`）或 `mode: "app"`（`corp_id`, `agent_id`, `corp_secret`, `to_user`）。
  - `dingtalk`：`webhook_url`, `secret?`（HMAC-SHA256 加签）。
  - `feishu`：`webhook_url`, `secret?`（秒级时间戳 + HMAC-SHA256 飞书签名校验）。
  - `email`：`smtp_host`, `smtp_port`, `use_tls`, `username?`, `password?`, `from_addr?`, `to_addrs`（逗号分隔）, `allow_private_ip?`（默认禁止访问本机/私网/链路本地/CGNAT 地址，显式设为 `true` 才放行）。
  - `wechat_mp`：`mode: "official"`（`app_id`, `app_secret`, `template_id`, `open_id`, `jump_url?`）或 `mode: "bridge"`（`bridge_provider`: `wxpusher|pushplus|serverchan`, `push_token`, `uid?`）。
  - `bark`：`server_url`（默认 `https://api.day.app`）, `device_key`, `group?`, `sound?`, `level?`。
  - `webhook`：`webhook_url`, `method`（`POST|GET`）, `bearer_token?`, `custom_headers?`, `body_template?`（支持 `{{title}}`/`{{content}}`/`{{event}}`/`{{timestamp}}`）, `allow_private_ip?`（默认禁止访问本机/私网/链路本地/CGNAT 地址，显式设为 `true` 才放行）。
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
  - Request：自然语言 `{ "text": "午饭麻辣烫28元", "account_id"?, "occurred_on"?, "tags"?, "client_key"?, "external_source"?, "external_ref"? }` 或结构化直写 `{ "type"?: "expense"|"income"|"transfer", "amount_cents"?: int64, "amount"?: "28.50", "account_id"?, "account_name"?, "to_account_id"?, "category_id"?, "category_name"?, "occurred_on"?, "remark"?, "tags"?, "client_key"?, "external_source"?, "external_ref"? }`（支持 `Idempotency-Key`、`client_key`、`external_source` + `external_ref` 幂等去重）。
  - Response `201`: `{ "ok": true, "source": "direct"|"ai"|"local", "transaction": Transaction }`
