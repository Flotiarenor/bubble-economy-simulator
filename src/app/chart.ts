/**
 * Persistent price chart: one lightweight-charts instance per page load.
 * Renders the actual game mark and the fixed synthetic reference path for the
 * same months. Data comes only from engine state/view (monthReports + live mark).
 */
import type { GameState, GameView, Phase1Config } from '../engine';

interface ChartPoint {
  time: number;
  value: number;
}

export interface PriceSeriesData {
  actual: ChartPoint[];
  reference: ChartPoint[];
}

export interface ChartUpdateSummary {
  actualPoints: number;
  referencePoints: number;
}

let instanceSequence = 0;

/** UTC timestamp (seconds) for the first day of the calendar month of a game month index. */
export function monthTimestamp(config: Phase1Config, monthIndex: number): number {
  return Math.floor(
    Date.UTC(config.startingMonth.year, config.startingMonth.month - 1 + monthIndex, 1) / 1000,
  );
}

/**
 * History = each closed month's report (closing price at that month's index).
 * While the game is live, append the current decision month's mark and reference
 * so the two lines extend with every successful command.
 */
export function buildPriceSeries(state: GameState, view: GameView): PriceSeriesData {
  const actual: ChartPoint[] = [];
  const reference: ChartPoint[] = [];
  for (const report of state.monthReports) {
    const time = monthTimestamp(state.config, report.monthIndex);
    actual.push({ time, value: report.closingPriceYen });
    reference.push({ time, value: report.referencePriceYen });
  }
  if (!state.ended) {
    const time = monthTimestamp(state.config, state.monthIndex);
    actual.push({ time, value: view.priceYen });
    reference.push({ time, value: view.referencePriceYen });
  }
  return { actual, reference };
}

function formatMonth(time: number): string {
  const date = new Date(time * 1000);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function tickFormatter(time: number, tickMarkType: number): string {
  const date = new Date(time * 1000);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  if (tickMarkType === 0) return String(year);
  if (tickMarkType === 1) return `${month}月`;
  return `${year}-${String(month).padStart(2, '0')}`;
}

function priceLabel(price: number): string {
  const rounded = Math.round(price);
  return `¥${String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

export class PriceChart {
  private chart: LwcChart | null = null;
  private priceSeries: LwcSeries | null = null;
  private referenceSeries: LwcSeries | null = null;
  private lastPointCount = -1;

  constructor(private readonly host: HTMLElement) {}

  /** Create the chart + series once, then only setData/update afterwards. */
  private ensureCreated(): void {
    if (this.chart !== null) return;
    const library = window.LightweightCharts;
    if (library === undefined) throw new Error('本地 lightweight-charts 未加载');

    const chart = library.createChart(this.host, {
      autoSize: true,
      layout: {
        background: { type: 'solid', color: '#11161d' },
        textColor: '#8b97a6',
        fontFamily: '"Cascadia Mono", "SFMono-Regular", Consolas, "Microsoft YaHei", monospace',
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: 'rgba(43, 54, 68, 0.38)' },
        horzLines: { color: 'rgba(43, 54, 68, 0.38)' },
      },
      rightPriceScale: {
        borderColor: '#232c38',
        scaleMargins: { top: 0.12, bottom: 0.08 },
        minimumWidth: 64,
        entireTextOnly: true,
      },
      timeScale: {
        borderColor: '#232c38',
        rightOffset: 2,
        barSpacing: 12,
        fixLeftEdge: true,
        lockVisibleTimeRangeOnResize: true,
        rightBarStaysOnScroll: true,
        timeVisible: false,
        secondsVisible: false,
        tickMarkFormatter: tickFormatter,
      },
      crosshair: {
        vertLine: { color: 'rgba(240, 185, 11, 0.32)', labelBackgroundColor: '#2a3341' },
        horzLine: { color: 'rgba(240, 185, 11, 0.32)', labelBackgroundColor: '#2a3341' },
      },
      handleScroll: {
        mouseWheel: false,
        pressedMouseMove: true,
        horzTouchDrag: false,
        vertTouchDrag: false,
      },
      handleScale: false,
      localization: {
        timeFormatter: formatMonth,
        priceFormatter: priceLabel,
      },
    });

    const priceSeries = chart.addAreaSeries({
      lineColor: '#f0b90b',
      lineWidth: 2,
      topColor: 'rgba(240, 185, 11, 0.26)',
      bottomColor: 'rgba(240, 185, 11, 0.015)',
      priceLineVisible: true,
      priceLineColor: 'rgba(240, 185, 11, 0.4)',
      priceLineWidth: 1,
      priceLineStyle: 2,
      lastValueVisible: true,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 4,
      priceFormat: { type: 'price', precision: 0, minMove: 1 },
    });
    const referenceSeries = chart.addLineSeries({
      color: '#6f8fb8',
      lineWidth: 1,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 3,
      priceFormat: { type: 'price', precision: 0, minMove: 1 },
    });

    this.chart = chart;
    this.priceSeries = priceSeries;
    this.referenceSeries = referenceSeries;
    instanceSequence += 1;
    this.host.dataset.chartInstance = String(instanceSequence);
  }

  update(state: GameState, view: GameView): ChartUpdateSummary {
    this.ensureCreated();
    const chart = this.chart;
    const priceSeries = this.priceSeries;
    const referenceSeries = this.referenceSeries;
    if (chart === null || priceSeries === null || referenceSeries === null) {
      throw new Error('图表尚未初始化');
    }
    const data = buildPriceSeries(state, view);
    priceSeries.setData(data.actual);
    referenceSeries.setData(data.reference);
    if (data.actual.length !== this.lastPointCount) {
      this.lastPointCount = data.actual.length;
      chart.timeScale().fitContent();
    }
    return { actualPoints: data.actual.length, referencePoints: data.reference.length };
  }
}
