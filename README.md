# 泡沫纪元 · Bubble Economy Simulator

日本泡沫经济题材的单机经营模拟游戏。`refactor/engine-v2` 分支同时包含已验收的 v2 终端原型与独立的新 TypeScript 引擎；两者尚在通过适配层接轨，**主页面不冒充已经完成替换**。

## 两个入口

- **`index.html` — 主界面（v2 终端原型）**：已验收的币安风格总览页面，含 22 个资产的月度/日/分时行情展示、搜索排序、经济面板和滚动行情条。当前由归档原型的数据适配层喂数，完整七周期行情为固定模拟投影；股票正式月线来自旧原型账本，**不是新引擎的账户**。
- **`phase1.html` — 新引擎联调台（仅开发/验证）**：单独使用 `src/engine/` 的新 TS 引擎，单资产 `8058`、固定参考路径（合成测试数据）、五资金池、股票抵押池、贷款合同、现金优先追保与强平。这里是账户/交易/合同/事件/月报的一页控制台，不是最终游戏信息架构，也不加载旧 `js/`。

## 当前状态

- `src/engine/`：独立的新引擎 Phase 1。公开 API 在 `src/engine/index.ts`；所有状态变更经 `dispatch(state, command, state.revision)`，UI 只读 `getView` 和只读 helper。规则与参数见 [ENGINE_PHASE1.md](ENGINE_PHASE1.md)。
- 新引擎当前只有单资产、单抵押池、一个固定利率贷款产品、48 个月合成参考路径；还没有土地、多资产、真实历史数据、新闻、分时/K 线历史、存档界面。
- v2 主界面遵守此前确定的信息架构：总览展示市场/经济/消息；股票详情、贷款等有各自页面。完整的多资产 v2 终端不接 `phase1.html` 调试控制台。
- 旧原型的 `js/`、`css/`、`lib/` 仍由 `index.html` 加载并保留为重构参考；归档分支 `archive/prototype-baseline` 保存原始基线。`tests/*.test.js` 是对归档原型的回归测试，不决定新引擎是否完成。

## 运行与验证

需要 Node.js 20+（当前验证环境 Node 24 / npm 11）。

```powershell
npm install
npm run dev          # Vite: 主界面 /，调试台 /phase1.html
npm run build        # 同时输出 dist/index.html 与 dist/phase1.html
npm run preview      # 预览构建产物

npm run typecheck    # 新引擎 + Vite 配置
npm test             # 新引擎 Vitest
npm run test:legacy  # 归档原型 node --test tests/*.test.js
npm run demo:phase1  # 新引擎命令行演示（-- crash / baseline / whale）
```

也可以直接用浏览器打开根目录 `index.html` 查看 v2 终端原型。`phase1.html` 依赖 Vite 编译 TypeScript，请通过 dev/preview 或静态服务器访问。

## 目录

- `index.html`：主界面入口；`phase1.html`：新引擎独立联调入口。
- `src/engine/`：新引擎（TS）。
- `src/app/`：新引擎联调控制台（Vite）；只调用新引擎公开 API。
- `src/demo/phase1.ts`、`tests/engine/`：新引擎命令行演示与 Vitest。
- `js/`、`css/`：v2 终端前端与归档原型适配层（暂时供主页使用）。
- `public/lib/`、`lib/`：本地 lightweight-charts 副本。
- `vite.config.ts`：两入口静态构建；`dist/` 不提交。
- 历史数据下载暂存在 `res/`，已忽略，不进入版本控制。

## 下一步

1. 让新引擎支持多资产/多周期/公司/新闻/账户储蓄等 v2 主界面所需接口（或写兼容 ViewModel）。
2. 把主界面的 `overviewSource` 切到新引擎适配层，逐页迁移交易到股票详情、贷款到独立贷款页，首页只保留观察、消息与结算摘要。
3. 完成真实历史数据快照、公司资料、存档，然后让旧原型退出运行路径。

远端 `origin` 指向当前 fork；归档 PR 指向 `clearzhai/bubble-economy-simulator` 上游。
