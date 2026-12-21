# 主从协同开发手册

用于指导 `sky账本 V2` 在多代理模式下高效协同：**主代理**负责锁定契约、拆解边界、合入代码、跑全量双库验收与把控提交上线；**子代理**只在隔离范围内完成实现或只读审查。

## 一、本项目高频避坑清单

1. **架构门禁**：`node scripts/verify-architecture.mjs` 必须 0 报错（`*Page.tsx <= 180`、`*.tsx <= 220`、`*.ts <= 280`、`backend/internal/**/*.go <= 320`、跨模块边界白名单、禁 `window.confirm`、禁 `preserveAspectRatio="none"`）。
2. **新增布尔列联动**：必须同步更新 SQLite/PG 双库迁移、`ops/repo.go`（dump）、`ops/model.go`（validate 兜底）、`backend/internal/platform/httpx/write.go`（Patch 布尔白名单）与前端 `syncOverlay.ts`。
3. **测试版本断言**：升级 `CurrentSchemaVersion` 时，单测使用常量 `CurrentSchemaVersion`，不硬编码旧版本号。
4. **移动端体验**：除 `AuthCard.tsx` 外禁止 `autoFocus`（门禁 `[NO AUTOFOCUS]`）；弹窗统一用 `ResponsiveModal` 并将主操作栏放在 `footer` 插槽，防止软键盘遮挡或列表透出。
5. **委派与授权**：跨 Provider 默认 `codex` / `gpt-6.3-astra`（小杂务可用 `gpt-6.2-sol`），不传 `reasoningEffort` / `effort` / `thinking`；短交互用 `serviceTier: "priority"`，长任务用默认档。未经明确授权不执行 `git commit`、`git push` 或修改 ESXi 线上容器与数据。

## 二、4 套标准提示词模板

### 1. 用户 → 主代理（需求开单）

```markdown
【任务目标】<1~3 句话说明要交付的能力>
【范围与不做项】仅面向单人记账体验；未经我确认不 commit / push / 动 ESXi 线上。
【硬约束】contracts/api-contract.md 为唯一契约源、整数分 *_cents、verify-architecture.mjs 0 报错、双库兼容 SQLite + PostgreSQL 18、移动端 ResponsiveModal 无误弹键盘。
【协同要求】先定契约与迁移骨架再并行派单；子代理写范围互不重叠（或独立 worktree）；合入前必跑只读独立审查；由你统一执行全量 Go race + 前端检查 + SQLite E2E + ESXi 临时 PG18 验证（测完即删）。
【汇报】先给简短方案（无待拍板取舍直接开干）；完成后只报改动清单、审查结论与修复、各项验证结果与未验项，等我确认上线。
```

### 2. 主代理 → 后端实现子代理

```markdown
【角色】后端实现工程师（独立交付，不开启子代理）
【任务】<明确接口、逻辑与边界>
【契约与边界】以 contracts/api-contract.md 第 <X> 节为准；仅允许改 <模块/测试路径>；禁止改契约、前端或其他未授权模块。
【约束】金额 int64 (*_cents)；非测试 .go <= 320 行；遵守 allowedCross 白名单；SQL 兼容 SQLite 与 PG18；新增事务字段核对 ops、httpx/write.go、CSV 与净收支/exclude_from_stats 口径；不 commit/push。
【必跑】node scripts/verify-architecture.mjs && cd backend && go vet ./... && go test -race ./internal/modules/<模块> ./cmd/server -run <Regex>
【返回】文件清单+关键行号、契约核对结论、验证输出与通过数、未覆盖/上游隐患。
```

### 3. 主代理 → 前端实现子代理

```markdown
【角色】前端实现工程师（独立交付，不开启子代理）
【任务】<明确页面、交互与 390×844 窄屏表现>
【契约与边界】以 contracts/api-contract.md 第 <X> 节与 client/src/types/core.ts 为准；仅允许改 <feature/测试路径>；禁止改后端、契约与其他 feature 私有文件。
【约束】遵守行数上限与跨 feature 仅经 index.ts 导入；禁 window.confirm/autoFocus/preserveAspectRatio="none"；沿用 shadcn/ui Stone/Zinc 与 lucide-react 1.75px；弹窗用 ResponsiveModal footer 插槽；不 commit/push。
【必跑】node scripts/verify-architecture.mjs && pnpm --dir client typecheck && pnpm --dir client test && pnpm --dir client build
【返回】文件清单（含行数）、空态/加载/错误/窄屏处理要点、验证结果、建议补充的 E2E 用例。
```

### 4. 主代理 → 独立审查子代理（合入前必跑）

```markdown
【角色】独立代码与账务安全审查官（只读，不改业务代码，不开启子代理）
【范围】<原始需求 + 契约章节 + git diff / 新增文件清单>
【打靶清单】
1. 契约一致性及 ops 备份恢复 / httpx/write.go / syncOverlay / CSV 是否遗漏；
2. 账务不变量（余额重算、净收支、exclude_from_stats、退款冲减、批量改账户）与 SQLite/PG18 双库兼容；
3. 输入校验、安全边界（防 XSS/越权/异常泄密）；
4. 390×844 窄屏遮挡、误弹键盘与失败重试；
5. 高风险测试盲区。
【输出】仅报有确凿证据的问题：[P0/P1/P2] 文件路径:行号 + 触发路径/后果 + 最小修复建议；无阻断问题请写明「无阻断问题」并附 1~3 条最值得补的边界测试。
```
