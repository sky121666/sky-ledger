# AI、快捷记账 Webhook 与多通道通知指南

## 开始前先确认账本

所有者在「功能中心 → 账本与成员」（`#/tools/books`）切换账本后，再配置该账本的 AI 服务商、Webhook 令牌和通知渠道。切换只影响当前标签页。自动化请求需要自行选择目标账本，浏览器当前显示的账本不会改变已部署的自动化脚本。

调用登录后接口时，从 `GET /api/v1/books` 读取 `items[].id`，并在后续请求中携带 `X-Book-ID`。可同时发送 `X-Expected-User`，取登录返回的 `user.id`，防止切换身份后沿用旧页面请求。家庭成员的「只读」和「可记账」角色均不能管理这些集成。详见 [API 契约](../contracts/api-contract.md)。

## 1. AI 服务商与局域网模型（Magpie / Ollama / OpenAI 兼容）

进入「设置 → AI 快记」新增或编辑服务商。服务商不可用时，快记仍可在本地解析输入的文字。图片识别需要支持视觉输入的默认模型。

### 双安全开关

| 开关 | 字段 | 默认 | 说明 |
| :--- | :--- | :--- | :--- |
| **允许发送账单内容** | `allow_data_upload` | 关闭 | 关闭时仅走本地解析，不向该服务商发送文本或小票图片 |
| **允许访问本机或内网地址** | `allow_private_ip` | 关闭 | 默认拦截回环、私网、链路本地与 CGNAT 地址；仅连接 Magpie、Ollama 等局域网服务时开启 |

### 在线模型获取

1. 填写兼容服务地址（如 `https://api.deepseek.com/v1` 或 `http://192.168.1.x:3425/v1`）。
2. 若地址位于本机或内网，先打开「允许访问本机或内网地址」。
3. 填写 API Key（编辑已有服务商且未改地址时，留空自动复用已保存密钥）。
4. 选择范围并点击「获取」：
   - **`文本模型`**（默认）：请求 `GET {base_url}/models`，适用于账单快记与分类。
   - **`全部类型`**：请求 `GET {base_url}/models?kind=all`，兼容 Magpie 完整目录（可能含图像/语音/Embedding 等不适合分类的模型）。
5. 从完整可滚动选择器挑选模型，或直接在输入框手动填写（部分服务商隐藏或关闭的模型不会出现在返回目录）。

> **容器网络提示**：若 sky账本运行在 Docker 服务器，而 Magpie / Ollama 运行在你的个人电脑或另一台主机，服务地址必须填写服务器可达的局域网 IP（如 `http://192.168.1.x:3425/v1`），不能填写 `127.0.0.1`。

### 小票与支付截图

在「记一笔 → AI 一句话 / 小票识别」中选图、拖入文件或粘贴截图。客户端接受最大 15 MiB 的 JPEG、PNG、WebP 或 GIF，压缩后的图片上限为 1.5 MiB。

点击「识别」前请核对默认服务商。「允许发送账单内容」开启时，请求会包含图片、补充文字及用于匹配的分类、账户和标签。识别失败时可按提示检查模型或手动填写。识别成功后，核对实付金额和付款账户，再点「回填」和「保存」。

「隐藏金额」只遮蔽界面中的内容。发送前请裁掉图片中无关的姓名、地址和支付信息。单纯在「交易附件」中保存票据不会请求外部识别服务。

### 商品小票与自然语言查账

- 在「功能中心 → 小票商品识别」可手填或识图。识图前核对服务商和模型并确认本次发送。服务端只向获授权的当前默认服务商发送图片和固定提示。识别后检查行金额是否已含数量、是否已扣行优惠，整单优惠只扣一次。图片不随购物记录保存，如需留存原件请另加交易附件。
- 「智能查账与月报」默认在本地解析。试问“上个月外卖花了多少钱”或“最近 15 天收入多少”。只在本次选择 AI 且默认服务商允许上传时发送问题原文及固定语法。金额和明细由当前账本计算。问题本身可能含有个人信息。
- 商户规则在本地匹配。指定分类优先，已拆分交易不会出现在未分类历史预览中。修改规则后，已记流水不会自动改动。

### 导入时的 AI 辅助分类

微信、支付宝账单预检后，在「AI 辅助分类」核对分析范围。只处理待入账且未分类的收支，按收支类型分组，每批最多 50 项。确认后，默认服务商会收到同类型分类清单、收支类型、临时行号及过滤后的商户和商品描述。自由文本仍可能含个人信息。逐项采纳需要的建议，重新预检并确认后才入账。分类建议不改变重复判断。

### 超时与解析容错

- 分场景超时：连通探测 `20s`、文本快记 `20s`、小票图片识别 `30s`、CSV 批量分类 `45s`、模型列表获取 `12s`。
- 自动支持数组分段 `content`，先剥离 `<think>...</think>` 推理块再提取 Markdown 围栏或括号配平 JSON，并严格按账本真实分类白名单校验 `category_id`（转账强制清空分类）。
- 探测与分类失败会返回具体安全诊断（如私网拦截、密钥无效、模型不存在、请求限流、超时），不包含任何 API Key 或上游原始响应体。

---

## 2. 入站快捷记账开放接口（Webhook）

在「设置 → 快捷 Webhook」创建访问令牌。明文 `sky_wh_...` **仅在创建时展示一次**，数据库只保存 SHA-256 哈希，支持随时停用或删除。

### 鉴权规则

