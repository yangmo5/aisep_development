// Offer one first gesture based on actual capabilities. Never echo a model's
// design text as a command or describe an operation that still needs approval.
const steps = new Map(Object.entries({
  sharedDraft: ['保存一份草稿，切换到另一位成员，看看对方能读到什么、能做什么。','Save a draft and switch to another contributor to check visibility and actions.'],
  stockFlow: ['先记一笔库存，再接两单。取消一单、取走另一单，看看可用数量怎么变。','Record stock and place two orders. Cancel one, collect the other, then check availability.'],
  partsLoan: ['试着借出一套三件，先还其中一件，看看还有几件没还。','Lend a set of three pieces, return one and check the remaining count.'],
  pairedNotes: ['先登记一份材料，再换两个人分别提交批注。第二个人提交前后都看一次。','Register one item and switch between contributors. Check visibility before and after the second submission.'],
  sequenceFlow: ['新建一张单，试着往下走一步。每个阶段都只显示当前能做的操作。','Create a record and move it forward. Each stage offers its available actions.'],
  grid: ['点选一个空位，填入名字后试着预留。','Select an open spot and enter a name to reserve it.'],
  interval: ['给同一资源安排两段重叠的时间，看看哪里冲突。','Try two overlapping bookings for the same resource.'],
  clip: ['打开本地音频，选一小段试听。','Open a local recording and play a short selection.'],
  markup: ['打开一张图片，点出需要修改的位置。','Open an image and click where it needs a change.'],
  compare: ['打开两张图片，拖动分界线看差别。','Choose two images and drag the divider to compare them.'],
  elapsed: ['记一段跨午夜的时间，看看每天各算多久。','Enter a period across midnight and check each day’s duration.'],
  standings: ['录入一场比分，看看积分榜怎么变。','Enter a score to see how the standings change.'],
  sequence: ['添加两项，再试着调整顺序。','Add two items and try reordering them.'],
  scale: ['改一下目标数量，看看各项用量如何换算。','Change the target quantity and check the amounts.'],
  apportion: ['填入总额和两笔权重，看看分摊结果能否对上。','Enter a total and two weights, then check the split.'],
  split: ['登记一个批次，分出一份后核对余量。','Register a batch, take one portion and check the balance.'],
  assemble: ['录入材料，试着组装一件并核对余量。','Enter your stock, assemble one item and check what remains.'],
  editions: ['先保存草稿，发布后切到读者查看。','Save a draft, publish it and switch to the reader.'],
  blindScore: ['登记一件作品，再切到评委身份打分。','Register an entry, then switch to a judge to score it.'],
  reconcile: ['把两张表分别贴进去，点开差额看两边的原值。','Paste both tables and open a difference to check the original amounts.'],
  merge: ['贴入两张表，看看同一项在两边的内容有何差别。','Paste two tables and compare entries with matching keys.'],
  cards: ['贴入名单，检查分页和打印预览。','Paste the list and check the print layout.'],
  worksheet: ['填一组数，再只改其中一项看看结果。','Enter the values, then change one and compare the result.'],
  nest: ['先设尺寸，放入两个零件再试着拖动。','Set the dimensions, place two pieces and try dragging one.'],
  workOrder: ['开张工单，再切换身份登记库存、添加用料。','Start a job, switch roles and add stock and materials.'],
  schedule: ['先安排一个时段，再试着用同一资源安排另一项。','Book a time, then try another booking with the same resource.'],
  roster: ['设好岗位名额并开放认领，再切换身份选一个岗位。','Set the capacities, open signups and switch roles to take a position.'],
  matrix: ['新建网格并添加颜色，左键填一格，右键清空。','Create a grid, add a color and click a cell. Right-click to clear it.'],
  strip: ['新建一排，拖动中间的一块，观察左侧间隙和总宽。','Create a row. Drag a middle block and check the gap on its left and the total width.'],
  sharing: ['建个账本，添加成员后记一笔垫付，看看每个人该补多少。','Create a book, add members and log a payment to see who owes whom.'],
  path: ['新建图纸，点出两个点，再拖动其中一个看长度变化。','Start a drawing, add two points and drag one to see the length change.'],
  meter: ['先记起始读数，再记一笔看看单位花费。','Record a starting reading and a second entry to check the unit cost.'],
  claim: ['先登记一项，再切换身份认领。','Create an item and switch roles to claim it.'],
  observations: ['先建一个分组，再切换身份录入一笔。','Set up a group and switch roles to enter a record.'],
  register: ['先录入一条记录，打开它查看详情。','Add a record and open its details.'],
  reviewForm: ['认领一条记录并提交，再切到复核人试着退回。','Claim a record and submit it, then switch to the reviewer and return it.'],
  placement: ['先登记一件，换个身份试着安排位置。','Register one item, then switch roles to place it.'],
  occupancy: ['选一个空位，再试一次日期重叠的预订。','Book an available spot and try an overlapping date.'],
  serviceOrders: ['开一张单，再换个身份接着办理。','Create an order, then switch roles to continue processing it.'],
  fulfillment: ['先开一单，确认时看看库存够不够。','Create an order and check the stock when you confirm it.'],
  custody: ['先建一张服务单，再切换身份试一次交接。','Start a service order, then switch roles to try the handoff.'],
}));

