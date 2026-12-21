# AI、快捷记账 Webhook 与多通道通知指南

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

### 超时与解析容错

- 分场景超时：连通探测 `20s`、文本快记 `20s`、小票图片识别 `30s`、CSV 批量分类 `45s`、模型列表获取 `12s`。
- 自动支持数组分段 `content`，先剥离 `<think>...</think>` 推理块再提取 Markdown 围栏或括号配平 JSON，并严格按账本真实分类白名单校验 `category_id`（转账强制清空分类）。
- 探测与分类失败会返回具体安全诊断（如私网拦截、密钥无效、模型不存在、请求限流、超时），不包含任何 API Key 或上游原始响应体。

---

## 2. 入站快捷记账开放接口（Webhook）

在「设置 → 快捷记账 Webhook」创建访问令牌。明文 `sky_wh_...` **仅在创建时展示一次**，数据库只保存 SHA-256 哈希，支持随时停用或删除。

### 鉴权规则

- 仅接受请求头：`Authorization: Bearer <token>` 或 `X-Webhook-Token: <token>`。
- 拒绝通过 URL 查询参数传递 Token。
- 支持可选请求头 `Idempotency-Key` 防止重试重复入账。
- 同 IP 5 分钟内连续失败 5 次触发 `429` 限流。

### `curl` 调用示例

**方式 A：自然语言快记（走 AI 或本地解析）**

```sh
curl -fsS -X POST "http://10.255.255.245:8088/api/v1/webhooks/quick-record" \
  -H "Authorization: Bearer sky_wh_替换为你的令牌" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"text":"午饭麻辣烫28.5元","tags":["外卖"]}'
```

**方式 B：结构化金额直写**

```sh
curl -fsS -X POST "http://10.255.255.245:8088/api/v1/webhooks/quick-record" \
  -H "X-Webhook-Token: sky_wh_替换为你的令牌" \
  -H "Content-Type: application/json" \
  -d '{"type":"expense","amount":"28.50","account_name":"现金","category_name":"餐饮","occurred_on":"2026-12-21","remark":"午饭麻辣烫"}'
```

返回 `201`：`{ "ok": true, "source": "direct"|"ai"|"local", "transaction": { ... } }`。

### iOS 快捷指令（Shortcuts）配置

| 配置项 | 填写内容 |
| :--- | :--- |
| URL | `http://<你的服务地址>:8088/api/v1/webhooks/quick-record` |
| 方法 | `POST` |
| 请求头 | `Authorization`: `Bearer sky_wh_...`、`Content-Type`: `application/json` |
| 请求体（JSON） | `text`: 传入语音听写或剪切板文本（可选 `account_id`、`tags`） |

---

## 3. 7 通道通知中心

进入「设置 → 通知中心」配置通道、订阅事件（`budget_alert` / `inventory_expiry` / `liability_due` / `daily_summary`）与定时推送小时（`schedule_hour` 取 `0..23`，`-1` 关闭自动推送）。

- **推送记录**保留最近 1000 条，可筛选「已送达」或「失败」。接口默认返回 50 条，单次最多 200 条。
- **实时预警**按通道、事件键和本地自然日去重，覆盖预算超支、库存归零转待买和周期记账汇总。
- **敏感字段保护**：`webhook_url`、`secret`、`corp_secret`、`password`、`app_secret`、`push_token`、`device_key`、`bearer_token` 读取时置空，更新时留空表示保留原密钥。

| 通道 `type` | 关键配置项 |
| :--- | :--- |
| `wecom` | `mode: "webhook"`（`webhook_url`、`mention_all?`）或 `mode: "app"`（`corp_id`、`agent_id`、`corp_secret`、`to_user`） |
| `dingtalk` | `webhook_url`、`secret?`（HMAC-SHA256 加签） |
| `feishu` | `webhook_url`、`secret?`（时间戳 + HMAC-SHA256 飞书签名） |
| `email` | `smtp_host`、`smtp_port`、`use_tls`、`username?`、`password?`、`from_addr?`、`to_addrs`（逗号分隔）、`allow_private_ip?`（默认拦截本机/私网地址） |
| `wechat_mp` | `mode: "official"`（`app_id`、`app_secret`、`template_id`、`open_id`、`jump_url?`）或 `mode: "bridge"`（`wxpusher` / `pushplus` / `serverchan`、`push_token`、`uid?`） |
| `bark` | `server_url`（默认 `https://api.day.app`）、`device_key`、`group?`、`sound?`、`level?` |
| `webhook` | `webhook_url`、`method`（`POST` / `GET`）、`bearer_token?`、`custom_headers?`、`body_template?`（变量：`{{title}}` / `{{content}}` / `{{event}}` / `{{timestamp}}`）、`allow_private_ip?`（默认拦截本机/私网地址） |
