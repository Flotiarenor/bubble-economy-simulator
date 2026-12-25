import type { MultiLandParcelDefinition } from '../types';

/**
 * 60 real-world Greater Tokyo & Yokohama land parcels covering the full
 * 33.7 × 34.8 km 3D map extent (lon 139.4486..139.8210, lat 35.4193..35.7315).
 *
 * Price ladder spans 180万 JPY (1,800,000) for entry suburban/industrial lots
 * all the way up to 5亿 JPY (500,000,000) for Ginza 4-chome & Marunouchi flagships.
 * Low-rise residential, retail, warehouse, and industrial parcels are explicitly
 * preserved as full 3D building meshes inside their parcel radius during offline baking.
 */
export interface RealLandSeed {
  readonly id: string;
  readonly name: string;
  readonly district: string;
  readonly kind: string;
  readonly lon: number;
  readonly lat: number;
  readonly radiusM: number;
  readonly initialManYen: number;
  readonly betaBp: number;
}

const WORLD_MIN_LON = 139.4486444;
const WORLD_MAX_LON = 139.8209504;
const WORLD_MIN_LAT = 35.419299;
const WORLD_MAX_LAT = 35.7315479;

export const REAL_JAPAN60_LAND_SEEDS: readonly RealLandSeed[] = [
  // 1. 皇居东·金融财阀核心 (Flagship Core: up to 5亿 JPY)
  { id: 'L-001', name: '银座四丁目地王', district: '皇居东核心', kind: '核心商业', lon: 139.7652, lat: 35.6712, radiusM: 220, initialManYen: 50000, betaBp: 12000 },
  { id: 'L-002', name: '丸之内核心写字楼', district: '皇居东核心', kind: '顶级写字楼', lon: 139.7644, lat: 35.6812, radiusM: 250, initialManYen: 42000, betaBp: 11800 },
  { id: 'L-003', name: '大手町金融街区', district: '皇居东核心', kind: '顶级写字楼', lon: 139.7662, lat: 35.6870, radiusM: 250, initialManYen: 36000, betaBp: 11500 },
  { id: 'L-004', name: '日本桥证券金融街', district: '皇居东核心', kind: '核心商业', lon: 139.7745, lat: 35.6838, radiusM: 240, initialManYen: 28000, betaBp: 11400 },
  { id: 'L-005', name: '有乐町站前商业', district: '皇居东核心', kind: '核心商业', lon: 139.7632, lat: 35.6749, radiusM: 200, initialManYen: 24000, betaBp: 11200 },
  { id: 'L-006', name: '霞关·虎之门商办', district: '皇居东核心', kind: '写字楼', lon: 139.7505, lat: 35.6695, radiusM: 240, initialManYen: 21000, betaBp: 11000 },
  { id: 'L-007', name: '新桥商务街区', district: '皇居东核心', kind: '综合商办', lon: 139.7582, lat: 35.6662, radiusM: 220, initialManYen: 16500, betaBp: 10800 },
  { id: 'L-008', name: '筑地市场商铺街', district: '皇居东核心', kind: '商铺', lon: 139.7706, lat: 35.6652, radiusM: 220, initialManYen: 9800, betaBp: 10000 },

  // 2. 新宿·涩谷·六本木副都心 (High-rise & Prime Retail)
  { id: 'L-009', name: '西新宿摩天楼群', district: '副都心核心', kind: '顶级写字楼', lon: 139.6940, lat: 35.6908, radiusM: 300, initialManYen: 34000, betaBp: 11800 },
  { id: 'L-010', name: '新宿东口·歌舞伎町', district: '副都心核心', kind: '核心商业', lon: 139.7026, lat: 35.6938, radiusM: 240, initialManYen: 26000, betaBp: 11600 },
  { id: 'L-011', name: '涩谷站前百货圈', district: '副都心核心', kind: '核心商业', lon: 139.7016, lat: 35.6588, radiusM: 260, initialManYen: 22000, betaBp: 11400 },
  { id: 'L-012', name: '六本木繁华商业', district: '副都心核心', kind: '核心商业', lon: 139.7314, lat: 35.6628, radiusM: 250, initialManYen: 19500, betaBp: 11500 },
  { id: 'L-013', name: '赤坂·溜池山王', district: '副都心核心', kind: '综合商办', lon: 139.7376, lat: 35.6736, radiusM: 240, initialManYen: 17500, betaBp: 11100 },
  { id: 'L-014', name: '青山·表参道大道', district: '副都心核心', kind: '核心商业', lon: 139.7124, lat: 35.6654, radiusM: 240, initialManYen: 18000, betaBp: 11200 },
  { id: 'L-015', name: '原宿时尚商业街', district: '副都心核心', kind: '商铺', lon: 139.7032, lat: 35.6704, radiusM: 210, initialManYen: 12000, betaBp: 10800 },
  { id: 'L-016', name: '麻布·白金台豪宅', district: '副都心核心', kind: '高端住宅', lon: 139.7295, lat: 35.6512, radiusM: 260, initialManYen: 14500, betaBp: 10600 },
  { id: 'L-017', name: '惠比寿·代官山', district: '副都心核心', kind: '综合商办', lon: 139.7082, lat: 35.6476, radiusM: 240, initialManYen: 11000, betaBp: 10500 },
  { id: 'L-018', name: '广尾低层使馆住宅', district: '副都心核心', kind: '高端住宅', lon: 139.7222, lat: 35.6524, radiusM: 230, initialManYen: 10500, betaBp: 10400 },

  // 3. 城北·城东传统商业与文教区 (Mid-tier Commercial & Retail)
  { id: 'L-019', name: '池袋站前副都心', district: '城北·城东', kind: '综合商业', lon: 139.7112, lat: 35.7290, radiusM: 260, initialManYen: 15000, betaBp: 11000 },
  { id: 'L-020', name: '秋叶原电器街', district: '城北·城东', kind: '商铺', lon: 139.7728, lat: 35.6986, radiusM: 220, initialManYen: 11500, betaBp: 10700 },
  { id: 'L-021', name: '神田·小川町商办', district: '城北·城东', kind: '写字楼', lon: 139.7662, lat: 35.6928, radiusM: 220, initialManYen: 9200, betaBp: 10400 },
  { id: 'L-022', name: '上野·阿美横丁', district: '城北·城东', kind: '商铺', lon: 139.7745, lat: 35.7112, radiusM: 240, initialManYen: 8600, betaBp: 10200 },
  { id: 'L-023', name: '浅草仲见世商铺', district: '城北·城东', kind: '商铺', lon: 139.7966, lat: 35.7124, radiusM: 240, initialManYen: 6200, betaBp: 9800 },
  { id: 'L-024', name: '饭田桥·九段下', district: '城北·城东', kind: '综合商办', lon: 139.7478, lat: 35.6994, radiusM: 230, initialManYen: 8400, betaBp: 10200 },
  { id: 'L-025', name: '四谷·市谷办公带', district: '城北·城东', kind: '写字楼', lon: 139.7322, lat: 35.6892, radiusM: 230, initialManYen: 7800, betaBp: 10100 },
  { id: 'L-026', name: '锦糸町商业副核', district: '城北·城东', kind: '综合商业', lon: 139.8136, lat: 35.6966, radiusM: 240, initialManYen: 5400, betaBp: 9900 },
  { id: 'L-027', name: '两国·门前仲町', district: '城北·城东', kind: '商铺', lon: 139.7955, lat: 35.6725, radiusM: 240, initialManYen: 4200, betaBp: 9600 },

  // 4. 品川与东京湾·临海再开发与物流 (Waterfront Boom & Logistics)
  { id: 'L-028', name: '品川站前枢纽', district: '东京湾岸', kind: '综合商办', lon: 139.7392, lat: 35.6288, radiusM: 260, initialManYen: 13500, betaBp: 10900 },
  { id: 'L-029', name: '晴海·月岛临海', district: '东京湾岸', kind: '综合开发', lon: 139.7826, lat: 35.6574, radiusM: 280, initialManYen: 12500, betaBp: 11600 },
  { id: 'L-030', name: '丰洲临海开发地', district: '东京湾岸', kind: '综合开发', lon: 139.7958, lat: 35.6548, radiusM: 300, initialManYen: 8800, betaBp: 11500 },
  { id: 'L-031', name: '芝浦·品川埠头仓储', district: '东京湾岸', kind: '仓储物流', lon: 139.7525, lat: 35.6365, radiusM: 280, initialManYen: 5200, betaBp: 9800 },
  { id: 'L-032', name: '滨松町·竹芝码头', district: '东京湾岸', kind: '写字楼', lon: 139.7582, lat: 35.6552, radiusM: 240, initialManYen: 11200, betaBp: 10600 },
  { id: 'L-033', name: '大崎·五反田再开发', district: '东京湾岸', kind: '综合商办', lon: 139.7262, lat: 35.6224, radiusM: 250, initialManYen: 7400, betaBp: 10300 },
  { id: 'L-034', name: '天王洲岛临海物流', district: '东京湾岸', kind: '仓储物流', lon: 139.7505, lat: 35.6212, radiusM: 260, initialManYen: 4600, betaBp: 10400 },
  { id: 'L-035', name: '大井集装箱物流区', district: '东京湾岸', kind: '仓储物流', lon: 139.7522, lat: 35.5968, radiusM: 320, initialManYen: 780, betaBp: 9400 },
  { id: 'L-036', name: '蒲田·大森商工街', district: '东京湾岸', kind: '商铺', lon: 139.7164, lat: 35.5624, radiusM: 250, initialManYen: 650, betaBp: 9500 },
  { id: 'L-037', name: '羽田临空仓储基地', district: '东京湾岸', kind: '仓储物流', lon: 139.7485, lat: 35.5522, radiusM: 300, initialManYen: 520, betaBp: 9300 },

  // 5. 城西·世田谷·多摩川住宅带 (Low-rise Residential & Suburban)
  { id: 'L-038', name: '目黑·中目黑住宅', district: '城西住宅带', kind: '高端住宅', lon: 139.7018, lat: 35.6395, radiusM: 250, initialManYen: 8200, betaBp: 10200 },
  { id: 'L-039', name: '自由之丘住宅商街', district: '城西住宅带', kind: '高端住宅', lon: 139.6688, lat: 35.6075, radiusM: 260, initialManYen: 6400, betaBp: 10100 },
  { id: 'L-040', name: '田园调布低层豪宅', district: '城西住宅带', kind: '高端住宅', lon: 139.6672, lat: 35.5968, radiusM: 260, initialManYen: 7600, betaBp: 10300 },
  { id: 'L-041', name: '世田谷·三轩茶屋', district: '城西住宅带', kind: '住宅', lon: 139.6708, lat: 35.6436, radiusM: 250, initialManYen: 4800, betaBp: 9800 },
  { id: 'L-042', name: '成城学园低层宅地', district: '城西住宅带', kind: '高端住宅', lon: 139.5992, lat: 35.6402, radiusM: 280, initialManYen: 5200, betaBp: 9900 },
  { id: 'L-043', name: '二子玉川沿河住宅', district: '城西住宅带', kind: '综合开发', lon: 139.6268, lat: 35.6116, radiusM: 270, initialManYen: 3900, betaBp: 9800 },
  { id: 'L-044', name: '中野·高圆寺商住', district: '城西住宅带', kind: '商铺', lon: 139.6656, lat: 35.7066, radiusM: 250, initialManYen: 4500, betaBp: 9700 },
  { id: 'L-045', name: '荻洼·阿佐谷住宅', district: '城西住宅带', kind: '住宅', lon: 139.6202, lat: 35.7044, radiusM: 260, initialManYen: 3600, betaBp: 9500 },
  { id: 'L-046', name: '吉祥寺商业住宅圈', district: '城西住宅带', kind: '综合商业', lon: 139.5798, lat: 35.7032, radiusM: 260, initialManYen: 5800, betaBp: 10100 },
  { id: 'L-047', name: '三鹰·调布西郊宅地', district: '城西住宅带', kind: '郊区开发', lon: 139.5442, lat: 35.6518, radiusM: 300, initialManYen: 480, betaBp: 9100 },
  { id: 'L-048', name: '多摩川河畔开发地', district: '城西住宅带', kind: '郊区开发', lon: 139.5762, lat: 35.6052, radiusM: 300, initialManYen: 380, betaBp: 9000 },

  // 6. 川崎·横滨·神奈川 (Keihin Industrial, Port & Satellite Cities)
  { id: 'L-049', name: '川崎站前核心商业', district: '川崎·横滨', kind: '综合商业', lon: 139.6968, lat: 35.5308, radiusM: 260, initialManYen: 6800, betaBp: 10100 },
  { id: 'L-050', name: '川崎临海重工业带', district: '川崎·横滨', kind: '工业', lon: 139.7422, lat: 35.5125, radiusM: 340, initialManYen: 3800, betaBp: 9500 },
  { id: 'L-051', name: '武藏小杉工厂转型地', district: '川崎·横滨', kind: '综合开发', lon: 139.6596, lat: 35.5766, radiusM: 270, initialManYen: 4400, betaBp: 10000 },
  { id: 'L-052', name: '沟之口·登户住宅', district: '川崎·横滨', kind: '住宅', lon: 139.6104, lat: 35.5994, radiusM: 270, initialManYen: 620, betaBp: 9200 },
  { id: 'L-053', name: '鹤见临海厂房区', district: '川崎·横滨', kind: '工业', lon: 139.6852, lat: 35.4986, radiusM: 320, initialManYen: 750, betaBp: 9300 },
  { id: 'L-054', name: '横滨站前商业枢纽', district: '川崎·横滨', kind: '核心商业', lon: 139.6224, lat: 35.4658, radiusM: 280, initialManYen: 11800, betaBp: 10800 },
  { id: 'L-055', name: '横滨港·港未来21', district: '川崎·横滨', kind: '综合开发', lon: 139.6345, lat: 35.4558, radiusM: 320, initialManYen: 14000, betaBp: 11400 },
  { id: 'L-056', name: '横滨关内·中华街', district: '川崎·横滨', kind: '核心商业', lon: 139.6424, lat: 35.4438, radiusM: 260, initialManYen: 8500, betaBp: 10400 },
  { id: 'L-057', name: '本牧埠头港口仓储', district: '川崎·横滨', kind: '仓储物流', lon: 139.6695, lat: 35.4322, radiusM: 340, initialManYen: 3200, betaBp: 9400 },
  { id: 'L-058', name: '新横滨新干线商办', district: '川崎·横滨', kind: '写字楼', lon: 139.6176, lat: 35.5076, radiusM: 270, initialManYen: 5600, betaBp: 10200 },
  { id: 'L-059', name: '青叶台·田园都市宅地', district: '川崎·横滨', kind: '郊区开发', lon: 139.5174, lat: 35.5432, radiusM: 300, initialManYen: 320, betaBp: 9200 },
  { id: 'L-060', name: '大和站周边郊区用地', district: '川崎·横滨', kind: '郊区开发', lon: 139.4618, lat: 35.4698, radiusM: 320, initialManYen: 200, betaBp: 8900 },

  // 7. 西南·多摩丘陵与田园都市带 (1980s Suburban New-Town Boom: 150万–2,400万)
  { id: 'L-061', name: '町田站前商业圈', district: '多摩·町田', kind: '综合商业', lon: 139.4535, lat: 35.5425, radiusM: 280, initialManYen: 2400, betaBp: 9900 },
  { id: 'L-062', name: '新百合丘新城宅地', district: '多摩·町田', kind: '郊区开发', lon: 139.5076, lat: 35.6038, radiusM: 300, initialManYen: 1650, betaBp: 9600 },
  { id: 'L-063', name: '多摩广场田园住宅', district: '多摩·町田', kind: '住宅', lon: 139.5582, lat: 35.5774, radiusM: 290, initialManYen: 1850, betaBp: 9700 },
  { id: 'L-064', name: '港北新城开发核心', district: '多摩·町田', kind: '郊区开发', lon: 139.5786, lat: 35.5532, radiusM: 320, initialManYen: 1200, betaBp: 9800 },
  { id: 'L-065', name: '长津田·东名高速物流', district: '多摩·町田', kind: '仓储物流', lon: 139.4952, lat: 35.5318, radiusM: 320, initialManYen: 420, betaBp: 9200 },
  { id: 'L-066', name: '中央林间通勤睡城', district: '多摩·町田', kind: '住宅', lon: 139.4498, lat: 35.5078, radiusM: 300, initialManYen: 340, betaBp: 9100 },
  { id: 'L-067', name: '狛江·稻城沿河宅地', district: '多摩·町田', kind: '郊区开发', lon: 139.5416, lat: 35.6358, radiusM: 300, initialManYen: 520, betaBp: 9200 },
  { id: 'L-068', name: '鹤川·玉川学园郊区', district: '多摩·町田', kind: '郊区开发', lon: 139.4812, lat: 35.5812, radiusM: 320, initialManYen: 260, betaBp: 9000 },

  // 8. 中南·横滨内陆与相铁/京急沿线 (Inland Yokohama & Commuter Belt: 180万–2,600万)
  { id: 'L-069', name: '二俣川·旭区团地', district: '横滨内陆', kind: '住宅', lon: 139.5326, lat: 35.4638, radiusM: 300, initialManYen: 480, betaBp: 9200 },
  { id: 'L-070', name: '上大冈·弘明寺商街', district: '横滨内陆', kind: '综合商业', lon: 139.5964, lat: 35.4278, radiusM: 280, initialManYen: 2200, betaBp: 9700 },
  { id: 'L-071', name: '户冢·东户冢再开发', district: '横滨内陆', kind: '综合开发', lon: 139.5568, lat: 35.4326, radiusM: 300, initialManYen: 1350, betaBp: 9500 },
  { id: 'L-072', name: '保土谷·星川厂住带', district: '横滨内陆', kind: '工业', lon: 139.5936, lat: 35.4636, radiusM: 290, initialManYen: 920, betaBp: 9400 },
  { id: 'L-073', name: '鸭居·中山工业园区', district: '横滨内陆', kind: '工业', lon: 139.5512, lat: 35.5128, radiusM: 320, initialManYen: 560, betaBp: 9300 },
  { id: 'L-074', name: '纲岛·日吉学区住宅', district: '横滨内陆', kind: '住宅', lon: 139.6416, lat: 35.5462, radiusM: 270, initialManYen: 2600, betaBp: 9800 },
  { id: 'L-075', name: '濑谷·三境西郊宅地', district: '横滨内陆', kind: '郊区开发', lon: 139.4864, lat: 35.4662, radiusM: 320, initialManYen: 180, betaBp: 8900 },
  { id: 'L-076', name: '泉区·绿园都市开发', district: '横滨内陆', kind: '郊区开发', lon: 139.5218, lat: 35.4308, radiusM: 320, initialManYen: 240, betaBp: 9000 },

  // 9. 西北·练马/西东京/多摩东缘 (NW Tokyo Suburbs & Danchi: 220万–2,500万)
  { id: 'L-077', name: '练马·光丘大型团地', district: '城西住宅带', kind: '住宅', lon: 139.6288, lat: 35.7262, radiusM: 300, initialManYen: 1900, betaBp: 9600 },
  { id: 'L-078', name: '石神井公园住宅带', district: '城西住宅带', kind: '住宅', lon: 139.6072, lat: 35.7224, radiusM: 280, initialManYen: 1600, betaBp: 9500 },
  { id: 'L-079', name: '大泉学园·保谷宅地', district: '城西住宅带', kind: '郊区开发', lon: 139.5754, lat: 35.7248, radiusM: 300, initialManYen: 680, betaBp: 9300 },
  { id: 'L-080', name: '田无·西东京团地', district: '城西住宅带', kind: '郊区开发', lon: 139.5388, lat: 35.7236, radiusM: 300, initialManYen: 540, betaBp: 9200 },
  { id: 'L-081', name: '武藏境·小金井文教', district: '城西住宅带', kind: '住宅', lon: 139.5222, lat: 35.7024, radiusM: 290, initialManYen: 1150, betaBp: 9400 },
  { id: 'L-082', name: '府中·调布东郊宅地', district: '城西住宅带', kind: '郊区开发', lon: 139.4868, lat: 35.6728, radiusM: 310, initialManYen: 460, betaBp: 9100 },
  { id: 'L-083', name: '国分寺·小平南郊', district: '城西住宅带', kind: '郊区开发', lon: 139.4796, lat: 35.7042, radiusM: 310, initialManYen: 380, betaBp: 9100 },
  { id: 'L-084', name: '稻城·府中南多摩川', district: '城西住宅带', kind: '郊区开发', lon: 139.4986, lat: 35.6412, radiusM: 310, initialManYen: 220, betaBp: 9000 },

  // 10. 川崎人工岛与内陆转型带 (Keihin Islands & JNR Yard Redevelopment)
  { id: 'L-085', name: '东扇岛临海物流基地', district: '川崎·横滨', kind: '仓储物流', lon: 139.7524, lat: 35.5024, radiusM: 350, initialManYen: 1450, betaBp: 9600 },
  { id: 'L-086', name: '浮岛·千鸟町石化港', district: '川崎·横滨', kind: '工业', lon: 139.7752, lat: 35.5186, radiusM: 340, initialManYen: 1280, betaBp: 9400 },
  { id: 'L-087', name: '新川崎国铁货场转型', district: '川崎·横滨', kind: '综合开发', lon: 139.6718, lat: 35.5514, radiusM: 290, initialManYen: 2100, betaBp: 9900 },
  { id: 'L-088', name: '宫崎台·梶谷公寓带', district: '川崎·横滨', kind: '住宅', lon: 139.5912, lat: 35.5882, radiusM: 280, initialManYen: 840, betaBp: 9400 },
  { id: 'L-089', name: '元住吉·新城商住街', district: '川崎·横滨', kind: '商铺', lon: 139.6484, lat: 35.5652, radiusM: 260, initialManYen: 1750, betaBp: 9600 },
  { id: 'L-090', name: '川崎大师·殿町厂房', district: '川崎·横滨', kind: '工业', lon: 139.7318, lat: 35.5364, radiusM: 290, initialManYen: 680, betaBp: 9300 },

  // 11. 城北/城东外缘与山手补齐 (Outer North/East & Yamanote Nodes)
  { id: 'L-091', name: '高田马场·早稻田街', district: '城北·城东', kind: '综合商业', lon: 139.7042, lat: 35.7126, radiusM: 250, initialManYen: 6400, betaBp: 10200 },
  { id: 'L-092', name: '板桥·大山商住街', district: '城北·城东', kind: '商铺', lon: 139.7016, lat: 35.7286, radiusM: 260, initialManYen: 2800, betaBp: 9700 },
  { id: 'L-093', name: '巢鸭·驹込传统商街', district: '城北·城东', kind: '商铺', lon: 139.7402, lat: 35.7278, radiusM: 250, initialManYen: 3400, betaBp: 9800 },
  { id: 'L-094', name: '日暮里·西日暮里', district: '城北·城东', kind: '综合商办', lon: 139.7706, lat: 35.7276, radiusM: 250, initialManYen: 3900, betaBp: 9900 },
  { id: 'L-095', name: '龟户·大岛下町商工', district: '城北·城东', kind: '工业', lon: 139.8142, lat: 35.6914, radiusM: 260, initialManYen: 2300, betaBp: 9600 },
  { id: 'L-096', name: '东阳町·木场运河仓储', district: '东京湾岸', kind: '仓储物流', lon: 139.8124, lat: 35.6694, radiusM: 280, initialManYen: 2700, betaBp: 10100 },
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
    current = Math.max(10_000, Math.round(next / 10_000) * 10_000);
    out.push(current);
  }
  return out;
}

function lonToX(lon: number): number {
  return Math.max(0, Math.min(1000, Math.round(((lon - WORLD_MIN_LON) / (WORLD_MAX_LON - WORLD_MIN_LON)) * 1000)));
}

function latToY(lat: number): number {
  return Math.max(0, Math.min(1000, Math.round(((WORLD_MAX_LAT - lat) / (WORLD_MAX_LAT - WORLD_MIN_LAT)) * 1000)));
}

export function buildRealJapan60LandParcels(turns: number): MultiLandParcelDefinition[] {
  return REAL_JAPAN60_LAND_SEEDS.map((seed) => {
    const initialValueYen = seed.initialManYen * 10_000;
    return {
      id: seed.id,
      name: seed.name,
      kind: seed.kind,
      district: seed.district,
      x: lonToX(seed.lon),
      y: latToY(seed.lat),
      lon: seed.lon,
      lat: seed.lat,
      radiusM: seed.radiusM,
      initialValueYen,
      referenceValuesYen: buildReferenceValues(initialValueYen, seed.betaBp, turns),
      baseSellSlippageBp: 100,
      maxSellSlippageBp: 2500,
    };
  });
}
