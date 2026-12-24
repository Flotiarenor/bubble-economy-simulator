# 泡沫纪元 · Bubble Economy Simulator

日本泡沫经济题材的单机经营模拟游戏。`refactor/engine-v2` 分支包含已验收的 legacy v2 终端原型、新的 TypeScript Phase 1 引擎，以及两者之间的**总览接入预览（第一阶段纵向切片）**。

## 当前状态

- **默认主界面 `index.html` 仍是已验收的 legacy v2 终端**（`/?engine=legacy` 或省略参数）：22 个资产的模拟行情、7 个周期、搜索排序、经济环境、ticker、结算与旧账本全部保持原样。
- **新引擎预览 `/?engine=v2`**：同一个 v2 总览外壳改为由新的 TypeScript Phase 1 引擎驱动。当前只开放总览与“结算下一月”，数据、账户、结算、事件和月线图均来自新引擎。
- 独立联调台 `phase1.html`（`src/app/`）仍是新引擎的完整调试控制台，不属于这次主界面合并。
- 新引擎 Phase 1 只支持单资产 `8058`（三菱商事）、现金/持仓、一个股票抵押池、固定利率 36 个月贷款、五资金池市场、48 个月**合成固定参考路径（不是真实历史）**。

## 总览接入预览（第一阶段）

### 怎么打开

```text
http://127.0.0.1:<port>/?engine=v2      新引擎总览预览
http://127.0.0.1:<port>/?engine=legacy  显式 legacy（与无参数相同）
http://127.0.0.1:<port>/                默认 legacy v2
```

- 默认仍是 legacy；`?engine=v2` 是准入开关，不依赖 dev flag。
- v2 模式下 `Game.overviewSource` 根据引擎状态（`schemaVersion/monthIndex/market` 形状）或页面模式路由到 `js/overviewV2Source.js`；legacy 路径仍由 `Game.marketData` 提供。
- `js/overview.js` 的默认周期、可见 bar 数、默认资产和 selector tabs 改为由 provider 动态归一化：legacy 仍是 `15m` / `index` / 股票+地产，v2 只有 `1M` / `8058` / 股票。
- `js/main.js` 在 v2 模式只做新引擎的事：`Game.engineV2Mode.createInitialState()` → `EngineV2.createGame(defaultPhase1Config)`；“结算下一月”调用
  `EngineV2.dispatch(state, { type: 'AdvanceMonth', commandId, expectedRevision: state.revision }, state.revision)`。
  v2 模式不会调用旧 `Game.actions.settleTurn`、`Game.state.initState`、旧 `markNewsRead`、旧 `marketData` 或旧账本。
- 新引擎为单资产/单周期：列表只有一行三菱商事 8058，周期按钮只有“月线”；搜索、排序、单资产选择、悬停和 v5 双 pane 图表仍走原有总览交互。
- 其余路由（资产、股票、地产、贷款）在 v2 模式只显示“该页将在下一阶段接入新引擎”的说明页，不会继续展示旧账本；v2 顶栏只显示可用的“总览”导航。
- 结束后显示 `HORIZON` / `DEFAULT` / `BANKRUPTCY` 原因和“重新开始”（重新 `createGame`），不恢复旧引擎状态；旧消息已读动作在 v2 下被禁用/拦截。
- 旧原型文件（`js/` 的通用格式化/渲染层、旧引擎脚本）为了复用同一个 v2 渲染壳仍会被页面加载，但 legacy 默认路径与 v2 引擎的数据/状态/动作已经隔离：v2 只从 `window.EngineV2`、`getView` 和只读 helper 取数。

### v2 数据口径（必须按此理解）

