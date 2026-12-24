/**
 * Phase 1 browser console.
 *
 * The app owns a single engine GameState. Every mutation goes through the
 * public engine `dispatch(state, command, state.revision)` with a unique
 * commandId; derived numbers come from `getView` or read-only engine helpers.
 */
import {
  contractOutstandingYen,
  createGame,
  currentLadderTotals,
  defaultPhase1Config,
  dispatch,
  externalInventoryTotal,
  getView,
  monthLabelFor,
} from '../engine';
import type {
  Command,
  GameState,
  GameView,
  LadderOrder,
  PoolId,
} from '../engine';
import { PriceChart } from './chart';
import {
  bpLabel,
  CONTRACT_STATUS_LABEL,
  describeError,
  describeEvent,
  describeReceipt,
  END_REASON_DETAIL,
  END_REASON_TEXT,
  num,
  percentFromBp,
  POOL_ROWS,
  shares,
  signedYen,
  yen,
} from './format';

type ActionKey = 'buy' | 'sell' | 'borrow' | 'repay' | 'advance';

type NewCommand =
  | { type: 'BuyStock'; qty: number }
  | { type: 'SellStock'; qty: number }
  | { type: 'Borrow'; amountYen: number }
  | { type: 'Repay'; contractId: string; amountYen: number }
  | { type: 'AdvanceMonth' };

const ACTION_KEYS: readonly ActionKey[] = ['buy', 'sell', 'borrow', 'repay', 'advance'];
const ERROR_INPUT_IDS: Record<ActionKey, string | null> = {
  buy: 'buy-qty',
  sell: 'sell-qty',
  borrow: 'borrow-amount',
  repay: 'repay-amount',
  advance: null,
};
const INPUT_IDS = ['buy-qty', 'sell-qty', 'borrow-amount', 'repay-amount'] as const;
const MAX_EVENTS_SHOWN = 40;

