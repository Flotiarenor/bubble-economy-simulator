# 泡沫纪元 · Bubble Economy Simulator

日本泡沫经济题材的单机经营模拟游戏。当前分支 `refactor/engine-v2` 的浏览器入口已切换到新的 TypeScript Phase 1 引擎；旧原型（`js/`、旧 `css/`）保留作归档参考，不再由 `index.html` 加载，但仍由 `npm run test:legacy` 单独回归。

## 当前状态

- `index.html` 是 Vite 入口，只加载 `/src/app/main.ts`（新控制台）和本地 `public/lib/lightweight-charts.standalone.production.js`，不加载任何 `js/*.js` 旧游戏脚本。
- 新引擎位于 `src/engine/`：单资产 `8058`、单一股票抵押池、固定利率 36 个月贷款、五资金池市场。公开 API 只在 `src/engine/index.ts`；UI 的所有状态变更都经 `dispatch(state, command, state.revision)`（带幂等 `commandId`），聚合数据只用 `getView` 与只读 helper。
- Phase 1 控制台：账户与结算、市场与流动性（五池库存、冻结阶梯、风险规避点差/有效买深）、本局成交价 vs 固定参考路径大图、交易（买入/卖出/借款/还款）、贷款合同表、引擎事件流水、月报摘要；结束时显示 `HORIZON` / `DEFAULT` / `BANKRUPTCY` 原因并提供二次确认重开。
- 默认 48 个月参考路径是**合成固定测试路径，不是真实 8058 历史行情**；页面在顶栏、市场面板和图表上标为“模拟行情 / 固定参考路径（模拟）”。
- 初始现金 3,000,000 日元、初始参考价 800 日元；市价、市值、抵押能力、可用借款、净资产、事件与月报全部由引擎状态派生，不含旧原型假数据或旧七周期行情。

## 运行与验证

需要 Node.js 20+（当前验证环境 Node 24 / npm 11）。

```powershell
npm install          # 已安装可略
npm run dev          # Vite 开发服务器，默认 http://127.0.0.1:5173/
npm run build        # 生成静态 dist/（base: './'，资源使用相对路径）
npm run preview      # 预览构建产物，默认 http://127.0.0.1:4173/

npm run typecheck    # tsc --noEmit，含 src/app 与 DOM 类型
npm test             # Vitest：新引擎 31 项测试
npm run test:legacy  # node --test tests/*.test.js：归档旧原型测试（直接测 js/，不依赖 index）
npm run demo:phase1  # 新引擎命令行演示；可选 -- crash / baseline / whale
```

`npm run dev` 打开控制台后可完成：买入 → 借款 → 再借款买入 → 结算数月触发波动、追保与强平 → 卖出/还款 → 走完 48 个月或违约结束 → 重新开始。输入只接受正整数股数/日元金额；`0`、负数、超过持仓的卖出、超过可借额度的借款等均就地显示错误（引擎返回的 RuleError 会映射为中文提示），失败不改变状态并保留输入。成功命令清空对应输入并显示最近回执。所有交易、借款、还款和月结按钮在本局结束后禁用。

构建产物在 `dist/`，`dist/index.html` 使用 `./assets/...` 与 `./lib/...` 相对路径，可由 `npm run preview` 或任意静态服务器托管；不依赖 CDN 或远程字体。

## 目录

- `index.html`：唯一的浏览器入口（Vite 模块入口）。
- `src/app/`：新 Phase 1 控制台。
  - `main.ts`：挂载入口。
  - `app.ts`：静态骨架、事件绑定、渲染、全部命令提交（仅调用新引擎公开 API）。
  - `chart.ts`：持久化 lightweight-charts 实例，绘制本局实际价格与固定参考路径两条线。
  - `format.ts`：日元/股数/bp 格式化、事件与 RuleError 中文描述、回执描述、结束原因文案。
  - `styles.css`：暗色终端样式与响应式布局。
  - `lightweight-charts.d.ts`：本地图表库的最小类型声明。
- `src/engine/`：新 TypeScript 引擎（Phase 1）。规则、默认校准与公式见 [ENGINE_PHASE1.md](ENGINE_PHASE1.md)。
- `public/lib/lightweight-charts.standalone.production.js`：本地轻量图表库 v4.2.3 副本（Apache-2.0，随构建复制到 `dist/lib/`）；不访问网络。
- `src/demo/phase1.ts`：新引擎测试驱动。
- `tests/engine/`：新引擎 Vitest 测试。
- `tests/*.test.js`：归档旧原型回归测试，直接测试 `js/`，不依赖新入口。
- `js/`、`css/`、`lib/`：旧原型代码与资源，仅作归档参考，**新入口不加载**。
- `ENGINE_PHASE1.md`、`MARKET_DATA.md`：新引擎规则与旧行情层数据口径（旧层仅归档）。
- `vite.config.ts`：`base: './'`、构建到 `dist/`、dev/preview 端口配置。

## 旧入口退役说明

`index.html` 已完全改写为新 Vite 入口，不再包含旧 `js/balance.js|assets.js|state.js|simulate.js|actions.js|marketData.js|overview.js|render.js|main.js` 等脚本标签，也不加载旧 `css/overview.css` / `css/style.css`。旧文件保留在仓库中供归档与旧测试参考；旧测试继续直接执行 `tests/*.test.js`，不依赖 `index.html`。新应用代码中没有任何 `Game.actions`、旧 `state.stocks` 或旧 `marketData` 依赖。

## 远端

`origin` 指向 `https://github.com/clearzhai/bubble-economy-simulator.git`。远端为空且当前环境没有可用的推送权限，本地提交不会自动出现在 GitHub。
