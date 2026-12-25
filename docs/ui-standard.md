# sky账本 UI 设计标准

## 1. 三层架构

| 层级 | 目录 | 职责 | 依赖规则 |
|---|---|---|---|
| 基础控件 | `client/src/components/ui/` | Radix 无障碍原语、`vaul` 抽屉、按钮、弹窗、开关、Tooltip、空态 | 仅依赖第三方库与 `@/lib/*` |
| 标准区块 | `client/src/components/blocks/` | 可复用的 8 个业务视觉区块（指标卡、排行条、31 天格条、桑基图卡、快记栏、流水行、检查器抽屉、日历热力） | 仅可依赖 `@/components/ui`、`@/lib/*`、`@/types/*` 与第三方库；**严禁导入 `@/core` 或 `@/features/*`**，隐私遮蔽经 `hidden?: boolean` 传入 |
| 业务页面 | `client/src/features/*` | 组合标准区块与基础控件，接入 TanStack Query 与领域逻辑 | 严禁在页面内手写散装卡片、图表骨架、表格或硬编码色值 |

## 2. 视觉与三端性能基线

- **唯一令牌源**：[style.css](../client/src/style.css)。Stone / Zinc 主题统一使用中性表面色板（浅色画布 `#f5f6f8` / 卡片 `#ffffff` / 槽位 `#eef1f5`，深色画布 `#0c0f14` / 卡片 `#151922` / 槽位 `#1e2430`），浅深双色 + 单主色（`emerald` / `indigo` / `mono`），发丝描边 `var(--edge)`，零斜向背景渐变。
- **材质与 60fps 保护**：正文卡片一律纯实色（`var(--card)` / `var(--slot)`）；`backdrop-filter` 磨砂仅允许出现在手机底栏与弹层遮罩，避免 Android WebView / Windows WebView2 滚动掉帧。
- **图标与排版**：统一 `lucide-react` `1.75px` 线性图标；所有金额与数字开启 `tabular-nums`，并使用整数分 `*_cents` 经 `formatBlockMoney` 渲染（隐私态显示 `••••`）。
- **动效与无障碍**：金额使用纯 CSS 逐位滚动（`RollingPart` 配合 `digit-roll-up` / `digit-roll-down`），无 Shadow DOM，尊重 `prefers-reduced-motion`；全站交互元件支持键盘访问与清晰焦点环。
- **三端安全区**：桌面保持 macOS MyGo Overlay 顶部留白，取 32px、`--mygo-titlebar-height` 与顶部安全区的最大值，移动端遵守 `env(safe-area-inset-*)` 与底部 5 格导航安全距离。

### 操作层级与导航

- 单视图只突出一个实心主按钮。有账户时优先突出全局「记一笔」，账户页「新增账户」和详情「记一笔」用次级样式。空态突出「新增账户」，有待还款项时详情突出「去还款」。
- 采用两层渐进披露。第一层展示常用操作与摘要，第二层展开高级配置或详情。设置页从 11 项归并为 6 组，手机横向标签条以 32px 渐隐提示可滚动方向。
- 宽度 ≥768px 时，`.sky-header` 使用单行三列对称布局，主导航居中，768–959px 收紧间距。`.sky-page-bar` 最小高度为 36px，手机端为 40px。
- macOS Overlay 壳在顶栏留白、顶栏和侧栏使用 CSS `--app-region: drag`，链接、按钮与表单控件使用 `--app-region: no-drag`，同步设置 `-webkit-app-region`。
- 图标应表达功能，例如 AI 快记用 `Bot`，本地引擎用 `Cpu`。禁用装饰性 `Sparkles` 和展示实现术语的徽章。

### 双端原生人体工学

- 桌面端（≥1024px）优先横向信息密度与键鼠操作效率。右侧检查器抽屉展开时为主列表留出空间，避免遮挡流水。
- 手机端（<768px）将高频操作放在单手拇指热区，筛选工具栏紧凑分两行。五格底栏常驻，不随滚动折叠。图表采用适合手机阅读的原生布局，禁止直接缩小桌面 SVG。