const SKELETON = `
<div class="desk">
  <header class="topbar">
    <div class="brand">
      <span class="brand-mark" aria-hidden="true">泡</span>
      <span class="brand-copy"><strong>泡沫纪元</strong><small>BUBBLE DESK</small></span>
    </div>
    <div class="topbar-title"><span class="topbar-divider" aria-hidden="true"></span><span>模拟经营台 <em>·</em> <b>Phase 1</b></span></div>
    <div class="topbar-meta">
      <div class="meta-cell"><span class="meta-label">账期</span><strong id="header-month" data-testid="header-month">—</strong></div>
      <div class="meta-cell"><span class="meta-label">进度</span><span id="header-progress" data-testid="header-progress">—</span></div>
      <div class="status-pill" id="status-pill" data-testid="game-status" role="status">运行中</div>
      <div class="dataset-chip" data-testid="dataset-chip" title="默认配置使用 48 个月合成固定测试路径，不是真实历史行情">
        <span class="dataset-main">固定参考路径（模拟）</span>
        <span class="dataset-sub">8058 · 合成数据，非真实历史</span>
      </div>
    </div>
  </header>

  <main class="workspace">
    <div class="col-left">
      <section class="panel account-panel" aria-labelledby="account-title">
        <header class="panel-head">
          <div><span class="panel-kicker">ACCOUNT / SETTLEMENT</span><h2 id="account-title">账户与结算</h2></div>
          <span class="rev-chip" id="rev-chip">rev 0</span>
        </header>
        <div class="networth-row">
          <div class="networth-main">
            <span class="metric-label">净资产</span>
            <div class="networth-value" id="networth" data-testid="networth">—</div>
          </div>
          <div class="networth-side">持仓浮动盈亏<b id="unrealized" data-testid="unrealized">—</b></div>
        </div>
        <dl class="metric-grid metric-grid-3">
          <div class="metric"><dt>现金</dt><dd id="acct-cash" data-testid="acct-cash">—</dd></div>
          <div class="metric"><dt>持仓股数</dt><dd id="acct-qty" data-testid="acct-qty">—</dd></div>
          <div class="metric"><dt>持仓成本</dt><dd id="acct-cost" data-testid="acct-cost">—</dd></div>
          <div class="metric"><dt>持仓市值</dt><dd id="acct-mv" data-testid="acct-mv">—</dd></div>
          <div class="metric"><dt>池债务</dt><dd id="acct-debt" data-testid="acct-debt">—</dd></div>
          <div class="metric"><dt>抵押池能力</dt><dd id="acct-cap" data-testid="acct-cap">—</dd></div>
          <div class="metric"><dt>可用借款</dt><dd id="acct-avail" data-testid="acct-avail">—</dd></div>
          <div class="metric"><dt>未付利息</dt><dd id="acct-unpaid" data-testid="acct-unpaid">—</dd></div>
          <div class="metric"><dt>累计强平次数</dt><dd id="acct-forced" data-testid="acct-forced">—</dd></div>
        </dl>
        <button type="button" id="advance-btn" data-testid="advance-btn" class="btn btn-primary btn-block">结算下一月 <span aria-hidden="true">→</span></button>
        <p class="hint" id="advance-hint">月末：五池重定价 → 计息 → 到期扣款 → 追保 / 强平</p>
        <p class="field-error" id="advance-error" data-testid="advance-error" role="alert" aria-live="assertive"></p>
        <div class="end-box" id="end-box" data-testid="end-box" hidden>
          <div class="end-title"><span class="end-tag">本局结束</span><strong id="end-reason" data-testid="end-reason">—</strong></div>
          <p id="end-desc">—</p>
          <p class="restart-note" id="restart-note" hidden>将清空本局全部进度，无法恢复。</p>
          <div class="end-actions">
            <button type="button" id="restart-btn" data-testid="restart-btn" class="btn btn-danger-ghost">重新开始</button>
            <button type="button" id="restart-confirm-btn" data-testid="restart-confirm-btn" class="btn btn-danger" hidden>确认重开（清空本局）</button>
            <button type="button" id="restart-cancel-btn" data-testid="restart-cancel-btn" class="btn btn-ghost" hidden>取消</button>
          </div>
        </div>
      </section>

      <section class="panel market-panel" aria-labelledby="market-title">
        <header class="panel-head">
          <div><span class="panel-kicker">MARKET / LIQUIDITY</span><h2 id="market-title">市场与流动性</h2></div>
          <span class="tag tag-sim" title="固定参考路径是合成测试路径，不是真实历史行情">模拟行情</span>
        </header>
        <div class="market-quote">
          <div class="quote-main"><span class="metric-label">本局成交价</span><strong id="market-price" data-testid="market-price">—</strong></div>
          <div class="quote-side">
            <div><span>参考价</span><b id="market-ref" data-testid="market-ref">—</b></div>
            <div><span>偏离</span><b id="market-dev" data-testid="market-dev">—</b></div>
          </div>
        </div>
        <dl class="metric-grid metric-grid-3">
          <div class="metric"><dt>实际波动率</dt><dd id="mkt-vol" data-testid="mkt-vol">—</dd></div>
          <div class="metric"><dt>持仓集中度</dt><dd id="mkt-conc" data-testid="mkt-conc">—</dd></div>
          <div class="metric"><dt>稳健池半价差</dt><dd id="mkt-spread" data-testid="mkt-spread">—</dd></div>
          <div class="metric"><dt>有效买深</dt><dd id="mkt-depth" data-testid="mkt-depth">—</dd></div>
          <div class="metric"><dt>买深系数</dt><dd id="mkt-depth-factor" data-testid="mkt-depth-factor">—</dd></div>
          <div class="metric"><dt>价格硬顶</dt><dd id="mkt-cap" data-testid="mkt-cap">—</dd></div>
        </dl>
        <div class="subhead"><span>五池库存</span><span class="sub-note">单位：股 · 月内冻结</span></div>
        <div class="pool-grid" role="list" aria-label="五资金池库存">
          <div class="pool-item" role="listitem"><span class="pool-name">基准 core</span><span class="pool-qty" id="pool-core" data-testid="pool-core">—</span></div>
          <div class="pool-item" role="listitem"><span class="pool-name">趋势 trend</span><span class="pool-qty" id="pool-trend" data-testid="pool-trend">—</span></div>
          <div class="pool-item" role="listitem"><span class="pool-name">价值 value</span><span class="pool-qty" id="pool-value" data-testid="pool-value">—</span></div>
          <div class="pool-item" role="listitem"><span class="pool-name">稳健 riskAverse</span><span class="pool-qty" id="pool-riskAverse" data-testid="pool-riskAverse">—</span></div>
          <div class="pool-item" role="listitem"><span class="pool-name">最后资本 backstop</span><span class="pool-qty" id="pool-backstop" data-testid="pool-backstop">—</span></div>
        </div>
        <div class="ladder-row">
          <div><span>买盘（股）</span><b id="ladder-bid" data-testid="ladder-bid">—</b></div>
          <div><span>卖盘（股）</span><b id="ladder-ask" data-testid="ladder-ask">—</b></div>
          <div><span>最优买 / 卖（¥）</span><b id="ladder-top" data-testid="ladder-top">—</b></div>
        </div>
        <p class="fineprint" id="float-row">流通盘 —</p>
        <p class="fineprint">参考价为 48 个月合成固定测试路径（非真实历史）；玩家成交会改变本局价格，月末五池才重新定价。</p>
      </section>
    </div>

    <section class="panel chart-panel" aria-labelledby="chart-title">
      <header class="chart-head">
        <div><span class="panel-kicker">MARK-TO-MARKET · 8058</span><h2 id="chart-title">本局成交价 vs 固定参考路径</h2></div>
        <div class="chart-badges"><span class="tag tag-sim">模拟行情</span><span class="count-chip" id="chart-points" data-testid="chart-points">—</span></div>
      </header>
      <div class="chart-legend">
        <span class="legend-item"><i class="legend-swatch" aria-hidden="true"></i>本局成交价 <b id="chart-price" data-testid="chart-price">—</b></span>
        <span class="legend-item"><i class="legend-swatch is-ref" aria-hidden="true"></i>固定参考路径 <b id="chart-ref" data-testid="chart-ref">—</b></span>
        <span class="legend-item">偏离 <b id="chart-dev" data-testid="chart-dev">—</b></span>
      </div>
      <div class="chart-host" id="chart-host" data-testid="chart-host" role="img" aria-label="本局成交价与固定参考路径的月度折线图（模拟行情）"></div>
      <p class="chart-error" id="chart-error" data-testid="chart-error" role="alert" hidden></p>
      <div class="chart-foot"><span>横轴：账期（月）· 纵轴：日元 / 股 · 历史点为各月收盘价，末端为本局当前价</span><span id="chart-range">固定参考路径 48 个月</span></div>
    </section>

    <section class="panel trade-panel" aria-labelledby="trade-title">
      <header class="panel-head">
        <div><span class="panel-kicker">ORDER TICKET</span><h2 id="trade-title">交易执行</h2></div>
        <span class="tag">引擎校验</span>
      </header>
      <form class="ticket" id="buy-form" novalidate autocomplete="off">
        <div class="ticket-head"><label for="buy-qty">买入数量 <span>股</span></label><span class="avail">可用现金 <b id="buy-avail" data-testid="buy-avail">—</b></span></div>
        <div class="input-row">
          <input id="buy-qty" data-testid="buy-input" name="buy-qty" type="text" inputmode="numeric" autocomplete="off" placeholder="正整数，如 1000" aria-describedby="buy-error" aria-label="买入数量（股）" />
          <button type="submit" id="buy-submit" data-testid="buy-submit" class="btn btn-buy">买入</button>
        </div>
        <p class="field-error" id="buy-error" data-testid="buy-error" role="alert" aria-live="assertive"></p>
      </form>
      <form class="ticket" id="sell-form" novalidate autocomplete="off">
        <div class="ticket-head"><label for="sell-qty">卖出数量 <span>股</span></label><span class="avail">当前持仓 <b id="sell-avail" data-testid="sell-avail">—</b></span></div>
        <div class="input-row">
          <input id="sell-qty" data-testid="sell-input" name="sell-qty" type="text" inputmode="numeric" autocomplete="off" placeholder="正整数，如 500" aria-describedby="sell-error" aria-label="卖出数量（股）" />
          <button type="submit" id="sell-submit" data-testid="sell-submit" class="btn btn-sell">卖出</button>
        </div>
        <p class="field-error" id="sell-error" data-testid="sell-error" role="alert" aria-live="assertive"></p>
      </form>
      <form class="ticket" id="borrow-form" novalidate autocomplete="off">
        <div class="ticket-head"><label for="borrow-amount">借款金额 <span>日元</span></label><span class="avail">可借额度 <b id="borrow-avail" data-testid="borrow-avail">—</b></span></div>
        <div class="input-row">
          <input id="borrow-amount" data-testid="borrow-input" name="borrow-amount" type="text" inputmode="numeric" autocomplete="off" placeholder="正整数，如 500000" aria-describedby="borrow-error" aria-label="借款金额（日元）" />
          <button type="submit" id="borrow-submit" data-testid="borrow-submit" class="btn btn-borrow">借款</button>
        </div>
        <p class="field-error" id="borrow-error" data-testid="borrow-error" role="alert" aria-live="assertive"></p>
      </form>
      <form class="ticket" id="repay-form" novalidate autocomplete="off">
        <div class="ticket-head"><label for="repay-contract">还款合同</label><span class="avail">未偿本息 <b id="repay-outstanding" data-testid="repay-outstanding">—</b></span></div>
        <select id="repay-contract" data-testid="repay-contract" name="repay-contract" aria-label="选择要还款的贷款合同"></select>
        <div class="input-row">
          <input id="repay-amount" data-testid="repay-input" name="repay-amount" type="text" inputmode="numeric" autocomplete="off" placeholder="还款金额（日元）" aria-describedby="repay-error" aria-label="还款金额（日元）" />
          <button type="button" id="repay-fill" data-testid="repay-fill" class="btn btn-ghost btn-compact" title="把该合同未偿本息合计填入金额">全额</button>
          <button type="submit" id="repay-submit" data-testid="repay-submit" class="btn btn-repay">还款</button>
        </div>
        <p class="field-error" id="repay-error" data-testid="repay-error" role="alert" aria-live="assertive"></p>
      </form>
      <div class="receipt is-empty" id="receipt" data-testid="receipt" aria-live="polite">
        <span class="receipt-kicker">最近回执</span>
        <p id="receipt-text" data-testid="receipt-text">尚无指令。输入正整数数量或金额后执行；失败不会改变本局状态。</p>
      </div>
    </section>
  </main>

  <section class="bottom-row" aria-label="账本、事件与月报">
    <section class="panel contracts-panel" aria-labelledby="contracts-title">
      <header class="panel-head">
        <div><span class="panel-kicker">LOAN BOOK</span><h2 id="contracts-title">贷款合同</h2></div>
        <span class="count-chip" id="contract-count" data-testid="contract-count">0 份</span>
      </header>
      <div class="table-wrap">
        <table class="loan-table" aria-label="贷款合同表格">
          <thead><tr><th scope="col">合同号 / 到期</th><th scope="col">年利率</th><th scope="col">期限</th><th scope="col" class="num">剩余本金</th><th scope="col" class="num">未付利息</th><th scope="col">状态</th></tr></thead>
          <tbody id="contract-rows" data-testid="contract-rows"></tbody>
        </table>
        <p class="empty" id="contract-empty" data-testid="contract-empty">尚无贷款合同。借款成功后会在这里生成一份条款冻结的合同。</p>
      </div>
    </section>

    <section class="panel events-panel" aria-labelledby="events-title">
      <header class="panel-head">
        <div><span class="panel-kicker">EVENT TAPE</span><h2 id="events-title">最近事件</h2></div>
        <span class="count-chip" id="event-count" data-testid="event-count">0 条</span>
      </header>
      <ol class="event-list" id="event-list" data-testid="event-list" aria-live="polite"></ol>
      <p class="empty" id="event-empty" data-testid="event-empty">尚无事件。成交、借款、还款与月末结算会在这里留下引擎事件。</p>
    </section>

    <section class="panel report-panel" aria-labelledby="report-title">
      <header class="panel-head">
        <div><span class="panel-kicker">MONTHLY CLOSE</span><h2 id="report-title">月报摘要</h2></div>
        <span class="count-chip" id="report-month" data-testid="report-month">—</span>
      </header>
      <p class="empty" id="report-empty" data-testid="report-empty">尚未结算月份。点击“结算下一月”后，这里显示最新月报。</p>
      <dl class="report-grid" id="report-grid" data-testid="report-grid" hidden>
        <div><dt>收盘价</dt><dd id="report-close" data-testid="report-close">—</dd></div>
        <div><dt>参考价</dt><dd id="report-ref" data-testid="report-ref">—</dd></div>
        <div><dt>净资产</dt><dd id="report-networth" data-testid="report-networth">—</dd></div>
        <div><dt>现金</dt><dd id="report-cash" data-testid="report-cash">—</dd></div>
        <div><dt>池债务</dt><dd id="report-debt" data-testid="report-debt">—</dd></div>
        <div><dt>抵押池能力</dt><dd id="report-cap" data-testid="report-cap">—</dd></div>
        <div><dt>持仓</dt><dd id="report-qty" data-testid="report-qty">—</dd></div>
        <div><dt>本月强平</dt><dd id="report-forced" data-testid="report-forced">—</dd></div>
      </dl>
    </section>
  </section>
</div>`;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeSessionId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi !== undefined && typeof cryptoApi.randomUUID === 'function') {
    return `ui-${cryptoApi.randomUUID()}`;
  }
  return `ui-${Date.now().toString(36)}-${Math.floor(Math.random() * 0x7fffffff).toString(36)}`;
}

