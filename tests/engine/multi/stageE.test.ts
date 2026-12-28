import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { build } from 'esbuild';
import { beforeAll, describe, expect, test } from 'vitest';

const root = process.cwd();

let runtimeCode = '';
let sandboxEnv: { Game: any; EngineMulti: any; EngineV2: any };

function loadDefaultMultiEntry(search = ''): { Game: any; EngineMulti: any; EngineV2: any } {
  const sandbox: any = { console, structuredClone, location: { search } };
  sandbox.window = sandbox;
  vm.createContext(sandbox);

  // Exact script list loaded by index.html (ZERO legacy engine scripts).
  const files = [
    'js/overviewMacroData.js',
    'js/overviewHistoryData.js',
    'js/companyProfiles.js',
    'js/landMap3d.js',
    'js/engineV2Mode.js',
    'js/overviewMultiSource.js',
    'js/overviewV2Source.js',
    'js/overviewSource.js',
    'js/overview.js',
    'js/render.js',
    'js/main.js',
  ];
  vm.runInContext(runtimeCode, sandbox, { filename: 'public/engine-v2/runtime.js' });
  for (const file of files) {
    vm.runInContext(readFileSync(resolve(root, file), 'utf8'), sandbox, { filename: file });
  }
  return { Game: sandbox.Game, EngineMulti: sandbox.EngineMulti, EngineV2: sandbox.EngineV2 };
}

beforeAll(async () => {
  const runtimePath = resolve(root, 'js/engine-runtime.js');
  if (existsSync(runtimePath)) {
    runtimeCode = readFileSync(runtimePath, 'utf8');
  } else {
    const result = await build({
      entryPoints: [resolve(root, 'src/bridge/browser.ts')],
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'es2020',
      minify: true,
      legalComments: 'none',
      write: false,
    });
    runtimeCode = result.outputFiles[0]!.text;
  }
  sandboxEnv = loadDefaultMultiEntry('');
});