### 中文个人记账软件习惯

- 分类排行在文字下方绘制 5px 细进度条，禁止用半透明整行底条切穿百分比文字。
- 明细页随搜索和筛选实时汇总收支、结余与笔数，提供月度收支热力日历，点选单日快筛，再点恢复整月。

## 3. 工程门禁红线

由 `node scripts/verify-architecture.mjs` 强制执行：

- `client/src/**/*Page.tsx` ≤ 180 行
- `client/src/**/*.tsx`（含测试）≤ 220 行
- `client/src/**/*.ts`（非测试）≤ 280 行
- `backend/internal/**/*.go`（非测试）≤ 320 行
- 禁止 `autoFocus`（防移动端弹出软键盘）、禁止 `preserveAspectRatio="none"`（图表使用 `d3-shape` 自绘 SVG 配合实测宽度与等比 `viewBox`）、禁止 `window.confirm()` / `confirm()`、禁止循环依赖与跨模块私有导入。
- 保护 `client/src/platform/`（离线缓存、同步队列与原生桥接）和现有路由、`aria-label`、测试断言契约。

## 4. 参考与许可边界

- **可借鉴并按自有令牌重写**：shadcn/ui、Tremor Raw 金融数据块、Origin UI 组合输入框、Copilot Money 信息密度与钱迹日常记账效率。
- **禁止直接复制源码**：BoardUI Pro 等付费/编译态 bundle 仅作视觉参考，严禁拷入仓库。

### 许可边界

`TNT-Likely/BeeCount` 使用自定义非商业/商业许可。仅可借鉴交互范式，按自有设计令牌独立实现，严禁复制任何源码、图标或其他素材。

## 5. 8 个标准区块清单（Wave 0）

| 区块 | 文件 | 核心用途 |
|---|---|---|
| 指标卡 | `MetricCard.tsx` | 主数值（支持滚轮数字）、涨跌徽章、基于 `d3-shape` 自绘的迷你 SVG 趋势线、点击下钻 |
| 排行条 | `BarList.tsx` | 文字下方相对榜首归一化的 5px 进度条，支持金额/占比切换与点击筛选 |
| 31 天花销格条 | `SpendingTracker.tsx` | 1–31 日圆角竖格（低消费/偏高/零消费/未来/选中），带 Tooltip 与日期回调 |
| 桑基图卡 | `SankeyFlowCard.tsx` + `sankeyMath.ts` | 等比 SVG 资金流向图，悬停高亮链路、`<1%` 小占比与点击下钻 |
| 一句话快记栏 | `QuickInputBar.tsx` | 组合式输入框，支持模式切换、实时预判芯片与快捷短语胶囊 |
| 流水行 | `LedgerItemRow.tsx` | 紧凑交易行，支持勾选框（不冒泡）、微标、彩色分类与对齐金额 |
| 检查器抽屉 | `InspectorDrawer.tsx` | 桌面右侧 Radix 抽屉、移动端 `vaul` 底部拖拉抽屉 |
| 日历热力 | `CalendarHeatmap.tsx` | 周一至周日收支热力月历，支持日筛选与再点取消 |

## 6. 实施波次

- **Wave 0**：设计标准文档 + 8 个标准业务区块及单测（已完成）
- **Wave 1**：全局外壳（已完成，`1cf5cddc`）
- **Wave 2**：概览页接入标准区块（已完成）
- **Wave 2.5**：动效曲线、弹层与手机操作体验优化（已完成）
- **手机端资金流向**：采用适配窄屏的堆叠视图（已完成）
- **Wave 3**：明细页筛选与汇总、日历热力、流水行和检查器抽屉（已完成，`03104d69`）
- **Wave 4**：统计页、预算页、小票预览、账户与物品药箱双端收口（已完成）
- **Wave 5**：设置页、功能中心、全局分段控件收口与全端深浅色验收（已完成）
- **Wave 6**：统一 Android 背景令牌、平板单行顶栏与 macOS 拖拽区，调整账户操作层级、加载占位和设置分组提示，拆分工具加载与还款编辑器依赖。