function withCommandId(draft: NewCommand, commandId: string): Command {
  switch (draft.type) {
    case 'BuyStock':
      return { type: 'BuyStock', qty: draft.qty, commandId };
    case 'SellStock':
      return { type: 'SellStock', qty: draft.qty, commandId };
    case 'Borrow':
      return { type: 'Borrow', amountYen: draft.amountYen, commandId };
    case 'Repay':
      return { type: 'Repay', contractId: draft.contractId, amountYen: draft.amountYen, commandId };
    case 'AdvanceMonth':
      return { type: 'AdvanceMonth', commandId };
  }
}

type IntParse = { ok: true; value: number } | { ok: false; message: string };

function parsePositiveInteger(raw: string, label: string): IntParse {
  const text = raw.trim();
  if (text === '') return { ok: false, message: `请输入${label}（正整数）。` };
  if (!/^[0-9]+$/.test(text)) {
    return { ok: false, message: `${label}只能输入正整数，不能包含负号、小数、字母或其他符号。` };
  }
  const value = Number(text);
  if (!Number.isFinite(value) || !Number.isSafeInteger(value) || value <= 0) {
    return { ok: false, message: `${label}必须是大于 0 的安全整数。` };
  }
  return { ok: true, value };
}

export class BubbleDeskApp {
  private state: GameState = createGame(defaultPhase1Config);
  private chart: PriceChart | null = null;
  private readonly sessionId = makeSessionId();
  private commandSeq = 0;
  private lastReceipt: string | null = null;
  private restartArmed = false;
  private readonly errors: Partial<Record<ActionKey, string>> = {};

