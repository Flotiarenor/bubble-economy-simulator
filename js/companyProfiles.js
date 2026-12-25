(function (G) {
  'use strict';

  // Curated historical company & shareholder overview profiles for the 24 TSE equities
  // (1985-1990 Japanese bubble economy context). Presentation-only metadata.
  var PROFILES = {
    '1801': {
      fullName: '大成建设株式会社',
      enName: 'Taisei Corporation',
      founded: '1873年',
      hq: '东京都新宿区',
      keiretsu: '芙蓉会（富士银行系）',
      summary: '日本五大超级总承包商（Super General Contractor）之一，起源于明治时期的大仓组。1980年代后期深度参与东京湾临海副都心开发、超高层写字楼与大型基础设施建设，直接受益于泡沫期城市再开发浪潮。',
      segments: ['国内建筑工程（写字楼/商业设施）', '大型土木与基建工程', '都市再开发与不动产事业', '海外工程总承包'],
      shareholders: [
        { name: '富士银行（主银行）', role: '主银行', pct: 4.9 },
        { name: '千代田生命保险', role: '生命保险', pct: 4.5 },
        { name: '大和银行', role: '都市银行', pct: 3.2 },
        { name: '日本生命保险', role: '生命保险', pct: 2.8 },
        { name: '大仓企业集团', role: '关联法人', pct: 2.5 }
      ]
    },
    '1802': {
      fullName: '株式会社大林组',
      enName: 'Obayashi Corporation',
      founded: '1892年',
      hq: '大阪府大阪市 / 东京本社',
      keiretsu: '三水会（三和银行系）',
      summary: '关西起家的日本五大建筑巨头之一，以大型桥梁、机场及商业地标建设见长。泡沫经济期在关西国际机场与东京圈再开发项目中斩获巨额订单，土地储备与工程毛利同步扩张。',
      segments: ['商业与办公楼建筑', '大型交通与土木基建', '关西/首都圈开发项目', '不动产租赁与管理'],
      shareholders: [
        { name: '三和银行（主银行）', role: '主银行', pct: 4.8 },
        { name: '日本生命保险', role: '生命保险', pct: 4.9 },
        { name: '大林芳郎家族关联', role: '创始家族', pct: 4.1 },
        { name: '东洋信托银行', role: '信托银行', pct: 3.1 },
        { name: '白洋舍及关联法人', role: '交叉持股', pct: 2.4 }
      ]
    },
    '1812': {
      fullName: '鹿岛建设株式会社',
      enName: 'Kajima Corporation',
      founded: '1840年',
      hq: '东京都港区',
      keiretsu: '住友/三井跨系（住友银行主融）',
      summary: '日本超高层建筑技术先驱（霞关大厦承建方），在核电设施、超高层抗震建筑与大型都市综合体领域位居行业前列。1980年代末积极投身国内外地产开发与金融化工程项目。',
      segments: ['超高层建筑与都市地标', '能源与大型土木工程', '不动产开发与投资', '海外地产与工程'],
      shareholders: [
        { name: '住友银行（主银行）', role: '主银行', pct: 4.8 },
        { name: '协和银行 / 三井银行', role: '都市银行', pct: 3.9 },
        { name: '鹿岛家关联财团', role: '创始家族', pct: 3.6 },
        { name: '住友信托银行', role: '信托银行', pct: 3.2 },
        { name: '第一生命保险', role: '生命保险', pct: 2.9 }
      ]
    },
    '5401': {
      fullName: '新日本制铁株式会社',
      enName: 'Nippon Steel Corporation',
      founded: '1970年（八幡/富士合并）',
      hq: '东京都千代田区',
      keiretsu: '日本兴业银行系（独立重工龙头）',
      summary: '全球产量领先的钢铁巨擘，日本战后重工业的象征。1985年广场协议后一度面临日元升值冲击，随后通过内需刺激、设备合理化及庞大的东京湾/沿海闲置厂区土地重估，在泡沫期成为“含金量土地股”代表。',
      segments: ['粗钢与高强度汽车钢板', '建筑用钢材与基础设施用钢', '工程技术与新材料', '沿海工业用地再开发'],
      shareholders: [
        { name: '日本兴业银行（主银行）', role: '长期信用银行', pct: 3.8 },
        { name: '日本生命保险', role: '生命保险', pct: 3.5 },
        { name: '第一生命保险', role: '生命保险', pct: 2.6 },
        { name: '明治生命保险', role: '生命保险', pct: 2.4 },
        { name: '三菱信托银行', role: '信托银行', pct: 2.2 }
      ]
    },
    '6501': {
      fullName: '株式会社日立制作所',
      enName: 'Hitachi, Ltd.',
      founded: '1910年',
      hq: '东京都千代田区',
      keiretsu: '独立多系（兴银/第一劝银/三和/富士）',
      summary: '日本规模最大的综合电机制造商，横跨重电、大型计算机、半导体与家电。1980年代中后期日本半导体称霸全球，日立在DRAM存储芯片与大型机领域具备极强竞争力。',
      segments: ['信息通信与大型计算机', '半导体与电子器件', '电力与产业重电系统', '消费电子与家用电器'],
      shareholders: [
        { name: '日本生命保险', role: '生命保险', pct: 4.1 },
        { name: '日本兴业银行', role: '长期信用银行', pct: 3.1 },
        { name: '第一生命保险', role: '生命保险', pct: 2.8 },
        { name: '三和银行', role: '都市银行', pct: 2.6 },
        { name: '三菱信托银行', role: '信托银行', pct: 2.5 }
      ]
    },
    '6503': {
      fullName: '三菱电机株式会社',
      enName: 'Mitsubishi Electric Corporation',
      founded: '1921年',
      hq: '东京都千代田区',
      keiretsu: '三菱金曜会',
      summary: '三菱集团核心综合电机企业，业务覆盖重电、航天防卫、工业自动化、电梯及半导体。依托三菱财阀内部稳定订单与广场协议后的内需扩张，在资本设备投资热潮中表现稳健。',
      segments: ['重电与电力设备', '工业自动化与电梯', '信息通信与半导体', '家电与空调设备'],
      shareholders: [
        { name: '明治生命保险', role: '三菱系保险', pct: 4.7 },
        { name: '三菱信托银行', role: '三菱系信托', pct: 4.3 },
        { name: '三菱银行（主银行）', role: '主银行', pct: 3.9 },
        { name: '日本生命保险', role: '生命保险', pct: 3.4 },
        { name: '三菱重工业', role: '集团交叉持股', pct: 2.1 }
      ]
    },
    '6701': {
      fullName: '日本电气株式会社（NEC）',
      enName: 'NEC Corporation',
      founded: '1899年',
      hq: '东京都港区',
      keiretsu: '住友白水会',
      summary: '住友系高科技旗舰，以“C&C（计算机与通信）”战略闻名。1980年代凭借 PC-9800 系列垄断日本个人电脑市场，同时稳居全球半导体销量第一梯队。',
      segments: ['个人电脑与信息系统（PC-98）', '通信设备与交换机', '半导体与集成电路', '企业级网络与服务'],
      shareholders: [
        { name: '住友生命保险', role: '住友系保险', pct: 6.8 },
        { name: '住友银行（主银行）', role: '主银行', pct: 4.9 },
        { name: '住友信托银行', role: '住友系信托', pct: 4.6 },
        { name: '日本生命保险', role: '生命保险', pct: 3.5 },
        { name: '住友海上火灾保险', role: '住友系损保', pct: 2.7 }
      ]
    },
    '6752': {
      fullName: '松下电器产业株式会社',
      enName: 'Matsushita Electric Industrial (Panasonic)',
      founded: '1918年',
      hq: '大阪府门真市',
      keiretsu: '独立系（住友银行主融）',
      summary: '日本家电王者，旗下拥有 National、Panasonic 与 Technics 品牌。1980年代现金储备极为雄厚（素有“松下银行”之称），泡沫期在消费升级与海外并购浪潮中极具号召力。',
      segments: ['视听电子与录像机（VHS）', '白色家电与住宅设备', '工业电子元件与电池', '通信与办公自动化设备'],
      shareholders: [
        { name: '住友银行（主银行）', role: '主银行', pct: 4.6 },
        { name: '住友生命保险', role: '生命保险', pct: 4.3 },
        { name: '日本生命保险', role: '生命保险', pct: 3.9 },
        { name: '松下兴产 / 创始关联', role: '集团关联', pct: 3.2 },
        { name: '协和银行', role: '都市银行', pct: 2.1 }
      ]
    },
    '6758': {
      fullName: '索尼株式会社',
      enName: 'Sony Corporation',
      founded: '1946年',
      hq: '东京都品川区',
      keiretsu: '独立系（三井银行主融）',
      summary: '全球消费电子创新标杆，凭借 Walkman 随身听、特丽珑彩电与 CD 技术风靡世界。1988–1989年相继收购 CBS 唱片与哥伦比亚影业，成为日本企业出海收购浪潮的标志性事件。',
      segments: ['便携音频与视听产品', '彩电与专业广播设备', '音乐与影视娱乐内容', '半导体与精密磁介质'],
      shareholders: [
        { name: 'Raykay Inc.（盛田家族）', role: '创始关联', pct: 5.4 },
        { name: '三井银行（主银行）', role: '主银行', pct: 4.3 },
        { name: '三井信托银行', role: '信托银行', pct: 3.8 },
        { name: '日本生命保险', role: '生命保险', pct: 3.1 },
        { name: '海外机构投资者', role: '外资机构', pct: 8.5 }
      ]
    },
    '7011': {
      fullName: '三菱重工业株式会社',
      enName: 'Mitsubishi Heavy Industries, Ltd.',
      founded: '1884年（长崎造船所）',
      hq: '东京都千代田区',
      keiretsu: '三菱金曜会（核心御三家）',
      summary: '三菱财阀重工业核心，业务横跨造船、发电成套设备、防卫航空航天与大型机械。作为传统重资产巨头，坐拥日本多处黄金港口与工业地皮，在泡沫期兼具国策订单与资产重估双重逻辑。',
      segments: ['电力系统与核电设备', '造船与海洋工程', '航空航天与防卫装备', '产业机械与冷热系统'],
      shareholders: [
        { name: '三菱信托银行', role: '三菱系信托', pct: 5.8 },
        { name: '三菱银行（主银行）', role: '主银行', pct: 4.1 },
        { name: '明治生命保险', role: '三菱系保险', pct: 3.4 },
        { name: '东京海上火灾保险', role: '三菱系损保', pct: 2.3 },
        { name: '日本生命保险', role: '生命保险', pct: 2.2 }
      ]
    },
    '7201': {
      fullName: '日产汽车株式会社',
      enName: 'Nissan Motor Co., Ltd.',
      founded: '1933年',
      hq: '东京都中央区 / 横滨',
      keiretsu: '芙蓉会（兴银/富士银行主融）',
      summary: '日本第二大汽车制造商，1980年代后期推出 Cima、Skyline GT-R（R32）与 Infiniti 豪华品牌，引领泡沫经济期的“西玛现象”（高档轿车消费热潮），同时大举推进欧美本地化建厂。',
      segments: ['乘用车制造与国内销售', '北美与欧洲海外事业', '汽车零部件与发动机', '航天与产业机械'],
      shareholders: [
        { name: '日本兴业银行（主银行）', role: '长期信用银行', pct: 4.8 },
        { name: '第一生命保险', role: '生命保险', pct: 5.4 },
        { name: '富士银行', role: '都市银行', pct: 4.7 },
        { name: '日本生命保险', role: '生命保险', pct: 4.1 },
        { name: '住友银行', role: '都市银行', pct: 2.9 }
      ]
    },
    '7203': {
      fullName: '丰田汽车株式会社',
      enName: 'Toyota Motor Corporation',
      founded: '1937年',
      hq: '爱知县丰田市',
      keiretsu: '独立/三井系（三井/东海/三和）',
      summary: '日本第一大车企，以精益生产（TPS）和极致成本控制闻名。1989年发布雷克萨斯（Lexus）冲击北美豪华车市场，且长期保持极低负债与庞大金融资产储备，在泡沫破裂期抗风险能力突出。',
      segments: ['乘用车与商用车制造', '全球出口与海外工厂', '丰田系零部件与供应链', '汽车金融与住宅事业'],
      shareholders: [
        { name: '三和银行', role: '都市银行', pct: 4.9 },
        { name: '东海银行', role: '都市银行', pct: 4.9 },
        { name: '三井银行（主银行）', role: '主银行', pct: 4.9 },
        { name: '丰田自动织机', role: '集团母体', pct: 4.5 },
        { name: '日本生命保险', role: '生命保险', pct: 3.8 }
      ]
    },
    '7211': {
      fullName: '三菱汽车工业株式会社',
      enName: 'Mitsubishi Motors Corporation',
      founded: '1970年（自三菱重工分拆）',
      hq: '东京都港区',
      keiretsu: '三菱金曜会',
      summary: '原为三菱重工旗下汽车部门，1988年12月正式在东京证券交易所挂牌上市（本局第48回合 IPO）。凭借帕杰罗（Pajero）越野车与 Galant 轿车在泡沫期越野与运动车热潮中人气暴涨。',
      segments: ['乘用车与帕杰罗越野车', '轻型车与商用卡车', '北美与东南亚合作业务', '汽车发动机与零部件'],
      shareholders: [
        { name: '三菱重工业', role: '控股母公司', pct: 25.8 },
        { name: '克莱斯勒公司（美）', role: '战略外资', pct: 12.1 },
        { name: '三菱商事', role: '三菱系商社', pct: 8.2 },
        { name: '三菱银行（主银行）', role: '主银行', pct: 4.6 },
        { name: '三菱信托银行', role: '三菱系信托', pct: 4.1 }
      ]
    },
    '7267': {
      fullName: '本田技研工业株式会社',
      enName: 'Honda Motor Co., Ltd.',
      founded: '1948年',
      hq: '东京都港区',
      keiretsu: '独立系（三菱银行主融）',
      summary: '全球摩托车霸主及增长迅猛的乘用车新锐，1980年代凭借雅阁（Accord）与讴歌（Acura）在北美市场大获成功，较早完成美国本土建厂，有效对冲了广场协议后的日元升值风险。',
      segments: ['乘用车（雅阁/思域/讴歌）', '全球摩托车制造', '通用动力机械', '北美本地化产销体系'],
      shareholders: [
        { name: '三菱银行（主银行）', role: '主银行', pct: 4.6 },
        { name: '三菱信托银行', role: '信托银行', pct: 4.4 },
        { name: '东海银行', role: '都市银行', pct: 3.6 },
        { name: '东京海上火灾保险', role: '损保机构', pct: 3.5 },
        { name: '日本兴业银行', role: '长期信用银行', pct: 3.1 }
      ]
    },
    '7751': {
      fullName: '佳能株式会社',
      enName: 'Canon Inc.',
      founded: '1937年',
      hq: '东京都大田区',
      keiretsu: '芙蓉会（富士银行主融）',
      summary: '精密光学与办公设备巨头，在单反相机（EOS 系列）、复印机与激光打印机领域位居世界前列。高度外向型的营收结构使其在广场协议初期承压，随后通过技术创新与全球化布局实现强劲反弹。',
      segments: ['复印机与激光打印机', '单反相机与光学镜头', '半导体曝光机与精密仪器', '海外销售与服务网络'],
      shareholders: [
        { name: '第一生命保险', role: '生命保险', pct: 7.4 },
        { name: '富士银行（主银行）', role: '主银行', pct: 4.2 },
        { name: '安田信托银行', role: '芙蓉系信托', pct: 3.9 },
        { name: '东邦生命保险', role: '生命保险', pct: 2.5 },
        { name: '海外机构投资者', role: '外资机构', pct: 9.2 }
      ]
    },
    '8001': {
      fullName: '伊藤忠商事株式会社',
      enName: 'ITOCHU Corporation',
      founded: '1858年',
      hq: '大阪府大阪市 / 东京本社',
      keiretsu: '第一劝银系（三金会）',
      summary: '日本顶级综合商社之一，在纤维纺织、机械、能源贸易与海外信息产业投资方面布局深广。泡沫期积极拓展国内不动产开发、金融财技（Zaitech）与跨国并购撮合业务。',
      segments: ['能源与化学品贸易', '机械与信息通信投资', '纤维生活与食品贸易', '不动产与金融投资'],
      shareholders: [
        { name: '第一劝业银行（主银行）', role: '主银行', pct: 4.5 },
        { name: '住友银行', role: '都市银行', pct: 4.1 },
        { name: '东京海上火灾保险', role: '损保机构', pct: 3.8 },
        { name: '日本生命保险', role: '生命保险', pct: 3.4 },
        { name: '朝日生命保险', role: '生命保险', pct: 2.9 }
      ]
    },
    '8031': {
      fullName: '三井物产株式会社',
      enName: 'Mitsui & Co., Ltd.',
      founded: '1876年',
      hq: '东京都千代田区',
      keiretsu: '三井二木会（核心御三家）',
      summary: '三井财阀贸易中枢，以强大的全球资源能源开发（LNG、铁矿石、化工）与金融贸易网络著称。在日元升值与低利率环境下，既是全球大宗商品采购枢纽，也是日本资本出海的重要通道。',
      segments: ['能源与液化天然气（LNG）', '钢铁金属与矿产资源', '化工、食品与机械贸易', '海外项目融资与投资'],
      shareholders: [
        { name: '三井银行（主银行）', role: '三井系银行', pct: 4.9 },
        { name: '三井生命保险', role: '三井系保险', pct: 4.6 },
        { name: '三井信托银行', role: '三井系信托', pct: 4.2 },
        { name: '富士银行', role: '都市银行', pct: 3.7 },
        { name: '东京银行', role: '外汇专业银行', pct: 3.1 }
      ]
    },
    '8058': {
      fullName: '三菱商事株式会社',
      enName: 'Mitsubishi Corporation',
      founded: '1954年（战后大合同）',
      hq: '东京都千代田区丸之内',
      keiretsu: '三菱金曜会（核心御三家）',
      summary: '日本综合商社龙头，与三菱银行、三菱重工并称三菱集团“御三家”。手握全球能源资源、海外基建及庞大财阀交叉持股资产，1980年代中后期亦深度参与金融财技与全球资产配置。',
      segments: ['能源（原油/LNG）与金属资源', '机械与海外成套项目', '化学品与生活消费品贸易', '金融财技与股权投资'],
      shareholders: [
        { name: '东京海上火灾保险', role: '三菱系损保', pct: 6.1 },
        { name: '明治生命保险', role: '三菱系保险', pct: 5.5 },
        { name: '三菱银行（主银行）', role: '主银行', pct: 4.9 },
        { name: '三菱信托银行', role: '三菱系信托', pct: 4.8 },
        { name: '三菱重工业', role: '集团交叉持股', pct: 3.1 }
      ]
    },
    '8604': {
      fullName: '野村证券株式会社',
      enName: 'Nomura Securities Co., Ltd.',
      founded: '1925年',
      hq: '东京都中央区日本桥',
      keiretsu: '独立金融巨头（四大证券之首）',
      summary: '泡沫经济时代日本乃至全球最具影响力的证券巨头，鼎盛期净利润一度超越所有日本制造业与银行业企业。主宰东京股市承销、经纪与资金流向，是泡沫狂欢与破裂最直接的晴雨表。',
      segments: ['股票与债券经纪佣金', '企业 IPO 与股权承销', '自营交易与金融产品', '资产管理与海外投行'],
      shareholders: [
        { name: '三和银行', role: '都市银行', pct: 2.4 },
        { name: '三井银行', role: '都市银行', pct: 2.3 },
        { name: '日本生命保险', role: '生命保险', pct: 2.3 },
        { name: '日本兴业银行', role: '长期信用银行', pct: 2.2 },
        { name: '东洋信托银行', role: '信托银行', pct: 2.1 }
      ]
    },
    '8802': {
      fullName: '三菱地所株式会社',
      enName: 'Mitsubishi Estate Co., Ltd.',
      founded: '1937年',
      hq: '东京都千代田区丸之内',
      keiretsu: '三菱金曜会',
      summary: '坐拥东京核心商务区“丸之内”大片黄金地皮的顶级不动产巨头，素有“丸之内房东”之称。1989年收购纽约洛克菲勒中心轰动全球，成为日本泡沫地产神话与地价重估的终极象征。',
      segments: ['丸之内核心写字楼租赁', '大型都市再开发项目', '住宅开发与建筑设计', '海外地标不动产投资'],
      shareholders: [
        { name: '三菱信托银行', role: '三菱系信托', pct: 6.8 },
        { name: '明治生命保险', role: '三菱系保险', pct: 4.5 },
        { name: '三菱银行（主银行）', role: '主银行', pct: 4.4 },
        { name: '大成建设', role: '交叉持股', pct: 3.5 },
        { name: '东京海上火灾保险', role: '三菱系损保', pct: 3.4 }
      ]
    },
    '8830': {
      fullName: '住友不动产株式会社',
      enName: 'Sumitomo Realty & Development Co., Ltd.',
      founded: '1949年',
      hq: '东京都新宿区',
      keiretsu: '住友白水会',
      summary: '住友集团核心地产平台，1980年代以激进的写字楼扩张策略在新宿与东京核心区迅速崛起。高杠杆拿地与租金暴涨使其在泡沫上升期股价弹性极大，亦对利率与总量规制高度敏感。',
      segments: ['东京圈写字楼开发与租赁', '高端公寓与住宅分售', '不动产中介与资产管理', '海外地产投资'],
      shareholders: [
        { name: '住友银行（主银行）', role: '主银行', pct: 4.5 },
        { name: '住友信托银行', role: '住友系信托', pct: 4.4 },
        { name: '住友生命保险', role: '住友系保险', pct: 3.2 },
        { name: '住友海上火灾保险', role: '住友系损保', pct: 2.7 },
        { name: '住友商事', role: '集团交叉持股', pct: 2.3 }
      ]
    },
    '9501': {
      fullName: '东京电力株式会社',
      enName: 'Tokyo Electric Power Company (TEPCO)',
      founded: '1951年',
      hq: '东京都千代田区',
      keiretsu: '公共事业龙头（三井/兴银主融）',
      summary: '全球规模最大的民营电力公司，垄断首都圈供电。1985–1986年广场协议后日元暴涨叠加国际油价腰斩，发电燃料成本断崖式下降，成为泡沫初期著名的“日元升值+低油价”超级大牛股。',
      segments: ['首都圈工商业与居民供电', '火力与核能发电设施', '区域电网与能源基础设施', '通信与都市能源配套'],
      shareholders: [
        { name: '第一生命保险', role: '生命保险', pct: 4.9 },
        { name: '日本生命保险', role: '生命保险', pct: 3.9 },
        { name: '东京都政府', role: '地方公共团体', pct: 3.1 },
        { name: '三井银行', role: '都市银行', pct: 2.2 },
        { name: '日本兴业银行', role: '长期信用银行', pct: 2.1 }
      ]
    },
    '9502': {
      fullName: '中部电力株式会社',
      enName: 'Chubu Electric Power Co., Inc.',
      founded: '1951年',
      hq: '爱知县名古屋市',
      keiretsu: '公共事业（三井/兴银/东海）',
      summary: '负责日本制造业心脏——中部/爱知工业带供电的区域电力巨头。与东京电力一样，1985–1987年深度受益于广场协议后的日元大幅升值与原油/LNG进口成本骤降。',
      segments: ['中部制造业与居民供电', 'LNG 火力与核电运营', '区域配电网络', '综合能源服务'],
      shareholders: [
        { name: '明治生命保险', role: '生命保险', pct: 5.4 },
        { name: '日本生命保险', role: '生命保险', pct: 4.6 },
        { name: '第一生命保险', role: '生命保险', pct: 3.6 },
        { name: '近藤纺织', role: '地方法人', pct: 3.1 },
        { name: '三井银行 / 东海银行', role: '主融银行', pct: 2.9 }
      ]
    },
    '9503': {
      fullName: '关西电力株式会社',
      enName: 'Kansai Electric Power Co., Inc.',
      founded: '1951年',
      hq: '大阪府大阪市',
      keiretsu: '关西财界核心（兴银/住友/三和）',
      summary: '日本第二大电力公司，关西经济圈的能源命脉。在核电比重领先同行的同时，泡沫期同样受惠于低油价、日元升值以及高股息公用事业的机构配置需求。',
      segments: ['关西地区电力供应', '核电与多元发电组合', '区域电网基础设施', '信息通信与不动产副业'],
      shareholders: [
        { name: '大阪市', role: '地方公共团体', pct: 8.5 },
        { name: '日本生命保险', role: '生命保险', pct: 4.9 },
        { name: '神户市', role: '地方公共团体', pct: 2.8 },
        { name: '住友银行', role: '都市银行', pct: 2.6 },
        { name: '三和银行 / 日本兴业银行', role: '主融银行', pct: 2.5 }
      ]
    }
  };

  G.companyProfiles = {
    get: function (assetId) {
      return PROFILES[assetId] || null;
    }
  };
})(window.Game = window.Game || {});
