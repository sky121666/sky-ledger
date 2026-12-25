# skyledger CLI & 内置 MCP Server

`skyledger` 是 `sky-PersonalLedger` 的官方轻量命令行工具与内置 MCP Server。MCP 协议层直接集成官方 `github.com/modelcontextprotocol/go-sdk`，所有金额严格遵循契约以整数分（`*_cents`）传递，默认输出稳定 JSON。

## 编译安装

```bash
cd backend
go build -o /usr/local/bin/skyledger ./cmd/skyledger
```

或仅编译到临时路径试用：

```bash
cd backend
go build -o /tmp/skyledger ./cmd/skyledger
```

## 配置与鉴权

支持配置文件 `~/.config/skyledger/config.json`（自动以 `0600` 权限写入）与环境变量（环境变量优先级高于配置文件）：

| 环境变量 | 配置文件字段 | 说明 |
| --- | --- | --- |
| `SKYLEDGER_URL` | `url` | 账本服务地址，如 `http://127.0.0.1:8080` |
| `SKYLEDGER_TOKEN` | `token` | Bearer 会话令牌 |
| `SKYLEDGER_BOOK` | `book` | 账本 ID（通过 `X-Book-ID` 请求头传递，默认 `main`） |
| `SKYLEDGER_CONFIG` | - | 可选，自定义配置文件路径 |

登录并保存会话令牌：

```bash
skyledger auth login \
  --url http://127.0.0.1:8080 \
  --username Sky \
  --password 'your-password'

skyledger auth status
```

## CLI 常用命令

### 只读查询

```bash
# 当月/指定月财务概览（调用 /api/v1/widgets/bundle）
skyledger summary
skyledger summary --month 2026-12

# 账户与净资产、分类、预算、账本列表
skyledger accounts
skyledger accounts --include-archived
skyledger categories --type expense
skyledger budgets --month 2026-12
skyledger books

# 交易列表检索
skyledger tx list --from 2026-12-01 --to 2026-12-31 --q 咖啡 --tag 工作 --limit 20

# 统计分析（overview / trend / yearly）
skyledger analytics overview --month 2026-12
skyledger analytics trend --year 2026
skyledger analytics yearly --year 2026

# AI 自然语言解析（调用 /api/v1/ai/quick-entry，仅返回草稿不入库）
skyledger ai parse "今天午饭花了 35 元，支付宝支付"
```

### 受控记账写入（默认 Dry-Run）

`tx add` **默认处于 dry-run 模式**，仅校验参数并输出预览 payload，不会向服务端发起写入请求；仅显式传入 `--confirm` 时才会自动生成 `Idempotency-Key` 并调用 `POST /api/v1/transactions`。工具不暴露清空、重置或删除账本等破坏性操作。

```bash
# 1. 预览（不写库）
skyledger tx add \
  --type expense \
  --amount-cents 3500 \
  --account-id 1 \
  --category-id 2 \
  --note "午饭" \
  --date 2026-12-25

# 2. 确认写入（自动携带 Idempotency-Key）
skyledger tx add \
  --type expense \
  --amount-cents 3500 \
  --account-id 1 \
  --category-id 2 \
  --note "午饭" \
  --date 2026-12-25 \
  --confirm
```

## 内置 MCP Server（`skyledger mcp`）

`skyledger mcp` 基于官方 `github.com/modelcontextprotocol/go-sdk` 通过标准输入输出（stdio）提供 MCP 服务，暴露 8 个工具：

| 工具名 | 说明 |
| --- | --- |
| `ledger_summary` | 查询月度总览、预算状态、净资产与近期流水 |
| `ledger_accounts` | 查询账户列表与净资产 |
| `ledger_budgets` | 查询月度总预算与分类预算 |
| `ledger_transactions` | 按日期、关键词、标签、类型检索交易 |
| `ledger_analytics` | 查询 `overview` / `trend` / `yearly` 统计报表 |
| `ledger_books` | 查询可用账本列表 |
| `ledger_ai_parse` | 将自然语言解析为结构化记账草稿 |
| `ledger_add_transaction` | 新增交易（默认 `confirm: false` 仅预览，需显式 `confirm: true` 才携带 `Idempotency-Key` 写入） |

### 在 Antigravity / Claude Desktop / Cursor 中接入

先确保已编译 `skyledger` 并通过 `skyledger auth login` 保存配置（或在 `env` 中直接提供环境变量），然后在客户端的 MCP 配置文件中加入：

```json
{
  "mcpServers": {
    "skyledger": {
      "command": "/usr/local/bin/skyledger",
      "args": ["mcp"],
      "env": {
        "SKYLEDGER_URL": "http://127.0.0.1:8080",
        "SKYLEDGER_TOKEN": "your-bearer-token",
        "SKYLEDGER_BOOK": "main"
      }
    }
  }
}
```

- **Antigravity**：在 MCP Servers 配置中粘贴上述 `skyledger` 条目。
- **Claude Desktop**：添加到 `~/Library/Application Support/Claude/claude_desktop_config.json`（macOS）。
- **Cursor**：添加到 `~/.cursor/mcp.json` 或项目根目录 `.cursor/mcp.json`。
- 如已使用 `skyledger auth login` 将凭据写入 `~/.config/skyledger/config.json`，`env` 字段可省略。