  constructor(private readonly root: HTMLElement) {
    this.root.innerHTML = SKELETON;
    this.bindEvents();
    const host = this.byId<HTMLDivElement>('chart-host');
    try {
      this.chart = new PriceChart(host);
    } catch (error) {
      this.reportChartFailure(error);
    }
    this.render();
  }

  private byId<T extends HTMLElement = HTMLElement>(id: string): T {
    const node = document.getElementById(id);
    if (node === null) throw new Error(`页面缺少元素 #${id}`);
    return node as T;
  }

  private bindEvents(): void {
    const onSubmit = (id: string, handler: () => void): void => {
      this.byId<HTMLFormElement>(id).addEventListener('submit', (event) => {
        event.preventDefault();
        handler();
      });
    };
    onSubmit('buy-form', () => this.submitBuy());
    onSubmit('sell-form', () => this.submitSell());
    onSubmit('borrow-form', () => this.submitBorrow());
    onSubmit('repay-form', () => this.submitRepay());

    this.byId('advance-btn').addEventListener('click', () => this.submitAdvance());

    this.byId('restart-btn').addEventListener('click', () => {
      if (!this.state.ended) return;
      this.restartArmed = true;
      this.render();
    });
    this.byId('restart-cancel-btn').addEventListener('click', () => {
      this.restartArmed = false;
      this.render();
    });
    this.byId('restart-confirm-btn').addEventListener('click', () => this.confirmRestart());

    const errorFieldByInput: Record<string, ActionKey> = {
      'buy-qty': 'buy',
      'sell-qty': 'sell',
      'borrow-amount': 'borrow',
      'repay-amount': 'repay',
    };
    for (const [inputId, action] of Object.entries(errorFieldByInput)) {
      this.byId<HTMLInputElement>(inputId).addEventListener('input', () => {
        if (this.errors[action] === undefined) return;
        delete this.errors[action];
        this.renderErrors();
      });
    }
    this.byId<HTMLSelectElement>('repay-contract').addEventListener('change', () => {
      if (this.errors.repay !== undefined) {
        delete this.errors.repay;
        this.renderErrors();
      }
      this.refreshRepayAffordance();
    });
    this.byId('repay-fill').addEventListener('click', () => {
      if (this.state.ended) return;
      const outstanding = this.selectedOutstanding();
      if (outstanding === null) return;
      this.byId<HTMLInputElement>('repay-amount').value = String(outstanding);
      delete this.errors.repay;
      this.renderErrors();
      this.byId<HTMLInputElement>('repay-amount').focus();
    });
  }

