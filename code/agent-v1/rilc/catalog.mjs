// RIL-C 组件目录（v1，冻结 12 个组件：view + 11 个 ui.*）
// 契约来源：docs/minimal-agent-v1/DSH-RIL-C-HANDOFF.md §3.2
// 本文件只导出纯数据与查询函数，无副作用。

export const CATALOG_VERSION = '1.2.0';

// 组件 id / 模块 id 的统一模式：字母或下划线开头，后续字母数字下划线或连字符
export const ID_PATTERN = /^[A-Za-z_][\w-]*$/;
export const ID_PATTERN_TEXT = '[A-Za-z_][A-Za-z0-9_-]*';

// 所有节点都允许出现的通用键（属性校验时不计入未知属性）
export const COMMON_PROPS = ['id', 'refs'];

// 每个组件：
//   children    允许的子节点类型（空数组 = 叶子节点）
//   required    必需属性名（refs 不算，refs 是通用键）
//   props       允许属性名 -> 值约束 { kind: 'string'|'list'|'enum', values?, fixed? }
//   interactive 交互节点（缺显式 id 报 RIL008 warning）
//   rootOnly    只允许作为根节点
//   textFromLabel 允许把带引号显示名当作 text 的简写（为了兼容 handoff §3.1 示例写法）
export const COMPONENTS = {
  view: {
    type: 'view',
    label: '视图根',
    container: true,
    rootOnly: true,
    interactive: false,
    children: ['ui.page'],
    required: ['id'],
    props: {},
  },
  'ui.page': {
    type: 'ui.page',
    label: '页面',
    container: true,
    rootOnly: false,
    interactive: false,
    children: [], // 下面按目录自动填充
    required: ['id'],
    props: {},
  },
  'ui.appbar': {
    type: 'ui.appbar',
    label: '标题栏',
    container: false,
    interactive: false,
    children: [],
    required: ['title'],
    props: { title: { kind: 'string' } },
  },
  'ui.text': {
    type: 'ui.text',
    label: '说明文字',
    container: false,
    interactive: false,
    textFromLabel: true,
    children: [],
    required: ['text'],
    props: { text: { kind: 'string' } },
  },
  'ui.metrics': {
    type: 'ui.metrics',
    label: '指标卡',
    container: false,
    interactive: false,
    children: [],
    required: ['bind'],
    props: {
      bind: { kind: 'string', fixed: 'metrics' },
      columns: { kind: 'list' },
    },
  },
  'ui.alert': {
    type: 'ui.alert',
    label: '提示条',
    container: false,
    interactive: false,
    children: [],
    required: ['text'],
    props: {
      text: { kind: 'string' },
      tone: { kind: 'enum', values: ['info', 'warn', 'danger'] },
    },
  },
  'ui.section': {
    type: 'ui.section',
    label: '分组区块',
    container: true,
    interactive: false,
    children: [],
    required: ['title'],
    props: {
      title: { kind: 'string' },
      description: { kind: 'string' },
    },
  },
  'ui.badge': {
    type: 'ui.badge',
    label: '徽标',
    container: false,
    interactive: false,
    textFromLabel: true,
    children: [],
    required: ['text'],
    props: {
      text: { kind: 'string' },
      tone: { kind: 'enum', values: ['neutral', 'info', 'success', 'warn', 'danger'] },
    },
  },
  'ui.icon': {
    type: 'ui.icon',
    label: '图标',
    container: false,
    interactive: false,
    children: [],
    required: ['name'],
    props: {
      name: { kind: 'string' },
      size: { kind: 'enum', values: ['sm', 'md', 'lg'] },
      tone: { kind: 'enum', values: ['neutral', 'primary', 'success', 'warn', 'danger'] },
    },
  },
  'ui.chart': {
    type: 'ui.chart',
    label: '图表',
    container: false,
    interactive: false,
    children: [],
    required: ['bind', 'type', 'label', 'value'],
    props: {
      bind: { kind: 'string' },
      type: { kind: 'enum', values: ['bar', 'line', 'pie'] },
      label: { kind: 'string' },
      value: { kind: 'string' },
      title: { kind: 'string' },
    },
  },
  'ui.tabs': {
    type: 'ui.tabs',
    label: '标签页容器',
    container: true,
    interactive: false,
    children: ['ui.tab'],
    required: [],
    props: {},
  },
  'ui.tab': {
    type: 'ui.tab',
    label: '标签页',
    container: true,
    interactive: false,
    children: [],
    required: ['label'],
    props: { label: { kind: 'string' } },
  },
  'ui.modal': {
    type: 'ui.modal',
    label: '弹窗',
    container: true,
    interactive: false,
    children: [],
    required: ['title'],
    props: {
      title: { kind: 'string' },
      trigger: { kind: 'string' },
      description: { kind: 'string' },
    },
  },
  'ui.drawer': {
    type: 'ui.drawer',
    label: '抽屉',
    container: true,
    interactive: false,
    children: [],
    required: ['title'],
    props: {
      title: { kind: 'string' },
      trigger: { kind: 'string' },
      description: { kind: 'string' },
    },
  },
  'ui.table': {
    type: 'ui.table',
    label: '数据表',
    container: false,
    interactive: true,
    children: [],
    required: ['bind', 'columns'],
    props: {
      bind: { kind: 'string' },
      columns: { kind: 'list' },
      select: { kind: 'string' },
    },
  },
  'ui.detail': {
    type: 'ui.detail',
    label: '详情',
    container: false,
    interactive: false,
    children: [],
    required: ['bind'],
    props: { bind: { kind: 'string' } },
  },
  'ui.form': {
    type: 'ui.form',
    label: '表单',
    container: false,
    interactive: true,
    children: [],
    required: ['bind', 'submit'],
    props: {
      bind: { kind: 'string' },
      submit: { kind: 'string' },
      submitLabel: { kind: 'string' },
      fields: { kind: 'list' },
    },
  },
  'ui.buttons': {
    type: 'ui.buttons',
    label: '按钮组',
    container: true,
    interactive: false,
    children: ['ui.button'],
    required: [],
    props: {},
  },
  'ui.button': {
    type: 'ui.button',
    label: '按钮',
    container: false,
    interactive: true,
    children: [],
    required: [], // 额外约束：至少 emit= 或 -> page（见 validate.mjs）
    props: {
      emit: { kind: 'string' },
      tone: { kind: 'enum', values: ['primary', 'secondary', 'danger', 'ghost'] },
    },
  },
  'ui.custom': {
    type: 'ui.custom',
    label: '自定义模块挂载点',
    container: false,
    interactive: true,
    children: [],
    required: ['module'],
    props: { module: { kind: 'string' } },
  },
};