- **周期**：只提供 `{ id: '1M', label: '月线', kind: 'candle' }`。没有 15 分钟/日/周等其他周期，也不会伪造。
- **月线 bars**：已结算月份用 `state.monthReports[i].closingPriceYen` 作为收盘；当前未结算月用 `view.priceYen` 作为最新价。`open` 是上月实际收盘（首月是参考起点 800）；`high`/`low` 仅是 `max/min(open, close)`，**是结算价月线的开收区间，不是真实盘中高低**。图表上以可见说明和 `sourceNote` 明确标注。
- **参考路径**：默认 48 个月是合成固定测试路径；页面顶栏/图表/数据说明标为“固定参考路径（模拟）· 新引擎 / 非真实历史 / 模拟行情”，不冒充真实 8058 行情。
- **成交量/成交额**：新引擎 Phase 1 没有全市场成交量/额数据。资产头和汇总显示 `—`，图表 volume pane 为 0（保持数值轴可用），并在说明中写明“引擎未提供字段，图内显示0（非全市场成交）”；不使用旧 `marketData` 的数字。
- **均线**：MA7/MA25/MA99 只由这些月线 `close` 实际计算，样本不足的前导值为 `null`（界面显示 `—`）。
- **账户单位**：引擎以整数日元记账；v2 总览沿用旧面板的“万元”标签，因此 `getAccount`/`getSettlement` 只做 `日元 ÷ 10000` 的显示换算（保留到 1 日元精度，例如 3,000,000 日元 → 300 万元；买入后 2,197,117 日元 → 219.7117 万元）。价格仍为 `日元/股`。
- **消息/事件**：v2 的“最新消息”来自引擎 `state.journal`，标题以“引擎事件 ·”开头并保留原始事件类型与关键数字（成交、贷款、计息、追保、强平、月结等）；全部只读，不调用旧 news/已读动作。
- **经济环境**：换成新引擎真实字段组：贷款条件（年利率、月利率、抵押折扣、LTV 上限、期限）、本局市场状态（实际波动率、持仓集中度、稳健池半价差、有效买深、买深系数）、五池库存（基准/趋势/价值/稳健/最后资本）。没有旧世界的地价、短债、市场热度等假数据。
- **结算面板**：按钮为“结算下一月”；说明为“月末：五池重定价 → 计息 → 到期扣款 → 追保 / 强平”；租金/股息在新引擎未建模，诚实显示 0；未付利息、到期应还本金、可用借款等按引擎字段显示。

### 第一阶段尚未迁移（不要误认为已完成）

- v2 总览内的交易表单（买入/卖出/借款/还款）尚未接入；`phase1.html` 的完整调试台仍保留这些操作。
- 股票详情、独立贷款页、资产页、地产页、公司资料、多资产列表、其他行情周期、新闻库、真实历史数据、存档/恢复均未迁移。
- v2 预览没有持久化；刷新页面会从初始状态重新开始。
- legacy 默认路径没有被替换或删除；旧测试与旧原型仍保留。

## 新引擎 Phase 1

- `src/engine/`：TypeScript 严格模式新引擎；公开 API 只在 `src/engine/index.ts`（`createGame` / `dispatch` / `getView` / 只读 helper / 类型），内部 mutate 不对外。规则、公式与默认校准见 [ENGINE_PHASE1.md](ENGINE_PHASE1.md)。
- `tests/engine/`：新引擎 Vitest（31 项）与浏览器桥接/总览 provider 集成测试（5 项）。
- 新引擎没有 Node 运行时依赖；浏览器运行时由 `src/bridge/browser.ts` 经 esbuild 打出。

## 浏览器运行时构建

```powershell
npm run build:runtime  # src/bridge/browser.ts -> public/engine-v2/runtime.js (IIFE, window.EngineV2)
```

- `public/engine-v2/runtime.js` 是本地经典脚本运行时，暴露 `window.EngineV2`：只包含 `src/engine/index.ts` 的公开 API（`createGame`、`dispatch`、`getView`、`defaultPhase1Config`、只读 helper 等），不包含 `executeLadderTrade`/`originateLoan`/`repayContract` 等内部 mutate。
- `npm run dev`、`npm run build`、`npm test` 会分别通过 `predev`/`prebuild`/`pretest` 自动重建该文件；也可以手动运行 `npm run build:runtime`。
- 运行时无 CDN/远程依赖；新引擎 UI 的状态变更仍只经 `dispatch`。
- 主界面 `index.html` 使用 `lib/lightweight-charts.standalone.production.js`（v5.4.0 原生多 pane，位于根 `lib/`）；`phase1.html` 使用 `public/phase1/vendor/lightweight-charts.v4.js`（v4，供调试台的轻量图表）。两者分开存放，避免 `public/lib` 下的 v4 副本在 Vite 下遮蔽主界面 v5；构建时根 `lib/` 会整体复制到 `dist/lib/`。