  private reportChartFailure(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Bubble Desk chart failure:', error);
    const node = this.byId('chart-error');
    node.hidden = false;
    node.textContent = `图表不可用：${message}。其余交易功能仍由引擎驱动。`;
  }

  private selectedOutstanding(): number | null {
    const select = this.byId<HTMLSelectElement>('repay-contract');
    if (select.value === '') return null;
    const contract = this.state.contracts.find((item) => item.terms.contractId === select.value);
    return contract === undefined ? null : contractOutstandingYen(contract);
  }

  private refreshRepayAffordance(): void {
    const outstanding = this.selectedOutstanding();
    this.byId('repay-outstanding').textContent = outstanding === null ? '—' : yen(outstanding);
    const canRepay = !this.state.ended && outstanding !== null;
    this.byId<HTMLButtonElement>('repay-fill').disabled = !canRepay;
    this.byId<HTMLInputElement>('repay-amount').disabled = !canRepay;
    this.byId<HTMLButtonElement>('repay-submit').disabled = !canRepay;
  }

  private renderErrors(): void {
    for (const action of ACTION_KEYS) {
      const message = this.errors[action] ?? '';
      this.byId(`${action}-error`).textContent = message;
      const inputId = ERROR_INPUT_IDS[action];
      if (inputId === null) continue;
      const input = this.byId<HTMLInputElement>(inputId);
      if (message === '') input.removeAttribute('aria-invalid');
      else input.setAttribute('aria-invalid', 'true');
    }
  }

