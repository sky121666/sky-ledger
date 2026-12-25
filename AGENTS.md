# sky账本 V2

- 唯一契约源：[api-contract.md](contracts/api-contract.md)。前后端与原生小组件字段须保持 100% 一致，金额一律使用整数分 `*_cents`。
- 架构门禁：`node scripts/verify-architecture.mjs`。禁止巨石单文件与跨模块私有导入。
  - 行限：`client/src/**/*Page.tsx` `<= 180` 行、`client/src/**/*.tsx`（含测试）`<= 220` 行、`client/src/**/*.ts`（非测试/非 `.d.ts`）`<= 280` 行、`backend/internal/**/*.go`（非测试）`<= 320` 行
  - 模块深度与边界：`client/src/features/*` 与 `backend/internal/modules/*` 各模块 `>= 3` 个非测试源文件；禁止前端循环依赖、跨模块私有导入、`window.confirm()`/`confirm()`、`preserveAspectRatio="none"`、非登录页 `autoFocus`；后端禁止 dot-import 与 `panic()`
- 验证命令：
  - 架构：`node --test scripts/verify-architecture.test.mjs && node scripts/verify-architecture.mjs`
  - 后端：`cd backend && go vet ./... && go test -race ./...`
  - 前端：`pnpm --dir client typecheck && pnpm --dir client test && pnpm --dir client build`
  - 桌面端：`cd desktop && CGO_ENABLED=0 go vet ./... && CGO_ENABLED=0 go test ./...`
  - 移动端与运维：`node --test scripts/prepare-ios.test.mjs scripts/prepare-android.test.mjs native/check-signing.test.mjs`、`sh scripts/test-postgres-ops.sh`
  - E2E：`pnpm --dir e2e test`（需先 `pnpm --dir client build`）
- 设计基线：`shadcn/ui` 风格 `Stone`/`Zinc` 中性表面色板（浅色 `#f5f6f8` / 深色 `#0c0f14`）、零斜向背景渐变、单主色、统一 `lucide-react` `1.75px` 线性图标、`d3-shape` 自绘 SVG Monotone-X 平滑面积曲线、默认「图标 + sky账本」且支持三态切换与改名。
- 保护 `.env` 与线上数据；未经明确授权不执行 `git push`。
