// Composable Desktop UI Pattern Library (L^(v) advisory visual shell references)
// Synchronously verifies manifest.json SHA-256 hashes at load time.
// Ranks desktop layout references by task, action frequency, read/write scope, and constraints,
// keeping suggestions advisory (lockShell = false) and separating user-preserved layout preferences.

import fs from 'node:fs';
import { createHash } from 'node:crypto';

const ALLOWED_NAVIGATION = new Set(['single', 'top-tabs', 'sidebar']);
const ALLOWED_PRESETS = new Set(['clean-saas', 'compact-erp', 'editorial']);
const ALLOWED_ACCENTS = new Set(['indigo', 'blue', 'emerald', 'slate', 'amber', 'rose']);
const ALLOWED_DENSITIES = new Set(['comfortable', 'compact']);
const ALLOWED_RADII = new Set(['sharp', 'medium', 'soft']);

const root = new URL('../../software_engineering_templates/ui-patterns/', import.meta.url);
const readJson = (name) => JSON.parse(fs.readFileSync(new URL(name, root), 'utf8'));
const sha256 = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const manifest = readJson('manifest.json');
if (!manifest?.current || !manifest?.editions || typeof manifest.editions !== 'object') {
  throw new Error('Invalid UI patterns manifest.json.');
}

const editions = new Map();
for (const [version, expectedHash] of Object.entries(manifest.editions)) {
  const rows = readJson(`${version}.json`);
  if (!Array.isArray(rows) || !rows.length) {
    throw new Error(`UI pattern edition ${version} must be a non-empty array.`);
  }
  const actualHash = sha256(rows);
  if (actualHash !== expectedHash) {
    throw new Error(`UI pattern edition ${version} hash mismatch. Expected ${expectedHash}, got ${actualHash}.`);
  }
  const seen = new Set();
  const validated = rows.map((row) => {
    if (!row || typeof row !== 'object' || !row.id || row.version !== version || seen.has(row.id)) {
      throw new Error(`Invalid or duplicate UI pattern entry ${row?.id}@${version}.`);
    }
    if (!ALLOWED_NAVIGATION.has(row.navigation)) throw new Error(`Invalid navigation "${row.navigation}" in ${row.id}.`);
    if (!ALLOWED_PRESETS.has(row.themePreset)) throw new Error(`Invalid themePreset "${row.themePreset}" in ${row.id}.`);
    if (!ALLOWED_ACCENTS.has(row.accent)) throw new Error(`Invalid accent "${row.accent}" in ${row.id}.`);
    if (!ALLOWED_DENSITIES.has(row.density)) throw new Error(`Invalid density "${row.density}" in ${row.id}.`);
    if (!ALLOWED_RADII.has(row.radius)) throw new Error(`Invalid radius "${row.radius}" in ${row.id}.`);
    if (!Array.isArray(row.layoutGuidelines) || !row.layoutGuidelines.length) {
      throw new Error(`Missing layoutGuidelines in UI pattern ${row.id}.`);
    }
    seen.add(row.id);
    return Object.freeze({
      ...row,
      layoutGuidelines: Object.freeze([...row.layoutGuidelines]),
      hash: sha256(row),
    });
  });
  editions.set(version, Object.freeze(validated));
}

const currentPatterns = editions.get(manifest.current);
if (!currentPatterns) {
  throw new Error(`Current UI pattern edition ${manifest.current} missing from manifest.`);
}
const patternById = new Map(currentPatterns.map((p) => [p.id, p]));

