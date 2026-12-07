export const REVENUE_CHAPTER_ID = 'cdfe4df6-3991-59ad-9b74-fc31265f5fbf'

export interface CaseOption {
  id: string
  text: string
  explanation: string
}

export interface CaseStep {
  prompt: string
  options: readonly CaseOption[]
  correct: readonly string[]
}

export interface CaseExercise {
  title: string
  facts: readonly string[]
  steps: readonly [CaseStep, CaseStep]
  modelAnswer: readonly [string, string, string]
}

export interface StudyCase {
  id: string
  slug: string
  version: number
  title: string
  description: string
  exercises: readonly [CaseExercise, CaseExercise, CaseExercise]
  source: { href: string; label: string }
}

const revenueStandard = 'https://kjs.mof.gov.cn/zt/kjzzss/kuaijizhunzeshishi/201709/t20170907_2694006.htm'
const keyFacts = '选出支持本题会计处理的关键事实。'

// Keep published versions in this catalogue and add a new version when answers change.
export const studyCases: readonly StudyCase[] = [
  {
    id: '95e2a968-64fe-4f2f-8c41-41c4b3403a10',
    slug: 'prepayment',
    version: 1,
    title: '先收款后交付',
    description: '对照银行流水和出库记录，判断结账时应列合同负债还是收入。',
    source: { href: revenueStandard, label: '《企业会计准则第14号——收入》第十三、三十九、四十一条' },
    exercises: [
      {
        title: '货款到账，货还在仓库',
        facts: [
          '12 月 28 日，甲公司依销售合同收到客户预付货款 12 万元，不考虑增值税。',
          '12 月 31 日，商品仍在甲公司仓库，甲公司可以调配商品，客户还不能提取。',
          '次年 1 月 3 日，客户收货并可以自行使用商品。',
        ],
        steps: [
          {
            prompt: keyFacts,
            correct: ['prepayment', 'control'],
            options: [
              { id: 'prepayment', text: '12 月已按合同收取 12 万元货款', explanation: '这笔已收的对价对应后续交货义务。' },
              { id: 'control', text: '期末客户仍无权提取或调配商品', explanation: '甲公司在期末仍主导商品的使用，客户尚未取得控制权。' },
              { id: 'year_end', text: '12 月是会计年度的最后一个月', explanation: '结账日规定了核对的截止时点，本身无法证明已经交货。' },
            ],
          },
          {
            prompt: '12 月 31 日，甲公司如何列报这笔货款？',
            correct: ['liability'],
            options: [
              { id: 'income', text: '确认收入 12 万元', explanation: '收款发生在控制权转移前，交货义务仍待履行。' },
              { id: 'liability', text: '确认合同负债 12 万元', explanation: '甲公司已经收款，期末仍承担向客户转让商品的义务。' },
              { id: 'asset', text: '确认合同资产 12 万元', explanation: '合同资产要求先转让商品并取得有条件的收款权利，本题是先收款后交货。' },
            ],
          },
        ],
        modelAnswer: [
          '甲公司已收取货款 12 万元，12 月 31 日仍有权调配商品，客户当日尚未取得控制权。',
          '按时点履行的销售义务，在客户取得商品控制权时确认收入。提前收到的货款对应尚待履行的转让义务，应列为合同负债。',
          '12 月末列示合同负债 12 万元，次年 1 月 3 日交货并转移控制权时转为收入。',
        ],
      },
      {
        title: '月底已交货，发票下月才开',
        facts: [
          '施工企业先付 8 万元采购一批标准电缆，不考虑增值税。',
          '6 月 30 日，供应商按合同完成交付。收货后施工企业可使用或处置电缆，供应商也不再承担其他履约义务。',
          '供应商在 7 月 4 日才开出发票。',
        ],
        steps: [
          {
            prompt: keyFacts,
            correct: ['delivered', 'customer_control'],
            options: [
              { id: 'invoice', text: '发票在 7 月开具', explanation: '开票记录说明结算时间，确认收入还要回到合同履行和控制权。' },
              { id: 'delivered', text: '6 月 30 日按约交付，供应商已完成履约', explanation: '交付日期给出了判断收入归属月份的依据。' },
              { id: 'customer_control', text: '施工企业收货后可使用或处置电缆', explanation: '买方可以主导商品的用途，说明控制权已经转移。' },
            ],
          },
          {
            prompt: '供应商应何时确认 8 万元收入？',
            correct: ['june'],
            options: [
              { id: 'june', text: '6 月 30 日，按约交付时', explanation: '此时供应商完成履约，施工企业取得控制权。' },
              { id: 'july', text: '7 月 4 日，发票开具时', explanation: '6 月已经转移控制权，发票晚开不推迟收入所属期间。' },
              { id: 'prepaid', text: '客户预付货款时', explanation: '预付货款时，供应商还承担交付义务，应先记录合同负债。' },
            ],
          },
        ],
        modelAnswer: [
          '电缆在 6 月 30 日完成交付，买方此后可使用或处置电缆。',
          '按时点履行的销售，以客户取得控制权的日期确认收入。',
          '供应商 6 月 30 日将对应的 8 万元合同负债转为收入。',
        ],
      },
      {
        title: '一次预付，两批到货',
        facts: [
          '客户预付 10 万元购买 100 台同款设备，单价为 1,000 元，不考虑增值税。每台设备可独立使用。',
          '9 月 28 日，第一批 60 台已交付，客户可以自行使用。剩余 40 台仍由卖方控制，10 月 8 日才交付。',
          '合同由客户的华东采购中心统一签订。',
        ],
        steps: [
          {
            prompt: keyFacts,
            correct: ['unit_price', 'batches'],
            options: [
              { id: 'unit_price', text: '每台设备可独立使用，每台价格为 1,000 元', explanation: '可以按已经转移控制权的设备数量和每台价格确定收入。' },
              { id: 'purchaser', text: '合同由华东采购中心签订', explanation: '签约部门的所在地不影响设备是否已受客户控制。' },
              { id: 'batches', text: '9 月交付 60 台，剩余 40 台 10 月才交付', explanation: '期末只有第一批设备转移了控制权。' },
            ],
          },
          {
            prompt: '9 月末，这笔销售对应的收入和合同负债分别是多少？',
            correct: ['split'],
            options: [
              { id: 'all', text: '收入 10 万元，合同负债 0 元', explanation: '另有 40 台尚未交付，相关 4 万元对价仍对应交付义务。' },
              { id: 'none', text: '收入 0 元，合同负债 10 万元', explanation: '已交付的 60 台可以独立使用，相关义务已经履行。' },
              { id: 'split', text: '收入 6 万元，合同负债 4 万元', explanation: '买方取得了 60 台控制权，其余 40 台留在合同负债。' },
            ],
          },
        ],
        modelAnswer: [
          '客户已预付 10 万元。9 月末已取得 60 台设备的控制权，剩余 40 台仍由卖方控制。',
          '按各台设备控制权的转移情况确认收入，尚未交付设备的已收对价作为合同负债。',
          '9 月确认收入 60 × 1,000＝60,000 元，期末合同负债为 40 × 1,000＝40,000 元。',
        ],
      },
    ],
  },
  {
    id: 'cef0893c-35de-4923-a19e-dac375e4a500',
    slug: 'customer-acceptance',
    version: 1,
    title: '签收与验收',
    description: '看清签收、验收和使用权限各自能证明什么，判断收入该归哪个期间。',
    source: { href: revenueStandard, label: '《企业会计准则第14号——收入》第四、十一、十三条' },
    exercises: [
      {
        title: '仓库已经签收，生产线仍待联调',
        facts: [
          '9 月 29 日，客户仓库签收设备，签收单只记录件数和外包装。',
          '合同约定卖方须完成现场联调。达不到目标产能时，客户可以拒收，卖方须返工。现场测试前客户不得投产或处置设备。',
          '10 月 8 日，现场测试达标，客户取得设备使用权并开始投产。该履约义务按时点履行。',
        ],
        steps: [
          {
            prompt: keyFacts,
            correct: ['test', 'restrictions'],
            options: [
              { id: 'signature', text: '仓库签收单上有收货人签名', explanation: '签名证明设备到场，其签收范围只包括件数和外包装。' },
              { id: 'test', text: '现场产能未达标，客户有权拒收且卖方须返工', explanation: '现场测试会改变双方的实际权利和义务，属于实质性验收。' },
              { id: 'restrictions', text: '测试通过前客户不得投产或处置设备', explanation: '客户在正式验收前无法主导设备用途。' },
            ],
          },
          {
            prompt: '卖方应在哪一天确认设备收入？',
            correct: ['october'],
            options: [
              { id: 'september', text: '9 月 29 日，仓库签收时', explanation: '到场签收覆盖的是物流交接，现场产能和使用限制尚未解决。' },
              { id: 'october', text: '10 月 8 日，现场测试通过时', explanation: '现场测试通过后，客户获得主导设备用途的权利。' },
              { id: 'settled', text: '客户付清全部价款时', explanation: '本题以控制权转移为准，收款日期不决定控制权。' },
            ],
          },
        ],
        modelAnswer: [
          '仓库签收只核对件数及包装。联调失败时客户可以拒收，验收前不得投产或处置。',
          '判断客户何时取得控制权，应结合验收要求及客户能否主导设备使用。',
          '9 月末尚不能确认收入，10 月 8 日现场测试通过并转移控制权时确认收入。',
        ],
      },
      {
        title: '已交付标准件，验收单暂缺盖章',
        facts: [
          '9 月 29 日，客户签收一批标准电机。合同约定的规格已通过双方认可的检测，可客观确认合格。',
          '客户签收后即可装配和自行调配电机。验收单盖章只用来归档，不附加测试或使用限制。',
          '采购人员休假，直到 10 月 8 日才补盖验收章。该履约义务按时点履行。',
        ],
        steps: [
          {
            prompt: keyFacts,
            correct: ['measured', 'use'],
            options: [
              { id: 'measured', text: '交货时已能客观确认电机符合合同规格', explanation: '盖章前已经有证据证明货物达到了交付标准。' },
              { id: 'stamp', text: '采购人员因休假在 10 月才补盖验收章', explanation: '盖章只影响单据归档，客户的使用权限已经生效。' },
              { id: 'use', text: '客户 9 月 29 日签收后可装配，也可自行调配', explanation: '客户当日已能主导电机的使用并取得其利益。' },
            ],
          },
          {
            prompt: '卖方应在哪一天确认收入？',
            correct: ['received'],
            options: [
              { id: 'stamped', text: '10 月 8 日，盖章完成时', explanation: '章用于归档，交付合格和客户的控制权在此前已经成立。' },
              { id: 'before', text: '检测报告出具时', explanation: '检测结果证明符合规格，题目还需结合客户何时有权使用货物。' },
              { id: 'received', text: '9 月 29 日，交付合格电机并转移控制权时', explanation: '已证实符合规格，客户签收后可使用，盖章属于例行手续。' },
            ],
          },
        ],
        modelAnswer: [
          '电机交货时已满足可客观验证的规格。客户签收后可装配或自行调配，盖章只用于归档。',
          '时点履约应在客户实际取得商品控制权时确认收入，应结合验收是否带来新的实质条件判断。',
          '卖方在 9 月 29 日确认收入。',
        ],
      },
      {
        title: '先试用后决定是否购买',
        facts: [
          '3 月 25 日，供应商将检测仪送到客户车间。客户可以试测，但不得出售、拆改或投入日常生产。',
          '协议允许客户在 4 月 10 日前无条件退回，无购买或付款义务。试用结束前检测仪仍由供应商拥有并可收回。',
          '4 月 8 日客户确认购买并取得完全使用和处置权限，供应商随后开票。该销售按时点履行。',
        ],
        steps: [
          {
            prompt: keyFacts,
            correct: ['trial', 'accepts'],
            options: [
              { id: 'delivered', text: '3 月 25 日检测仪已进入客户车间', explanation: '实物移交到车间，需要结合试用权限及协议约定继续判断。' },
              { id: 'trial', text: '试用仅限试测，客户无购买或付款义务', explanation: '试用的使用权限受限，客户尚未承诺购买。' },
              { id: 'accepts', text: '4 月 8 日客户确认购买，并取得使用及处置权', explanation: '客户的购买决定和实际可主导用途的权利出现在同一天。' },
            ],
          },
          {
            prompt: '供应商应选择哪一天确认销售收入？',
            correct: ['accepted'],
            options: [
              { id: 'delivery', text: '3 月 25 日，检测仪运到车间时', explanation: '车间收货是试用开始，客户当时尚未取得销售商品的控制权。' },
              { id: 'accepted', text: '4 月 8 日，客户接受购买并取得控制权时', explanation: '4 月 8 日发生实质性的权利变化，满足本题时点收入确认条件。' },
              { id: 'deadline', text: '4 月 10 日，原定试用期限结束时', explanation: '原定试用截止日尚未到，但客户已于 4 月 8 日确认购买并取得控制权。' },
            ],
          },
        ],
        modelAnswer: [
          '客户在试用期间仅有试测权限，设备仍可由供应商收回，客户在 4 月 8 日明确接受购买并获得使用和处置权限。',
          '时点收入的确认依据是客户取得控制权。实物到场只是其中一项判断迹象。',
          '供应商应在 4 月 8 日确认销售收入。',
        ],
      },
    ],
  },
  {
    id: '2ebd3bde-d40f-4516-97db-fdbc6de71733',
    slug: 'sales-returns',
    version: 1,
    title: '附退货条款',
    description: '利用退货率和商品成本，分别计算收入、退款负债和退货对应的资产。',
    source: { href: revenueStandard, label: '《企业会计准则第14号——收入》第十四、十六、三十二条' },
    exercises: [
      {
        title: '客户已收货，仍在退货期内',
        facts: [
          '6 月 15 日，客户收货并取得 100 件商品的控制权，每件售价 100 元，允许 30 天内以原价退货。不考虑增值税。',
          '根据同类历史订单，预计退回 5 件。扣除预计退款后的收入极可能不会发生重大转回。',
          '销售部门对这批订单使用了新的内部促销编号。',
        ],
        steps: [
          {
            prompt: keyFacts,
            correct: ['control', 'refund'],
            options: [
              { id: 'control', text: '客户已取得 100 件商品的控制权', explanation: '这给出了确认附退货销售收入的时间。' },
              { id: 'code', text: '订单使用新的内部促销编号', explanation: '编号用于内部跟踪，本题已有可用的退货估计。' },
              { id: 'refund', text: '预计有 5 件会按每件 100 元退款，余下收入极可能不发生重大转回', explanation: '预计退款为 500 元，扣除后确定可确认的收入。' },
            ],
          },
          {
            prompt: '6 月 15 日应确认多少收入和退款负债？',
            correct: ['net'],
            options: [
              { id: 'wait', text: '等 30 天退货期结束后再确认全部收入', explanation: '客户已经取得控制权，且题目提供了满足可变对价限制的估计。' },
              { id: 'gross', text: '确认收入 10,000 元，退款负债 0 元', explanation: '全额确认遗漏了预计将退给客户的 500 元。' },
              { id: 'net', text: '确认收入 9,500 元，退款负债 500 元', explanation: '预计可保留的对价为 95 × 100 元，预计退款为 5 × 100 元。' },
            ],
          },
        ],
        modelAnswer: [
          '客户在 6 月 15 日取得商品控制权，预计有 5 件按原价退回。',
          '附退货销售在控制权转移时，以预计有权收取的对价确认收入，预计退款单独列为负债。',
          '确认收入 9,500 元，同时确认退款负债 500 元。',
        ],
      },
      {
        title: '退回的货还要付运费',
        facts: [
          '一批 50 件商品已交给客户并转移控制权，每件售价 200 元，账面成本为每件 120 元，可按原价退货。不考虑增值税。',
          '预计退回 4 件，收入估计满足可变对价限制。卖方预计为每件退货支付运费 10 元，并发生价值减损 5 元。',
          '每件售价中包含卖方发出时承担的配送成本，商品账面成本已按题面金额给出。',
        ],
        steps: [
          {
            prompt: '选出计算退货对应资产和销售成本需要的事实。',
            correct: ['carrying', 'recovery'],
            options: [
              { id: 'price', text: '商品的售价是每件 200 元', explanation: '售价决定收入和预计退款的金额，本题问的是资产和成本，应使用账面价值。' },
              { id: 'carrying', text: '已向客户转让 50 件，账面成本 120 元/件，预计退回 4 件', explanation: '全部转让商品账面价值为 6,000 元，预计退回的账面价值为 480 元。' },
              { id: 'recovery', text: '卖方预计为每件退货承担运费 10 元和价值减损 5 元', explanation: '两项合计每件扣减 15 元，预计收回资产的价值为每件 105 元。' },
            ],
          },
          {
            prompt: '退货对应的资产和应结转的销售成本各是多少？',
            correct: ['net_cost'],
            options: [
              { id: 'net_cost', text: '资产 420 元，销售成本 5,580 元', explanation: '资产为 4 × (120－10－5)，成本为 50 × 120－420。' },
              { id: 'gross_cost', text: '资产 480 元，销售成本 5,520 元', explanation: '480 元是预计退回商品的原账面价值，还需扣除预计运费和价值减损。' },
              { id: 'refund_cost', text: '资产 800 元，销售成本 5,200 元', explanation: '800 元是预计退款负债，退货对应的资产按商品账面成本扣除预计收回成本后计量。' },
            ],
          },
        ],
        modelAnswer: [
          '商品账面成本为每件 120 元，预计退回 4 件，每件预计发生运费和价值减损合计 15 元。',
          '退货对应资产按预计退回商品的原账面价值扣除预计收回成本计量，转出商品的原账面价值扣减该资产后结转销售成本。',
          '确认资产 4 × (120－15)＝420 元，结转销售成本 50 × 120－420＝5,580 元。',
        ],
      },
      {
        title: '结账时，预计退货比原来多',
        facts: [
          '12 月初已出售 100 件商品并转移控制权，售价每件 100 元，成本每件 60 元。买方可按原价退货。不考虑增值税及退货收回成本。',
          '销售时预计退回 5 件。12 月 31 日收到新的客户反馈，预计退回 8 件，尚未发生实际退货，两次收入估计均满足可变对价限制。',
          '这批货的订单编号和发票金额都没有变化。',
        ],
        steps: [
          {
            prompt: keyFacts,
            correct: ['estimate', 'unit_amounts'],
            options: [
              { id: 'invoice', text: '原来的订单编号和发票金额未改变', explanation: '收入、退款负债和相关成本需要反映期末估计，即使没有重开票。' },
              { id: 'estimate', text: '期末根据新信息将预计退货从 5 件改为 8 件', explanation: '报告日获得的新信息使预计有权收取的对价和退货资产都需要调整。' },
              { id: 'unit_amounts', text: '每件预计退款 100 元，退回商品每件对应成本 60 元', explanation: '用两项金额分别计算额外 3 件预计退货带来的收入、负债和成本变化。' },
            ],
          },
          {
            prompt: '12 月 31 日应如何调整？',
            correct: ['adjust'],
            options: [
              { id: 'hold', text: '等发生实际退货再调整', explanation: '报告日需要重新估计未来退货情况。题目给出的新信息已可用于更新估计。' },
              { id: 'adjust', text: '收入和退款负债分别调减、调增 300 元，退货资产和销售成本分别调增、调减 180 元', explanation: '多预计 3 件退款，金额增加 300 元。也多预计收回 3 件商品，账面价值增加 180 元。' },
              { id: 'only_income', text: '只将收入调减 300 元并增加同额退款负债', explanation: '退货数量的变化也改变了预计收回商品的价值和已结转的成本。' },
            ],
          },
        ],
        modelAnswer: [
          '12 月 31 日取得的新信息表明预计退货增加 3 件，每件退款 100 元，账面成本 60 元。',
          '资产负债表日重新估计未来退货，变动按会计估计变更处理，并同时更新退款和收回存货的相关金额。',
          '收入减少 300 元，退款负债增加 300 元。退货资产增加 180 元，销售成本减少 180 元。',
        ],
      },
    ],
  },
]
