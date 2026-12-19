# Personal Ledger V2

- 唯一契约源：[api-contract.md](contracts/api-contract.md)。前后端与原生小组件字段须保持 100% 一致，金额一律使用整数分 `*_cents`。
- 架构门禁：`node scripts/verify-architecture.mjs`。禁止巨石单文件与跨模块私有导入。
  - `client/src/**/*Page.tsx` `<= 180` 行
  - `client/src/**/*.tsx` `<= 220` 行
  - `client/src/**/*.ts` `<= 280` 行
  - `backend/internal/**/*.go`（非测试）`<= 320` 行
- 验证命令：
  - 后端：`cd backend && go vet ./... && go test -race ./...`
  - 前端：`pnpm --dir client typecheck && pnpm --dir client test && pnpm --dir client build`
- 设计基线：`shadcn/ui` 官方 `Zinc`（默认）/`Stone` 去噪点纯中性背景、零斜向背景渐变、单主色、统一 `lucide-react` `1.75px` 线性图标、Monotone-X 平滑面积曲线、默认「图标 + 个人账本」且支持三态切换与改名。
- 保护 `.env` 与线上数据；未经明确授权不执行 `git push`。
