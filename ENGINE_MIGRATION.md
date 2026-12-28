# 旧引擎 → 新 TS 核心：迁移契约与进度

当前分支 `main`。本文件是旧原型经营玩法迁移到新核心的状态台账；每完成一个阶段更新状态，不把旧 bug 写进新引擎，也不把真实历史数据/UI 作为引擎迁移阻塞项。

当前进度：数据口径整理与提交完成（24 只真实日本股票 + 宏观/国债/大宗商品）；Stage A–E 核心迁移、默认入口切换（支持直接双击 `index.html` 离线运行）、首页大宗/外汇/信贷只读行情标签，以及真实 24 股 + `7211` 三菱汽车中途 IPO 上市 + 真实央行贴现率联动借贷的 `REAL_JAPAN72_SCENARIO` 均已完成并默认启用。2026-12-28 又在默认多资产核加入自有公司股权（固定总股本 100,000、初始玩家 80%/外部 20%、个人双向买卖、无 50% 持股底线、无情绪倍数、可计入股票池抵押）和地产重估公示（T 重估、T+1 公示、T+2 入账），状态升到 `schemaVersion 3`；资产页显示自有股权，新增与资产/股票/地产/贷款同级的“地产公示”页面（贷款右侧）。后续重点转向：新引擎风控细节打磨、自有股权/重估循环试玩校准、地产地图 PNG 底图与简洁浮标 UI、日/分时投影与视觉打磨。

## 1. 已拍板的迁移口径

1. **“整体迁移完成”** = 旧引擎的全部经营玩法在新 TS 核心有对应能力，并且能跑完整 72 回合；不复刻旧随机价格轨迹，不迁已确认 bug。旧引擎仍是可运行的归档。
2. **统一单位**：引擎内部用安全整数日元、整数股/整块、年化 bp。旧“万元” × 10000 转日元，旧月率 bp × 12 转年化 bp；转换只在旧场景适配/显示层发生。旧卖税 100bp 等比例参数沿用。
3. **每个可交易资产独立五池**（core / trend / value / riskAverse / backstop）及独立冻结阶梯、库存、风险限制。共同熊市由不可变 Scenario 参考路径/政策提供；旧 heat 不再作为价格输入，未来只允许作为派生报告指标。
4. **抵押池口径**：股票、土地各自共享一个抵押池；B-001 无抵押贷款为独立授信；B-002/B-004 是池产品；B-003 是出售服务，不是贷款。合同条款冻结；短债用真实短/长合同，到期审批后续借 = 旧合同结清 + 新合同成立；所有其他合同不变。
5. **现金永不为负**；不自动借新还息。利息不足/到期不拖延，走“逾期 → 追保 → 违约”。不保留旧负现金暂停，也不保留旧特殊补息入口。
6. **不静默导入旧存档**：旧原型存档与 Phase1 v1 存档都不自动导入；新状态有 `schemaVersion`、`scenarioId`、`rulesVersion`。旧存档只能拒绝或走显式迁移器。
7. **质量底线**：旧归档 93 项测试保持可运行；当前新引擎 36 项（Phase1 31 + 单资产桥接 5）作为回归底线；新多资产功能另加测试。UI 视觉冻结，`?engine=v2` 总览和 `phase1.html` 不被无故破坏。
8. 真实历史数据、日线/分时投影、完整 UI 适配后置。引擎先用冻结的合成 Scenario 跑通，真实数据以后替换参考世界/信息页。

## 2. 禁止照搬的旧实现