- 仅接受请求头：`Authorization: Bearer <token>` 或 `X-Webhook-Token: <token>`。
- 拒绝通过 URL 查询参数传递 Token。
- 主账本沿用原调用方式，可省略 `X-Book-ID`。子账本必须发送 `X-Book-ID: <子账本 ID>` 并使用在该账本创建的 Webhook 令牌。不要把登录令牌、成员邀请码或账本名称当作 Webhook 凭据。
- 同一笔请求重试时复用原 `Idempotency-Key` 和原内容。不同交易须换新键。
- 同 IP 在 5 分钟内连续鉴权失败 5 次后会限流。同一服务进程内按账本、令牌分别计数，每分钟最多准入 60 次。幂等重试和后续校验失败也占用额度，仅真正新增才累加 `use_count`。超限返回 `429`，按 `Retry-After` 指定的秒数再试。

### `curl` 调用示例

将示例域名、令牌、账户和分类替换为当前部署的值。下列请求会直接入账，请在测试账本中验证。每笔新交易生成一次 `entry_key`，重试时只重新执行 `curl`。

**方式 A　主账本的自然语言快记**（走 AI 或本地解析）

```sh
entry_key=$(uuidgen)
curl -fsS -X POST "https://ledger.example.com/api/v1/webhooks/quick-record" \
  -H "Authorization: Bearer sky_wh_替换为主账本令牌" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $entry_key" \
  -d '{"text":"午饭麻辣烫28.5元","tags":["外卖"]}'
```

**方式 B　子账本的结构化金额直写**（将示例 ID 换为目标账本的 32 位 ID）

```sh
entry_key=$(uuidgen)
curl -fsS -X POST "https://ledger.example.com/api/v1/webhooks/quick-record" \
  -H "X-Book-ID: 0123456789abcdef0123456789abcdef" \
  -H "X-Webhook-Token: sky_wh_替换为子账本令牌" \
  -H "Idempotency-Key: $entry_key" \
  -H "Content-Type: application/json" \
  -d '{"type":"expense","amount_cents":2850,"account_name":"现金","category_name":"餐饮","occurred_on":"2026-12-21","remark":"午饭麻辣烫"}'
```

成功返回 `201`，请核对 `transaction.account_id` 和 `transaction.amount_cents`。`source` 为 `direct`、`ai` 或 `local`。

### iOS 快捷指令（Shortcuts）配置

| 配置项 | 填写内容 |
| :--- | :--- |
| URL | `https://ledger.example.com/api/v1/webhooks/quick-record`（替换域名） |
| 方法 | `POST` |
| 请求头 | `Authorization: Bearer sky_wh_...`、`Content-Type: application/json`。子账本另加 `X-Book-ID: <子账本 ID>` |
| 请求体（JSON） | `text`: 传入语音听写或剪切板文本（可选 `account_id`、`tags`） |

---

## 3. 7 通道通知中心

进入「设置 → 消息通知」配置当前账本的通道、订阅事件（`budget_alert` / `inventory_expiry` / `liability_due` / `daily_summary`）与定时推送小时（`schedule_hour` 取 `0..23`，`-1` 关闭自动推送）。各账本分别执行周期记账和通知调度，切换标签页不会停用其他账本的定时任务。

「预算与储蓄计划」中的订阅只在站内提醒。今日到期且本账本有原始金额相同、备注与订阅名相同的支出时，即显示下一期。订阅不绑定单一账户，匹配时忽略大小写和首尾空白，部分退款不会再次提醒本期。

- **推送记录**保留最近 1000 条，可筛选「已送达」或「失败」。接口默认返回 50 条，单次最多 200 条。
- **实时预警**按通道、事件键和本地自然日去重，覆盖预算超支、库存归零转待买和周期记账汇总。
- **敏感字段保护**：`webhook_url`、`secret`、`corp_secret`、`password`、`app_secret`、`push_token`、`device_key`、`bearer_token`、`custom_headers` 读取时置空，更新时留空表示保留原密钥。恢复业务备份时，通道 ID、类型、目标、账号及传输限制等必须匹配才能复用本地密钥，详见[恢复与迁移说明](deployment.md#恢复与迁移说明)。

| 通道 `type` | 关键配置项 |
| :--- | :--- |
| `wecom` | `mode: "webhook"`（`webhook_url`、`mention_all?`）或 `mode: "app"`（`corp_id`、`agent_id`、`corp_secret`、`to_user`） |
| `dingtalk` | `webhook_url`、`secret?`（HMAC-SHA256 加签） |
| `feishu` | `webhook_url`、`secret?`（时间戳 + HMAC-SHA256 飞书签名） |
| `email` | `smtp_host`、`smtp_port`、`use_tls`、`username?`、`password?`、`from_addr?`、`to_addrs`（逗号分隔）、`allow_private_ip?`（默认拦截本机/私网地址） |
| `wechat_mp` | `mode: "official"`（`app_id`、`app_secret`、`template_id`、`open_id`、`jump_url?`）或 `mode: "bridge"`（`wxpusher` / `pushplus` / `serverchan`、`push_token`、`uid?`） |
| `bark` | `server_url`（默认 `https://api.day.app`）、`device_key`、`group?`、`sound?`、`level?` |
| `webhook` | `webhook_url`、`method`（`POST` / `GET`）、`bearer_token?`、`custom_headers?`、`body_template?`（变量：`{{title}}` / `{{content}}` / `{{event}}` / `{{timestamp}}`）、`allow_private_ip?`（默认拦截本机/私网地址） |