const EXPLICIT_STYLE_PATTERNS = [
  ['color-theme-zh', /(?:主题色?|配色|主色调?|强调色|色调|背景色|界面配色|视觉配色).{0,10}(?:蓝|靛蓝|翠绿|绿|紫|红|玫红|玫瑰|琥珀|橙|黄|灰|石板灰|青|金|深色|暗黑|暗色|浅色|亮色|黑白|暖色|冷色|莫兰迪|护眼)/iu],
  ['style-mode-zh', /(?:使用|采用|换成|改成|设为|切换(?:为|成|到)?|风格(?:要|用|偏)|界面(?:要|用|偏)|做成).{0,8}(?:深色模式|暗黑模式|暗黑主题|暗色主题|暗黑风|浅色主题|亮色主题|社论风|杂志风|报刊风|极简黑白|复古风|紧凑布局|宽松布局|紧凑风格|大圆角|小圆角|直角|锐角|无圆角|侧边栏导航|左侧导航|顶部导航|顶部标签|顶部\s*tab|单页布局|单页模式)/iu],
  ['nav-override-zh', /(?:不要|不用|去掉|取消|隐藏).{0,6}(?:侧边栏|左侧栏|左侧导航|顶部导航|顶部标签)/iu],
  ['color-prefix-zh', /(?:^|[\s，。；,;])(?:靛蓝|翠绿|玫红|玫瑰红|琥珀|深紫|暗黑|黑金|暖橙)(?:色|色调)?(?:主题|配色|风格|界面)/iu],
  ['style-en', /\b(?:dark\s+mode|light\s+mode|editorial\s+theme|compact[- ]erp|clean[- ]saas|accent\s+color|color\s+(?:scheme|palette|theme)|theme\s+(?:preset|color)|top[- ]tabs?\s+nav(?:igation)?|sidebar\s+nav(?:igation)?|single[- ]page\s+layout|(?:sharp|soft|rounded)\s+corners?|(?:compact|comfortable)\s+(?:density|layout))\b/iu],
  ['explicit-color-en', /\b(?:use|switch\s+to|change\s+to|set|with)\s+(?:an?\s+)?(?:indigo|blue|emerald|slate|amber|rose|purple|dark|editorial)\s+(?:theme|accent|color|style|palette)\b/iu],
  ['hex-color', /#[0-9a-f]{6}\b/iu],
];

const EXPLICIT_SUBSYSTEM_RE = /子系统|【子系统|\bsubsystems?\b/iu;
const LIVE_CONSOLE_TEXT_RE = /计分|记分|计数器|计时器|秒表|实时加分|按钮加分|打比赛|操作台|\b(?:scoreboard|scorekeeper|counter|timer|stopwatch|live\s+console)\b/iu;
const REVIEW_WORKFLOW_TEXT_RE = /审批|审核|复核|质检|盲审|双盲|盲检|仲裁|评委|评审|驳回|退回|升级处理|多级审批|会签|\b(?:approvals?|review\s+workflow|blind\s+(?:review|inspection)|independent\s+reviews?|arbitration|escalat(?:e|ion)|multi[- ]?stage\s+review)\b/iu;
const OPERATIONAL_CONSOLE_TEXT_RE = /控制台|调度|值班|工位|在线\/离线|切换.{0,6}状态|\b(?:dispatch|console|station|toggle\s+status|online\/offline)\b/iu;
const SCHEDULE_BOOKING_TEXT_RE = /预约|预订|排期|排班|时间段|时段|间隔\s*\d+|\b(?:bookings?|schedules?|time\s*slots?|appointments?|reservations?)\b/iu;
const SPATIAL_CANVAS_TEXT_RE = /平面图|货架.{0,10}拖|拖(?:动|拽).{0,8}(?:位置|平面|画布|货架)|坐标|画布|空间排布|不能重叠|防重叠|\b(?:floorplan|canvas|spatial|drag\s+(?:and\s+drop|position)|coordinates?|non[- ]?overlapping)\b/iu;
const MULTI_ROLE_TEXT_RE = /不同角色|多角色|两名|双人|主管|经理|审批人|审核人|复核人|质检员|管理员|申请人|提交人|采购员|仓管|财务|评委|裁判|操作员|\b(?:multi[- ]?role|roles?|reviewers?|approvers?|inspectors?|supervisors?|managers?|admins?|requesters?|operators?)\b/iu;
const STATEFUL_TEXT_RE = /状态|流转|待审批|待审核|待复核|待处理|已通过|已驳回|已完成|终态|锁定|开启|关闭|启用|停用|\b(?:status|states?|transitions?|workflow|lifecycle|pending|approved|rejected|locked|terminal)\b/iu;
const NEGATED_STYLE_CHANGE_RE = /(?:不要|别|不|无需|保持原)(?:改|变|动|换).{0,6}(?:界面风格|风格|样式|主题|配色|布局)|\b(?:keep\s+(?:the\s+)?(?:existing|current)\s+(?:style|theme|layout)|do\s+not\s+change\s+(?:the\s+)?(?:style|theme|layout))\b/iu;
const SUBSYSTEM_DOMAIN_GROUPS = [
  /供应商|\bsuppliers?\b/iu,
  /采购|\bprocurements?|purchase\s+(?:orders?|requests?)\b/iu,
  /库存|仓库|仓管|物料|\binventory|warehouses?|stock\b/iu,
  /收货|入库|出库|调拨|\breceipts?|inbound|outbound|transfers?\b/iu,
  /预算|额度|\bbudgets?|quotas?\b/iu,
  /财务|结算|报销|对账|台账|\bfinanc(?:e|ial)|ledgers?|reimbursements?\b/iu,
  /合同|客户|订单|\bcontracts?|customers?|orders?\b/iu,
];

const list = (v) => (Array.isArray(v) ? v : []);

export function detectExplicitUserStyle(text = '', design = null) {
  const input = String(text ?? '').normalize('NFKC');
  const positiveText = input.replace(NEGATED_STYLE_CHANGE_RE, ' ');
  const signals = [];
  if (design?.explicitStyle === true) signals.push('design-explicit-flag');
  if (design?.preservedLayout && typeof design.preservedLayout === 'object' && Object.keys(design.preservedLayout).length > 0) {
    signals.push('design-preserved-layout');
  }
  for (const [label, re] of EXPLICIT_STYLE_PATTERNS) {
    if (re.test(positiveText)) signals.push(label);
  }
  return {
    userExplicitStyle: signals.length > 0,
    explicitStyleSignals: signals,
  };
}

export function extractExplicitLayoutPreferences(text = '', design = null) {
  const input = String(text ?? '').normalize('NFKC').replace(NEGATED_STYLE_CHANGE_RE, ' ');
  const prefs = {};

  const fromDesign = design?.preservedLayout && typeof design.preservedLayout === 'object' ? design.preservedLayout : null;
  if (fromDesign) {
    if (ALLOWED_NAVIGATION.has(fromDesign.navigation)) prefs.navigation = fromDesign.navigation;
    if (ALLOWED_PRESETS.has(fromDesign.themePreset)) prefs.themePreset = fromDesign.themePreset;
    if (ALLOWED_ACCENTS.has(fromDesign.accent)) prefs.accent = fromDesign.accent;
    if (ALLOWED_DENSITIES.has(fromDesign.density)) prefs.density = fromDesign.density;
    if (ALLOWED_RADII.has(fromDesign.radius)) prefs.radius = fromDesign.radius;
  }

  // Navigation preference
  if (/(?:顶部导航|顶部标签|顶部\s*tab|\btop[- ]tabs?\s*nav(?:igation)?\b)/iu.test(input)) {
    prefs.navigation = 'top-tabs';
  } else if (/(?:单页布局|单页模式|(?:不要|不用|去掉|取消|隐藏).{0,6}(?:侧边栏|左侧栏|左侧导航)|\bsingle[- ]page\s+layout\b)/iu.test(input)) {
    prefs.navigation = 'single';
  } else if (/(?:侧边栏导航|左侧导航|\bsidebar\s+nav(?:igation)?\b)/iu.test(input)) {
    prefs.navigation = 'sidebar';
  }

  // Theme preset preference
  if (/(?:社论风|杂志风|报刊风|\beditorial\s+(?:theme|style)\b)/iu.test(input)) {
    prefs.themePreset = 'editorial';
  } else if (/(?:\bcompact[- ]erp\b)/iu.test(input)) {
    prefs.themePreset = 'compact-erp';
  } else if (/(?:\bclean[- ]saas\b)/iu.test(input)) {
    prefs.themePreset = 'clean-saas';
  }

  // Accent preference (only parsed in explicit style/color context to avoid matching business nouns)
  const colorContext = /(?:主题色?|配色|主色调?|强调色|色调|界面|风格|\b(?:theme|accent|color|palette|style)\b)/iu.test(input);
  if (colorContext) {
    if (/(?:玫红|玫瑰红?|\brose\b)/iu.test(input)) prefs.accent = 'rose';
    else if (/(?:靛蓝|\bindigo\b)/iu.test(input)) prefs.accent = 'indigo';
    else if (/(?:翠绿|浅绿|绿色|\bemerald\b)/iu.test(input)) prefs.accent = 'emerald';
    else if (/(?:琥珀|暖橙|\bamber\b)/iu.test(input)) prefs.accent = 'amber';
    else if (/(?:石板灰|极简黑白|\bslate\b)/iu.test(input)) prefs.accent = 'slate';
    else if (/(?:蓝色|\bblue\b)/iu.test(input)) prefs.accent = 'blue';
  }

  // Density & corner radius preferences
  if (/(?:紧凑布局|紧凑风格|\bcompact\s+(?:density|layout)\b)/iu.test(input)) prefs.density = 'compact';
  else if (/(?:宽松布局|\bcomfortable\s+(?:density|layout)\b)/iu.test(input)) prefs.density = 'comfortable';

  if (/(?:直角|锐角|无圆角|\bsharp\s+corners?\b)/iu.test(input)) prefs.radius = 'sharp';
  else if (/(?:大圆角|\b(?:soft|rounded)\s+corners?\b)/iu.test(input)) prefs.radius = 'soft';

  return Object.keys(prefs).length > 0 ? prefs : null;
}

function hasReviewCommandPattern(contract) {
  const commands = list(contract?.commands);
  return commands.some((c) => /approve|reject|review|audit|verify|arbitrate|escalate|submit_review|grade|inspect|lock|finalize/iu.test(String(c?.id ?? '')));
}

function isZeroExtraInputCommand(cmd) {
  const targetBy = cmd?.target?.by;
  return list(cmd?.input).every((inp) => {
    if (!inp || typeof inp !== 'object') return true;
    if (targetBy && inp.id === targetBy) return true;
    return !inp.required || inp.default !== undefined;
  });
}

function deriveUiMetrics({ text = '', contract = null, design = null } = {}) {
  const input = String(text ?? '').normalize('NFKC');
  const liveConsoleTextCue = LIVE_CONSOLE_TEXT_RE.test(input);
  const operationalConsoleCue = OPERATIONAL_CONSOLE_TEXT_RE.test(input);
  const scheduleBookingCue = SCHEDULE_BOOKING_TEXT_RE.test(input);
  const spatialCanvasCue = SPATIAL_CANVAS_TEXT_RE.test(input);
  const rolesArr = list(contract?.roles);
  const entitiesArr = list(contract?.entities);
  const commandsArr = list(contract?.commands);
  const subsystemsArr = list(design?.subsystems ?? contract?.subsystems);
  const viewsArr = list(design?.views);

  if (entitiesArr.length > 0 || rolesArr.length > 0) {
    let enumFields = 0;
    let integerFields = 0;
    for (const ent of entitiesArr) {
      for (const f of list(ent?.fields)) {
        if (f?.type === 'enum') enumFields += 1;
        if (f?.type === 'integer') integerFields += 1;
      }
    }
    const guardedCommands = commandsArr.filter((c) => c?.target && c?.guard && c.guard !== true).length;
    const zeroExtraInputCommands = commandsArr.filter(isZeroExtraInputCommand).length;
    const roles = rolesArr.length;
    const entities = entitiesArr.length;
    const subsystems = subsystemsArr.length;
    const views = viewsArr.length;
    const hasReviewWorkflow = roles >= 2 && (
      REVIEW_WORKFLOW_TEXT_RE.test(input) ||
      hasReviewCommandPattern(contract) ||
      guardedCommands >= 2
    );
    const multiRoleWorkflow = roles >= 2 && (hasReviewWorkflow || (enumFields >= 1 && (operationalConsoleCue || guardedCommands >= 1)));
    return {
      roles,
      entities,
      enumFields,
      integerFields,
      subsystems,
      views,
      commands: commandsArr.length,
      guardedCommands,
      zeroExtraInputCommands,
      liveConsoleTextCue,
      operationalConsoleCue,
      scheduleBookingCue,
      spatialCanvasCue,
      hasReviewWorkflow,
      multiRoleWorkflow,
      source: 'contract',
    };
  }

  // Cold-start conservative estimate from user text before formal contract exists.
  const domainGroupHits = SUBSYSTEM_DOMAIN_GROUPS.filter((re) => re.test(input)).length;
  const explicitSubsystemCue = /多子系统|子系统|企业级\s*ERP|进销存|一体化平台|\b(?:multi[- ]?subsystem|enterprise\s+(?:erp|platform))\b/iu.test(input);
  const explicitEntityCountMatch = input.match(/(\d+)\s*(?:个|张)?(?:核心)?(?:实体|表|模块|数据对象)/u);
  const hintedEntities = explicitEntityCountMatch ? Number(explicitEntityCountMatch[1]) : 0;
  const entities = Math.max(hintedEntities, explicitSubsystemCue ? 6 : domainGroupHits >= 4 ? 6 : domainGroupHits >= 2 ? 3 : 1);
  const subsystems = Math.max(subsystemsArr.length, explicitSubsystemCue || domainGroupHits >= 4 ? 2 : 0);
  const multiRoleCue = MULTI_ROLE_TEXT_RE.test(input);
  const reviewCue = REVIEW_WORKFLOW_TEXT_RE.test(input);
  const statefulCue = STATEFUL_TEXT_RE.test(input);
  const roles = multiRoleCue || reviewCue ? 2 : 1;
  const enumFields = statefulCue || reviewCue ? 1 : 0;
  const hasReviewWorkflow = roles >= 2 && reviewCue;
  const multiRoleWorkflow = roles >= 2 && (hasReviewWorkflow || (enumFields >= 1 && operationalConsoleCue));

  return {
    roles,
    entities,
    enumFields,
    integerFields: 0,
    subsystems,
    views: viewsArr.length,
    commands: 0,
    guardedCommands: 0,
    zeroExtraInputCommands: 0,
    liveConsoleTextCue,
    operationalConsoleCue,
    scheduleBookingCue,
    spatialCanvasCue,
    hasReviewWorkflow,
    multiRoleWorkflow,
    source: 'text-estimate',
  };
}

export function getUiPatternCatalog() {
  return {
    schema: manifest.schema,
    current: manifest.current,
    editions: Object.keys(manifest.editions),
    manifestHash: sha256(manifest),
    patterns: currentPatterns.map((p) => ({ ...p, layoutGuidelines: [...p.layoutGuidelines] })),
  };
}

export function selectUiPattern({ text = '', contract = null, design = null } = {}) {
  const input = String(text ?? '').normalize('NFKC');
  const metrics = deriveUiMetrics({ text: input, contract, design });
  const { userExplicitStyle, explicitStyleSignals } = detectExplicitUserStyle(input, design);
  const preservedLayout = extractExplicitLayoutPreferences(input, design);
  const explicitSubsystems = EXPLICIT_SUBSYSTEM_RE.test(input);
  const subsystemPolicy = explicitSubsystems
    ? 'design'
    : metrics.entities <= 5
      ? 'flat'
      : 'fk-tier';

  const isMultiRoleOperationalConsole = metrics.roles >= 2 && metrics.operationalConsoleCue && metrics.enumFields >= 1;
  const liveConsoleMatched = metrics.entities === 1 && !metrics.hasReviewWorkflow && !isMultiRoleOperationalConsole && (
    (
      metrics.source === 'contract' &&
      metrics.integerFields >= 2 &&
      metrics.commands >= 2 &&
      ((metrics.roles <= 1 && metrics.zeroExtraInputCommands >= 2) ||
        metrics.zeroExtraInputCommands >= 3 ||
        (metrics.enumFields >= 1 && metrics.liveConsoleTextCue))
    ) ||
    (metrics.source === 'text-estimate' && metrics.liveConsoleTextCue === true)
  );

  let selectedId = 'record-ledger-crud';
  let taskArchetype = 'record-ledger';
  let reason = 'Task-ranked multi-record desktop workspace without multi-role review workflow.';

  if (metrics.entities >= 6 || metrics.subsystems >= 2) {
    selectedId = 'multi-subsystem-platform';
    taskArchetype = 'multi-subsystem';
    reason = `Task scale suggests multi-subsystem grouping (entities=${metrics.entities}, subsystems=${metrics.subsystems}).`;
  } else if (
    metrics.hasReviewWorkflow &&
    metrics.entities <= 5
  ) {
    selectedId = 'role-workflow-review';
    taskArchetype = 'review-workbench';
    reason = `Task involves multi-role review/approval queue (roles=${metrics.roles}, entities=${metrics.entities}, enumFields=${metrics.enumFields}).`;
  } else if (liveConsoleMatched) {
    selectedId = 'live-interactive-console';
    taskArchetype = 'live-console';
    reason = `Task involves high-frequency live direct actions (entities=${metrics.entities}, integerFields=${metrics.integerFields}, zeroExtraInputCommands=${metrics.zeroExtraInputCommands}).`;
  } else if (
    metrics.entities <= 2 &&
    metrics.enumFields >= 1 &&
    metrics.roles >= 2 &&
    (metrics.operationalConsoleCue || metrics.scheduleBookingCue || metrics.guardedCommands >= 1)
  ) {
    selectedId = 'stateful-console';
    taskArchetype = metrics.scheduleBookingCue ? 'schedule-booking' : 'stateful-console';
    reason = `Task involves multi-role live state or schedule switching (roles=${metrics.roles}, entities=${metrics.entities}, enumFields=${metrics.enumFields}).`;
  } else if (metrics.entities <= 2 && !metrics.hasReviewWorkflow) {
    selectedId = 'single-user-utility';
    taskArchetype = metrics.spatialCanvasCue
      ? 'spatial-canvas'
      : metrics.scheduleBookingCue
        ? 'schedule-booking'
        : 'focused-workspace';
    reason = `Task centers on a focused 1-2 entity workspace (entities=${metrics.entities}, roles=${metrics.roles}); role additions do not force style flips.`;
  } else if (metrics.entities <= 5 && metrics.roles >= 2 && metrics.enumFields >= 1 && metrics.entities >= 3) {
    selectedId = 'role-workflow-review';
    taskArchetype = 'review-workbench';
    reason = `Task spans multi-entity stateful multi-role records (roles=${metrics.roles}, entities=${metrics.entities}, enumFields=${metrics.enumFields}).`;
  } else if (metrics.entities <= 3 && !metrics.multiRoleWorkflow) {
    selectedId = 'record-ledger-crud';
    taskArchetype = 'record-ledger';
    reason = `Task fits a multi-entity record ledger reference (entities=${metrics.entities}).`;
  }

  const pattern = patternById.get(selectedId) ?? patternById.get('record-ledger-crud');
  const layoutMode = userExplicitStyle || preservedLayout ? 'user-preserved' : 'suggested';
  const suggestedLayout = {
    patternId: pattern.id,
    taskArchetype,
    navigation: pattern.navigation,
    themePreset: pattern.themePreset,
    accent: pattern.accent,
    density: pattern.density,
    radius: pattern.radius,
    createPlacement: pattern.createPlacement,
    rowActionPlacement: pattern.rowActionPlacement,
    advisory: true,
  };

  return {
    pattern: { ...pattern, layoutGuidelines: [...pattern.layoutGuidelines] },
    patternId: pattern.id,
    version: pattern.version,
    title: pattern.title,
    titleEn: pattern.titleEn,
    taskArchetype,
    navigation: pattern.navigation,
    themePreset: pattern.themePreset,
    accent: pattern.accent,
    density: pattern.density,
    radius: pattern.radius,
    createPlacement: pattern.createPlacement,
    rowActionPlacement: pattern.rowActionPlacement,
    layoutGuidelines: [...pattern.layoutGuidelines],
    layoutMode,
    suggestedLayout,
    ...(preservedLayout ? { preservedLayout } : {}),
    lockShell: false,
    explicitSubsystems,
    subsystemPolicy,
    userExplicitStyle,
    explicitStyleSignals,
    metrics,
    reason,
  };
}