| 旧实现 | 处理 |
|---|---|
| `debt.total / avgRateBp / shortRatioBp` 与合同并存并被聚合操作改写 | 废止；合同是唯一债务真源，汇总只读派生 |
| 聚合 `repay`、`setLoansShortBp`、按比例重分配本金、`releaseCollateral` 扫全部合同 | 禁止；只允许指定合同还款/结清，滚动续借生成新合同 |
| 成功续借把全部合同利率按 env.rate 加权重写、丢失产品加点 | 禁止；新合同按当前政策年率 + 产品加点，旧合同条款冻结 |
| `BorrowToPay` 自动新开 B-001、用 env 利率/短债占比替代产品参数、无授信、全局改短债比例 | 禁止；普通 `Borrow` 显式申请、重新审额；现金不足形成逾期并处置 |
| 负现金暂停、`defaultInterest` 把欠息资本化 | 禁止；无负现金，不自动资本化 |
| 追保不使用已有现金、按总债务和全部资产（含未质押）强平、冲击延后一轮 heat | 禁止；共享池、现金优先、逐池、同一阶梯、立即重估/重查 |
| 土地估值请求锁定 `pending.value`，结算时覆盖暴跌后的市价 | 禁止；只使用当前市场价；旧估值请求只可做只读展示或不提供 |
| 运行时 RNG 生成指数/地价/股价“历史”、旧 heat 公式驱动所有价格 | 参考路径冻结为 Scenario；RNG 只留给经营决策（如续借审批）并保存抽取状态 |
| 旧 `equity = cash + land.book + stockValue - debt.total` 与抵押/市价多套口径 | 统一用当前游戏价：净资产、抵押、池能力、租金基础都派生自同组持仓/价格/合同 |
| 反序列化只做浅校验、信任派生/附加字段 | 新状态严格校验 Scenario、持仓、各资产市场/阶梯、回执/流水/月报；失败抛 `INVALID_SAVE`/不变量错误 |

## 3. 能力 gap/迁移状态矩阵

状态：`已完成` / `进行中` / `待迁` / `故意替代` / `后置(展示/数据)`。