  private render(): void {
    const view = getView(this.state);
    const ended = this.state.ended;
    const deskNode = this.root.querySelector<HTMLElement>('.desk');
    if (deskNode !== null) deskNode.classList.toggle('is-ended', ended);

    // ---- top bar ----
    this.byId('header-month').textContent = view.monthLabel;
    const totalMonths = this.state.config.asset.referencePrices.length;
    this.byId('header-progress').textContent = `已结算 ${this.state.monthReports.length} / ${totalMonths} 月`;
    const pill = this.byId('status-pill');
    pill.textContent = ended ? `已结束 · ${this.state.endReason}` : '运行中';
    pill.classList.toggle('is-ended', ended);
    this.byId('rev-chip').textContent = `rev ${this.state.revision}`;

    // ---- account ----
    const networth = this.byId('networth');
    networth.textContent = yen(view.netWorthYen);
    networth.classList.toggle('is-negative', view.netWorthYen < 0);
    const unrealized = view.marketValueYen - view.positionCostYen;
    const unrealizedNode = this.byId('unrealized');
    unrealizedNode.textContent = signedYen(unrealized);
    unrealizedNode.classList.toggle('is-negative', unrealized < 0);
    unrealizedNode.classList.toggle('is-positive', unrealized > 0);
    this.byId('acct-cash').textContent = yen(view.cashYen);
    this.byId('acct-qty').textContent = shares(view.positionQty);
    this.byId('acct-cost').textContent = yen(view.positionCostYen);
    this.byId('acct-mv').textContent = yen(view.marketValueYen);
    this.byId('acct-debt').textContent = yen(view.poolDebtYen);
    this.byId('acct-cap').textContent = yen(view.poolCapacityYen);
    this.byId('acct-avail').textContent = yen(view.availableBorrowingYen);
    this.byId('acct-unpaid').textContent = yen(view.unpaidInterestYen);
    this.byId('acct-forced').textContent = `${num(view.forcedSaleCount)} 次`;
    const advanceBtn = this.byId<HTMLButtonElement>('advance-btn');
    advanceBtn.disabled = ended;
    advanceBtn.hidden = ended;
    this.byId('advance-hint').hidden = ended;
    this.byId('advance-hint').textContent = ended
      ? '本局已结束，无法继续结算。'
      : '月末：五池重定价 → 计息 → 到期扣款 → 追保 / 强平';

    // ---- market ----
    const deviationBp = Math.trunc(((view.priceYen - view.referencePriceYen) * 10000) / view.referencePriceYen);
    const deviationText = `${bpLabel(deviationBp)} · ${deviationBp > 0 ? '+' : ''}${(deviationBp / 100).toFixed(2)}%`;
    this.byId('market-price').textContent = yen(view.priceYen);
    this.byId('market-ref').textContent = yen(view.referencePriceYen);
    const devNode = this.byId('market-dev');
    devNode.textContent = deviationText;
    devNode.classList.toggle('is-up', deviationBp > 0);
    devNode.classList.toggle('is-down', deviationBp < 0);
    this.byId('mkt-vol').textContent = percentFromBp(view.volatilityBp);
    this.byId('mkt-conc').textContent = percentFromBp(view.concentrationBp);
    this.byId('mkt-spread').textContent = `${num(view.riskAverse.halfSpreadBp)} bp`;
    this.byId('mkt-depth').textContent = shares(view.riskAverse.effectiveBidDepthShares);
    this.byId('mkt-depth-factor').textContent = percentFromBp(view.riskAverse.bidDepthFactorBp);
    this.byId('mkt-cap').textContent = yen(view.capPriceYen);
    for (const row of POOL_ROWS) {
      const node = this.byId(`pool-${row.id}`);
      const qty: number = this.state.market.inventories[row.id as PoolId];
      node.textContent = num(qty);
      node.classList.toggle('is-negative', qty < 0);
    }
    const ladderTotals = currentLadderTotals(this.state);
    this.byId('ladder-bid').textContent = num(ladderTotals.bidQty);
    this.byId('ladder-ask').textContent = num(ladderTotals.askQty);
    this.byId('ladder-top').textContent = this.describeTopOfLadder(this.state.market.ladder);
    this.byId('float-row').textContent =
      `流通盘 ${num(this.state.config.asset.totalFloatQty)} 股 · 玩家 ${num(view.positionQty)} 股 · ` +
      `外部五池 ${num(externalInventoryTotal(this.state))} 股`;

    // ---- chart ----
    this.byId('chart-price').textContent = yen(view.priceYen);
    this.byId('chart-ref').textContent = yen(view.referencePriceYen);
    this.byId('chart-dev').textContent = `${bpLabel(deviationBp)} · ${(deviationBp / 100).toFixed(2)}%`;
    this.byId('chart-range').textContent = `固定参考路径 ${totalMonths} 个月 · 已结算 ${this.state.monthReports.length} 月`;
    if (this.chart !== null) {
      try {
        const summary = this.chart.update(this.state, view);
        this.byId('chart-points').textContent = `${summary.actualPoints} 点`;
        const chartError = this.byId('chart-error');
        chartError.hidden = true;
        chartError.textContent = '';
      } catch (error) {
        this.reportChartFailure(error);
      }
    }

    // ---- trade tickets ----
    this.byId('buy-avail').textContent = yen(view.cashYen);
    this.byId('sell-avail').textContent = shares(view.positionQty);
    this.byId('borrow-avail').textContent = yen(view.availableBorrowingYen);
    const buyInput = this.byId<HTMLInputElement>('buy-qty');
    const sellInput = this.byId<HTMLInputElement>('sell-qty');
    const borrowInput = this.byId<HTMLInputElement>('borrow-amount');
    const repayInput = this.byId<HTMLInputElement>('repay-amount');
    const buySubmit = this.byId<HTMLButtonElement>('buy-submit');
    const sellSubmit = this.byId<HTMLButtonElement>('sell-submit');
    const borrowSubmit = this.byId<HTMLButtonElement>('borrow-submit');
    buyInput.disabled = ended;
    sellInput.disabled = ended;
    borrowInput.disabled = ended;
    buySubmit.disabled = ended;
    sellSubmit.disabled = ended;
    borrowSubmit.disabled = ended;

    const select = this.byId<HTMLSelectElement>('repay-contract');
    const previousSelection = select.value;
    const openContracts = view.contracts.filter((contract) => contract.status !== 'closed');
    const options = document.createDocumentFragment();
    if (openContracts.length === 0) {
      const option = element('option', undefined, ended ? '本局已结束' : '暂无未结清合同');
      option.value = '';
      options.append(option);
      select.disabled = true;
    } else {
      for (const contract of openContracts) {
        const option = element('option');
        option.value = contract.contractId;
        const full = this.state.contracts.find((item) => item.terms.contractId === contract.contractId);
        const outstanding = full === undefined
          ? contract.principalYen + contract.unpaidInterestYen
          : contractOutstandingYen(full);
        option.textContent = `${contract.contractId} · 未偿 ${yen(outstanding)}`;
        options.append(option);
      }
      select.disabled = ended;
    }
    select.replaceChildren(options);
    if (openContracts.some((contract) => contract.contractId === previousSelection)) {
      select.value = previousSelection;
    }
    this.refreshRepayAffordance();
    if (ended) repayInput.disabled = true;

    const receipt = this.byId('receipt');
    receipt.classList.toggle('is-empty', this.lastReceipt === null);
    this.byId('receipt-text').textContent =
      this.lastReceipt ?? '尚无指令。输入正整数数量或金额后执行；失败不会改变本局状态。';
    this.renderErrors();

    // ---- end state / restart ----
    const endBox = this.byId('end-box');
    endBox.hidden = !ended;
    if (ended) {
      this.byId('end-reason').textContent = `${this.state.endReason} · ${END_REASON_TEXT[this.state.endReason]}`;
      this.byId('end-desc').textContent = END_REASON_DETAIL[this.state.endReason];
    }
    this.byId('restart-note').hidden = !(ended && this.restartArmed);
    this.byId('restart-btn').hidden = !(ended && !this.restartArmed);
    this.byId('restart-confirm-btn').hidden = !(ended && this.restartArmed);
    this.byId('restart-cancel-btn').hidden = !(ended && this.restartArmed);

    // ---- bottom row ----
    this.renderContracts(view);
    this.renderEvents();
    this.renderReport();
  }