export function firstTrialStep(meta, zh) {
  if(meta?.surface?.kind==='interval'&&meta.surface.gapMinutes>0){
    const minutes=meta.surface.gapMinutes;
    return zh?`先排一场，接着试一次首尾相接，再空出 ${minutes} 分钟试试。`:`Try adjacent bookings, then leave a gap of ${minutes} minutes.`;
  }
  if(meta?.surface?.kind==='worksheet'&&meta.surface.inputs?.some(f=>f.key==='effective')){
    const bound=meta.surface.inputs.find(f=>f.key==='created');
    if(bound)return zh?`把${bound.label}分别选在调价前和调价当天，比较两次的结果。`:`Compare ${bound.label} before and on the effective date.`;
  }
  if(meta?.surface?.kind==='handoff'){
    const {roles,code,redeem}=meta.surface;
    return zh?`用${roles[0]}身份登记一条，记下${code}。切换到${roles[1]}，用同一个码试两次${redeem}。`:`Register an item as ${roles[0]}. Switch to ${roles[1]} and try the same ${code} twice.`;
  }
  if(meta?.surface?.splitTotal){
    const {item,basis,unit}=meta.surface;
    return zh?`先填总量，再加几种${item}。改动一项的${basis}，就能看到每项要用多少${unit}。`:`Enter a total and a few ${item} rows. Adjust the ${basis} to compare amounts in ${unit}.`;
  }
  if (meta?.trialView?.ok === false) return zh
    ? '可以先录入记录。自定义视图未能生成，告诉我想怎样展示这些记录。'
    : 'You can enter records. The custom view is unavailable. How should the records be shown?';
  if(meta?.surface?.kind==='reviewForm'&&meta.surface.direct){
    const {key,reviewer,item}=meta.surface;
    return zh?`先填${key}和${item}内容，提交后切换到${reviewer}，试着通过或写明原因退回。`:
      `Fill in ${key} and the ${item} details. Submit, switch to ${reviewer} and approve or return with a reason.`;
  }
  if(meta?.surface?.kind==='transfer')return zh?'先登记一笔入库，再从库存行点「调拨」，看看两边的数量和流水。':
    'Check in some stock, select Transfer on its row, and compare both balances and the journal.';
  if(meta?.surface?.mode==='grading')return zh?'先登记一个批次并称重，再分级，看看各级余量和出库金额。':'Register a lot, weigh and grade it. Check available stock and the shipment total.';
  if(meta?.surface?.kind==='roster'&&meta.surface.mode==='duty')return zh?'发布一项任务，换个身份认领，再试同一时段的第二项。':'Create a task, switch roles to claim it, then try another one in the same time slot.';
  if(meta?.surface?.kind==='path'){
    if(meta.surface.mode==='profile')return zh?'建个方案，在起点右侧加一个节点，再用方向键微调高度。':'Create a profile, add a point to the right of the origin and adjust its height with the arrow keys.';
    if(meta.surface.mode==='route')return zh?`先放${meta.surface.endpoint}，再点${meta.surface.start}和拐点，最后点${meta.surface.endpoint}连线。`:'Place a destination, then add a start and bends. Click the destination to connect.';
  }
  return steps.get(meta?.surface?.kind)?.[zh ? 0 : 1];
}