| 旧能力 | 新引擎状态 | 说明 |
|---|---|---|
| 72 回合、1985-01..1990-12、3 幕 | **已完成（Stage A）** | Scenario `turns=72`、`acts`、月历、回合 `turnIndex`；末回合后 `HORIZON` |
| 环境/政策时间线 | **已完成（Stage A–C）** | Scenario 每回合年化政策率、股票/土地折扣与 LTV、新借短债比例、续借基础、股息/租金率均已接入信用与月结 |
| 12 只旧股票的名称/初始参考/独立行情 | **已完成（Stage A）** | S-001..S-012；冻结合成参考收盘（非真实历史、非旧精确轨迹）；每资产独立五池/阶梯 |
| 8 块土地、整块买卖、土地估值 | **已完成（Stage B）** | L-001..L-008，保留 `x/y` 坐标供后续地图 UI；当前市场价成交，不保留 pending 锁价 |
| 统一报价/五池/逐档成交/拆单不变性 | **已完成（Phase1 + Stage A 泛化）** | 12 资产各自拥有五池库存/阶梯/价格冲击；拆单最终价相同、费用不更低 |
| 持仓/成本/已实现盈亏 | **已完成（Stage A，股票）** | `positions[assetId] = {qty,costYen}`；平均成本、卖出按数量比例结转 |
| 股票指数 | **已完成（Stage A 派生）** | 游戏指数由 12 只游戏价按固定权重派生；参考指数由 Scenario 参考价同权重派生；指数不是定价输入 |
| 旧 heat | **故意替代** | 不作为价格输入/第二驱动；未来仅可做派生报告指标 |
| 租金、股息 | **已完成（Stage B）** | 按当前游戏价计算股息与土地租金，不用 land.book |
| B-001 无抵押贷款 | **已完成（Stage B/C）** | 独立授信（净资产 30% 上限）、100% 短期、无自动补息 |
| B-002/B-004 池贷款 | **已完成（Stage B）** | 股票/土地共享抵押池、多合同、互不挪用抵押 |
| B-003 土地出售服务 | **已完成（Stage B）** | 识别为 service，经 `ExecuteService` 映射土地卖单，不建合同 |
| 合同冻结、单合同还款 | **已完成（Stage B）** | `Repay` 指定合同，先息后本，不影响其余合同 |
| 按合同月度计息 | **已完成（Stage B）** | 年化 bp / 12、每合同独立；旧月率已×12 |
| 短债到期/续借 | **已完成（Stage C）** | 真实短/长合同拆分；到期新合同按当前政策年率+产品加点，其余合同不变 |
| 现金优先追保、多池处置 | **已完成（Stage B）** | 股票/土地共享池、现金优先、逐池处置（股票复用同一冻结阶梯） |
| 利息不足路径 | **已完成（Stage C）** | 无负现金、无自动借新还息；走逾期→追保→违约 |
| 新闻、收购压力、已读 | **已完成（Stage D）** | N-001..N-015 解锁、`MarkNewsRead` 已读、收购压力表 `acquisitionGauge`；UI 后置 |
| 破产/终局/结果 | **已完成（Stage B/C/D）** | 支持 `HORIZON` / `DEFAULT` / `BANKRUPTCY` |
| 多资产月报/历史 | **已完成（Stage D）** | 月报含 12 股、8 地块、合同、股息/租金、强平次数、新闻压力与指数；日/分时投影后置 |
| 确定性 RNG | **已完成（Stage C）** | `src/engine/multi/rng.ts`，仅用于续借审批并记录 `seed/state/drawCount` |
| 存档/版本/校验 | **已完成（当前 schemaVersion 3）** | 不静默导入旧档；严格校验股票、地产、公开股权、公示状态、合同、回执/月报/新闻；v2 旧档明确拒绝 |
| 默认产品界面接入与旧运行时退役 | **已完成（Stage E）** | `index.html` 默认由 `EngineMulti`（`src/engine/multi`）驱动，已移除所有旧原型引擎脚本；总览/资产/股票/地产/贷款 5 页全部接入只读视图与公开 `dispatch` |
| 自有公司股权与减持融资 | **已完成** | 固定总股本 100,000，初始玩家 80,000 / 外部 20,000；`BuyOwnShares`/`SellOwnShares` 每回合一次，股价=公司公示净资产/总股本，无情绪倍数、无 50% 持股下限；买卖款走现有资金池，自有股票不计入 NAV/指数，但可按股价计入股票池抵押并参与强平 |
| 资产页自有股权 / 地产公示页 | **已完成** | 资产页股票持有包含自有公司股权行与详情；新增与资产/股票/地产/贷款同级的“地产公示”页（贷款右侧），作为另类地产管理页展示地块公示/重估，不放股票/公司估值信息 |
| 地产重估公示 | **已完成** | 真实市价仍按月参考价；新增每块地的公示价值，`RevalueLand` 在 T 锁定地价、T+1 公示、T+2 入账；不设溢价/费用/上限；真实市价、抵押、追保仍按当前价 |
| 地图 PNG 底图、真实历史、日/分时投影、视觉打磨 | **后置** | 地产地图 UI 计划将 `res/map`（26.9 MB OpenHistoricalMap 原始 OSM XML）离线渲染为轻量 PNG 底图 + 浮标覆盖层；真实数据与日/分时投影后置 |

### Stage A 实际交付

- `src/engine/multi/` 新增 Scenario 驱动多资产核心：`createGame(scenario)`、`dispatch`、`getView`、`serializeState`、`deserializeState`、`validateState`、`validateScenario`、`computeStockIndex` 等，通过 `src/engine/multi/index.ts` 暴露。**不修改 Phase1 根出口**；现有 `createGame(config)`、`?engine=v2` 预览和 `phase1.html` 继续走 Phase1 兼容核。
- `src/engine/multi/data/legacy72Reference.ts`：由 `scripts/generate-legacy72-reference.mjs` 离线生成并冻结的 72 回合、12 股参考收盘、指数源路径。**不是真实历史，也不是旧随机/heat 轨迹**；旧初始价 60..150 万元按 ×10000 转为 60..150 万日元；每股 tick = 初始价/50（如 S-001 为 12,000 日元），把 12 资产阶梯压到可测规模。
- `src/engine/multi/scenario.ts`：`LEGACY72_SCENARIO`，12 股（旧名称/ID/初始参考价/冻结合成收盘）、3 幕及其回合范围、每回合政策（政策年率 360/480/1020bp、股票折扣 50%、股票池 LTV 70%/70%/45%、新借短债 35/50/70%、续借基础 9950/9850/6800bp）、费用（旧卖掉税 100bp，暂不收买卖佣金）、初始现金 1000 万元 → 10,000,000 日元、固定 gameplaySeed 与明确 provenance。
- 每个资产独立 `market`：`priceYen`、`volatilityBp`、五池库存、冻结 `ladder`、独立价格网格。每个资产有自己的 `MultiMarketProfile`（相同模板、各自对象），后续可独立改参数。
- 命令：`BuyAsset {assetId, qty}`、`SellAsset {assetId, qty}`、`AdvanceMonth`。旧单资产命令 `BuyStock` 等保留在 Phase1，不混入新入口。
- 存档 `schemaVersion: 2`，带 `scenarioId/rulesVersion`、完整内嵌 Scenario、持仓、各市场、回执/月报、RNG 状态。旧原型/Phase1 存档不静默读取；`deserializeState` 校验失败抛 `RuleError('INVALID_SAVE')`。
- 新测试：`tests/engine/multi/stageA.test.ts`（7 项）。现有 36 项基线测试未改、继续通过。

