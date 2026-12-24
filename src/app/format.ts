import type {
  CommandReceipt,
  ContractStatus,
  EndReason,
  EngineEvent,
  EventValue,
  GameError,
  PoolId,
} from '../engine';

/** Display-only formatting helpers. Every value shown by the app comes from engine state/views. */

function groupDigits(value: number): string {
  const abs = Math.abs(value);
  const text = Number.isInteger(abs) ? String(abs) : abs.toFixed(2);
  const [whole, fraction] = text.split('.');
  const grouped = (whole ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

export function num(value: number): string {
  return `${value < 0 ? '-' : ''}${groupDigits(value)}`;
}

export function yen(value: number): string {
  return `${value < 0 ? '-' : ''}¥${groupDigits(Math.abs(value))}`;
}

export function signedYen(value: number): string {
  if (value === 0) return '¥0';
  return `${value > 0 ? '+' : '-'}¥${groupDigits(Math.abs(value))}`;
}

export function shares(value: number): string {
  return `${groupDigits(value)} 股`;
}

export function percentFromBp(bp: number, digits = 2): string {
  return `${(bp / 100).toFixed(digits)}%`;
}

export function bpLabel(bp: number): string {
  return `${bp > 0 ? '+' : ''}${bp} bp`;
}

export const POOL_ROWS: ReadonlyArray<{ id: PoolId; label: string }> = [
  { id: 'core', label: '基准 core' },
  { id: 'trend', label: '趋势 trend' },
  { id: 'value', label: '价值 value' },
  { id: 'riskAverse', label: '稳健 riskAverse' },
  { id: 'backstop', label: '最后资本 backstop' },
];

export const CONTRACT_STATUS_LABEL: Record<ContractStatus, string> = {
  active: '正常',
  delinquent: '逾期',
  defaulted: '违约',
  closed: '已结清',
};

export const END_REASON_TEXT: Record<EndReason, string> = {
  NONE: '运行中',
  HORIZON: '存续期结束',
  DEFAULT: '贷款违约',
  BANKRUPTCY: '资不抵债（破产）',
};

export const END_REASON_DETAIL: Record<EndReason, string> = {
  NONE: '',
  HORIZON: '固定参考路径的 48 个月已全部走完，且本局未发生违约。',
  DEFAULT: '月末追保后仍存在逾期或抵押池缺口，可处置的抵押品已无法继续补足。',
  BANKRUPTCY: '月末追保后仍无法补足缺口，且本局净资产为负。',
};

function endReasonShort(value: string): string {
  if (value === 'HORIZON' || value === 'DEFAULT' || value === 'BANKRUPTCY') return END_REASON_TEXT[value];
  return value;
}

export type EventTone = 'neutral' | 'gold' | 'good' | 'warn' | 'bad';

export interface EventDescription {
  label: string;
  detail: string;
  tone: EventTone;
}

function n(details: Record<string, EventValue>, key: string): number {
  const value = details[key];
  return typeof value === 'number' ? value : 0;
}

function s(details: Record<string, EventValue>, key: string): string {
  const value = details[key];
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function principalReason(reason: string): string {
  if (reason === '') return '';
  const map: Record<string, string> = {
    'scheduled maturity': '到期扣款',
    'margin cash cure': '追保现金补足',
    'forced sale proceeds': '强平回款',
  };
  return `（${map[reason] ?? reason}）`;
}

function paymentSource(source: string): string {
  if (source === '') return '';
  const map: Record<string, string> = {
    'forced sale proceeds': '强平回款',
  };
  return `（${map[source] ?? source}）`;
}

/** Turn an engine journal event (raw type + details) into readable Chinese with key numbers. */
export function describeEvent(event: EngineEvent): EventDescription {
  const d = event.details;
  switch (event.type) {
    case 'TradeFilled': {
      const sells = s(d, 'side') === 'sell';
      const parts = [
        `${sells ? '卖出' : '买入'} ${num(n(d, 'qty'))} 股`,
        `均价 ${yen(n(d, 'averagePriceYen'))}`,
        `末价 ${yen(n(d, 'finalPriceYen'))}`,
        sells ? `净回款 ${yen(n(d, 'netCashYen'))}` : `佣金 ${yen(n(d, 'commissionYen'))}`,
      ];
      if (sells) parts.push(`已实现盈亏 ${signedYen(n(d, 'realizedPnlYen'))}`);
      return { label: sells ? '卖出成交' : '买入成交', detail: parts.join(' · '), tone: sells ? 'neutral' : 'gold' };
    }
    case 'ForcedSaleFilled':
      return {
        label: '强制卖出',
        detail: [
          `${num(n(d, 'qty'))} 股`,
          `均价 ${yen(n(d, 'averagePriceYen'))}`,
          `末价 ${yen(n(d, 'finalPriceYen'))}`,
          `强平费 ${yen(n(d, 'forcedFeeYen'))}`,
          `净回款 ${yen(n(d, 'netCashYen'))}`,
        ].join(' · '),
        tone: 'bad',
      };
    case 'MarginCall':
      return {
        label: '追保通知',
        detail:
          `逾期本息 ${yen(n(d, 'overdueYen'))} · 池缺口 ${yen(n(d, 'gapYen'))} · ` +
          `需补足 ${yen(n(d, 'requiredYen'))} · 当时现金 ${yen(n(d, 'cashYen'))}`,
        tone: 'warn',
      };
    case 'CashCureApplied':
      return {
        label: '现金补足',
        detail: `以现金提前偿还本金 ${yen(n(d, 'amountYen'))} 以填补池缺口`,
        tone: 'warn',
      };
    case 'InterestAccrued':
      return {
        label: '计提利息',
        detail:
          `${s(d, 'contractId')} · 本金 ${yen(n(d, 'principalYen'))} × 年利率 ` +
          `${percentFromBp(n(d, 'annualRateBp'))} → ${yen(n(d, 'amountYen'))}` +
          `（未付利息 ${yen(n(d, 'unpaidInterestYen'))}）`,
        tone: 'neutral',
      };
    case 'InterestPaid':
      return {
        label: '支付利息',
        detail: `${s(d, 'contractId')} · ${yen(n(d, 'amountYen'))}${paymentSource(s(d, 'source'))}`,
        tone: 'good',
      };
    case 'InterestUnpaid':
      return {
        label: '利息逾期',
        detail: `${s(d, 'contractId')} · 未付利息 ${yen(n(d, 'unpaidInterestYen'))}`,
        tone: 'bad',
      };
    case 'PrincipalPaid':
      return {
        label: '偿还本金',
        detail: `${s(d, 'contractId')} · ${yen(n(d, 'amountYen'))}${principalReason(s(d, 'reason'))}`,
        tone: 'good',
      };
    case 'LoanOriginated':
      return {
        label: '新增贷款',
        detail:
          `${s(d, 'contractId')} · 到账 ${yen(n(d, 'amountYen'))} · 年利率 ` +
          `${percentFromBp(n(d, 'annualRateBp'))} · 期限 ${num(n(d, 'termMonths'))} 月`,
        tone: 'gold',
      };
    case 'LoanRepaid':
      return {
        label: '主动还款',
        detail:
          `${s(d, 'contractId')} · 还款 ${yen(n(d, 'amountYen'))}` +
          `（利息 ${yen(n(d, 'interestPaidYen'))} / 本金 ${yen(n(d, 'principalPaidYen'))}）` +
          ` · 剩余本金 ${yen(n(d, 'remainingPrincipalYen'))}`,
        tone: 'good',
      };
    case 'Default':
      return {
        label: '违约终局',
        detail:
          `原因 ${endReasonShort(s(d, 'reason'))} · 现金 ${yen(n(d, 'cashYen'))} · ` +
          `持仓 ${num(n(d, 'positionQty'))} 股 · 池债务 ${yen(n(d, 'poolDebtYen'))} / ` +
          `能力 ${yen(n(d, 'poolCapacityYen'))} · 净资产 ${yen(n(d, 'netWorthYen'))}`,
        tone: 'bad',
      };
    case 'MonthCreditClosed':
      return {
        label: '信用月结',
        detail:
          `本月强平 ${num(n(d, 'forcedSalesThisMonth'))} 次 · 池债务 ${yen(n(d, 'poolDebtYen'))} / ` +
          `能力 ${yen(n(d, 'poolCapacityYen'))} · 现金 ${yen(n(d, 'cashYen'))}`,
        tone: 'neutral',
      };
    case 'MonthClosed': {
      const ended = d.ended === true;
      return {
        label: '月度结算',
        detail:
          `${s(d, 'monthLabel')} · 收盘 ${yen(n(d, 'closingPriceYen'))}（参考 ${yen(n(d, 'referencePriceYen'))}）` +
          ` · 现金 ${yen(n(d, 'cashYen'))} · 池债务 ${yen(n(d, 'poolDebtYen'))} / ` +
          `能力 ${yen(n(d, 'poolCapacityYen'))} · 净资产 ${yen(n(d, 'netWorthYen'))} · ` +
          `本月强平 ${num(n(d, 'forcedSalesThisMonth'))} 次` +
          (ended ? ` · 本局结束 ${endReasonShort(s(d, 'endReason'))}` : ''),
        tone: ended ? 'warn' : 'gold',
      };
    }
    case 'MarketStepRefreshed':
      return {
        label: '市场步刷新',
        detail:
          `参考 ${yen(n(d, 'referencePriceYen'))} · 五池竞价成交 ${num(n(d, 'volumeQty'))} 股 · ` +
          `新价 ${yen(n(d, 'priceYen'))} · 波动率 ${percentFromBp(n(d, 'volatilityBp'))} · ` +
          `新阶梯 买 ${num(n(d, 'bidOrderCount'))} 档 / 卖 ${num(n(d, 'askOrderCount'))} 档`,
        tone: 'neutral',
      };
    default: {
      const detail = Object.entries(d)
        .map(([key, value]) => `${key}=${value === null ? 'null' : String(value)}`)
        .join(' · ');
      return { label: event.type, detail: detail === '' ? '（无附加数据）' : detail, tone: 'neutral' };
    }
  }
}

const ERROR_TEXT: Record<string, string> = {
  INSUFFICIENT_CASH: '现金不足，无法完成这笔交易或还款。',
  INSUFFICIENT_COLLATERAL: '可用借款额度不足：借款后将超过抵押池当前可支撑的债务上限。',
  INSUFFICIENT_POSITION: '持仓股数不足，无法卖出这么多股。',
  NO_LIQUIDITY: '当前冻结流动性阶梯没有可成交的对手盘。',
  EXCEEDS_DEBT: '还款金额超过该合同的未偿本息合计。',
  UNKNOWN_CONTRACT: '找不到这份贷款合同，请重新选择。',
  CONTRACT_CLOSED: '该合同已结清，无需再还款。',
  STALE_REVISION: '页面状态已过期，请以最新画面重试。',
  GAME_OVER: '本局已结束，请重新开始后再操作。',
  INVALID_QUANTITY: '数量不合法：必须是正整数股。',
  INVALID_AMOUNT: '金额不合法：必须是正整数日元。',
  INVALID_COMMAND_ID: '操作编号无效，请重试。',
  INVALID_REVISION: '内部版本号无效，请重试。',
  COMMAND_ID_CONFLICT: '操作编号冲突，请重试。',
  ORDER_LIMIT: '单笔数量超过引擎允许的下单上限。',
  MONEY_LIMIT: '金额超过引擎的技术上限。',
  QUANTITY_LIMIT: '持仓数量超过引擎的技术上限。',
  OVERFLOW: '金额或数量超出引擎的安全整数范围。',
  COLLATERAL_SHORTFALL: '该卖出会使池债务超过卖出后的抵押能力，请先还款。',
  INVALID_PRICE: '价格不合法。',
  INVALID_SAVE: '存档状态无效。',
};

/** RuleError code -> friendly Chinese. Unknown codes still show the engine message. */
export function describeError(error: GameError): string {
  const mapped = ERROR_TEXT[error.code];
  if (mapped !== undefined) return `${mapped}（${error.code}）`;
  if (error.message !== '') return `${error.message}（${error.code}）`;
  return `操作失败（${error.code}）`;
}

function sn(summary: Record<string, EventValue>, key: string): number {
  const value = summary[key];
  return typeof value === 'number' ? value : 0;
}

function ss(summary: Record<string, EventValue>, key: string): string {
  const value = summary[key];
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/** Human-readable receipt built only from the engine receipt (summary + events). */
export function describeReceipt(receipt: CommandReceipt): string {
  const sum = receipt.summary;
  switch (receipt.commandType) {
    case 'BuyStock':
    case 'SellStock': {
      const trade = receipt.events.find((event) => event.type === 'TradeFilled')?.details;
      const sells = receipt.commandType === 'SellStock';
      const filled = trade ? n(trade, 'qty') : sn(sum, 'qtyFilled');
      const requested = sn(sum, 'qtyRequested');
      const average = trade ? n(trade, 'averagePriceYen') : sn(sum, 'priceYen');
      const last = trade ? n(trade, 'finalPriceYen') : sn(sum, 'priceYen');
      if (sells) {
        const net = trade ? n(trade, 'netCashYen') : 0;
        const pnl = trade ? n(trade, 'realizedPnlYen') : 0;
        return (
          `卖出成交 ${num(filled)} / ${num(requested)} 股 · 均价 ${yen(average)} · 末价 ${yen(last)} · ` +
          `净回款 ${yen(net)} · 已实现盈亏 ${signedYen(pnl)} · 现金 ${yen(sn(sum, 'cashYen'))}`
        );
      }
      const commission = trade ? n(trade, 'commissionYen') : 0;
      return (
        `买入成交 ${num(filled)} / ${num(requested)} 股 · 均价 ${yen(average)} · 末价 ${yen(last)} · ` +
        `佣金 ${yen(commission)} · 现金 ${yen(sn(sum, 'cashYen'))} · 持仓 ${num(sn(sum, 'positionQty'))} 股`
      );
    }
    case 'Borrow':
      return (
        `借款到账 ${yen(sn(sum, 'amountYen'))} · 合同 ${ss(sum, 'contractId')} · ` +
        `现金 ${yen(sn(sum, 'cashYen'))} · 可用借款 ${yen(sn(sum, 'availableBorrowingYen'))}`
      );
    case 'Repay':
      return (
        `还款 ${yen(sn(sum, 'amountYen'))} · 合同 ${ss(sum, 'contractId')}` +
        `（利息 ${yen(sn(sum, 'interestPaidYen'))} / 本金 ${yen(sn(sum, 'principalPaidYen'))}）· ` +
        `现金 ${yen(sn(sum, 'cashYen'))} · 池债务 ${yen(sn(sum, 'poolDebtYen'))}`
      );
    case 'AdvanceMonth': {
      const ended = sum.ended === true;
      return (
        `月结 ${ss(sum, 'monthLabel')} 完成 · 收盘 ${yen(sn(sum, 'closingPriceYen'))}` +
        `（参考 ${yen(sn(sum, 'referencePriceYen'))}）· 现金 ${yen(sn(sum, 'cashYen'))} · ` +
        `净资产 ${yen(sn(sum, 'netWorthYen'))} · 本月强平 ${num(sn(sum, 'forcedSalesThisMonth'))} 次` +
        (ended ? ` · 本局结束：${endReasonShort(ss(sum, 'endReason'))}` : '')
      );
    }
    default:
      return receipt.commandType;
  }
}