export const COMPONENT_TYPES = Object.keys(COMPONENTS);
export const UI_COMPONENT_TYPES = COMPONENT_TYPES.filter((t) => t !== 'view');

// ui.page 的直接子节点：除 view、ui.page、ui.button 之外的 ui.*
const PAGE_CHILDREN = UI_COMPONENT_TYPES.filter(
  (t) => t !== 'ui.page' && t !== 'ui.button',
);
COMPONENTS['ui.page'].children = PAGE_CHILDREN.slice();
// 分组区块可复用页面级子组件（不再嵌套 page/view/button）。
COMPONENTS['ui.section'].children = PAGE_CHILDREN.filter((type) => type !== 'ui.section').concat('ui.section');
COMPONENTS['ui.tab'].children = PAGE_CHILDREN.filter((type) => !['ui.tabs', 'ui.tab', 'ui.modal', 'ui.drawer'].includes(type));
COMPONENTS['ui.modal'].children = COMPONENTS['ui.tab'].children.slice();
COMPONENTS['ui.drawer'].children = COMPONENTS['ui.tab'].children.slice();

export function getComponent(type) {
  return Object.prototype.hasOwnProperty.call(COMPONENTS, type) ? COMPONENTS[type] : null;
}

export function hasComponent(type) {
  return Object.prototype.hasOwnProperty.call(COMPONENTS, type);
}

export function isContainer(type) {
  const comp = getComponent(type);
  return !!(comp && comp.container);
}

export function allowedChildren(type) {
  const comp = getComponent(type);
  return comp ? comp.children : [];
}

// 用于诊断消息：列出某组件允许的属性名
export function allowedPropNames(type) {
  const comp = getComponent(type);
  if (!comp) return [...COMMON_PROPS];
  return [...COMMON_PROPS, ...Object.keys(comp.props)];
}

export function catalogVersion() {
  return CATALOG_VERSION;
}

// 给 README / 系统提示用的表格行
export function catalogTable() {
  return COMPONENT_TYPES.map((type) => {
    const comp = COMPONENTS[type];
    return {
      type,
      required: comp.required.slice(),
      props: Object.keys(comp.props),
      children: comp.children.slice(),
    };
  });
}