## 运行与验证

需要 Node.js 20+（当前验证环境 Node 24 / npm 11）。

```powershell
npm install
npm run dev          # Vite: 主界面 /（默认 legacy）、/?engine=v2、调试台 /phase1.html
npm run build        # 生成 dist/index.html（含新运行时与经典脚本）、dist/phase1.html
npm run preview      # 预览构建产物（默认 http://127.0.0.1:4173/）

npm run typecheck    # 新引擎 + 浏览器桥 + Vite 配置
npm test             # Vitest：新引擎 31 项 + 桥接/provider 集成 5 项
npm run test:legacy  # node --test tests/*.test.js：归档旧原型 93 项
npm run build:runtime
npm run demo:phase1  # 新引擎命令行演示（-- crash / baseline / whale）
```

构建产物在 `dist/`（已忽略，不提交）；`dist/index.html` 使用相对路径资源和本地图表库，可由 `npm run preview` 或任意静态服务器托管。**v2 预览请访问 `/?engine=v2`；不带参数默认是 legacy v2。**

## 目录

- `index.html`：唯一的玩家主界面入口（v2 终端外壳；`?engine=v2` 切换新引擎总览）。
- `phase1.html` + `src/app/`：新引擎独立联调台（非主界面；只调用新引擎公开 API）。
- `src/engine/`：新引擎（TS）；`src/bridge/browser.ts`：浏览器运行时桥（只 re-export 公开 API）。
- `public/engine-v2/runtime.js`：由 `scripts/build-engine-runtime.mjs` 生成的经典脚本运行时（`window.EngineV2`）。
- `js/engineV2Mode.js`：`?engine=v2` 模式检测、状态识别与小段浏览器胶水。
- `js/overviewV2Source.js`：新引擎只读 overview provider（单资产 8058、月线、万元换算、引擎事件、真实指标组）。
- `js/overviewSource.js`：`Game.overviewSource` 单一读入口，按状态/模式在 `Game.marketData`（legacy）与 `Game.overviewV2Source` 之间路由。
- `js/overview.js`：纯 ViewModel；默认周期/资产/tab 动态归一化。
- `js/render.js`：v2 终端渲染；新增 v2 顶栏/结算/来源说明/未迁移路由说明分支，legacy 输出保持。
- `js/main.js`：页面入口；v2 初始化与月度 `dispatch`、旧 action 拦截；legacy/dev harness 保留。
- `js/balance.js`、`assets.js`、`state.js`、`simulate.js`、`actions.js`、`marketFixedData.js`、`marketData.js`：legacy 路径与归档参考（主界面仍加载以复用通用渲染层，v2 不使用其账本/行情数据）。
- `lib/`：v5.4.0 主界面图表与 panzoom；`public/phase1/vendor/`：v4 调试台图表。
- `css/overview.css`、`css/style.css`：v2 终端样式（含 v2 预览标记/来源说明的少量样式）。
- `tests/engine/`：新引擎与桥接测试；`tests/*.test.js`：归档旧原型回归测试。
- `vite.config.ts`：legacy 经典脚本入口 + `phase1.html` 双入口构建、静态文件复制、dev/preview 端口配置。

## 下一步

1. 将交易表单、借款/还款、合同列表迁移到股票详情/独立贷款页，并沿用 v2 信息架构。
2. 让新引擎支持多资产、多周期、真实历史数据、公司资料与新闻库（或提供诚实的不可用状态），再扩展总览列表与周期按钮。
3. 增加存档/恢复、测试更完整的 v2 浏览器回归，然后让旧的 legacy 账本从默认路径退出。

远端 `origin` 指向当前 fork；归档 PR 指向 `clearzhai/bubble-economy-simulator` 上游。
