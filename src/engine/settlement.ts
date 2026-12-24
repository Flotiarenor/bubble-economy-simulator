import { InvariantError } from './errors';
import {
  netWorthYen,
  poolCapacityYen,
  settleCreditMonth,
  totalPoolDebt,
} from './credit';
import { refreshMarketStep } from './market';
import { mulDivRoundUnsigned, requireSafeInteger } from './math';
import type { EngineEvent, GameState, MonthReport } from './types';

export function monthLabelFor(config: GameState['config'], monthIndex: number): string {
  const total = config.startingMonth.year * 12 + (config.startingMonth.month - 1) + monthIndex;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * Close the current month. This is the only place where a reference return is
 * marked into the market, where the autonomous close auction runs, and where
 * loan accrual/collection/workout happens. Everything runs on a draft which
 * dispatch publishes only if every step and every invariant pass.
 */
export function settleMonthInDraft(state: GameState): {
  events: EngineEvent[];
  report: MonthReport;
  closingMonthIndex: number;
} {
  if (state.ended) throw new InvariantError('cannot settle a month after the game ended');
  const config = state.config;
  const refs = config.asset.referencePrices;
  const closingMonthIndex = state.monthIndex;
  const oldReference = refs[Math.min(closingMonthIndex, refs.length - 1)];
  if (oldReference === undefined) throw new InvariantError('reference path is empty');
  const hasNextReference = closingMonthIndex + 1 < refs.length;
  const nextReference = hasNextReference
    ? refs[closingMonthIndex + 1]
    : oldReference;
  if (nextReference === undefined) throw new InvariantError('next reference is missing');

  const events: EngineEvent[] = [];
  const previousPriceYen = state.market.priceYen;

  // The historical reference return is a mark-to-market of the game stock, not
  // a player trade and not an order. After it, the autonomous close auction
  // decides the closing price. With no player participation and no deviation,
  // every satellite's net demand is zero at the new reference.
  if (hasNextReference) {
    state.market.priceYen = Math.max(
      config.asset.tickSizeYen,
      mulDivRoundUnsigned(state.market.priceYen, nextReference, oldReference, 'mark to next reference'),
    );
  }

  const refreshed = refreshMarketStep(state, nextReference, previousPriceYen);
  events.push(refreshed.event);

  const creditResult = settleCreditMonth(
    state,
    closingMonthIndex,
    events,
  );

  // The normal horizon end must not overwrite a credit default from this close.
  if (!state.ended && closingMonthIndex + 1 >= refs.length) {
    state.ended = true;
    state.endReason = 'HORIZON';
  }
  state.monthIndex = closingMonthIndex + 1;

  const closingPrice = state.market.priceYen;
  const reportEvents = [...events];
  const report: MonthReport = {
    monthIndex: closingMonthIndex,
    monthLabel: monthLabelFor(config, closingMonthIndex),
    referencePriceYen: nextReference,
    previousPriceYen,
    closingPriceYen: closingPrice,
    cashYen: state.cashYen,
    positionQty: state.position.qty,
    positionCostYen: state.position.costYen,
    poolDebtYen: totalPoolDebt(state),
    poolCapacityYen: poolCapacityYen(state),
    availableBorrowingYen: Math.max(0, poolCapacityYen(state) - totalPoolDebt(state)),
    netWorthYen: netWorthYen(state),
    forcedSalesThisMonth: creditResult.forcedSalesThisMonth,
    contracts: state.contracts.map((c) => ({
      contractId: c.terms.contractId,
      principalYen: c.balance.principalYen,
      unpaidInterestYen: c.balance.unpaidInterestYen,
      status: c.balance.status,
    })),
    events: reportEvents,
  };
  const closedEvent: EngineEvent = {
    type: 'MonthClosed',
    monthIndex: closingMonthIndex,
    details: {
      monthLabel: report.monthLabel,
      referencePriceYen: nextReference,
      closingPriceYen: closingPrice,
      cashYen: report.cashYen,
      poolDebtYen: report.poolDebtYen,
      poolCapacityYen: report.poolCapacityYen,
      netWorthYen: report.netWorthYen,
      forcedSalesThisMonth: creditResult.forcedSalesThisMonth,
      ended: state.ended,
      endReason: state.endReason,
    },
  };
  report.events.push(closedEvent);
  events.push(closedEvent);
  state.monthReports.push(report);
  requireSafeInteger(report.closingPriceYen, 'closing price');
  return { events, report, closingMonthIndex };
}
