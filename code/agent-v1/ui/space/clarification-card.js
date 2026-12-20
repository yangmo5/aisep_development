import {worksheetTranslation} from '../shared/worksheet-questions.js';
import {questionKind,receiptFor} from '../shared/conversation-content.js?v=20261215card';
import {approvalAmount,sourceUnit,toCents} from '../shared/approval-request.js';
export {questionKind,receiptFor};
// One local pager for both conversation contracts. Only the caller talks to the server.
export const delegation = 'I do not know; choose a suitable engineering default using the applicable templates and project background, label it AI-decided, and retain its rationale and source. Keep missing observations and unknown identity facts or physical limits unknown.';
export function answerBatch(questions, saved) {
  return {missing:questions.findIndex(q=>q.required && !saved.get(q.id)?.trim()),
    answers:questions.filter(q=>saved.get(q.id)?.trim()).map(q=>({questionId:q.id,text:saved.get(q.id)}))};
}
export function pageOf(total,index) {
  const group=Math.floor(index/4);
  return {group:group+1,groups:Math.ceil(total/4),step:index%4+1,count:Math.min(4,total-4*group)};
}
export function questionTurn(turns,working) {
  // A free-standing conversation answer or a note does not invalidate an open questionnaire.
  for(let i=turns.length-1;i>=0;i--){
    const turn=turns[i],kind=questionKind(turn);
    if(!kind){
      if(['prototype','candidate','adopted'].includes(turn.status)||turn.result?.scopeProposal)return null;
      continue;
    }
    if(kind==='intake')return working||turn.result.intake.confirmedByRequestId ? null : turn;
    if(kind==='images')return turns.slice(i+1).some(t=>t.imageDescriptions?.length || t.status==='running')?null:turn;
    const q=turn.result.clarification;
    if(!working||working.hash!==q.working?.hash||working.revision!==q.working.revision)return null;
    if(kind==='target'&&turns.slice(i+1).some(t=>t.reference?.objectId))return null;
    return receiptFor(turn,turns)?null:turn;
  }
  return null;
}
export function boundaryPreview(text='',t){
  const match=/(\d+(?:\.\d{1,2})?)\s*(元|人|件|份|套|台|张|本|页|次|天|小时|箱|个|CNY\b|yuan\b|people\b|copies\b|units\b)/iu.exec(text);
  if(!match)return null;
  const [,raw,unit]=match,zh=t.locale==='zh-CN',money=/元|CNY|yuan/iu.test(unit);
  const amount=money?toCents(raw):Number(raw),rule={unit:money?'cent':'piece',unitLabel:sourceUnit(match[0])};
  if(!Number.isSafeInteger(amount)||amount<=0)return null;
  const format=n=>approvalAmount(rule,n,(cn,en)=>zh?cn:en).replace(/^(\d+)/u,number=>Number(number).toLocaleString('en-US'));
  const lower=/(低于|小于|少于|未满|不满)\s*\d+(?:\.\d{1,2})?\s*元\s*(?:直接)?(?:进入)?[「“]?待付款/u.test(text);
  const supervisor=/主管(?:进行)?(?:审批|审核)/u.test(text);
  return {amounts:[amount>1?format(amount-1):(zh?'低于门槛':'Below threshold'),format(amount),format(amount+1)],
    lower:lower?(zh?'待付款':'Pending payment'):(zh?'免审批':'Skip approval'),
    higher:supervisor?(zh?'待主管审批':'Supervisor review'):(zh?'需要审批':'Requires approval'),supervisor};
}
const groupQuestions={
  'movement-items':'用哪些信息区分库存？按什么单位计数，分别存在哪几个地点？',
  'movement-posting':'调出时两边直接记账，还是等对方收货？各地点负责自己的出入库，能看到全部流水。',
  'proof-fields':'用什么编号区分记录？要填哪些内容，有哪些必填和格式要求？',
  'proof-process':'提交后谁来审核？如果没通过，要怎样修改和重提？',
  'meter-rate':'每次记哪些读数和费用？第一条怎么算，后续每单位的费用用哪个口径？',
  'meter-reset':'怎样算距离下一次保养的余量？保养后如何更新，删掉记录后怎么处理？',
  'schedule-timing':'每次预约记哪些信息？哪些人或资源不能撞期，时间和人数有什么限制？',
  'schedule-roles':'谁来安排、确认、报名或执行？何时允许取消，其他人能看哪些信息？',
  'schedule-supply':'先放入哪些物料，单价和库存各是多少？何时扣库，要向客户收费吗？',
  'schedule-payment':'单号、费用、收款和日报怎么处理？由谁负责？',
  'job-intake':'谁开单，如何编号？需要登记哪些信息，经过哪些岗位和阶段？',
  'job-supplies':'工时和用料如何计价？库存什么时候扣、怎么退？怎样才算完工？',
  'job-settlement':'能怎么收款、什么时候可以交付？取消时库存和已收款怎么处理？',
  'roster-slots':'谁来建活动？要哪些岗位，各有几个名额？同一个人能兼任吗？',
  'roster-checks':'开场前谁来确认哪些事项？什么时候锁定名单，取消后怎么处理？',
  'matrix-shape':'图案可以设多大？改尺寸后格子怎么处理，要能撤销多少步？',
  'matrix-fill':'怎么填色和清空？颜色名称和各类格数怎么统计？',
  'sharing-split':'每笔钱分给谁，除不尽的几分钱怎么分？付款人可以只垫付不参与吗？',
  'sharing-history':'有过支出的成员和记错的账怎么处理？金额有限制吗？',
  'roster-duty':'谁来发布和认领任务？一天分哪些时段，同一人能否同时接两项？',
  'roster-review':'认领后能否转交，做完后怎么提交和复核？',
  'flow-intake':'谁登记、收货、分拣和结算？每批需要记哪些内容？',
  'flow-grade':'按什么单位称重，分哪些等级？损耗上限、出库计价和库存限制怎么定？',
  'strip-sizes':'这排用什么单位？总容量、留边、块宽、间隙、数量分别有哪些范围和默认值？',
  'strip-drag':'拖动时相邻块怎样变？总宽怎么算，超出后能否保存？',
  'path-profile':'里程和高程用什么单位，范围、吸附间距和微调方式怎么定？',
  'path-grade':'起点能否修改？坡度怎么预警，爬升和下降怎样累计？',
  'path-routes':'图纸尺寸和单位怎么定？标记吸附多大一格，越界时怎么办？',
  'path-length':'路线长度怎么算？未连接的路线和距离上限怎样影响统计？',
  'path-plane':'图纸用什么单位？尺寸范围、吸附和修改规则怎么定？',
  'path-measure':'相邻点怎样计数？每段颜色取哪一端，长度怎么算、保留几位？',
  'flow-catalog':'先试哪些成品和原料？请给出单位、单价、期初库存和每件用料。销售、生产和总负责人分别是谁？',
  'flow-goods':'订单确认、发货、取消时怎样扣库存？什么时候扣料，什么时候计入成品？',
  'flow-payment':'从哪一步开始收款？能分次收吗？',
  'track-dates':'到期日怎么确定？起始当天算不算，提前几天提醒，用完后怎么处理？',
  'track-label':'标签上依次显示什么？按哪些信息查找，编号重复时怎么办？',
  'track-columns':'需要哪些字段、取值限制和查重规则？谁能修改或删除记录？',
  'track-fields':'每条记录要填什么？有哪些必填项、数值限制或查重规则？',
  'track-steps':'需要哪些状态和操作，谁可以做什么？完成后如何处理？',
  'track-signals':'哪些日期、数量或任务安排需要提醒？完成项怎样显示，如何排序和统计？',
  'tune-parameters':'哪些参数需要调节？范围和单位是什么，哪些结果要即时算出、保留几位？',
  'tune-saved':'每次保存要记哪些内容？希望同时对比几组？',
  'service-register':'谁来接单？每单和每个项目记什么、怎样定价，单号怎么编？',
  'service-work':'谁来更新进度？按整单还是逐件处理，经过哪些步骤，返工怎么办？',
  'service-cash':'尾款谁收、定金怎么抵，要记录哪些收款方式，什么时候允许取消和退款？',
  'service-closing':'每天谁来核对哪些数？确认日结后还能补录吗？',
  'stay-assets':'有哪些可订的房间或场地？谁负责日常操作，退场后何时重新可用？',
  'stay-dates':'如何计算天数和费用？离开当天能接下一单吗？',
  'stay-payment':'期间能加哪些费用？押金、欠款和多收的金额怎样处理才能结账？',
  'place-objects':'谁登记物件、谁建批次？要记什么、分哪几类，格子怎么排？',
  'place-placement':'谁能移动或退回？类别不符、格子已占和同时修改怎么办？谁能看记录？', 
  'chain-intake':'谁负责建单和接运？单据用什么编号，哪些情况算重复，重复时怎么处理？',
  'chain-resources':'谁来分配存放位置和设备时段？位置在取出时释放，还是要等处理完成？',
  'chain-identity':'谁来核对哪些身份信息？不一致时怎么办，最后交接要留什么凭证？',
  'chain-settlement':'谁能收款、取消或退款？已发生的费用、错账和超期未领取怎么处理？',
};
const groupAnswers={
  itemNumber:['按编号','每个编号单独计件，两个地点分别记库存。'],
  itemVariant:['按编号和规格','编号和规格一起区分，按件计数，两个地点分别记库存。'],
  moveImmediate:['调拨时同时记账','调出时一边减、一边加。保留时间和流水，库存不足或同地调拨不记账。'],
  moveReceipt:['对方确认收货','发出时先扣库存，收货后对方才入账。每笔整批收一次，保留在途数量和流水。'],
  rawHold:['按单预留原料','确认时整单预留，有缺口就全不锁。采购入库后重试。开工时扣料，此前可取消。完工才可配送。'],
  advancePay:['先收定金','下单可收定金，签收后才能收尾款，不能多收。'],
  simpleKey:['编号和描述','编号唯一，描述必填，备注选填。'],datedKey:['带日期的记录','编号唯一。日期和标题必填，备注选填。'],
  directReview:['直接提交，退回后可重提','原提交人填好编号和内容就能提交。复核人可通过或写明原因退回。保留每版内容和意见。'],
  claimReview:['认领后独立复核','录入员认领后只有本人能改和提交。复核员可通过或写明原因退回。保留快照、意见和日志。'],
  verifyAgain:['退回原经办人','经办人认领并提交快照，核验员通过或说明原因退给原经办人重做。保留全部版本和历史操作。'],
  byReading:['按相邻读数算','记日期、递增的整数读数、正数用量和实付。第一条作基线，以后用当次实付除以相邻差值，保留两位小数。同日可多次记录。'],
  byHour:['按运行小时算','记日期、累计小时数、用量和金额。第一笔作基线，以后用本次费用除以新增小时数，保留三位小数。'],
  adjustPeriod:['周期保养','设起始读数和可调间隔，默认 5000。保养后重置基准。确认删除后按剩余记录重新计算。'],
  keepMeter:['永久保留读数','保养间隔默认 250，可调整。每次保养重置基准，不能删除读数。'],
  jobCounter:['接待、技师和收银分开','接待登记客户、物品编号和问题，连续编号。技师处理，收银结账。待检测、处理中、待取、已取四个阶段。'],
  jobSingle:['同一人办理','经办人登记客户、物品编号和问题，连续编号。由经办人检测、处理、完工和交付。'],
  jobSoleStock:['独立经办','我自己登记数量、单价和工时。领用时扣库存，退回时恢复。必须有明细才能完工。'],
  jobSolePay:['自己收款','我收定金和分笔付款，不超收。完工且结清后交付。交付前取消时退库并退钱。'],
  jobParts:['领料即扣库存','技师录入库存和单价。工时按项目记金额。用料即扣库存，短缺拒绝，移除明细退库。首笔明细后开始，至少一笔才能完工。'],
  jobInstallments:['分次付清','收银可分次收款，不能超收。完工且结清才可交付。交付前接待可取消，配件退库，已收款退还。'],
  singleSlot:['每人限一个岗位','组织者建活动，接待 1 人、支援 2 人。每位志愿者每场只能选一个岗位，锁定前可退出。'],
  sharedSlot:['允许兼任','协调员建班次，准备和接待各 2 人。成员可兼任，锁定前可退出。'],
  afterChecks:['逐项核对','确认人核对设备和场地。满员且全部核对后由组织者锁定，取消时保留名单。'],
  oneCheck:['一次确认','核验员确认准备就绪。满员且确认后由组织者锁定名单，取消后保留所有记录。'],
  cropGrid:['可调网格','行列各 1 至 200。改尺寸需确认，裁掉超出范围的格子。保留 20 步撤销和重做。'],
  smallGrid:['小网格','行列各 1 至 50。改尺寸需确认，裁掉超出范围的格子。保留 50 步撤销和重做。'],
  pickColor:['逐格点选','颜色不重名，左键填色或改色，右键清空。按色统计，空白另计。'],
  brushColor:['拖涂空格','颜色不重名，左键填色，右键清空。拖过空格连续填色，整笔撤销。按色统计，空白另计。'],
  shareFirst:['先加入的先多分','每笔勾选参与人均摊，余分按加入顺序分配。付款人可以只代付。'],
  shareLast:['后加入的先多分','每笔勾选参与人均摊，余分按加入顺序倒序分配。付款人可以只代付。'],
  removeErrors:['确认后删除错账','有历史的成员只能停用，原分摊保留。金额大于 0，最多 999999.99。'],
  voidErrors:['写明原因作废','有历史的成员只能停用。错账写原因后作废，不参与汇总。每笔最多 999999.99。'],
  fixedDuty:['同一时段限一项','组织者按日期和上下午发布，志愿者认领，每项一人，同一时段不能兼任。'],
  parallelDuty:['可以兼任','协调员按日期和上下午发布，每项一人，同一时段允许一人认领多项。'],
  confirmDuty:['双方同意转交','提交前可转交，对方接受才换人。提交 1 至 200 字说明后由协调员通过或退回，保留历史。'],
  directDuty:['不转交','本人提交 500 字内的说明，由组织者复核或退回，保留历史。'],
  separateLots:['分岗办理','收货人记来源、预计重量、日期和备注。分拣员按批分级，管理员出库和收款。称重前可取消。'],
  oneLotDesk:['一个人经办','同一人收货、称重、分级、销售和收款。记来源、预计重量、日期和备注。称重前可取消。'],
  byWeight:['三个等级','按千克，毛重减皮重。分 A、B、C 级，允许 5% 损耗。销售时分级填单价，不能超卖。'],
  noLoss:['两个等级','按千克，毛重减皮重，分普通和优质。无损耗。出库填单价，不能超卖。'],
  metricStrip:['小幅排布','用毫米，容量 100 至 2000，留边和间隙 0 至 100。最多 10 块，宽 10 至 200，初始宽 60，间隙 5。'],
  wideStrip:['宽幅排布','用毫米，容量 200 至 6000，留边和间隙 0 至 300。最多 20 块，宽 10 至 500，初始宽 100，间隙 10。'],
  pushStrip:['后续整体平移','改变左侧间隙或首块的左留边，后续整体平移。两边计入总宽，超限提示且可保存。'],
  snapStrip:['松开时吸附','拖动时左侧间隙按 10 个单位吸附，后续整体平移。总宽包含两侧留边，超限提示。'],
  detailedProfile:['精细调整','横向 0 至 500 米，高程 -50 至 100 米，吸附和输入均按整米。'],
  steepProfile:['较大坡度','起点里程为零。累计升降。绝对坡度超过 20% 标出，显示两位小数。'],
  wholeGrid:['整米网格','每边最大 50 米。按整米吸附。点击越界忽略，拖出后吸附到最近边界。'],
  fullSingle:['保留一位','先累计各直线段再显示一位小数。未连接的路线不计入超限数量。'],
  metricProfile:['米制剖面','里程 0 至 1000 米，高程 0 至 200 米，按 10 × 5 米吸附，方向键微调 1 米。'],
  absoluteSlope:['按绝对坡度','起点里程固定为零。累计实际升降。绝对坡度超过 10% 标出，显示一位小数。'],
  wallSnap:['半米网格','每边不超过 100 米，按半米吸附。点击越界忽略，拖动越界停在边界。'],
  fullDistance:['按全程判断','逐段相加后保留两位小数。只统计已连接且超过所设距离的路线。'],
  metricGrid:['毫米网格','每边 10 至 500 毫米，按 1 毫米吸附。允许拖动点或撤销末点。'],
  paperGrid:['厘米网格','每边 1 至 1,000 厘米，按整厘米吸附。允许拖动点或撤销末点。'],
  incoming:['取终点颜色','相邻两点为一段，颜色取新点时所选颜色。按颜色累加实际长度后保留 1 位小数。'],
  outgoing:['取起点颜色','相邻两点为一段，沿用起点颜色。累计后保留 2 位小数。'],
  starter:['先试一种产品','示例单价 10，现有 5 件，每件消耗 2 份材料，材料现有 20 份。一人负责全部操作。'],shared:['分岗位试用','示例单价 20，现有 4 件，每件消耗 3 份材料，材料现有 12 份。销售、生产分开，负责人可操作两边。'],
  hold:['先预占，发货时扣','确认时预占，发货前可取消并释放。开工时整批扣料，质检完才入库。缺料或缺货拒绝。'],issue:['确认时扣','确认订单直接扣库存，单独登记发货，不支持取消。开工时扣料，完成时入库。库存不足拒绝。'],
  parts:['发货后分次收','发货后可一次或多次收款，金额为正且不超过欠款，收清后结束。'],once:['发货后一次收清','发货后一次性收取完整订单金额。'],
  sharedSlot:['人员和场地独占','记录名称、主题、主持人、场地、日期和起止时间。人员或场地撞期都拒绝，名额 1 至 8 人。'],crewSlot:['分派个人','记录客户、项目、地址、价格和预约时段。建单时同时指派甲、乙中的一人，重叠不接单。'],
  enrollSlot:['确认后报名','组织者建场，主持人确认后参与者可报名。每人限一次，只能取消自己的报名。所有人能看日程。'],assignSlot:['一人办理','一人接单、派工、记用料和完工。只允许领料前取消，已完成的安排仍保留。'],
  billStock:['领料计入账单','期初 20 包，每包 5 元。派工后整包扣减，库存不足时拒绝。可以不领料就完工。'],absorbStock:['只计成本','期初 20 份，每份 5 元，领用时扣减。至少领一次才能完工，客户报价不变。'],
  payOnce:['一次结清','从 S-001 编号，无定金和调价。完工后由调度一次收清并查日报。'],payParts:['完工后分笔收','从 S-001 编号，无定金和调价。完工后由调度收款，累计不得超过应收，负责人看日报。'],
  dated:['直接填到期日','按到期日从近到远排，7 天内到期就提醒，已完成的不计入在用数。'],elapsedDays:['从当天开始算','输入开始日期和有效天数，首日算第 1 天，最后 7 天提醒，已完成的单独保留。'],
  tagCount:['名称和数量','按编号、名称、×数量显示，编号重复要拒绝，可按名称或编号查找。'],tagPlace:['名称和位置','显示名称和位置，允许重名，两项都能查找。'],
  progress:['按任务分配','标题、类别、负责人和截止日都要填，标题可以重复。'],batches:['按批次记录','名称、正整数数量、到期日和位置必填，允许同名批次。'],
  team:['团队看板','负责人和成员都可新增、修改、评论和移动卡片。按待办、进行中、已完成分列。仅负责人能删除，完成后可归档。'],solo:['个人清单','我自己新增、修改和删除。标为用完后，数量清零，保留记录。'],
  window:['按到期日','默认今天，可改参考日期。未来 30 天内到期（含当天和第 30 天）要提醒，按到期日升序，过期和已完成分开统计。'],overload:['按当天工作量','同一个人同一天有至少三项未完成时提醒，仍然可以保存。'],
  directValues:['按实测量计算','我输入实测值，用常用比例和单位换算，不另做扣减，显示两位小数。'],perMinute:['按分钟算平均速度','用总量和完整秒数，换算每分钟的速度，保留一位小数。比例保留两位。'],
  pair:['两组并排','名称必填，同时对比两组，可以复制，删除前确认。'],triple:['最多三组','名称必填，同时对比最多三组，可以复制，删除前确认。'],
  annual:['每年重新编号','前台登记日期、客户、物件、按正整数元计价的项目和定金。按年份编流水号，取消也不复用。'],
  running:['连续编号','接单员登记日期、客户和押金。逐件记录名称、服务项目和非负整数元的价格，单号依次递增。'],
  together:['整单处理','技师按整单开始和完成，返工另开新单。'],separate:['逐件跟进','经办人逐件开始、质检、转待取。质检未过要写明原因，只有该件退回起点。'],
  samecounter:['前台收款','定金不超过总价，全部就绪后前台一次结清尾款，记录现金或转账。开工前可取消并退还全部定金。'],cashier:['单独收银','所有物件就绪后由收银员一次结清。整单抵扣一次押金，最多抵到原价。不支持取消和按方式分账。'],
  daylock:['对账后锁定','店长按方式核对收款、退款、净额及新建、取件、取消数量。关账后不能补录。'],totals:['看已完成订单','店长看每日完成了哪些单、收了多少尾款。无需关账。'],
  cleanup:['清扫后开放','前台管订单和收款，保洁只看和更新房态，店主均可。退房后先清扫。'],direct:['直接开放','前台处理全部操作，退房后直接可用。'],
  overnight:['按晚计费','按日期差和正数晚价计算，离店日不收费。拒绝重叠，离店当天可接下一单。'],inclusive:['含首尾两天','开始和结束日都计费，次日才能接受下一单。'],
  applied:['押金抵扣','期间按名称、数量和单价加消费。抵扣押金后，收清尾款或退回多收金额再结账。'],refundable:['押金单退','逐项记消费，押金另退，全额收取账单。'],
  matrix:['多层格位','助理登记名称、作者和类别。负责人创建同类批次，输入名称、类别、层数和每层格数，各为 1 到 4。'],row:['单排格位','助理登记名称、作者和类别，负责人建立有名称和类别的单排批次，最多八格。'],
  onlymatching:['严格匹配类别','只有负责人能移动或退回。类别不符、格子已占、修订过期时拒绝，所有成员都能看成功记录。'],openmix:['允许混放','负责人可以混放不同类别。格子已占或修订过期时拒绝，所有成员都能看成功记录。'],
  warn:['提示后可另建','前台派单。同电话、同名、同日提示可能重复，确认后另建独立单号。'],
  reject:['拒绝重复建单','前台登记和安排接运，同电话、同名、同日只保留一单。'],
  checkout:['取出时释放','前台排期，开始处理时释放存放位。停用、维护和时段冲突都要拦截。'],
  completion:['处理结束才释放','前台排期，完成前保留原位。停用、维护和时段冲突都要拦截。'],
  supervisor:['负责人独立复核','经办人和负责人核对单号、名称、电话尾号与标识。差异挂起，交接核对后签收或寄送。'],
  peer:['第二位经办人复核','两位不同经办人完成核对。差异交负责人处理，最后核对并签收。'],
  actual:['按已发生费用结算','前台收款和冲正，处理前由负责人取消和批准退款。待领取保留在列表。'],
  none:['暂不管理款项','只查看未交接的订单，不在此收款或退款。'],
};
export function presentQuestion(q,t,text) {
  const worksheet=t.locale==='zh-CN'&&worksheetTranslation(q);
  if(worksheet)return worksheet.text;
  if(t.locale==='zh-CN'&&Object.hasOwn(groupQuestions,q.id))return groupQuestions[q.id];
  if(q.id==='ownership-review'&&t.locale==='zh-CN')return '认领人可以自己关闭吗，退回后谁继续处理？登记需要哪些字段、编号和级别？';
  if(q.id==='grouped-verification'&&t.locale==='zh-CN')return '谁来分组，按哪些字段判断重复，重复怎么处理？谁可以复核，退回需要原因吗？';
  if(q.id==='worksheet-rules'&&t.locale==='zh-CN'&&q.text.startsWith('How should quantities'))return '用量从哪些尺寸或比例算起？怎么处理损耗、取整和已有余量？';
  if(q.id==='worksheet-rules'&&t.locale==='zh-CN')return '要填哪些尺寸、比例和取值范围？怎么计算、处理损耗、取整和已有余量？';
  if(q.id==='rectangle-clearance'&&t.locale==='zh-CN')return '旋转时固定左上角可以吗？相邻件能否共边，靠板边要留多少距离？';
  if(q.id==='bill-of-materials'&&t.locale==='zh-CN')return '每份成品分别消耗哪些材料、各多少？缺料时怎么处理？';
  if(q.id==='standings-points'&&t.locale==='zh-CN')return '胜、平、负各得几分？同分怎么排？';
  if(q.id==='share-rounding'&&t.locale==='zh-CN')return '分摊金额怎么取整，余下几分钱和并列情况怎么分？';
  if(q.id==='sheet-match'&&t.locale==='zh-CN')return '两张表按哪一列对上？需要比较什么、怎么判定差异？';
  if(q.id==='sheet-print'&&t.locale==='zh-CN')return '每张纸排几份？每份要一起印哪些内容？';
  if(q.id==='arrangement-size'&&t.locale==='zh-CN')return '先排成几行几列？';
  if(q.id==='resource-layout'&&t.locale==='zh-CN')return '位置怎么排？可以一起写下先开放的场次和取消规则。';
  if(q.id==='caption-review'&&t.locale==='zh-CN')return '希望怎样校对字幕？';
  const preview=q.id==='approval-equality'&&boundaryPreview(text,t);
  if(preview){
    const value=preview.amounts[1];
    return t.locale==='zh-CN'?`正好 ${value}时，需要${preview.supervisor?'主管':''}审批吗？`:
      `Does exactly ${value} require ${preview.supervisor?'supervisor ':''}approval?`;
  }
  return t.locale==='zh-CN'&&q.zhCN?.question || t.narrative(q.text);
}
export function choicePolicy(q) {
  const r=q.recommendation;
  if(r?.optionId&&q.options?.[0]?.id===r.optionId&&r.reason){
    return {delegate:false,recommendation:r.optionId,reason:r.reason,
      source:r.kind==='practice'?`${r.practice.id.replace('knowledge.practice.','')}@${r.practice.version}`:null};
  }
  // Recommendations are display-only, tied to the maintained practice. No implicit answer or approval.
  const facts=/\b(role|access|who|permission|approv\w*|eligible|threshold|amount|price|payment|identity|retain|retention|limit|deadline|fee|visible|visibility)\b/i;
  const delegate=/\b(layout|font|colour|color|typography|theme|framework|form validation feedback|validation errors?|form errors?)\b/i.test(q.text)&&!facts.test(q.text);
  if(delegate && /\b(?:form|validation) errors?\b/i.test(q.text)){
    const choices=(q.options??[]).filter(o=>/\b(preserve|retain|keep)\b.*\b(input|entries|values|fields)\b/i.test(o.text) && !/\b(not|never|clear|discard|reset|except)\b/i.test(o.text));
    if(choices.length===1)return {delegate,recommendation:choices[0].id,source:'form-errors@2.1.0'};
  }
  return {delegate};
}
export function showChoice(q,option,t,source=''){
  const zh=t.locale==='zh-CN', localized=zh&&q.zhCN?.options?.find(o=>o.id===option.id);
  const worksheet=zh&&worksheetTranslation(q);
  if(worksheet){
    const label=worksheet.options[q.options.findIndex(o=>o.id===option.id)];
    if(label)return {label,impact:''};
  }
  if(zh&&Object.hasOwn(groupQuestions,q.id)&&Object.hasOwn(groupAnswers,option.id)){const [label,impact]=groupAnswers[option.id];return {label,impact};}
  if(zh&&q.id==='ownership-review')return option.id==='keep'?{label:'登记方复核',impact:'退回给原负责人，记录标题、分区、详情、版本及高、中、低级别。'}:{label:'退回后重新认领',impact:'回到待处理列表，可以换人处理。'};
  if(zh&&q.id==='grouped-verification')return option.id==='reject'?{label:'只保留第一条',impact:'领队建活动和分组，同组同时间同对象拒绝重复。由他人复核，退回需要原因。'}:{label:'合并数量',impact:'同组同时间同对象合计后再复核。'};
  if(zh&&q.id==='worksheet-rules')return option.id==='exact'?{label:'按实际用量',impact:'用常规公式计算，保留完整精度，显示两位小数。先不抵扣库存。'}:{label:'按整件或整包采购',impact:'先算净用量，最后向上取整。先不抵扣库存。'};
  if(zh&&q.id==='rectangle-clearance')return option.id==='touch'?{label:'允许贴边',impact:'固定左上角旋转，允许共边和碰角。'}:{label:'保留间隙',impact:'固定左上角旋转，相邻件留一道净缝，板边单设留边。'};
  if(zh&&q.id==='bill-of-materials')return {label:option.id==='pair'?'材料 A、B 各一件':'材料 A、B、C 各一件',impact:'缺一项就不组装，也不扣其他材料。'};
  if(zh&&q.id==='standings-points')return {label:option.id==='three'?'胜 3、平 1、负 0':'胜 2、平 1、负 0',impact:'同分时，净胜分高的在前。'};
  if(zh&&q.id==='share-rounding')return {label:option.id==='first'?'并列时先登记的优先':'并列时后登记的优先',impact:'先按比例向下取整到分，余分按小数余数从大到小分。权重必须为正。'};
  if(zh&&q.id==='sheet-match')return option.id==='code'?{label:'按编号核对金额',impact:'编号保留前导零，分别列出两边的差异。'}:{label:'按完整姓名核对金额',impact:'如有重名，需先处理再导入。'};
  if(zh&&q.id==='sheet-print')return {label:option.id==='four'?'A4 每页 4 份':'A4 每页 8 份',impact:'每份显示姓名和单位。'};
  if(zh&&q.id==='arrangement-size')return {label:option.id==='small'?'3 行 6 列':'5 行 8 列',impact:option.id==='small'?'共 18 个位置':'共 40 个位置'};
  if(zh&&q.id==='resource-layout')return {label:option.id==='small'?'先试 3 排，每排 6 个':'先试 5 排，每排 10 个',impact:'允许取消，释放后可以再次预留。'};
  if(zh&&q.id==='caption-review'){
    const labels={manual:['手动校对','自己改文字和时间码，完成后导出。'],checks:['自动检查','标出可疑的地方，由我修改。'],suggest:['给出修改建议','逐条确认后再修改。']};
    if(labels[option.id])return {label:labels[option.id][0],impact:labels[option.id][1]};
  }
  if(q.id==='approval-equality' && ['review','direct'].includes(option.id)){
    const review=option.id==='review',preview=boundaryPreview(source,t);
    if(preview?.supervisor && preview?.lower===(zh?'待付款':'Pending payment')){
      return {label:zh?(review?'需要审批':'免审批'):(review?'Require approval':'Skip approval'),
        impact:zh?(review?'主管通过后，单据才能进入待付款。':'单据直接进入待付款。'):
          (review?'The supervisor must approve before payment.':'The request goes straight to pending payment.')};
    }
    return {label:zh?(review?'需要审批':'免审批'):(review?'Require approval':'Skip approval'),
      impact:zh?(review?'按高于门槛的流程，先提交审批。':'按低于门槛的流程直接办理。'):
        (review?'Follow the higher route and wait for approval.':'Follow the lower route without approval.')};
  }
  const label=localized?.label || t.narrative(option.label),impact=localized?.text || t.narrative(option.text);
  return {label,impact:impact===label?'':impact};
}

