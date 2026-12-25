(function (G) {
  'use strict';

  // Curated historical company & shareholder overview profiles for the 24 TSE equities
  // (1985-1990 Japanese bubble economy context). Presentation-only metadata.
  //
  // 文案口径：以 1985 年初的当时视角撰写，只写当时已经存在的业务、产品和已发生的事件。
  // 不写“泡沫期/泡沫破裂/大牛股/股价弹性”等事后判断，不写广场协议后的行情归因，
  // 也不写 1986 年以后的车型、并购、上市事件或当代业务（EV、智能驾驶、云计算等）。
  var PROFILES = {
    '1801': {
      fullName: '大成建设株式会社',
      enName: 'Taisei Corporation',
      founded: '1873年',
      hq: '东京都新宿区',
      keiretsu: '芙蓉会（富士银行系）',
      summary: '日本五大综合建设公司之一，前身为明治时期创立的大仓组。以土木、建筑与房地产开发为主业，承接高层写字楼、大型公共设施与基础设施工程，并参与都市再开发项目。',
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
      summary: '关西出身的日本五大综合建设巨头之一，以大型桥梁、机场及商业地标建设见长，业务涵盖国内建筑、土木工程与房地产开发，并在北美、东南亚等地设有工程业务。',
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
      summary: '日本大型综合建设公司，承建过霞关大厦等超高层地标，在高层建筑、能源设施、大型土木工程与都市综合体开发领域实力雄厚，并开展国内外房地产开发业务。',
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
      summary: '日本最大、世界产量领先的钢铁企业，由八幡制铁与富士制铁于1970年合并而成。业务涵盖粗钢、汽车钢板、建筑钢材、钢管与特殊钢，并延伸至工程技术、化学材料与系统解决方案；在东京湾等沿海地区拥有大型钢铁厂区。',
      segments: ['粗钢与汽车钢板', '建筑及基础设施用钢', '工程与化学材料', '计算机系统解决方案'],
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
      summary: '日本规模最大的综合电机企业之一，业务横跨重电、大型计算机、半导体、通信设备、家电与产业机械。以大型计算机和DRAM等半导体存储器见长，拥有从材料、元器件到整机的垂直整合体系。',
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
      summary: '三菱集团综合电机核心企业，业务覆盖重电系统、工业自动化设备、半导体与电子元器件、汽车电器及家用电器。以可编程控制器、数控装置等工厂自动化设备和电梯、发电设备见长，依托三菱系企业间交易保持稳定客户基础。',
      segments: ['重电系统（发电机/电梯）', '工业自动化与数控装置（FA/NC）', '半导体与电子元器件', '家电与汽车电器'],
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
      summary: '住友系科技企业，以“C&C（计算机与通信）”为经营口号，业务涵盖通信设备、电子交换机、大型计算机、半导体与信息处理系统。其PC-9800系列个人电脑在日本办公与教育市场占据重要地位。',
      segments: ['个人电脑与信息处理（PC-9800）', '通信设备与电子交换机', '半导体与集成电路', '系统集成与软件服务'],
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
      enName: 'Matsushita Electric Industrial Co., Ltd.',
      founded: '1918年',
      hq: '大阪府门真市',
      keiretsu: '独立系（住友银行主融）',
      summary: '日本最大的综合家电企业，旗下拥有National、Panasonic与Technics品牌。以VHS录像机、彩电、冰箱、空调等AV与白色家电为核心，同时经营电池、电子元器件和办公自动化设备，拥有雄厚的现金储备，素有“松下银行”之称。',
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
      summary: '战后崛起的消费电子创新代表，以磁带录音机和晶体管收音机起家，凭特丽珑彩电、Walkman随身听与CD播放机享誉世界。业务涵盖消费电子、专业广播设备、唱片音乐（CBS/Sony）、半导体与精密磁介质元件。',
      segments: ['便携音频与视听产品（Walkman）', '彩电与专业广播设备（特丽珑）', '唱片与音乐出版（CBS/Sony）', '半导体与精密磁介质'],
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
      summary: '三菱集团重工业核心，业务横跨造船、火力与核电发电设备、航空航天与防卫装备、产业机械及冷热系统。长崎、神户等地的造船与机械工厂构成其重资产基础，并拥有港口与工业用地资源。',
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
      hq: '东京都中央区（银座）',
      keiretsu: '芙蓉会（兴银/富士银行主融）',
      summary: '日本第二大汽车制造商，以技术导向著称，主力车型包括Sunny、Bluebird、Skyline与Cedric/Gloria，覆盖家用轿车、高级轿车及商用车。业务包括汽车制造、零部件、销售金融与海外本地化生产，并在北美设有整车工厂。',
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
      summary: '日本第一大汽车制造商，以精益生产（TPS）和彻底的成本、质量管理闻名。业务涵盖乘用车、商用车、零部件与汽车金融，主力车型有Corolla、Camry、Crown等；1984年与美国通用合资的NUMMI工厂在加州投产，北美本地化生产持续推进。',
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
      summary: '1970年自三菱重工汽车部门独立，是三菱系乘用车与越野车制造商。主力产品包括Pajero越野车、Galant与Lancer轿车、Minica轻型车以及商用卡车，同时通过融资与租赁业务支持销售，并与克莱斯勒开展资本及销售合作。',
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
      summary: '全球摩托车行业的领导者，也是日本主要乘用车制造商之一。以Civic、Accord等车型在北美市场打开局面，并较早实现美国本地生产；同时经营发电机、舷外机等通用动力机械与汽车金融。',
      segments: ['乘用车（思域/雅阁）', '全球摩托车制造', '通用动力机械', '北美本地化产销体系'],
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
      summary: '精密光学与办公设备巨头，以单反相机（AE-1系列等）、复印机、激光打印机与半导体曝光设备为核心业务，并在全球建立销售与服务网络。凭借精密加工与光学技术，在照相机与办公自动化两个市场保持领先。',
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
      summary: '以纤维贸易起家的日本大型综合商社，业务覆盖纺织、机械、金属矿产、能源化工、食品与信息通信等领域，在国内外拥有广泛的贸易与投资网络。凭借商品流通、融资安排与项目组织能力，为客户提供跨行业的商社服务。',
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
      summary: '三井系综合商社的代表，以钢铁、矿产、能源、化工与机械贸易为支柱，并深度参与海外资源开发（如铁矿石、煤炭与LNG项目）。借助遍布全球的贸易网络与信息能力，开展商品贸易、项目投资与金融安排。',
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
      founded: '1954年（旧三菱商事系企业合并）',
      hq: '东京都千代田区丸之内',
      keiretsu: '三菱金曜会（核心御三家）',
      summary: '日本最大的综合商社之一，与三菱银行、三菱重工并称三菱集团“御三家”。业务遍及能源、金属、机械、化学品与生活物资贸易，并在海外资源、基础设施和成套设备项目中开展投资与融资安排。',
      segments: ['能源（原油/LNG）与金属资源', '机械与海外成套项目', '化学品与生活消费品贸易', '金融与股权投资'],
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
      summary: '日本四大证券公司之首，业务涵盖股票与债券经纪、企业承销、自营交易、资产管理与投资咨询，并积极向海外扩张。拥有遍及全国的零售营业网点与法人客户网络，是东京股市重要的承销商与经纪商。',
      segments: ['股票与债券经纪', '企业上市与债券承销', '自营交易与资产运用', '海外业务与投资咨询'],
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
      summary: '三菱集团核心不动产企业，在东京丸之内、大手町、有乐町一带拥有并运营大批写字楼，是丸之内地区最大的业主之一，素有“丸之内房东”之称。业务涵盖办公楼开发租赁、住宅开发、都市再开发、建筑设计、不动产管理与海外房地产投资。',
      segments: ['丸之内核心写字楼租赁', '大型都市再开发项目', '住宅开发与建筑设计', '海外不动产投资'],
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
      summary: '住友集团核心不动产企业，以东京都心写字楼开发与租赁为支柱，在新宿副都心拥有大型办公物业，同时经营住宅分售、公寓开发、房地产中介、建筑承包及酒店等事业。',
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
      summary: '日本规模最大的电力公司，负责东京都及神奈川、埼玉、千叶等首都圈与关东地区的电力供应。拥有沿海火力、核电与水力等多种电源，以及覆盖首都圈的输配电网；同时从事燃料采购、设备维护与不动产等关联业务。',
      segments: ['首都圈发电、输电与配电', '火力、核电与水力发电', '燃料采购与设备维护', '能源关联服务与不动产'],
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
      summary: '日本中部地区（中京圈与东海地区）的核心电力公司，负责爱知、岐阜、三重、静冈等地的发电、输电与配电。电源结构以LNG火力、核电与水力为主，服务汽车与制造业集群，工业用电占比较高。',
      segments: ['中部制造业与居民供电', 'LNG火力、核电与水力发电', '区域输配电网络', '燃气、热力与关联服务'],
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
      summary: '日本第二大电力公司，负责大阪、京都、兵库等关西经济圈的发电、输电与配电。核电与LNG火电占比较高，拥有多元电源与区域电网，并经营能源相关服务、设备工程及不动产等关联业务。',
      segments: ['关西地区发电、输电与配电', '核电与LNG火电等多元电源', '区域电网基础设施', '能源相关服务与不动产等关联事业'],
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