  private describeTopOfLadder(ladder: readonly LadderOrder[]): string {
    let bestBid: number | null = null;
    let bestAsk: number | null = null;
    for (const order of ladder) {
      if (order.side === 'buy') {
        bestBid = bestBid === null ? order.priceYen : Math.max(bestBid, order.priceYen);
      } else {
        bestAsk = bestAsk === null ? order.priceYen : Math.min(bestAsk, order.priceYen);
      }
    }
    return `${bestBid === null ? '—' : num(bestBid)} / ${bestAsk === null ? '—' : num(bestAsk)}`;
  }

  private renderContracts(view: GameView): void {
    const tbody = this.byId<HTMLTableSectionElement>('contract-rows');
    const fragment = document.createDocumentFragment();
    const openCount = view.contracts.filter((contract) => contract.status !== 'closed').length;
    this.byId('contract-count').textContent =
      view.contracts.length === 0 ? '0 份' : `共 ${view.contracts.length} 份 · 未结清 ${openCount}`;
    for (const contract of view.contracts) {
      const row = element('tr');
      row.dataset.contractId = contract.contractId;
      row.dataset.status = contract.status;

      const idCell = element('td', 'cell-id');
      idCell.append(
        element('span', 'id', contract.contractId),
        element('small', undefined, `到期 ${monthLabelFor(this.state.config, contract.maturityMonthIndex)}`),
      );
      const rateCell = element('td', 'mono', percentFromBp(contract.annualRateBp));
      const termCell = element('td', 'mono', `${contract.termMonths} 月`);
      const principalCell = element('td', 'money num', yen(contract.principalYen));
      const interestCell = element('td', 'money num', yen(contract.unpaidInterestYen));
      const statusCell = element('td');
      const status = element('span', `status is-${contract.status}`, CONTRACT_STATUS_LABEL[contract.status]);
      status.title = contract.status;
      statusCell.append(status);
      row.append(idCell, rateCell, termCell, principalCell, interestCell, statusCell);
      fragment.append(row);
    }
    tbody.replaceChildren(fragment);
    this.byId('contract-empty').hidden = view.contracts.length > 0;
  }

  private renderEvents(): void {
    const list = this.byId<HTMLOListElement>('event-list');
    const journal = this.state.journal;
    const fragment = document.createDocumentFragment();
    const recent = journal.slice(Math.max(0, journal.length - MAX_EVENTS_SHOWN)).reverse();
    for (const event of recent) {
      const description = describeEvent(event);
      const item = element('li', 'event-item');
      item.dataset.eventType = event.type;
      const time = element('span', 'event-time', monthLabelFor(this.state.config, event.monthIndex));
      const label = element('span', `event-label tone-${description.tone}`, description.label);
      const type = element('span', 'event-type', event.type);
      const detail = element('span', 'event-detail', description.detail);
      detail.title = description.detail;
      item.append(time, label, type, detail);
      fragment.append(item);
    }
    list.replaceChildren(fragment);
    this.byId('event-count').textContent = journal.length === 0 ? '0 条' : `共 ${journal.length} 条`;
    this.byId('event-empty').hidden = journal.length > 0;
  }

