/**
 * Minimal typings for the locally served lightweight-charts v4 standalone build
 * (public/phase1/vendor/lightweight-charts.v4.js, kept separate from the v5 build
 * used by the v2 terminal). Only the surface the app uses is declared; no
 * @types package and no network fetch are involved.
 */
interface LwcSeries {
  setData(data: ReadonlyArray<{ time: number; value: number }>): void;
  applyOptions(options: Record<string, unknown>): void;
}

interface LwcTimeScale {
  fitContent(): void;
}

interface LwcChart {
  addAreaSeries(options?: Record<string, unknown>): LwcSeries;
  addLineSeries(options?: Record<string, unknown>): LwcSeries;
  timeScale(): LwcTimeScale;
  applyOptions(options: Record<string, unknown>): void;
  remove(): void;
}

interface LightweightChartsGlobal {
  createChart(container: HTMLElement, options?: Record<string, unknown>): LwcChart;
  version?(): string;
}

interface Window {
  LightweightCharts?: LightweightChartsGlobal;
}