export function mountClarificationCard({questions,hash,feedback,t,source,saved,drafts,positions,node,button,register,persist,preview,submit}){
  const zh=t.locale==='zh-CN',tr=(cn,en)=>zh?cn:en;
  const panel=node('section','','studio-clarification');panel.dataset.testid=feedback?'studio-feedback-question-card':'studio-intake-card';
  panel.setAttribute('aria-label',tr('补充需求','Clarify requirements'));
  const inputs=questions.map(q=>{
    const field=node('fieldset','','studio-question-card');field.dataset.id=q.id;
    const title=presentQuestion(q,t,source);field.append(node('legend',title));
    // A frozen intake contains one image question. Bind every field to its
    // original image and send one ordered answer through that same question ID.
    if(q.images?.length>1){
      const previous=drafts.get(q.id),parts={...previous?.parts};
      if(!previous?.parts && saved.get(q.id))parts[q.images[0].id]=saved.get(q.id);
      const rows=q.images.map(image=>{
        const label=node('label',image.name),editor=register(node('textarea'));
        editor.rows=2;editor.maxLength=4000;editor.value=parts[image.id]??'';
        editor.dataset.questionId=q.id;editor.dataset.imageId=image.id;
        editor.addEventListener('input',()=>{
          if(editor.disabled||!panel.isConnected)return;
          parts[image.id]=editor.value;error.hidden=true;collect();persist();snapshot();
        });
        label.append(editor);field.append(label);return {image,editor};
      });
      const missing=()=>rows.find(({editor})=>!editor.value.trim());
      function collect(){
        drafts.set(q.id,{parts:{...parts}});
        saved.set(q.id,missing()?'':rows.map(({image,editor},i)=>`[${i+1} · ${image.name}] ${editor.value}`).join('\n'));
      }
      const snapshot=()=>preview({hash,feedback,questionId:q.id,title,optionId:'__other__',custom:saved.get(q.id)});
      collect();return {field,snapshot,focus(){(missing()??rows[0]).editor.focus({preventScroll:true});}};
    }
    const policy=choicePolicy(q),options=[...(q.options??[])];
    if(options.length){
      if(policy.delegate)options.push({id:'__ai__',label:t.ui('intake.ai'),text:delegation});
      options.push({id:'__other__',label:t.ui('intake.other')});
    }
    const old=saved.get(q.id)??'',match=options.find(o=>o.text===old);
    const draft=drafts.get(q.id)??{selected:match?.id??(old||!options.length?'__other__':null),custom:match?'':old};
    drafts.set(q.id,draft);
    const editor=register(node('textarea'));editor.rows=2;editor.maxLength=20000;editor.placeholder=t.ui('intake.answer');editor.value=draft.custom??'';
    editor.dataset.questionId=q.id;editor.setAttribute('aria-label',title);editor.hidden=draft.selected!=='__other__';
    const list=node('div','','studio-question-options');const radios=[];
    const snapshot=()=>{
      const option=options.find(o=>o.id===draft.selected);
      preview({hash,feedback,questionId:q.id,optionId:draft.selected,title,impact:option && !option.id.startsWith('__')?showChoice(q,option,t,source).impact||t.narrative(option.label):'',custom:draft.selected==='__other__'?draft.custom:''});
    };
    function setAnswer(value){saved.set(q.id,value);error.hidden=true;persist();snapshot();}
    for(const option of options){
      const radio=register(node('input'));radio.type='radio';radio.name=`clarification:${hash}:${q.id}`;radio.value=option.id;
      radio.checked=draft.selected===option.id;radio.dataset.optionId=option.id;radios.push(radio);
      const row=node('label','','studio-question-option'),copy=node('span');
      const {label,impact}=option.id.startsWith('__')?option:showChoice(q,option,t,source);
      copy.append(node('span',label));
      if(policy.recommendation===option.id){
        const tag=policy.source?tr('推荐','Recommended'):tr('AI 建议','AI suggestion');
        const explanation=(zh?q.zhCN?.suggestion:null)??policy.reason??tr('修正错误时无需重填其他字段','Keep other fields when correcting a mistake');
        const reason=node('small',`${tag} · ${t.narrative(explanation)}`,'studio-recommended');
        if(policy.source)reason.title=policy.source;
        copy.append(reason);
      }
      if(impact)copy.append(node('small',impact));
      row.append(radio,copy);row.classList.toggle('is-selected',radio.checked);list.append(row);
      radio.addEventListener('change',()=>{
        if(!radio.checked||radio.disabled||!panel.isConnected)return;
        draft.selected=option.id;editor.hidden=option.id!=='__other__';
        for(const item of radios)item.parentElement.classList.toggle('is-selected',item.checked);
        setAnswer(editor.hidden?option.text:editor.value);
        if(!editor.hidden)editor.scrollIntoView({block:'nearest'});
      });
    }
    editor.addEventListener('input',()=>{if(editor.hidden||editor.disabled||!panel.isConnected)return;draft.custom=editor.value;setAnswer(editor.value);});
    if(options.length)field.append(list);field.append(editor);
    return {field,snapshot,focus(){(editor.hidden?(radios.find(r=>r.checked)??radios[0]):editor).focus({preventScroll:true});}};
  });
  const progress=node('div','','studio-question-progress'),error=node('p','','studio-question-error');
  progress.setAttribute('aria-live','polite');error.setAttribute('role','alert');error.hidden=true;
  const footer=node('div','','studio-question-nav');
  let index=questions.findIndex(q=>q.id===positions.get(hash));
  if(index<0)index=Math.max(0,answerBatch(questions,saved).missing);
  const back=button(tr('上一题','Back'),()=>move(index-1)),next=button(tr('下一题','Next'),()=>move(index+1));
  const done=button(t.ui('intake.submit'),async()=>{
    const {answers,missing}=answerBatch(questions,saved);
    if(missing>=0){move(missing);error.textContent=questions[missing].images?.length?tr('请为每张图片补充说明。','Describe each attached image.'):t.ui('intake.required');error.hidden=false;error.scrollIntoView({block:'nearest'});return;}
    await submit(answers);
  });
  done.dataset.testid=feedback?'studio-feedback-submit':'studio-intake-submit';next.classList.add('primary');done.classList.add('primary');
  footer.append(back,next,done);panel.append(progress,...inputs.map(i=>i.field),error,footer);
  function move(to,focus=true){
    index=Math.max(0,Math.min(to,questions.length-1));positions.set(hash,questions[index].id);error.hidden=true;
    const {group,groups,step,count}=pageOf(questions.length,index);
    progress.hidden=questions.length===1;
    const lead=groups>1?tr(`旧问题 ${group}/${groups} · `,`Earlier set ${group}/${groups} · `):'';
    progress.textContent=lead+tr(`第 ${step} 题，共 ${count} 题`,`Question ${step} of ${count}`);
    inputs.forEach(({field},at)=>field.hidden=at!==index);
    back.hidden=index===0;next.hidden=index===inputs.length-1;done.hidden=!next.hidden;
    inputs[index].snapshot();
    if(focus){persist();inputs[index].focus();inputs[index].field.scrollIntoView({block:'nearest'});}
  }
  move(index,false);return panel;
}