### Stage A 兼容策略与后续移除单资产硬编码

- **目前有意双核但只保留一个演进中的核**：`src/engine/multi` 是后续所有经营玩法开发的地方；`src/engine` 根出口的 Phase1 核冻结为兼容运行时，只服务现有 36 项测试、`src/bridge/browser.ts`、`?engine=v2`、`phase1.html`。Phase1 不再加入土地/多产品/续借等新经营能力。
- 现有 36 项测试中的单资产测试、桥接测试不删除、不改语义；新多资产功能只能新增测试。UI 视觉工作不在本轮。
- 后续在 UI 适配阶段让 `overviewV2Source`/桥接改读 `src/engine/multi` 的 `MultiGameView`，随后删除 Phase1 入口及其单资产硬编码；在此之前保留它作为兼容 facade。不要同时在两套核里修 bug。

## 4. 暂定分阶段验收（以主控复核为准）

### Stage A — 迁移契约 + 多股票泛化底座【已完成】
验收：72 回合/3 幕/终局；12 只旧股初始化与独立参考路径；每资产独立五池/阶梯/守恒；独立交易只影响该资产；拆单不便宜/最终价相同；无玩家参考世界线一致；指数/组合派生；失败原子、幂等/版本、JSON 保存/恢复/重放与坏档拒绝；规模/性能基线。

### Stage B — 土地市场 + 股票/土地共享抵押池 + 产品与合同泛化【已完成】
- 8 块整块土地（`src/engine/multi/land.ts`、`src/engine/multi/data/legacy72LandAndNews.ts`），当前市场价买卖与估值，不迁 pending 锁价，保留 `x/y` 坐标。
- `stock`/`land` 共享抵押池与 `unsecured` 无抵押授信（`src/engine/multi/credit.ts`）；多合同、固定条款、逐合同利息；`B-001`/`B-002`/`B-004`；`B-003` 作为服务映射土地卖单且不建合同。
- 现金优先、逐池追保、股票强平复用同一冻结阶梯（含 `extraFeeBp`）；股息/租金按当前游戏价计算。
- 验收：`tests/engine/multi/stageB.test.ts`（3/3 通过）。

### Stage C — 短债/续借、无抵押、RNG 与逾期路径【已完成】
- 产品短/长真实合同拆分、到期新合同续借（当前政策年率+产品加点，其他合同零变化）；拒续后现金优先→同池处置/违约。
- 确定性 RNG（`src/engine/multi/rng.ts`）仅用于经营续借审批，状态保存、重放逐字节一致；`B-001` 独立授信；无负现金、无自动借新还息。
- 验收：`tests/engine/multi/stageC.test.ts`（3/3 通过）。

### Stage D — 72 回合完整旧题材场景与迁移验收【已完成】
- 新闻 `N-001`..`N-015`、`MarkNewsRead` 已读、收购压力表 `acquisitionGauge` 合入 Legacy72 Scenario（`rulesVersion: 'stage-d-v1'`）；多资产月报与视图输出完整。
- 验收：`tests/engine/multi/stageD.test.ts`（2/2 通过）；`npm run typecheck` 通过；Vitest 51/51 通过。

