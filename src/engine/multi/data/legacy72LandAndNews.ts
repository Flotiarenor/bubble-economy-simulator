import type { MultiLandParcelDefinition, MultiNewsDefinition } from '../types';

/**
 * Legacy 8 land parcels scaled from 万元 (legacy) to integer yen (×10,000).
 * Coordinates (x, y) are preserved for the deferred map-based purchasing UI.
 *
 * Reference values follow the legacy Act 1/2 boom -> Act 3 crash/slow-bleed
 * growth curve deterministically (no runtime RNG).
 */
interface RawLandSeed {
  id: string;
  name: string;
  kind: string;
  x: number;
  y: number;
  initialManYen: number;
  betaBp: number;
}

const RAW_PARCELS: readonly RawLandSeed[] = [
  { id: 'L-001', name: '银座核心商业地块', kind: '商业', x: 820, y: 430, initialManYen: 900, betaBp: 11_000 },
  { id: 'L-002', name: '丸之内写字楼地块', kind: '办公', x: 760, y: 380, initialManYen: 760, betaBp: 10_500 },
  { id: 'L-003', name: '六本木住宅地块', kind: '住宅', x: 640, y: 470, initialManYen: 560, betaBp: 10_000 },
  { id: 'L-004', name: '品川仓储物流地块', kind: '仓储', x: 620, y: 720, initialManYen: 420, betaBp: 9_200 },
  { id: 'L-005', name: '新宿站前综合地块', kind: '综合', x: 500, y: 350, initialManYen: 1250, betaBp: 11_200 },
  { id: 'L-006', name: '筑地市场商铺地块', kind: '商铺', x: 860, y: 560, initialManYen: 350, betaBp: 9_500 },
  { id: 'L-007', name: '多摩川郊区住宅地块', kind: '住宅', x: 300, y: 640, initialManYen: 300, betaBp: 8_800 },
  { id: 'L-008', name: '横滨港工业地块', kind: '工业', x: 420, y: 820, initialManYen: 680, betaBp: 9_600 },
];

function baseLandGrowthBp(round: number): number {
  if (round <= 24) return 80;
  if (round <= 60) return 120 + Math.floor((round - 25) * 2);
  if (round === 61) return -3000;
  if (round === 62) return -2500;
  return -60;
}

function buildReferenceValues(initialValueYen: number, betaBp: number, turns: number): number[] {
  const out: number[] = [];
  let current = initialValueYen;
  for (let turn = 0; turn < turns; turn++) {
    const rawGrowth = baseLandGrowthBp(turn + 1);
    const scaledGrowth = Math.trunc((rawGrowth * betaBp) / 10_000);
    const next = Math.max(10_000, Math.round((current * (10_000 + scaledGrowth)) / 10_000));
    // Round to nearest 10,000 yen to stay clean in legacy 万元 units.
    current = Math.max(10_000, Math.round(next / 10_000) * 10_000);
    out.push(current);
  }
  return out;
}

export function buildLegacyLandParcels(turns: number): MultiLandParcelDefinition[] {
  return RAW_PARCELS.map((seed) => {
    const initialValueYen = seed.initialManYen * 10_000;
    return {
      id: seed.id,
      name: seed.name,
      kind: seed.kind,
      x: seed.x,
      y: seed.y,
      initialValueYen,
      referenceValuesYen: buildReferenceValues(initialValueYen, seed.betaBp, turns),
      baseSellSlippageBp: 100,
      maxSellSlippageBp: 2500,
    };
  });
}

export const LEGACY72_NEWS: readonly MultiNewsDefinition[] = [
  { id: 'N-001', atTurn: 0, title: '泡沫前夜', text: '1985 年，广场协议后的日元急速升值。出口转弱，资金却开始涌向土地与股票。', gaugeDelta: 0 },
  { id: 'N-002', atTurn: 6, title: '秃鹫基金举牌', text: '一家海外基金在公开市场吸纳股份，要求公司提高资本效率。股东稳定度下降。', gaugeDelta: -700 },
  { id: 'N-003', atTurn: 12, title: '地价抬头', text: '东京核心区地价连续数月上涨，银行开始主动上门询问是否需要并购贷款。', gaugeDelta: 0 },
  { id: 'N-004', atTurn: 18, title: '收购传闻', text: '市场传言一家综合商社正在组建收购联合体。收购压力升温。', gaugeDelta: -500 },
  { id: 'N-005', atTurn: 24, title: '融资狂欢', text: '金融自由化与低利率叠加，地价与股价进入自我强化的上升螺旋。股东暂时站到了你这边。', gaugeDelta: 900 },
  { id: 'N-006', atTurn: 30, title: '股票神话', text: '指数再创新高。银行、地产、商社轮番上涨，人人都相信地价不会下跌。', gaugeDelta: 0 },
  { id: 'N-007', atTurn: 36, title: '东京地价飙升', text: '核心地块一天一个价，抵押物重估带来的可借额度像滚雪球一样增长。', gaugeDelta: 0 },
  { id: 'N-008', atTurn: 42, title: '窗口指导', text: '大藏省要求银行抑制房地产贷款。资金仍在流入，但门缝开始收紧。', gaugeDelta: 0 },
  { id: 'N-009', atTurn: 48, title: '最后的狂欢', text: '融资成本仍然很低，地价涨幅远高于利息。每个人都觉得自己能在音乐停下前离场。', gaugeDelta: 0 },
  { id: 'N-010', atTurn: 54, title: '泡沫顶点', text: '利率开始抬头，银行内部已经有人讨论“抵押物真的值这个价吗”。', gaugeDelta: 0 },
  { id: 'N-011', atTurn: 60, title: '地价急转直下', text: '银行收紧鉴定与抵押率。地价单月重挫，抵押品价值瞬间蒸发，杠杆开始反噬。', gaugeDelta: 0 },
  { id: 'N-012', atTurn: 61, title: '追保潮', text: '股价与地价同步下跌，银行要求追加担保。卖出本身又成了下一轮下跌的理由。', gaugeDelta: 0 },
  { id: 'N-013', atTurn: 63, title: '流动性枯竭', text: '土地挂牌无人接盘，成交价与账面价的裂口越来越大。想卖，也得有人买。', gaugeDelta: 0 },
  { id: 'N-014', atTurn: 66, title: '资产负债表衰退', text: '企业不再追求利润最大化，而是忙着还债。地价进入漫长阴跌。', gaugeDelta: 0 },
  { id: 'N-015', atTurn: 70, title: '漫长阴跌', text: '泡沫破裂不是一声巨响，而是一场持续十几年的慢性病。游戏把它压缩成了最后几个月。', gaugeDelta: 0 },
];