describe('Stage E — Multi-asset product UI integration and legacy runtime retirement', () => {
  test('index.html stops loading legacy engine scripts and loads the multi-asset runtime', () => {
    const html = readFileSync(resolve(root, 'index.html'), 'utf8');
    for (const retired of [
      'js/balance.js',
      'js/assets.js',
      'js/state.js',
      'js/simulate.js',
      'js/actions.js',
      'js/marketFixedData.js',
      'js/marketData.js',
    ]) {
      expect(html, retired).not.toContain(retired);
    }
    for (const required of [
      'js/engine-runtime.js',
      'js/overviewMacroData.js',
      'js/overviewHistoryData.js',
      'js/companyProfiles.js',
      'js/landMap3d.js',
      'js/engineV2Mode.js',
      'js/overviewMultiSource.js',
      'js/overviewSource.js',
      'js/overview.js',
      'js/render.js',
      'js/main.js',
    ]) {
      expect(html, required).toContain(required);
    }
  });

  test('default entry boots EngineMulti with no legacy scripts and exposes only public API', () => {
    const { Game, EngineMulti } = sandboxEnv;
    expect(Object.isFrozen(EngineMulti)).toBe(true);
    for (const pub of ['createGame', 'dispatch', 'getView', 'serializeState', 'deserializeState', 'LEGACY72_SCENARIO']) {
      expect(EngineMulti[pub], pub).toBeDefined();
    }
    for (const internal of [
      'executeAssetOrder',
      'buyLandParcel',
      'sellLandParcel',
      'borrowFromProduct',
      'repayContract',
      'settleMonthCloseCredit',
      'refreshAssetMarketAtClose',
      'refreshLandMarketAtClose',
      'tradeOwnShares',
      'startLandRevaluation',
      'applyPendingLandRevaluations',
    ]) {
      expect(EngineMulti[internal], internal).toBeUndefined();
    }

    expect(Game.state).toBeUndefined();
    expect(Game.actions).toBeUndefined();
    expect(Game.marketData).toBeUndefined();
    expect(Game.main.getEngineMode()).toBe('multi');

    const state = Game.main.getState();
    expect(state.schemaVersion).toBe(3);
    expect(state.scenarioId).toBe('real-japan72-v1');
    expect(state.turnIndex).toBe(0);
    expect(state.cashYen).toBe(10_000_000);

    const SRC = Game.overviewSource;
    expect(SRC.describe().provider).toBe('Game.engineMulti');
    expect(SRC.getTabs(state)).toEqual([
      { id: 'stocks', label: '股票' },
      { id: 'land', label: '地产' },
      { id: 'commodities', label: '大宗' },
      { id: 'fx', label: '外汇' },
      { id: 'credit', label: '信贷' },
    ]);
    // At turn 0: 1 stockIndex + 23 listed real stocks (7211 hidden pre-IPO) + 1 landIndex + 96 land
    //            + 1 live policy rate + 6 daily futures (HG/NG pre-launch hidden) + 5 daily FX
    //            + 4 monthly commodity series + 4 monthly macro rate series = 141
    expect(SRC.getAssets(state)).toHaveLength(141);
    expect(SRC.getAsset(state, '7211')).toBeNull();
    expect(SRC.getAsset(state, 'FUT-NG')).toBeNull();
    expect(SRC.getAsset(state, '8058')).toMatchObject({ name: '三菱商事', sector: '综合商社' });
    expect(SRC.getPeriods(state)).toEqual([
      { id: '1d', label: '日线', kind: 'candle' },
      { id: '1w', label: '周线', kind: 'candle' },
      { id: '1M', label: '月线', kind: 'candle' },
    ]);
    expect(SRC.getDefaultPeriod()).toBe('1d');

    // Opening turn (1985-01) includes full 1984 real daily/weekly/monthly history without spoiling future months.
    const daily8058 = SRC.getSeries(state, '8058', '1d');
    expect(daily8058.available).toBe(true);
    expect(daily8058.bars.length).toBeGreaterThan(200);
    expect(daily8058.bars[0].time.startsWith('1984-01')).toBe(true);
    expect(daily8058.bars[daily8058.bars.length - 1].time).toBe('1985-01-01');
    expect(daily8058.bars.some((b: any) => b.time >= '1985-01-02')).toBe(false);

    const weekly8058 = SRC.getSeries(state, '8058', '1w');
    expect(weekly8058.available).toBe(true);
    expect(weekly8058.bars.length).toBeGreaterThan(45);

    const monthly8058 = SRC.getSeries(state, '8058', '1M');
    expect(monthly8058.available).toBe(true);
    // 12 months of 1984 prologue + current 1985-01 = 13 monthly bars
    expect(monthly8058.bars).toHaveLength(13);
    expect(monthly8058.bars[0].time).toBe('1984-01-01');
    expect(monthly8058.bars[12].time).toBe('1985-01-01');

    // Daily futures & daily FX include full 1984 daily OHLC without future spoilers.
    const wtiDaily = SRC.getSeries(state, 'FUT-CL', '1d');
    expect(wtiDaily.available).toBe(true);
    expect(wtiDaily.bars.length).toBeGreaterThan(200);
    expect(wtiDaily.bars[0].time.startsWith('1984-01')).toBe(true);
    expect(wtiDaily.bars[wtiDaily.bars.length - 1].time).toBe('1985-01-01');

    const fxDaily = SRC.getSeries(state, 'FX-USDJPY', '1d');
    expect(fxDaily.available).toBe(true);
    expect(fxDaily.bars.length).toBeGreaterThan(200);
    expect(fxDaily.bars[fxDaily.bars.length - 1].close).toBeGreaterThan(240);

    const policyT0 = SRC.getSeries(state, 'CR-POLICY', '1M');
    expect(policyT0.available).toBe(true);
    expect(policyT0.bars).toHaveLength(1);
    // 1985-01 real BOJ discount 5.0% + 1.5% commercial spread = 6.5%
    expect(policyT0.bars[0].close).toBe(6.5);
  });

  test('renders all six product routes (overview, assets, stocks, land, loans, valuation) cleanly without legacy ledgers', () => {
    const { Game } = sandboxEnv;
    const state = Game.main.getState();
    const ui = Game.overview.defaultUi(state);

    const overviewHtml = Game.render.app(state, '', 'overview', ui);
    expect(overviewHtml).toContain('bn-stock-topbar is-overview');
    expect(overviewHtml).toContain('img/icons/companies/8058.svg');
    expect(overviewHtml).toContain('日经225');
    expect(overviewHtml).toContain('N225');
    expect(overviewHtml).toContain('结算下一月');
    expect(overviewHtml).not.toContain('引擎结算价月线');
    expect(overviewHtml).not.toContain('1984前置 + 真实历史');
    expect(overviewHtml).not.toContain('借新还息');
    expect(overviewHtml).not.toContain('土地账面');

    const assetsHtml = Game.render.app(state, '', 'assets', ui);
    expect(assetsHtml).toContain('data-multi-route="assets"');
    expect(assetsHtml).toContain('我的资产');
    expect(assetsHtml).toContain('我的公司股权');
    expect(assetsHtml).toContain('data-ui-action="select-asset-own"');
    expect(assetsHtml).toContain('data-asset-pin="own"');
    expect(assetsHtml).toContain('自有股权市值');
    expect(assetsHtml).not.toContain('土地账面');

    const stocksHtml = Game.render.app(state, '', 'stocks', ui);
    expect(stocksHtml).toContain('data-multi-route="stocks"');
    expect(stocksHtml).toContain('data-tab="valuation"');
    expect(stocksHtml.indexOf('data-tab="loans"')).toBeLessThan(stocksHtml.indexOf('data-tab="valuation"'));
    expect(stocksHtml).toContain('bn-stock-topbar');
    expect(stocksHtml).toContain('data-ui-action="toggle-stock-picker"');
    expect(stocksHtml).toContain('data-ui-action="set-stock-subtab"');
    expect(stocksHtml).toContain('8058');
    expect(stocksHtml).not.toContain('7211');
    expect(stocksHtml).not.toContain('全部已上市标的');
    expect(stocksHtml).toContain('data-action="buyStock"');
    expect(stocksHtml).toContain('id="overview-chart-slot"');
    expect(stocksHtml).toContain('data-multi-own-company');
    expect(stocksHtml).toContain('data-action="buyOwnShares"');
    expect(stocksHtml).toContain('data-action="sellOwnShares"');
    expect(stocksHtml).toContain('公司公示净资产');

    // Dropdown picker renders listed stocks when opened, and Company tab renders overview + shareholders.
    const stocksPickerHtml = Game.render.app(state, '', 'stocks', { ...ui, stockPickerOpen: true });
    expect(stocksPickerHtml).toContain('data-stock-picker-popover');
    expect(stocksPickerHtml).toContain('三菱商事');

    const stocksCompanyHtml = Game.render.app(state, '', 'stocks', { ...ui, stockSubtab: 'company' });
    expect(stocksCompanyHtml).toContain('data-stock-subtab-panel="company"');
    expect(stocksCompanyHtml).toContain('三菱商事株式会社');
    expect(stocksCompanyHtml).toContain('股东总览');

    const stocksSellHtml = Game.render.app(state, '', 'stocks', { ...ui, stockSide: 'sell' });
    expect(stocksSellHtml).toContain('data-action="sellStock"');

    const landHtml = Game.render.app(state, '', 'land', ui);
    expect(landHtml).toContain('data-multi-route="land"');
    expect(landHtml).toContain('id="land-3d-canvas-host"');
    expect(landHtml).toContain('L-001');
    expect(landHtml).toContain('银座四丁目地王');
    expect(landHtml).toContain('data-action="buyLand"');
    expect(landHtml).not.toContain('公示中');
    expect(landHtml).not.toContain('data-action="revalueLand"');

    const loansHtml = Game.render.app(state, '', 'loans', ui);
    expect(loansHtml).toContain('data-multi-route="loans"');
    expect(loansHtml).toContain('B-001');
    expect(loansHtml).toContain('B-002');
    expect(loansHtml).toContain('B-004');
    expect(loansHtml).toContain('data-action="borrow"');
    expect(loansHtml).toContain('data-action="repay"');
    expect(loansHtml).toContain('data-action="repayFull"');
    expect(loansHtml).toContain('含自有公司股权');
    expect(loansHtml).not.toContain('借新还息');

    const valuationHtml = Game.render.app(state, '', 'valuation', ui);
    expect(valuationHtml).toContain('data-multi-route="valuation"');
    expect(valuationHtml).toContain('地产公示');
    expect(valuationHtml).toContain('data-valuation-land-rail');
    expect(valuationHtml).not.toContain('STOCK HOLDINGS');
    expect(valuationHtml).toContain('当前未持有可重估地块');
    expect(valuationHtml).not.toContain('公司公示净资产');
    expect(valuationHtml).not.toContain('当前股价');
    expect(valuationHtml).not.toContain('股票池可借');
    expect(valuationHtml).not.toContain('玩家持股');
    expect(valuationHtml).not.toContain('前往股票交易');
  });

  test('renders own-company controls and the land public-notice state', () => {
    const { Game, EngineMulti } = sandboxEnv;
    let state = EngineMulti.createGame(EngineMulti.LEGACY72_SCENARIO);
    let seq = 0;
    const step = (cmd: Record<string, unknown>) => {
      seq += 1;
      const res = EngineMulti.dispatch(
        state,
        { ...cmd, commandId: `stage-e-own-${seq}`, expectedRevision: state.revision },
        state.revision,
      );
      expect(res.ok, `${cmd.type}: ${res.ok ? '' : res.error.message}`).toBe(true);
      state = res.state;
    };

    step({ type: 'BuyLand', parcelId: 'L-007' });
    let ui = Game.overview.defaultUi(state);
    const ownedHtml = Game.render.app(state, '', 'land', { ...ui, landSelected: 'L-007' });
    expect(ownedHtml).toContain('公司公示价值');
    expect(ownedHtml).toContain('data-action="revalueLand"');

    const stocksHtml = Game.render.app(state, '', 'stocks', ui);
    expect(stocksHtml).toContain('data-multi-own-company');
    expect(stocksHtml).toContain('data-action="buyOwnShares"');
    expect(stocksHtml).toContain('data-action="sellOwnShares"');

    const valuationBefore = Game.render.app(state, '', 'valuation', ui);
    expect(valuationBefore).toContain('data-ui-action="revalue-land-direct"');
    expect(valuationBefore).toContain('data-ui-action="select-valuation-land"');
    expect(valuationBefore).toContain('id="valuation-revalue-parcel"');
    expect(valuationBefore).toContain('id="valuation-disclose-parcel"');
    expect(valuationBefore).not.toContain('<th>操作</th>');
    expect(valuationBefore).toContain('data-valuation-viewer data-pin-id="L-007"');
    expect(valuationBefore).toContain('L-007');
    expect(valuationBefore).toContain('已公示');
    expect(valuationBefore).not.toContain('公司公示净资产');
    expect(valuationBefore).not.toContain('当前股价');

    step({ type: 'RevalueLand', parcelId: 'L-007' });
    ui = Game.overview.defaultUi(state);
    const pendingHtml = Game.render.app(state, '', 'land', { ...ui, landSelected: 'L-007' });
    expect(pendingHtml).toContain('公示中');
    expect(pendingHtml).toContain('重估公示中');
    const valuationPending = Game.render.app(state, '', 'valuation', ui);
    expect(valuationPending).toContain('公示中');
    expect(valuationPending).toContain('data-valuation-viewer data-pin-id="L-007"');
  });

  test('land disclosure forms select one parcel while the sidebar keeps all holdings', () => {
    const { Game, EngineMulti } = sandboxEnv;
    let state = EngineMulti.createGame(EngineMulti.LEGACY72_SCENARIO);
    let seq = 0;
    const step = (cmd: Record<string, unknown>) => {
      seq += 1;
      const res = EngineMulti.dispatch(
        state,
        { ...cmd, commandId: `stage-e-disclosure-${seq}`, expectedRevision: state.revision },
        state.revision,
      );
      expect(res.ok, `${cmd.type}: ${res.ok ? '' : res.error.message}`).toBe(true);
      state = res.state;
    };

    step({ type: 'BuyLand', parcelId: 'L-006' });
    step({ type: 'BuyLand', parcelId: 'L-007' });
    const ui = { ...Game.overview.defaultUi(state), valuationLandSelected: 'L-007' };
    const html = Game.render.app(state, '', 'valuation', ui);

    const revalueSelect = html.match(/<select id="valuation-revalue-parcel">([\s\S]*?)<\/select>/)?.[1] ?? '';
    expect(revalueSelect).toContain('value="L-006"');
    expect(revalueSelect).toContain('value="L-007" selected');
    expect(html).toContain('data-ui-action="select-valuation-land" data-parcel-id="L-006"');
    expect(html).toContain('data-ui-action="select-valuation-land" data-parcel-id="L-007"');

    const tableBody = html.match(/<h3>选中地块公示<\/h3>[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/)?.[1] ?? '';
    expect(tableBody).toContain('L-007');
    expect(tableBody).not.toContain('L-006');
    expect(tableBody.match(/<tr/g)).toHaveLength(1);
  });

  test('asset and loan desks pin selected holdings and split contracts by collateral pool', () => {
    const { Game, EngineMulti } = sandboxEnv;
    let state = EngineMulti.createGame(EngineMulti.LEGACY72_SCENARIO);
    let seq = 0;
    const step = (cmd: Record<string, unknown>) => {
      seq += 1;
      const res = EngineMulti.dispatch(
        state,
        { ...cmd, commandId: `stage-e-desk-${seq}`, expectedRevision: state.revision },
        state.revision,
      );
      expect(res.ok, `${cmd.type}: ${res.ok ? '' : res.error.message}`).toBe(true);
      state = res.state;
    };

    step({ type: 'BuyAsset', assetId: 'S-001', qty: 3 });
    step({ type: 'BuyLand', parcelId: 'L-007' });
    step({ type: 'Borrow', productId: 'B-004', amountYen: 400_000 });
    step({ type: 'Borrow', productId: 'B-002', amountYen: 500_000 });

    const view = EngineMulti.getView(state);
    const stockContract = view.contracts.find((c: any) => c.poolId === 'stock');
    const landContract = view.contracts.find((c: any) => c.poolId === 'land');
    expect(stockContract).toBeTruthy();
    expect(landContract).toBeTruthy();

    const ui = Game.overview.defaultUi(state);
    const stockViewHtml = Game.render.app(state, '', 'assets', {
      ...ui,
      assetStockSelected: 'S-001',
      assetLandSelected: 'L-007',
      assetViewerKind: 'stock',
    });
    expect(stockViewHtml).toContain('page-content page-content-narrow');
    expect(stockViewHtml).toContain('terminal-panel portfolio-panel portfolio-side');
    expect(stockViewHtml).toContain('terminal-panel portfolio-panel portfolio-center');
    expect(stockViewHtml).toContain('data-ui-action="select-asset-stock"');
    expect(stockViewHtml).toContain('data-ui-action="select-asset-land"');
    expect(stockViewHtml).toContain('data-asset-pin="stock" data-pin-id="S-001"');
    expect(stockViewHtml).not.toContain('data-asset-pin="land"');
    expect(stockViewHtml).toContain('class="is-pinned"');

    const landViewHtml = Game.render.app(state, '', 'assets', {
      ...ui,
      assetStockSelected: 'S-001',
      assetLandSelected: 'L-007',
      assetViewerKind: 'land',
    });
    expect(landViewHtml).toContain('data-asset-pin="land" data-pin-id="L-007"');
    expect(landViewHtml).not.toContain('data-asset-pin="stock"');

    const loansHtml = Game.render.app(state, '', 'loans', {
      ...ui,
      loanContractSelected: landContract.contractId,
    });
    expect(loansHtml).toContain('page-content page-content-narrow');
    expect(loansHtml).toContain('class="portfolio-layout loan-layout"');
    expect(loansHtml).toContain('data-loan-rail="short"');
    expect(loansHtml).toContain('data-loan-rail="stock"');
    expect(loansHtml).toContain('data-loan-rail="land"');
    expect(loansHtml).toContain(`data-contract-id="${stockContract.contractId}"`);
    expect(loansHtml).toContain(`data-contract-id="${landContract.contractId}"`);
    expect(loansHtml).toContain('data-ui-action="select-loan-contract"');
    expect(loansHtml).not.toContain('UNSECURED LOANS');
    expect(loansHtml).toContain(`data-loan-viewer data-pin-id="${landContract.contractId}"`);
    expect(loansHtml).toContain(`<option value="${landContract.contractId}" selected>`);
    expect(loansHtml.indexOf('申请借款与按合同还款')).toBeLessThan(loansHtml.indexOf('data-loan-viewer'));

    const railIds = (pool: string) => {
      const rail = loansHtml.match(new RegExp(`data-loan-rail="${pool}"[\\s\\S]*?</aside>`))?.[0] ?? '';
      return Array.from(rail.matchAll(/data-contract-id="([^"]+)"/g), (m: any) => m[1]);
    };
    const sortByMaturity = (list: any[]) => list
      .slice()
      .sort((a: any, b: any) => (a.maturityTurnIndex - b.maturityTurnIndex)
        || (a.contractId < b.contractId ? -1 : a.contractId > b.contractId ? 1 : 0))
      .map((c: any) => c.contractId);
    expect(railIds('stock')).toEqual(sortByMaturity(view.contracts.filter((c: any) => c.poolId === 'stock')));
    expect(railIds('short')).toEqual(sortByMaturity(view.contracts.filter((c: any) => c.isShortTerm)));
  });

  test('executes end-to-end multi-asset gameplay via public dispatch and updates overview & route views', () => {
    const { Game, EngineMulti } = sandboxEnv;
    let state = EngineMulti.createGame(EngineMulti.LEGACY72_SCENARIO);
    let seq = 0;
    const step = (cmd: Record<string, unknown>) => {
      seq += 1;
      const res = EngineMulti.dispatch(
        state,
        { ...cmd, commandId: `stage-e-${seq}`, expectedRevision: state.revision },
        state.revision,
      );
      expect(res.ok, `${cmd.type}: ${res.ok ? '' : res.error.message}`).toBe(true);
      state = res.state;
    };

    // Buy stock, buy affordable land L-007 (3M yen), borrow from B-004 & B-002, mark news read, advance month.
    step({ type: 'BuyAsset', assetId: 'S-001', qty: 3 });
    step({ type: 'BuyLand', parcelId: 'L-007' });
    step({ type: 'Borrow', productId: 'B-004', amountYen: 400_000 });
    step({ type: 'Borrow', productId: 'B-002', amountYen: 500_000 });
    step({ type: 'MarkNewsRead', newsId: 'N-001' });
    step({ type: 'AdvanceMonth' });

    const view = EngineMulti.getView(state);
    expect(view.turnIndex).toBe(1);
    expect(view.unreadNewsCount).toBe(0);
    expect(view.contracts.length).toBeGreaterThanOrEqual(2);

    // Repay first contract partially, then sell L-007 via B-003 service (must not create a loan contract).
    const contractsBefore = view.contracts.length;
    const firstContract = view.contracts[0]!;
    step({ type: 'Repay', contractId: firstContract.contractId, amountYen: 50_000 });
    step({ type: 'ExecuteService', productId: 'B-003', parcelId: 'L-007' });

    const viewAfter = EngineMulti.getView(state);
    expect(viewAfter.contracts).toHaveLength(contractsBefore);
    expect(viewAfter.land.find((p: any) => p.parcelId === 'L-007').owned).toBe(false);

    // Overview model reflects 2 monthly bars and stays read-only.
    const beforeBuild = JSON.stringify(state);
    const model = Game.overview.buildModel(state, Game.overview.defaultUi(state));
    expect(model.header).toMatchObject({ round: 2, turns: 72, monthLabel: '1985-02', engineMulti: true });
    expect(model.chart.count).toBe(2);
    expect(JSON.stringify(state)).toBe(beforeBuild);

    // Loans route renders real contract IDs.
    const loansHtml = Game.render.app(state, '', 'loans', model.ui);
    expect(loansHtml).toContain(firstContract.contractId);
  });

  test('renders the save entry and round-trips the JSON save file format', () => {
    const { Game, EngineMulti } = sandboxEnv;
    const state = Game.main.getState();
    const ui = Game.overview.defaultUi(state);
    const overviewHtml = Game.render.app(state, '', 'overview', ui);
    const saveEntry = overviewHtml.indexOf('data-ui-action="open-save-dialog"');
    expect(saveEntry).toBeGreaterThanOrEqual(0);
    expect(saveEntry).toBeLessThan(overviewHtml.indexOf('class="round-index"'));

    const saveDialogHtml = Game.render.saveDialog(state, {
      open: true, tab: 'save', slots: [], notice: '', slotName: '',
    });
    expect(saveDialogHtml).toContain('存档与读档');
    expect(saveDialogHtml).toContain('导出 JSON 存档文件');
    expect(saveDialogHtml).toContain('data-save-slot-name');

    const savedAt = '2026-01-02T03:04:05.000Z';
    const text = Game.engineV2Mode.encodeSaveFile(state, '测试档', savedAt);
    const parsed = JSON.parse(text);
    expect(parsed.format).toBe('bubble-economy-save');
    expect(parsed.version).toBe(1);
    expect(parsed.slotName).toBe('测试档');

    const decoded = Game.engineV2Mode.decodeSaveFile(text);
    expect(decoded.slotName).toBe('测试档');
    expect(decoded.savedAt).toBe(savedAt);
    expect(EngineMulti.serializeState(decoded.state)).toBe(EngineMulti.serializeState(state));

    expect(() => Game.engineV2Mode.decodeSaveFile('not json')).toThrow('不是有效的 JSON 文件');
    expect(() => Game.engineV2Mode.decodeSaveFile(
      JSON.stringify({ format: 'other', version: 1 }),
    )).toThrow();

    const tampered = JSON.parse(text) as any;
    tampered.state.cashYen = -1;
    expect(() => Game.engineV2Mode.decodeSaveFile(JSON.stringify(tampered))).toThrow();

    const loadDialogHtml = Game.render.saveDialog(state, {
      open: true,
      tab: 'load',
      slots: [{
        id: 'slot-1',
        name: '测试档',
        savedAt,
        round: 1,
        totalTurns: 72,
        monthLabel: '1985-01',
        netWorthYen: 10_000_000,
      }],
      notice: '',
      slotName: '',
    });
    expect(loadDialogHtml).toContain('选择 JSON 存档文件');
    expect(loadDialogHtml).toContain('data-save-slot-id="slot-1"');
    expect(loadDialogHtml).toContain('测试档');
  });
});