### Stage E — 新引擎接入产品界面并退役旧运行时【已完成】
- `src/bridge/browser.ts` 新增冻结的 `window.EngineMulti`（仅暴露 `src/engine/multi/index.ts` 公开表面，不暴露内部 mutate 函数），同时保留 `window.EngineV2` 维持 Phase 1 兼容测试与 `?engine=v2` 预览。
- 新增 `js/overviewMultiSource.js` 只读视图适配器，并在 `js/engineV2Mode.js`、`js/overviewSource.js`、`js/overview.js` 中接入 `schemaVersion: 2` 多资产路由。
- `js/render.js` 与 `js/main.js` 按设计说明页面分工完成 5 个产品页面（总览、资产、股票、地产、贷款）与终局页接入：所有状态修改唯一经 `EngineMulti.dispatch` 执行（`BuyAsset`、`SellAsset`、`BuyLand`、`SellLand`、`ExecuteService(B-003)`、`Borrow`、`Repay`、`MarkNewsRead`、`AdvanceMonth`）。
- `index.html` 默认入口已切至 `EngineMulti`，彻底停止加载旧原型脚本（`js/balance.js`、`js/assets.js`、`js/state.js`、`js/simulate.js`、`js/actions.js`、`js/marketFixedData.js`、`js/marketData.js`）；旧原型仅保留于归档脚本与 `npm run test:legacy`（93 项）供回归参考。
- 验收：`tests/engine/multi/stageE.test.ts`（4/4 通过，在零旧脚本沙盒下验证默认入口、5 路由渲染、公开 API 边界与端到端业务流）；`npm run typecheck`、Vitest 55/55、`npm run build`、`npm run test:legacy` 93/93 全部通过。
- 后续补充（UI 存档）：默认入口顶栏新增“存档”入口与弹窗，通过独立 JSON 文件导出多个档位，并可一次选择多个存档文件后在列表中选择读取；读取统一走 `EngineMulti.deserializeState`，坏档/旧档拒绝。`tests/engine/multi/stageE.test.ts` 新增用例；实测 Vitest 59/59、`npm run typecheck`、`npm run build`、`npm run test:legacy` 93/93 通过。

### 自有公司股权与地产重估（2026-12-28 完成）

- Scenario 新增 `company.totalShares = 100000`、`company.initialPlayerShares = 80000`（Legacy72 与 RealJapan 相同）；`rulesVersion` 更新为 `own-equity-v1` / `own-equity-real-v1`，`scenarioId` 保持不变。
- 状态新增 `company.playerShares`、`company.lastOwnShareTradeTurnIndex`，以及每块地的 `reportedValueYen`、`pendingRevaluationValueYen`、`pendingRevaluationEffectiveTurnIndex`；`schemaVersion: 3`，旧 v2 明确拒绝（不静默迁移）。
- 命令：`BuyOwnShares` / `SellOwnShares`（固定股本、双向、每回合一次、实时股价、沿用现有买卖佣金/税、无控制权下限、买卖款进入/来自同一资金池）；`RevalueLand`（T 锁价→T+1 公示→T+2 入账；卖出/强制卖出取消待公示）。
- 股价只由公司公示净资产 / 总股本派生；自有股票不计入 NAV/指数，但按股价计入股票池抵押（B-004 可用）；股票池强平时先卖上市股票，现金和上市股票不足时按同一规则强卖自有股权（收强制费）。现有市场净资产、土地抵押、追保继续按当前真实市价；月报/视图新增公司快照，公司股价不落盘为第二价格缓存。
- 界面：资产页股票持有包含自有公司股权行与查看器；股票页增加“我的公司股权”面板（`data-action="buyOwnShares"`/`sellOwnShares"`）；地产页已持有地块增加公示价值/公示中状态与 `data-action="revalueLand"`；新增“地产公示”页（`data-multi-route="valuation"`，位于贷款右侧）作为另类地产管理页，列出地产持有侧栏、地块公示/重估按钮，不放股票信息；重估按钮走 `data-ui-action="revalue-land-direct"`。所有写入仍经 `EngineMulti.dispatch`。
- 验证：`npm run typecheck` 通过；Vitest **71/71**；`npm run build` 通过；旧归档 **93/93**；新测试 `tests/engine/multi/ownEquity.test.ts` 10 项（含自有股权股票池抵押与强平），Stage E 扩至 8 项（含自有股权行、地产公示页重估按钮与单选地块展示）。
- 明确保留的风险：玩家可减持到 0% 仍继续控制公司，减持款进入公司资金池会抬高公司净资产/授信/原终局评分；地价下跌时也可不重估而让股价停留旧公示值。这是本轮按用户要求保留的游戏化简化；若后续要失控/收购后果或强制重估，需另立规则。