  private renderReport(): void {
    const reports = this.state.monthReports;
    const report = reports[reports.length - 1];
    const grid = this.byId('report-grid');
    const empty = this.byId('report-empty');
    if (report === undefined) {
      grid.hidden = true;
      empty.hidden = false;
      this.byId('report-month').textContent = '—';
      return;
    }
    grid.hidden = false;
    empty.hidden = true;
    this.byId('report-month').textContent = `#${report.monthIndex + 1} · ${report.monthLabel}`;
    this.byId('report-close').textContent = yen(report.closingPriceYen);
    this.byId('report-ref').textContent = yen(report.referencePriceYen);
    const reportNetworth = this.byId('report-networth');
    reportNetworth.textContent = yen(report.netWorthYen);
    reportNetworth.classList.toggle('is-negative', report.netWorthYen < 0);
    this.byId('report-cash').textContent = yen(report.cashYen);
    this.byId('report-debt').textContent = yen(report.poolDebtYen);
    this.byId('report-cap').textContent = yen(report.poolCapacityYen);
    this.byId('report-qty').textContent = shares(report.positionQty);
    this.byId('report-forced').textContent = `${num(report.forcedSalesThisMonth)} 次`;
    this.byId('report-forced').classList.toggle('is-danger', report.forcedSalesThisMonth > 0);
  }

  // ---- commands ---------------------------------------------------------

  private nextCommandId(): string {
    this.commandSeq += 1;
    return `${this.sessionId}-${this.commandSeq}`;
  }

  private blocked(action: ActionKey): boolean {
    if (!this.state.ended) return false;
    this.errors[action] = '本局已结束，请重新开始后再操作。';
    this.renderErrors();
    return true;
  }

  private execute(action: ActionKey, draft: NewCommand, onSuccess?: () => void): boolean {
    delete this.errors[action];
    const commandId = this.nextCommandId();
    const command = withCommandId(draft, commandId);
    try {
      // expectedRevision is passed as the dedicated third argument = state.revision.
      const result = dispatch(this.state, command, this.state.revision);
      if (!result.ok) {
        this.errors[action] = describeError(result.error);
        this.state = result.state;
        this.render();
        return false;
      }
      this.state = result.state;
      this.lastReceipt = describeReceipt(result.receipt);
      onSuccess?.();
      this.render();
      return true;
    } catch (error) {
      // Invariant/internal failures are never swallowed: show and log them.
      const message = error instanceof Error ? error.message : String(error);
      console.error('Bubble Desk command threw:', error);
      this.errors[action] = `引擎内部异常：${message}`;
      this.render();
      return false;
    }
  }

  private submitBuy(): void {
    if (this.blocked('buy')) return;
    delete this.errors.buy;
    const parsed = parsePositiveInteger(this.byId<HTMLInputElement>('buy-qty').value, '买入数量');
    if (!parsed.ok) {
      this.errors.buy = parsed.message;
      this.renderErrors();
      return;
    }
    this.execute('buy', { type: 'BuyStock', qty: parsed.value }, () => {
      this.byId<HTMLInputElement>('buy-qty').value = '';
    });
  }

  private submitSell(): void {
    if (this.blocked('sell')) return;
    delete this.errors.sell;
    const parsed = parsePositiveInteger(this.byId<HTMLInputElement>('sell-qty').value, '卖出数量');
    if (!parsed.ok) {
      this.errors.sell = parsed.message;
      this.renderErrors();
      return;
    }
    this.execute('sell', { type: 'SellStock', qty: parsed.value }, () => {
      this.byId<HTMLInputElement>('sell-qty').value = '';
    });
  }

  private submitBorrow(): void {
    if (this.blocked('borrow')) return;
    delete this.errors.borrow;
    const parsed = parsePositiveInteger(this.byId<HTMLInputElement>('borrow-amount').value, '借款金额');
    if (!parsed.ok) {
      this.errors.borrow = parsed.message;
      this.renderErrors();
      return;
    }
    this.execute('borrow', { type: 'Borrow', amountYen: parsed.value }, () => {
      this.byId<HTMLInputElement>('borrow-amount').value = '';
    });
  }

  private submitRepay(): void {
    if (this.blocked('repay')) return;
    delete this.errors.repay;
    const select = this.byId<HTMLSelectElement>('repay-contract');
    if (select.value === '') {
      this.errors.repay = '没有可还款的未结清合同。';
      this.renderErrors();
      return;
    }
    const parsed = parsePositiveInteger(this.byId<HTMLInputElement>('repay-amount').value, '还款金额');
    if (!parsed.ok) {
      this.errors.repay = parsed.message;
      this.renderErrors();
      return;
    }
    this.execute(
      'repay',
      { type: 'Repay', contractId: select.value, amountYen: parsed.value },
      () => {
        this.byId<HTMLInputElement>('repay-amount').value = '';
      },
    );
  }

  private submitAdvance(): void {
    if (this.blocked('advance')) return;
    this.execute('advance', { type: 'AdvanceMonth' });
  }

  private confirmRestart(): void {
    if (!this.state.ended) return;
    this.state = createGame(defaultPhase1Config);
    this.restartArmed = false;
    this.lastReceipt = null;
    for (const action of ACTION_KEYS) delete this.errors[action];
    for (const id of INPUT_IDS) this.byId<HTMLInputElement>(id).value = '';
    this.render();
  }
}

export function mountBubbleDesk(root: HTMLElement): void {
  new BubbleDeskApp(root);
}