### 后置（不阻塞引擎迁移完成）
真实历史数据/宏观信息页、个股真实历史、日线/分时/秒线投影、完整旧 UI 多资产适配、视觉重做；这些在引擎能力稳定且数据/产品另行决定后接。

### 下一步执行顺序摘要

1. **新引擎自身风控与语义打磨**：优化股票追保强平粒度（避免微小缺口整仓清盘）、明确跨幕月结的政策回合口径，并补齐强平/跨池隔离/违约/坏档拒绝等深度风控测试。
2. **地产地图底图离线预处理与简洁浮标 UI**：将 `res/map`（26.9 MB OpenHistoricalMap 原始 OSM XML）离线渲染为轻量 PNG 底图，叠加简洁指向浮标卡片与状态小标完成地产选地购买界面。
3. **日线/分时投影与暗色终端视觉细节打磨**。

每一阶段都应独立提交并保留测试记录；不要跳过 B/C/D 直接做 E，也不要为了旧页面表单方便把旧规则搬回新引擎。

当前仓库已提交 `data/curated/` 真实日本股票/宏观规范化数据，但 Stage A **没有**将其接入或冒充旧 S-001..S-012：旧 12 只股票是虚构标的，真实 14 只股票的口径/复权/停牌/缺日处理尚未经产品确认。后续真实行情应作为新的 Scenario 参考世界（保留真实 `asset_id` 与元数据），而不是替换旧虚构资产 ID；本阶段保持合成参考路径，避免数据适配拖慢引擎迁移。

## 5. Stage A 验证记录（本机实测）

- `npm run typecheck`：通过。
- Stage A Vitest：**7/7 通过**；全量新测试 **43/43** 通过（Phase1 31 + 桥接 5 + Stage A 7）；旧归档 **93/93** 通过（提交前复跑为准）。
- 72 回合无玩家基线：12 只股票逐月收盘严格等于冻结参考路径；每次月末 12 资产刷新成交量为 0；三幕在 1987-01 进入 Act 2、1990-01 进入 Act 3；第 72 次后 `HORIZON`，1990-12 结束。 
- 规模/性能（测试内记录，机器相关）：初始 **2,616** 个阶梯订单（最多单资产 **218**），初始状态 JSON **242,532 字节**；本机多次运行的 5 回合推进平均落在 **约 3–6 ms/回合**（断言上限为 500 ms/回合，仅为防回归，不作为性能承诺）。 
- 拆分不便宜：5000 股单笔 vs 50×100 股，最终价相同；带 20bp 买/卖佣金时拆单总成本不低于单笔；卖出侧同策略、税收逐笔向上取整，拆单净收入不高于单笔。
- 独立交易：重仓买 S-001 使 S-001 价从 600,000 至 648,000 日元；S-002/S-003 的价、库存、阶梯逐字段不变；指数与组合由当日游戏价派生。
- 保存/恢复/重放：JSON 往返继续与不中断执行逐字节一致；同显式命令序列重放一致；结构篡改（缺持仓、负数量、非 tick 单价、库存不守恒、缺回执、坏月报、坏 RNG、坏 Scenario）全部在读取时拒绝。
