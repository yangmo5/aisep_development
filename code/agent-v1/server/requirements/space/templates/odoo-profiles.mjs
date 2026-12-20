// space/templates/odoo-profiles.mjs — P4 domain profile registry（task-31）。
//
// 目的：把 sales-only 的种子/提示词改为 **Odoo profile 驱动**。本文件是唯一允许承载
// 「Odoo 应用事实」的模板层数据源：种子/提示词代码只通过本 registry 取用模型、组、
// 菜单、动作、视图、报表，不得在代码里硬编码任何销售 xmlid（LR-02/§3.5）。
//
// 单一来源（派生关系，可审计）：
// - profiles/roleCatalog/configAxes 是 experiments/studio-2026-11-21/p4-public-benchmark.json
//   的**逐字段快照**（该 JSON 的 profiles[] / roleCatalog[] / configAxes[]）；
//   tests/space-p4-profiles.test.mjs 会读取公开 benchmark 并逐字段比对，发现漂移即失败。
// - xmlid/模型事实的**合法性**由 pinned manifest（odoo-binding-manifest/1，
//   manifestHash 固定）裁决：registry 只输出 manifest 中真实存在的引用；profile 声明了
//   但 manifest 未收录的引用进入 unbound* 列表，调用方必须显式声明 gap，不得静默使用。
//
// 边界（诚实性）：
// - 本 registry 不是 live Odoo 查询；V1 = pinned manifest 静态一致性，V2 = 编译/投影，
//   V3/V4 未执行。inferred 角色不得写成已验证；recordRules 未执行。
// - 不读、不嵌入封存 held-out 数据；不含 held-out caseId 或场景文本。
// - 每 profile card ≤ PROFILE_CARD_MAX_CHARS 字符，固定键序、稳定序列化（§3.5 预算）。
import {PINNED_ODOO_MANIFEST, resolveOdooManifest, reportFormatForType} from '../drafting/odoo-binding-manifest.mjs';

export const PROFILE_REGISTRY_SCHEMA = 'aisep-odoo-profile-registry/1';
export const PROFILE_VERSION = 'odoo-profile/1';
export const GENERAL_PROFILE_ID = 'profile.general';
/** §3.5.3：每 profile card 的字符预算。 */
export const PROFILE_CARD_MAX_CHARS = 1200;

/** 公开 benchmark 的派生元数据（sync test 依据）。 */
export const PROFILE_SOURCE = Object.freeze({
  "benchmarkPath": "experiments/studio-2026-11-21/p4-public-benchmark.json",
  "benchmarkSchema": "aisep-p4-public-benchmark/1",
  "benchmarkGeneratedAt": "2026-11-21T18:45:00+08:00",
  "profileIds": [
    "profile.sales",
    "profile.inventory",
    "profile.account",
    "profile.project",
    "profile.survey",
    "profile.hr",
    "profile.contacts"
  ],
  "roleCatalogField": "roleCatalog",
  "configAxesField": "configAxes"
});

/** 7 个 domain profile（p4-public-benchmark.json#profiles，逐字段快照）。 */
export const DOMAIN_PROFILES = Object.freeze([
  {
    "profileId": "profile.sales",
    "version": "odoo-profile/1",
    "app": {
      "id": "sale",
      "label": "销售"
    },
    "odooModules": [
      "sale",
      "sale_management",
      "sale_pdf_quote_builder",
      "sale_project",
      "stock",
      "account"
    ],
    "odooModels": [
      "sale.order",
      "sale.order.line",
      "stock.picking",
      "stock.move",
      "product.product",
      "res.partner"
    ],
    "entityTemplates": [
      {
        "entityId": "order",
        "odooModel": "sale.order",
        "keyFields": [
          "state",
          "invoice_status",
          "warehouse(optional)",
          "salesperson(optional)",
          "partner(optional)"
        ]
      },
      {
        "entityId": "orderLine",
        "odooModel": "sale.order.line",
        "keyFields": [
          "quantity",
          "kind(goods|service)",
          "unitPrice",
          "deliveryState",
          "delivered",
          "backorder"
        ]
      },
      {
        "entityId": "delivery",
        "odooModel": "stock.picking",
        "keyFields": [
          "demand",
          "quantity",
          "state",
          "backorder"
        ]
      },
      {
        "entityId": "billing",
        "odooModel": "account.move（v4.1 无绑定，仅业务近似）",
        "keyFields": [
          "untaxed",
          "tax",
          "total",
          "state",
          "paidAmount",
          "residual"
        ]
      }
    ],
    "roleBindings": [
      {
        "roleId": "role.sales_user",
        "scopeHint": "create/confirm order, billing/pay（over-grant 风险）"
      },
      {
        "roleId": "role.stock_user",
        "scopeHint": "validate delivery"
      },
      {
        "roleId": "role.portal_customer",
        "scopeHint": "own orders read（recordRules V2 only）"
      }
    ],
    "actions": [
      "order.create",
      "order.addLine",
      "line.confirmGoods",
      "line.confirmNoStock",
      "order.confirm",
      "line.validate",
      "billing.invoice",
      "billing.pay",
      "line.return",
      "line.cancel",
      "order.cancel"
    ],
    "queries": [
      "order.history",
      "delivery.history",
      "product.availability"
    ],
    "invariants": [
      "delivery.demand",
      "line.delivered",
      "product.available（不含 onHand>=0：v5 FD-03 已删）"
    ],
    "presentation": {
      "menus": [
        "sale.menu_sale_quotations",
        "stock.in_picking"
      ],
      "actions": [
        "sale.action_orders",
        "stock.action_picking_tree_incoming"
      ],
      "views": [
        "sale.view_order_form",
        "stock.view_picking_form"
      ],
      "reports": [
        "sale_pdf_quote_builder.action_report_saleorder_raw",
        "sale.action_report_pro_forma_invoice",
        "stock.action_report_delivery"
      ]
    },
    "configAxes": [
      "cfg.multi_warehouse",
      "cfg.invoice_policy",
      "cfg.tax",
      "cfg.acl_scope"
    ],
    "scenarioFamilies": [
      "normal",
      "shortage",
      "partial",
      "cancel",
      "zero"
    ],
    "knownGaps": [
      "无 picking 单头-多行结构",
      "无批次/库位/多仓库存实体",
      "recordRules 未执行",
      "delete fail-closed",
      "backorder 无父子单据"
    ],
    "outOfScope": [
      "多公司 restrictions",
      "税引擎/account.move 税行"
    ],
    "generalizationHints": {
      "structuralVariants": [
        "line-level readiness",
        "warehouse-scoped availability",
        "cancel-after-partial",
        "invoice_status vs order.state"
      ],
      "unmodeledOdooFacts": [
        "sale.order 无 done",
        "invoice_status 枚举",
        "reservation 语义"
      ],
      "requiredHonesty": [
        "V2/V3/V4 分级",
        "oracle-pending 标注"
      ]
    }
  },
  {
    "profileId": "profile.inventory",
    "version": "odoo-profile/1",
    "app": {
      "id": "stock",
      "label": "库存"
    },
    "odooModules": [
      "stock",
      "product",
      "barcodes"
    ],
    "odooModels": [
      "stock.picking",
      "stock.move",
      "stock.quant",
      "stock.location",
      "stock.warehouse",
      "stock.lot",
      "stock.warehouse.orderpoint"
    ],
    "entityTemplates": [
      {
        "entityId": "product",
        "odooModel": "product.product",
        "keyFields": [
          "onHand",
          "reserved",
          "available",
          "forecast",
          "uom"
        ]
      },
      {
        "entityId": "transfer/picking",
        "odooModel": "stock.picking",
        "keyFields": [
          "pickingType",
          "state",
          "demand",
          "quantity",
          "origin"
        ]
      },
      {
        "entityId": "location",
        "odooModel": "stock.location",
        "keyFields": [
          "completeName",
          "usage",
          "parent"
        ]
      },
      {
        "entityId": "lot",
        "odooModel": "stock.lot",
        "keyFields": [
          "name",
          "quantities"
        ]
      },
      {
        "entityId": "orderpoint",
        "odooModel": "stock.warehouse.orderpoint",
        "keyFields": [
          "min",
          "max",
          "trigger",
          "qtyToOrder"
        ]
      }
    ],
    "roleBindings": [
      {
        "roleId": "role.stock_user",
        "scopeHint": "receipt/transfer/adjust/validate"
      },
      {
        "roleId": "role.no_group_internal",
        "scopeHint": "deny stock.picking"
      }
    ],
    "actions": [
      "stock.receipt",
      "stock.transfer",
      "stock.adjust",
      "line.validate",
      "orderpoint.create"
    ],
    "queries": [
      "product.availability",
      "stock.byLocation",
      "lot.quantities"
    ],
    "invariants": [
      "quantity conservation",
      "no hardcoded onHand>=0（政策由 cfg.negative_stock 决定）"
    ],
    "presentation": {
      "menus": [
        "stock.menu_stock_root"
      ],
      "actions": [
        "stock.action_picking_tree_incoming",
        "stock.action_inventory_form"
      ],
      "views": [
        "stock.view_picking_form"
      ],
      "reports": [
        "stock.action_report_delivery"
      ]
    },
    "configAxes": [
      "cfg.multi_warehouse",
      "cfg.lot_tracking",
      "cfg.negative_stock"
    ],
    "scenarioFamilies": [
      "receipt",
      "transfer",
      "adjustment",
      "lot",
      "multiWarehouse",
      "reordering"
    ],
    "knownGaps": [
      "无 lot/quant/location 实体",
      "无 picking 单头+多 move 结构",
      "无采购/补货执行（purchase 未安装）",
      "重订货仅规则计算"
    ],
    "outOfScope": [
      "采购/制造（未安装）"
    ],
    "generalizationHints": {
      "structuralVariants": [
        "location-scoped stock",
        "lot conservation",
        "rule entity vs stock fact",
        "negative policy fact"
      ],
      "unmodeledOdooFacts": [
        "negative stock 取决于部署配置",
        "lot quant 结构"
      ],
      "requiredHonesty": [
        "不把 stock.adjust 当调拨",
        "不声称采购已生成"
      ]
    }
  },
  {
    "profileId": "profile.account",
    "version": "odoo-profile/1",
    "app": {
      "id": "account",
      "label": "发票"
    },
    "odooModules": [
      "account",
      "account_payment",
      "l10n_us",
      "l10n_cn",
      "sale"
    ],
    "odooModels": [
      "account.move",
      "account.move.line",
      "account.payment",
      "account.tax",
      "product.product"
    ],
    "entityTemplates": [
      {
        "entityId": "billing/invoice",
        "odooModel": "account.move（v4.1 无绑定，业务近似）",
        "keyFields": [
          "untaxed",
          "tax",
          "total",
          "state",
          "paidAmount",
          "residual",
          "invoicePolicy"
        ]
      }
    ],
    "roleBindings": [
      {
        "roleId": "role.sales_user",
        "scopeHint": "billing/pay（Odoo create/pay 未探针；over-grant 风险）"
      },
      {
        "roleId": "role.account_user",
        "scopeHint": "account.move read/write（推断）"
      },
      {
        "roleId": "role.stock_user",
        "scopeHint": "deny account.move"
      }
    ],
    "actions": [
      "billing.invoice",
      "billing.post",
      "billing.pay",
      "creditNote.create"
    ],
    "queries": [
      "invoice.status",
      "invoice.residual"
    ],
    "invariants": [
      "untaxed+tax=total",
      "paid+residual=total（不允许 untaxed/tax>=0 guard：FD-02 已删）"
    ],
    "presentation": {
      "menus": [
        "account.menu_finance"
      ],
      "actions": [
        "account.action_move_journal_line"
      ],
      "views": [
        "account.view_move_form"
      ],
      "reports": [
        "account.account_invoices"
      ]
    },
    "configAxes": [
      "cfg.tax",
      "cfg.invoice_policy",
      "cfg.acl_scope",
      "cfg.tool_import_export"
    ],
    "scenarioFamilies": [
      "taxedInvoice",
      "payment",
      "creditNote",
      "aclMatrix",
      "reportRender"
    ],
    "knownGaps": [
      "税引擎/税行/account.move 模型缺失",
      "无财务角色（FA-05 over-grant 未定性）",
      "对账/account.payment 未建模",
      "负金额开票未探针"
    ],
    "outOfScope": [
      "税报表/对账全量"
    ],
    "generalizationHints": {
      "structuralVariants": [
        "tax as input",
        "partial payment",
        "credit note inverse",
        "ACL matrix"
      ],
      "unmodeledOdooFacts": [
        "account.move ACL 由会计组决定",
        "recordRules 未执行"
      ],
      "requiredHonesty": [
        "业务级近似声明",
        "负金额未探针"
      ]
    }
  },
  {
    "profileId": "profile.project",
    "version": "odoo-profile/1",
    "app": {
      "id": "project",
      "label": "项目"
    },
    "odooModules": [
      "project",
      "project_todo",
      "sale_project",
      "project_stock"
    ],
    "odooModels": [
      "project.project",
      "project.task",
      "project.task.stage(?)",
      "res.users"
    ],
    "entityTemplates": [
      {
        "entityId": "project",
        "odooModel": "project.project",
        "keyFields": [
          "name",
          "state/active"
        ]
      },
      {
        "entityId": "task",
        "odooModel": "project.task",
        "keyFields": [
          "name",
          "project",
          "assignee",
          "deadline",
          "stage(未验证)"
        ]
      }
    ],
    "roleBindings": [
      {
        "roleId": "role.project_user",
        "scopeHint": "project/task read/write（推断）"
      },
      {
        "roleId": "role.no_group_internal",
        "scopeHint": "read project/task（L1 实测）"
      },
      {
        "roleId": "role.portal_customer",
        "scopeHint": "backend deny"
      }
    ],
    "actions": [
      "project.create",
      "task.create",
      "task.assign",
      "task.moveStage（pending）"
    ],
    "queries": [
      "projects",
      "tasks"
    ],
    "invariants": [
      "task.project 必填"
    ],
    "presentation": {
      "menus": [
        "project.menu_main_pm"
      ],
      "actions": [
        "project.action_view_task"
      ],
      "views": [
        "project.view_task_form"
      ],
      "reports": []
    },
    "configAxes": [
      "cfg.acl_scope"
    ],
    "scenarioFamilies": [
      "projectTask",
      "saleToProjectTask",
      "roleVisibility"
    ],
    "knownGaps": [
      "阶段迁移未验证",
      "工时/hr_timesheet 未安装",
      "项目库存完整链路未验"
    ],
    "outOfScope": [
      "工时/开票联动全量"
    ],
    "generalizationHints": {
      "structuralVariants": [
        "generic CRUD domain",
        "cross-app sale→project link",
        "no-group readable（与销售相反）"
      ],
      "unmodeledOdooFacts": [
        "task stage 枚举未验"
      ],
      "requiredHonesty": [
        "阶段 pending 标注"
      ]
    }
  },
  {
    "profileId": "profile.survey",
    "version": "odoo-profile/1",
    "app": {
      "id": "survey",
      "label": "调查"
    },
    "odooModules": [
      "survey",
      "hr_skills_survey"
    ],
    "odooModels": [
      "survey.survey",
      "survey.question",
      "survey.user_input",
      "survey.user_input.line"
    ],
    "entityTemplates": [
      {
        "entityId": "survey",
        "odooModel": "survey.survey",
        "keyFields": [
          "title",
          "state",
          "scoring(未验证)"
        ]
      },
      {
        "entityId": "question",
        "odooModel": "survey.question",
        "keyFields": [
          "title",
          "questionType",
          "sequence",
          "required"
        ]
      },
      {
        "entityId": "response",
        "odooModel": "survey.user_input",
        "keyFields": [
          "state(done)",
          "partner/email",
          "answers"
        ]
      }
    ],
    "roleBindings": [
      {
        "roleId": "role.survey_user",
        "scopeHint": "survey maintain（推断）"
      },
      {
        "roleId": "role.no_group_internal",
        "scopeHint": "deny survey.survey（L1）"
      },
      {
        "roleId": "role.portal_customer",
        "scopeHint": "respond（门户/公开）"
      }
    ],
    "actions": [
      "survey.create",
      "question.add",
      "response.submit",
      "response.done"
    ],
    "queries": [
      "survey.responses"
    ],
    "invariants": [
      "必答题校验（未验证）"
    ],
    "presentation": {
      "menus": [
        "survey.menu_surveys"
      ],
      "actions": [
        "survey.action_survey_form"
      ],
      "views": [
        "survey.survey_form"
      ],
      "reports": []
    },
    "configAxes": [
      "cfg.acl_scope"
    ],
    "scenarioFamilies": [
      "createAndAnswer",
      "acl",
      "multiRespondent",
      "scoring(pending)"
    ],
    "knownGaps": [
      "评分/认证未验证",
      "多被访者计数未单独实测",
      "survey 组角色未登录验证"
    ],
    "outOfScope": [
      "hr_skills_survey 认证链路"
    ],
    "generalizationHints": {
      "structuralVariants": [
        "collection entities",
        "portal respondent",
        "no-group deny"
      ],
      "unmodeledOdooFacts": [
        "scoring fields"
      ],
      "requiredHonesty": [
        "scoring pending"
      ]
    }
  },
  {
    "profileId": "profile.hr",
    "version": "odoo-profile/1",
    "app": {
      "id": "hr",
      "label": "员工"
    },
    "odooModules": [
      "hr",
      "hr_skills",
      "hr_skills_survey",
      "hr_calendar"
    ],
    "odooModels": [
      "hr.employee",
      "hr.department",
      "hr.skill",
      "hr.employee.skill",
      "res.users"
    ],
    "entityTemplates": [
      {
        "entityId": "employee",
        "odooModel": "hr.employee",
        "keyFields": [
          "name",
          "department",
          "manager(未验证)",
          "skills(未验证)"
        ]
      },
      {
        "entityId": "department",
        "odooModel": "hr.department",
        "keyFields": [
          "name",
          "parent"
        ]
      }
    ],
    "roleBindings": [
      {
        "roleId": "role.hr_officer",
        "scopeHint": "employee create/write（推断）"
      },
      {
        "roleId": "role.no_group_internal",
        "scopeHint": "read hr.employee（L1 实测）"
      },
      {
        "roleId": "role.portal_customer",
        "scopeHint": "backend deny"
      }
    ],
    "actions": [
      "employee.create",
      "employee.assignDepartment",
      "employee.assignManager（pending）"
    ],
    "queries": [
      "employees.byDepartment"
    ],
    "invariants": [
      "employee.department 关系"
    ],
    "presentation": {
      "menus": [
        "hr.menu_hr_root"
      ],
      "actions": [
        "hr.open_view_employee_list"
      ],
      "views": [
        "hr.view_employee_form"
      ],
      "reports": []
    },
    "configAxes": [
      "cfg.acl_scope"
    ],
    "scenarioFamilies": [
      "createEmployee",
      "readAcl",
      "departmentLink",
      "skills(pending)"
    ],
    "knownGaps": [
      "技能/认证未验证",
      "经理关系未验证",
      "合同/考勤未验证（hr_contract/hr_timesheet 未安装）"
    ],
    "outOfScope": [
      "薪资/考勤全量"
    ],
    "generalizationHints": {
      "structuralVariants": [
        "employee-department relation",
        "internal readable"
      ],
      "unmodeledOdooFacts": [
        "skills structure"
      ],
      "requiredHonesty": [
        "skills pending"
      ]
    }
  },
  {
    "profileId": "profile.contacts",
    "version": "odoo-profile/1",
    "app": {
      "id": "contacts",
      "label": "联系人"
    },
    "odooModules": [
      "contacts",
      "base_import",
      "portal"
    ],
    "odooModels": [
      "res.partner",
      "base_import.import"
    ],
    "entityTemplates": [
      {
        "entityId": "contact",
        "odooModel": "res.partner",
        "keyFields": [
          "name",
          "email",
          "company(未验证)",
          "parent(未验证)"
        ]
      }
    ],
    "roleBindings": [
      {
        "roleId": "role.system_admin",
        "scopeHint": "CRUD"
      },
      {
        "roleId": "role.no_group_internal",
        "scopeHint": "read partners（L1）"
      },
      {
        "roleId": "role.portal_customer",
        "scopeHint": "/my only；backend 0 行"
      }
    ],
    "actions": [
      "partner.create",
      "partner.update",
      "partner.delete",
      "import.csv",
      "export.data"
    ],
    "queries": [
      "partners"
    ],
    "invariants": [
      "email 格式（未验证）"
    ],
    "presentation": {
      "menus": [
        "contacts.menu_contacts"
      ],
      "actions": [
        "contacts.action_contacts"
      ],
      "views": [
        "contacts.view_partner_form"
      ],
      "reports": []
    },
    "configAxes": [
      "cfg.multi_company",
      "cfg.acl_scope",
      "cfg.tool_import_export"
    ],
    "scenarioFamilies": [
      "crud",
      "import",
      "export",
      "portal",
      "multiCompany"
    ],
    "knownGaps": [
      "多公司 restrictions out-of-scope",
      "portal 记录规则未执行",
      "公司/父子联系人关系未验证"
    ],
    "outOfScope": [
      "多公司记录规则实现"
    ],
    "generalizationHints": {
      "structuralVariants": [
        "CRUD domain",
        "tool import/export as presentation",
        "company-scoped visibility"
      ],
      "unmodeledOdooFacts": [
        "company record rules"
      ],
      "requiredHonesty": [
        "multi-company out-of-scope"
      ]
    }
  }
]);
export const ROLE_CATALOG = Object.freeze([
  {
    "roleId": "role.sales_user",
    "odooGroups": [
      "sales_team.group_sale_salesman"
    ],
    "userType": "internal",
    "scopeHint": "own(salesperson) read/update（仅 V2 声明）",
    "evidenceStatus": "verified"
  },
  {
    "roleId": "role.stock_user",
    "odooGroups": [
      "stock.group_stock_user"
    ],
    "userType": "internal",
    "scopeHint": "warehouse/delivery all",
    "evidenceStatus": "verified"
  },
  {
    "roleId": "role.no_group_internal",
    "odooGroups": [
      "base.group_user"
    ],
    "userType": "internal",
    "scopeHint": "deny sale/stock/account/mailing/survey；allow contacts/project/hr/calendar",
    "evidenceStatus": "verified"
  },
  {
    "roleId": "role.system_admin",
    "odooGroups": [
      "base.group_system"
    ],
    "userType": "internal",
    "scopeHint": "settings/ir.*；无业务组时业务模型 denied",
    "evidenceStatus": "verified"
  },
  {
    "roleId": "role.portal_customer",
    "odooGroups": [
      "base.group_portal"
    ],
    "userType": "portal",
    "scopeHint": "/my 200；后端记录 read 0 行；product denied",
    "evidenceStatus": "verified"
  },
  {
    "roleId": "role.project_user",
    "odooGroups": [
      "project.group_project_user"
    ],
    "userType": "internal",
    "scopeHint": "project/task read/write（推断）",
    "evidenceStatus": "inferred"
  },
  {
    "roleId": "role.survey_user",
    "odooGroups": [
      "survey.group_survey_user"
    ],
    "userType": "internal",
    "scopeHint": "survey create/write（推断，ACL 错误文本）",
    "evidenceStatus": "inferred"
  },
  {
    "roleId": "role.hr_officer",
    "odooGroups": [
      "hr.group_hr_user"
    ],
    "userType": "internal",
    "scopeHint": "employee create/write（推断）",
    "evidenceStatus": "inferred"
  },
  {
    "roleId": "role.account_user",
    "odooGroups": [
      "account.group_account_user"
    ],
    "userType": "internal",
    "scopeHint": "account.move read/write（推断）",
    "evidenceStatus": "inferred"
  },
  {
    "roleId": "role.sales_manager",
    "odooGroups": [
      "sales_team.group_sale_manager"
    ],
    "userType": "internal",
    "scopeHint": "sale.order delete（推断，删除错误文本）",
    "evidenceStatus": "inferred"
  }
]);
export const CONFIG_AXES = Object.freeze([
  {
    "axisId": "cfg.multi_company",
    "label": "多公司",
    "evidenceStatus": "executed",
    "baselineStatus": "out-of-scope（v4.1 restrictions 被 schema 拒绝）"
  },
  {
    "axisId": "cfg.multi_warehouse",
    "label": "多仓",
    "evidenceStatus": "executed",
    "baselineStatus": "partial（warehouseId 字段，无库存实体）"
  },
  {
    "axisId": "cfg.tax",
    "label": "税",
    "evidenceStatus": "executed",
    "baselineStatus": "partial（tax-as-input，无税行引擎）"
  },
  {
    "axisId": "cfg.negative_stock",
    "label": "负库存政策",
    "evidenceStatus": "documented-only（部署配置，未探针）",
    "baselineStatus": "partial（policyFact；无 onHand>=0）"
  },
  {
    "axisId": "cfg.invoice_policy",
    "label": "开票政策 order/delivery",
    "evidenceStatus": "executed（单路径）",
    "baselineStatus": "partial（invoice_status 对齐；upselling 未建模）"
  },
  {
    "axisId": "cfg.lot_tracking",
    "label": "批次追踪",
    "evidenceStatus": "executed",
    "baselineStatus": "gap（无 lot/quant 实体）"
  },
  {
    "axisId": "cfg.tool_import_export",
    "label": "导入/导出/报表",
    "evidenceStatus": "executed",
    "baselineStatus": "presentation"
  },
  {
    "axisId": "cfg.acl_scope",
    "label": "ACL/记录范围",
    "evidenceStatus": "executed（ACL 矩阵；记录规则范围未执行）",
    "baselineStatus": "partial（V2 声明 only）"
  }
]);

// 角色→Odoo 组的绑定决策（curated；依据公开 benchmark 的 roleCatalog 证据状态与本 profile
// 的实际业务动作范围）。只有此处列出的角色才会把 Odoo 组写进 seed/prompt 示例；未列出的
// 角色保留为**业务角色**（无 odooGroups），并在 profile card/honesty 中标注原因。
export const PROFILE_ROLE_BINDING_DECISIONS = Object.freeze({
  'profile.sales': Object.freeze({
    roleIds: Object.freeze(['role.sales_user', 'role.stock_user']),
    rationale: 'O-USERS uid9/uid10 实测组（verified）；portal_customer 仅 /my，不绑定写动作；billing 的 over-grant 风险不在本 seed 主实体动作内，留档不绑定。',
  }),
  'profile.inventory': Object.freeze({
    roleIds: Object.freeze(['role.stock_user']),
    rationale: 'O-USERS uid10 实测 stock.group_stock_user（verified）；no_group_internal 对 stock.picking 是 deny，不绑定。',
  }),
  'profile.account': Object.freeze({
    roleIds: Object.freeze([]),
    rationale: 'account_user 为 inferred（无登录实测）；sales_user 对 billing/pay 有 over-grant 未探针风险 → 不绑定组，仅保留业务角色。',
  }),
  'profile.project': Object.freeze({
    roleIds: Object.freeze([]),
    rationale: 'project_user 为 inferred；no_group_internal 仅实测可读 project/task（L1），写动作不绑定组。',
  }),
  'profile.survey': Object.freeze({
    roleIds: Object.freeze([]),
    rationale: 'survey_user 为 inferred；no_group_internal 对 survey.survey 是 deny（L1），不绑定组。',
  }),
  'profile.hr': Object.freeze({
    roleIds: Object.freeze([]),
    rationale: 'hr_officer 为 inferred；no_group_internal 仅实测可读 hr.employee（L1），写动作不绑定组。',
  }),
  'profile.contacts': Object.freeze({
    roleIds: Object.freeze([]),
    rationale: 'system_admin 的 base.group_system 不在 pinned manifest；no_group_internal 仅实测可读 partners（L1），不绑定组。',
  }),
});

// ---------------------------------------------------------------------------
// P5-5（task-44）：Odoo ACL 事实矩阵（生成层 allowedRoles 收紧 / recordRules 注入的依据）。
//
// 事实来源（公开、非 held-out；生成运行时不联网、不读 benchmark/oracle，本文件是只读快照）：
// - account.move 矩阵：公开 oracle harness（p4-oracle-harness.json#PUB-D-ACC-03.publicOracle/harness，
//   LIVE-MODEL-ACL probeB：5 类临时用户 Model 层 read/create/write/unlink + search_count）；
//   同与 docs/requirements-compilation/odoo-l1-smoke-2026-11-21.md 的 invoice 行列一致。
// - sale.order 记录规则：space/hci/record-rules.mjs#ODOO_LIVE_RULE_FACTS（只读 Odoo registry probe，
//   live ir.access：sales personal cru / stock ru / portal r + multi-company restriction）。
// - res.partner 读取计数：同一公开 harness 的 model_read_counts（no_group/sysadmin 75 行可见）。
// read:'own'|'own-partner'|'filtered-zero' 表示“允许但带记录范围/行过滤”，不是普通 read=true。
// 本矩阵只覆盖**有公开 live 证据**的单元格；未列出的角色/操作一律 unknown（生成层不得据此放行或收紧，
// 也不得编造 Odoo 组/规则）。V4 真实执行仍 NOT EXECUTED（未装 ir.access/未登录 Odoo）。
export const ACL_MATRIX_VERSION = 'odoo-acl-matrix/1';
export const ACL_MATRIX_SOURCE = 'public live-probe facts: p4-oracle-harness.json#PUB-D-ACC-03 (LIVE-MODEL-ACL) + space/hci/record-rules.mjs#ODOO_LIVE_RULE_FACTS + docs/requirements-compilation/odoo-l1-smoke-2026-11-21.md；NOT held-out';
/** 可映射的 profile → Odoo 业务域（用于 ACL 事实选择；不是模型绑定）。 */
export const ACL_DOMAIN_BY_PROFILE = Object.freeze({
  'profile.sales': 'sale.order',
  'profile.account': 'account.move',
  'profile.contacts': 'res.partner',
});
export const ODOO_ACL_MATRIX = Object.freeze({
  version: ACL_MATRIX_VERSION,
  recordedAt: '2026-11-21',
  odooVersion: '20.0.1.3',
  database: 'aisep',
  source: ACL_MATRIX_SOURCE,
  domains: Object.freeze({
    'account.move': Object.freeze({
      'role.sales_user': Object.freeze({read: true, create: false, write: false, delete: false, evidence: 'live probeB: read=true/search_count=3; create/write/unlink=false'}),
      'role.sales_manager': Object.freeze({read: true, create: false, write: false, delete: false, evidence: 'live probeB: read=true/search_count=13; create/write/unlink=false'}),
      'role.stock_user': Object.freeze({read: false, create: false, write: false, delete: false, evidence: 'live probeB: AccessError (not allowed to access Journal Entry)'}),
      'role.no_group_internal': Object.freeze({read: false, create: false, write: false, delete: false, evidence: 'live probeB: AccessError'}),
      'role.system_admin': Object.freeze({read: false, create: false, write: false, delete: false, evidence: 'live probeB: system-only user AccessError（无业务组）'}),
      'role.portal_customer': Object.freeze({read: 'filtered-zero', create: false, write: false, delete: false, evidence: 'live portal: read 不报错但 0 行（非整单拒绝）'}),
      'role.account_user': Object.freeze({read: true, create: true, write: true, delete: true, evidence: 'live probeB: account 组 read/create/write/unlink=true; search_count=27'}),
    }),
    'sale.order': Object.freeze({
      'role.sales_user': Object.freeze({read: 'own', create: true, write: true, delete: false, evidence: 'live ir.access personal rule cru（user_id own）+ 记录规则 Personal Orders；delete 无授权'}),
      'role.stock_user': Object.freeze({read: true, create: false, write: true, delete: false, evidence: 'live ir.access Stock User Orders ru（domain=false，无记录限制）；delete 无授权'}),
      'role.portal_customer': Object.freeze({read: 'own-partner', create: false, write: false, delete: false, evidence: 'live ir.access portal r + sale_order_rule_portal partner child_of'}),
      'role.sales_manager': Object.freeze({read: true, create: true, write: true, delete: false, evidence: 'V4 live ir.access #898/#899 group51/52 cru/crud domain=NULL（manager 全通；delete 不在 DSL 派生范围）'}),
      'role.no_group_internal': Object.freeze({read: false, create: false, write: false, delete: false, evidence: 'live probeB model_read_counts: AccessError'}),
      'role.system_admin': Object.freeze({read: false, create: false, write: false, delete: false, evidence: 'live probeB model_read_counts: AccessError（system-only 无业务组）'}),
      'role.account_user': Object.freeze({read: true, evidence: 'live probeB model_read_counts: account 28 行可读；写操作未单列'}),
    }),
    'res.partner': Object.freeze({
      'role.no_group_internal': Object.freeze({read: true, evidence: 'live probeB model_read_counts: 75 行可读（L1 contacts 读取实测）'}),
      'role.system_admin': Object.freeze({read: true, evidence: 'live probeB model_read_counts: 75 行可读'}),
      'role.portal_customer': Object.freeze({read: 'filtered-zero', evidence: 'portal /my 可见、后台 0 行（profile.knownGaps 已声明记录规则未执行）'}),
    }),
  }),
});
/** 该 profile 是否有可引用的 ACL 事实域；unknown/general 返回 null（fail-closed，不猜）。 */
export function aclDomainForProfile(profileOrId) {
  const profile = resolveProfile(profileOrId);
  return ACL_DOMAIN_BY_PROFILE[profile.profileId] ?? null;
}
/** 该 profile/domain 下某角色的 ACL 事实；未列出返回 null（unknown，不据此收紧/放行）。 */
export function aclFactFor(domain, roleId) {
  if (typeof domain !== 'string' || typeof roleId !== 'string') return null;
  return ODOO_ACL_MATRIX.domains[domain]?.[roleId] ?? null;
}

/** 无法唯一判定应用时的 general profile：只产出澄清，不猜 Odoo 绑定。 */
export const GENERAL_PROFILE = Object.freeze({
  profileId: GENERAL_PROFILE_ID,
  version: PROFILE_VERSION,
  app: Object.freeze({id: 'general', label: '通用（未判定应用）'}),
  odooModules: Object.freeze([]),
  odooModels: Object.freeze([]),
  entityTemplates: Object.freeze([]),
  roleBindings: Object.freeze([]),
  actions: Object.freeze([]),
  queries: Object.freeze([]),
  invariants: Object.freeze([]),
  presentation: Object.freeze({menus: Object.freeze([]), actions: Object.freeze([]), views: Object.freeze([]), reports: Object.freeze([])}),
  configAxes: Object.freeze([]),
  scenarioFamilies: Object.freeze([]),
  knownGaps: Object.freeze(['应用未判定：不得猜测 Odoo 模型/组/菜单/动作/视图/报表绑定，必须先向用户澄清所属应用。']),
  outOfScope: Object.freeze(['在应用未判定前不声明任何 Odoo 绑定，不生成 profile 示例。']),
  generalizationHints: Object.freeze({structuralVariants: Object.freeze([]), unmodeledOdooFacts: Object.freeze([]), requiredHonesty: Object.freeze(['通用 profile 只能生成业务语义草稿并列出澄清问题。'])}),
});

/** P7S-03（task-75）：profile 草稿业务语义（templates 层唯一数据源）。
 *
 * 背景：P4 generic profile 模板曾在**已绑定 Odoo 模型的主实体**上固定生成
 * {recordId, done:boolean} 列表元素与 action.<app>.register / action.<app>.complete
 * （“登记/完成”）——这是把“模板示例”当成“真实 Odoo 映射”：sale.order 无 done 状态，
 * res.partner 无完成动作，因此该形状既无 Odoo 依据，又绕过 P4 §2.5 D5 hard gate
 * （gate 只识别 order.complete/done 字面量），并已污染 P6 公开生成草稿
 * （PUB-T-STK-02 / PUB-D-CON-02）。本 registry 提供按 profile 的业务语义：
 * 主实体字段取该 profile entityTemplates 的 keyFields 语义，动作使用真实 Odoo
 * 状态机（sale.order state/invoice_status、stock.picking state）或 CRUD/部门/负责人等
 * 可验证的业务写入；不使用布尔完成字段，不使用 register/complete 动作。
 *
 * 边界（诚实性）：
 * - 这是**需求空间业务语义声明**，不是 live Odoo 执行事实；V1 = pinned manifest 静态一致性，
 *   V2 = 编译/投影，V3/V4 未执行。状态枚举/动作命名来自 Odoo 20 公开模型事实与 profile
 *   keyFields，不得据此声称已验证。
 * - 未绑定的 profile（account/project/survey/hr）语义是业务近似：entity 不带 odooModel，
 *   不得声称绑定或已验证。
 * - 本 registry 是 template 唯一语义数据源；profile-drafts.mjs 不硬编码任何模型/状态枚举。
 * - 每个 profile 必须覆盖：recordKey / fields / create / transition / queryLabel /
 *   example / semanticsNote；缺失时 profile 工厂 fail-closed（PROFILE_DRAFT_SEMANTICS_MISSING）。
 * - 结构化 hard gate：templates/profile-draft-gate.mjs 检查“绑定实体 + 布尔 done 字段/
 *   complete/register 动作/库存非负不变量”，命中即拒绝生成。
 */
export const PROFILE_DRAFT_SEMANTICS = Object.freeze({
  'profile.sales': Object.freeze({
    primaryLabel: '销售订单',
    recordKey: Object.freeze({id: 'orderId', label: '订单号'}),
    fields: Object.freeze([
      Object.freeze({id: 'state', label: '状态', type: 'text'}),
      Object.freeze({id: 'invoiceStatus', label: '开票状态', type: 'text'}),
      Object.freeze({id: 'partner', label: '客户', type: 'text'}),
    ]),
    create: Object.freeze({
      id: 'create',
      label: '新建销售订单',
      extraInputs: Object.freeze([]),
      initial: Object.freeze({state: 'draft', invoiceStatus: 'no', partner: ''}),
    }),
    transition: Object.freeze({id: 'confirm', label: '确认销售订单', fieldId: 'state', from: Object.freeze(['draft', 'sent']), to: 'sale'}),
    queryLabel: '订单历史',
    example: Object.freeze({record: 'SO-1', createInputs: Object.freeze({}), transitionInputs: Object.freeze({})}),
    semanticsNote: '业务语义：销售订单按 Odoo 20 sale.order state（draft/sent/sale/cancel）与 invoice_status 推进，“确认”对应 action_confirm 后 state=sale；不生成布尔完成字段或“完成”动作。V1/V2 静态与投影，未在 live Odoo 执行。',
  }),
  'profile.inventory': Object.freeze({
    primaryLabel: '调拨单',
    recordKey: Object.freeze({id: 'pickingId', label: '调拨单号'}),
    fields: Object.freeze([
      Object.freeze({id: 'pickingType', label: '作业类型', type: 'text'}),
      Object.freeze({id: 'state', label: '状态', type: 'text'}),
      Object.freeze({id: 'demand', label: '需求量', type: 'integer', unit: 'item'}),
      Object.freeze({id: 'quantity', label: '完成量', type: 'integer', unit: 'item'}),
      Object.freeze({id: 'origin', label: '来源单据', type: 'text'}),
    ]),
    create: Object.freeze({
      id: 'create',
      label: '新建调拨单',
      extraInputs: Object.freeze([
        Object.freeze({id: 'demand', label: '需求量', type: 'integer', unit: 'item'}),
      ]),
      initial: Object.freeze({pickingType: '', state: 'draft', quantity: 0, origin: ''}),
    }),
    transition: Object.freeze({id: 'validate', label: '验证调拨单', fieldId: 'state', from: Object.freeze(['draft', 'waiting', 'confirmed', 'assigned']), to: 'done'}),
    queryLabel: '调拨历史',
    example: Object.freeze({record: 'TR-1', createInputs: Object.freeze({demand: 3}), transitionInputs: Object.freeze({})}),
    semanticsNote: '业务语义：调拨单按 Odoo 20 stock.picking state（draft/waiting/confirmed/assigned/done/cancel）推进，“验证”对应 button_validate 后 state=done；不使用布尔完成字段。V1/V2 静态与投影，未在 live Odoo 执行。',
  }),
  'profile.account': Object.freeze({
    primaryLabel: '发票单据',
    recordKey: Object.freeze({id: 'invoiceId', label: '发票号'}),
    fields: Object.freeze([
      Object.freeze({id: 'state', label: '状态', type: 'text'}),
      Object.freeze({id: 'untaxed', label: '未税金额', type: 'integer', unit: 'currency'}),
      Object.freeze({id: 'tax', label: '税额', type: 'integer', unit: 'currency'}),
      Object.freeze({id: 'total', label: '价税合计', type: 'integer', unit: 'currency'}),
      Object.freeze({id: 'residual', label: '未结金额', type: 'integer', unit: 'currency'}),
    ]),
    create: Object.freeze({
      id: 'create',
      label: '开具发票',
      extraInputs: Object.freeze([
        Object.freeze({id: 'untaxed', label: '未税金额', type: 'integer', unit: 'currency'}),
        Object.freeze({id: 'tax', label: '税额', type: 'integer', unit: 'currency'}),
      ]),
      initial: Object.freeze({state: 'draft'}),
      derived: Object.freeze({total: Object.freeze(['untaxed', 'tax']), residual: Object.freeze(['untaxed', 'tax'])}),
    }),
    transition: Object.freeze({id: 'post', label: '过账发票', fieldId: 'state', from: Object.freeze(['draft']), to: 'posted'}),
    queryLabel: '发票历史',
    example: Object.freeze({record: 'INV-1', createInputs: Object.freeze({untaxed: 200, tax: 30}), transitionInputs: Object.freeze({})}),
    semanticsNote: '业务语义：发票单据为业务近似（profile 未绑定 account.move）：untaxed/tax/total/residual 金额与“过账”状态推进；state 是需求空间业务字段，不是 live Odoo 验证结论，不得声称已绑定或已验证。',
  }),
  'profile.project': Object.freeze({
    primaryLabel: '项目任务',
    recordKey: Object.freeze({id: 'taskId', label: '任务编号'}),
    fields: Object.freeze([
      Object.freeze({id: 'title', label: '任务标题', type: 'text'}),
      Object.freeze({id: 'assignee', label: '负责人', type: 'text'}),
    ]),
    create: Object.freeze({
      id: 'create',
      label: '创建任务',
      extraInputs: Object.freeze([
        Object.freeze({id: 'title', label: '任务标题', type: 'text'}),
      ]),
      initial: Object.freeze({assignee: ''}),
    }),
    transition: Object.freeze({id: 'assign', label: '分配任务', fieldId: 'assignee', input: Object.freeze({id: 'assignee', label: '负责人', type: 'text'})}),
    queryLabel: '任务历史',
    example: Object.freeze({record: 'TASK-1', createInputs: Object.freeze({title: '交付需求空间'}), transitionInputs: Object.freeze({assignee: '李四'})}),
    semanticsNote: '业务语义：项目任务为 CRUD 近似（profile 未绑定 odooModel）：创建任务/分配负责人；不声明 Odoo 阶段枚举（阶段迁移未验证），不得声称已绑定或已验证。',
  }),
  'profile.survey': Object.freeze({
    primaryLabel: '调查问卷',
    recordKey: Object.freeze({id: 'surveyId', label: '问卷编号'}),
    fields: Object.freeze([
      Object.freeze({id: 'title', label: '问卷标题', type: 'text'}),
      Object.freeze({id: 'state', label: '发布状态', type: 'text'}),
    ]),
    create: Object.freeze({
      id: 'create',
      label: '创建问卷',
      extraInputs: Object.freeze([
        Object.freeze({id: 'title', label: '问卷标题', type: 'text'}),
      ]),
      initial: Object.freeze({state: 'draft'}),
    }),
    transition: Object.freeze({id: 'publish', label: '发布问卷', fieldId: 'state', from: Object.freeze(['draft']), to: 'active'}),
    queryLabel: '问卷历史',
    example: Object.freeze({record: 'SUR-1', createInputs: Object.freeze({title: '客户满意度调查'}), transitionInputs: Object.freeze({})}),
    semanticsNote: '业务语义：调查问卷为业务近似（profile 未绑定 odooModel）：创建问卷/发布问卷；state 是需求空间业务字段（draft/active），评分/认证未验证，不得声称已绑定或已验证。',
  }),
  'profile.hr': Object.freeze({
    primaryLabel: '员工档案',
    recordKey: Object.freeze({id: 'employeeId', label: '员工编号'}),
    fields: Object.freeze([
      Object.freeze({id: 'name', label: '姓名', type: 'text'}),
      Object.freeze({id: 'department', label: '部门', type: 'text'}),
    ]),
    create: Object.freeze({
      id: 'create',
      label: '创建员工',
      extraInputs: Object.freeze([
        Object.freeze({id: 'name', label: '姓名', type: 'text'}),
      ]),
      initial: Object.freeze({department: ''}),
    }),
    transition: Object.freeze({id: 'setDepartment', label: '调整部门', fieldId: 'department', input: Object.freeze({id: 'department', label: '部门', type: 'text'})}),
    queryLabel: '员工历史',
    example: Object.freeze({record: 'EMP-1', createInputs: Object.freeze({name: '王五'}), transitionInputs: Object.freeze({department: '销售部'})}),
    semanticsNote: '业务语义：员工档案为业务近似（profile 未绑定 odooModel）：创建员工/调整部门；技能与经理关系未验证，不声明已支持，不得声称已绑定或已验证。',
  }),
  'profile.contacts': Object.freeze({
    primaryLabel: '联系人',
    recordKey: Object.freeze({id: 'partnerId', label: '联系人编号'}),
    fields: Object.freeze([
      Object.freeze({id: 'name', label: '姓名', type: 'text'}),
      Object.freeze({id: 'email', label: '邮箱', type: 'text'}),
    ]),
    create: Object.freeze({
      id: 'create',
      label: '新建联系人',
      extraInputs: Object.freeze([
        Object.freeze({id: 'name', label: '姓名', type: 'text'}),
        Object.freeze({id: 'email', label: '邮箱', type: 'text'}),
      ]),
      initial: Object.freeze({}),
    }),
    transition: Object.freeze({id: 'updateEmail', label: '更新联系人邮箱', fieldId: 'email', input: Object.freeze({id: 'email', label: '邮箱', type: 'text'})}),
    queryLabel: '联系人历史',
    example: Object.freeze({record: 'CT-1', createInputs: Object.freeze({name: '张三', email: 'zhangsan@example.com'}), transitionInputs: Object.freeze({email: 'zhangsan@example.org'})}),
    semanticsNote: '业务语义：联系人按 res.partner CRUD（create/write）声明；res.partner 无状态机，不引入完成状态或布尔完成字段。多公司/portal 记录规则未执行，不得声称已验证。',
  }),
});

const ODOO_MODEL_PATTERN = /^[a-z0-9_]+(?:\.[a-z0-9_]+)*$/;
const ODOO_XMLID_PATTERN = /^[a-z0-9_]+\.[a-z0-9_]+$/;
const DOMAIN_PROFILE_IDS = Object.freeze(DOMAIN_PROFILES.map(profile => profile.profileId));
const PROFILE_BY_ID = new Map(DOMAIN_PROFILES.map(profile => [profile.profileId, profile]));
const ROLE_BY_ID = new Map(ROLE_CATALOG.map(role => [role.roleId, role]));
const AXIS_BY_ID = new Map(CONFIG_AXES.map(axis => [axis.axisId, axis]));

const fail = (code, message, extra = {}) => {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  Object.assign(error, extra);
  return error;
};

/** 应用判定关键词（业务术语，不含 caseId/benchmark 专属措辞；同分→general+澄清）。 */
const PROFILE_KEYWORDS = Object.freeze({
  'profile.sales': Object.freeze(['销售', '订单', '报价', '接单', '销售员', '客户订单', '销售订单', 'sale', 'quotation', 'so']),
  'profile.inventory': Object.freeze(['库存', '仓库', '调拨', '收货', '入库', '出库', '盘点', '批次', '批号', '补货', '重订货', '可用量', 'onhand', '库存量', 'stock', 'inventory', 'picking', 'warehouse']),
  'profile.account': Object.freeze(['发票', '开票', '付款', '收款', '应收', '应付', '贷项', '会计', '税额', '含税', 'invoice', 'payment', 'account', 'credit note']),
  'profile.project': Object.freeze(['项目', '任务', '里程碑', '看板', 'project', 'task', 'milestone']),
  'profile.survey': Object.freeze(['调查', '问卷', '答卷', '答题', 'survey', 'questionnaire']),
  'profile.hr': Object.freeze(['员工', '部门', '人事', 'hr', 'employee', 'department']),
  'profile.contacts': Object.freeze(['联系人', '客户档案', '通讯录', '地址簿', 'partner', 'contacts']),
});

/** 模型/组名线索（用户原话直接点名模型时优先）。 */
const PROFILE_MODEL_HINTS = Object.freeze({
  'profile.sales': Object.freeze(['sale.order', 'sale.order.line']),
  'profile.inventory': Object.freeze(['stock.picking', 'stock.quant', 'product.product', 'stock.lot', 'stock.warehouse']),
  'profile.account': Object.freeze(['account.move', 'account.payment', 'account.tax']),
  'profile.project': Object.freeze(['project.project', 'project.task']),
  'profile.survey': Object.freeze(['survey.survey', 'survey.question', 'survey.user_input']),
  'profile.hr': Object.freeze(['hr.employee', 'hr.department', 'hr.skill']),
  'profile.contacts': Object.freeze(['res.partner']),
});

let cachedManifestIndex = null;
/** pinned manifest 索引（fail-closed：不可用时抛 PROFILE_MANIFEST_UNAVAILABLE）。 */
export function pinnedManifestIndex() {
  if (cachedManifestIndex) return cachedManifestIndex;
  const resolved = resolveOdooManifest(PINNED_ODOO_MANIFEST);
  if (!resolved.ok) throw fail('PROFILE_MANIFEST_UNAVAILABLE', 'pinned Odoo manifest 不可用：' + resolved.reason);
  cachedManifestIndex = resolved.index;
  return cachedManifestIndex;
}

export function domainProfileIds() { return [...DOMAIN_PROFILE_IDS]; }
export function isDomainProfileId(profileId) { return PROFILE_BY_ID.has(profileId); }
export function isKnownProfileId(profileId) { return profileId === GENERAL_PROFILE_ID || PROFILE_BY_ID.has(profileId); }

/** 解析 profileId 或 profile 对象；未知 profile 抛 PROFILE_UNKNOWN（fail-closed）。 */
export function resolveProfile(profileOrId) {
  if (typeof profileOrId === 'object' && profileOrId !== null && typeof profileOrId.profileId === 'string') {
    if (!isKnownProfileId(profileOrId.profileId)) throw fail('PROFILE_UNKNOWN', 'unknown Odoo profile ' + profileOrId.profileId, {profileId: profileOrId.profileId});
    return profileOrId.profileId === GENERAL_PROFILE_ID ? GENERAL_PROFILE : PROFILE_BY_ID.get(profileOrId.profileId);
  }
  if (typeof profileOrId !== 'string' || !profileOrId.length) throw fail('PROFILE_UNKNOWN', 'a profile id is required', {profileId: String(profileOrId)});
  if (profileOrId === GENERAL_PROFILE_ID) return GENERAL_PROFILE;
  const profile = PROFILE_BY_ID.get(profileOrId);
  if (!profile) throw fail('PROFILE_UNKNOWN', 'unknown Odoo profile ' + profileOrId, {profileId: profileOrId});
  return profile;
}

/** wrapper 动作沿 target 链解析到窗口动作（菜单可见性/模型校验只认窗口动作）。 */
function resolveManifestWindowAction(index, ref, depth = 0) {
  const entry = typeof ref === 'string' ? index.actions.get(ref) : null;
  if (!entry || depth > 4) return null;
  if (entry.kind === 'window') return entry;
  if (entry.kind === 'wrapper' && typeof entry.target === 'string') return resolveManifestWindowAction(index, entry.target, depth + 1);
  return null;
}

/** 本 profile 的 Odoo 事实：只输出 pinned manifest 中真实存在的引用；其余进入 unbound*。 */
export function profileManifestFacts(profileOrId) {
  const profile = resolveProfile(profileOrId);
  const index = pinnedManifestIndex();
  const boundModels = [];
  const unboundModels = [];
  for (const template of profile.entityTemplates ?? []) {
    const raw = String(template.odooModel ?? '').trim();
    if (raw && ODOO_MODEL_PATTERN.test(raw) && index.models.has(raw)) boundModels.push({entityId: template.entityId, odooModel: raw});
    else unboundModels.push({entityId: template.entityId, declaredOdooModel: raw || null});
  }
  const decision = PROFILE_ROLE_BINDING_DECISIONS[profile.profileId] ?? {roleIds: []};
  const boundRoles = [];
  const unboundRoles = [];
  for (const binding of profile.roleBindings ?? []) {
    const role = ROLE_BY_ID.get(binding.roleId) ?? null;
    const declaredGroups = Array.isArray(role?.odooGroups) ? role.odooGroups : [];
    const groups = declaredGroups.filter(xmlid => ODOO_XMLID_PATTERN.test(xmlid) && index.groups.has(xmlid));
    const bindingAllowed = decision.roleIds.includes(binding.roleId);
    if (bindingAllowed && groups.length) {
      const groupEntry = index.groups.get(groups[0]);
      boundRoles.push({
        roleId: binding.roleId,
        odooGroups: groups,
        userType: role.userType,
        privilege: typeof groupEntry?.privilege === 'string' && groupEntry.privilege.length ? groupEntry.privilege : null,
        scopeHint: binding.scopeHint,
        evidenceStatus: role.evidenceStatus,
      });
    } else {
      unboundRoles.push({
        roleId: binding.roleId,
        userType: role?.userType ?? null,
        declaredOdooGroups: declaredGroups,
        manifestGroups: groups,
        bindingAllowed,
        evidenceStatus: role?.evidenceStatus ?? 'unknown',
        scopeHint: binding.scopeHint,
      });
    }
  }
  const presentation = {menus: [], actions: [], views: [], reports: []};
  const unboundPresentation = [];
  for (const ref of profile.presentation?.menus ?? []) {
    const entry = index.menus.get(ref);
    const windowAction = entry?.action ? resolveManifestWindowAction(index, entry.action.ref) : null;
    if (!entry || !windowAction) { unboundPresentation.push({kind: 'menus', ref}); continue; }
    presentation.menus.push({
      ref,
      parent: entry.parent ?? null,
      boundActionRef: entry.action?.ref ?? null,
      windowActionRef: windowAction.xmlid,
      groups: [...(entry.groups ?? [])],
      model: windowAction.model,
    });
  }
  for (const ref of profile.presentation?.actions ?? []) {
    const entry = index.actions.get(ref);
    if (!entry || entry.kind !== 'window') { unboundPresentation.push({kind: 'actions', ref}); continue; }
    presentation.actions.push({ref, model: entry.model, kind: entry.kind});
  }
  for (const ref of profile.presentation?.views ?? []) {
    const entry = index.views.get(ref);
    if (!entry || entry.mode !== 'primary') { unboundPresentation.push({kind: 'views', ref}); continue; }
    presentation.views.push({ref, type: entry.type, model: entry.model});
  }
  for (const ref of profile.presentation?.reports ?? []) {
    const entry = index.reports.get(ref);
    if (!entry || !entry.bindingModel) { unboundPresentation.push({kind: 'reports', ref}); continue; }
    presentation.reports.push({ref, model: entry.model, format: reportFormatForType(entry.reportType), groups: [...(entry.groups ?? [])], bindingModel: entry.bindingModel});
  }
  return {
    profileId: profile.profileId,
    manifest: Object.freeze({schema: PINNED_ODOO_MANIFEST.schema, odooVersion: PINNED_ODOO_MANIFEST.odooVersion, database: PINNED_ODOO_MANIFEST.database, manifestHash: PINNED_ODOO_MANIFEST.manifestHash}),
    bound: boundModels.length > 0 || boundRoles.length > 0 || Object.values(presentation).some(list => list.length > 0),
    boundModels,
    unboundModels,
    boundRoles,
    unboundRoles,
    presentation,
    unboundPresentation,
    roleBindingRationale: decision.rationale ?? null,
  };
}

/** 业务角色（无 Odoo 绑定时仍保留的 AISEP 角色 id 列表，按 profile.roleBindings 顺序）。 */
export function profileBusinessRoleIds(profileOrId) {
  const profile = resolveProfile(profileOrId);
  return (profile.roleBindings ?? []).map(binding => binding.roleId);
}

/** 确定性应用判定：唯一最高分→profile；并列/零分→general + 澄清问题（§3.5.2）。 */
export function selectProfile(text) {
  const source = String(text ?? '');
  const lower = source.toLowerCase();
  const scores = DOMAIN_PROFILES.map(profile => {
    let score = 0;
    const matched = [];
    for (const keyword of PROFILE_KEYWORDS[profile.profileId] ?? []) {
      if (!keyword) continue;
      const needle = keyword.toLowerCase();
      if (!lower.includes(needle)) continue;
      score += 1;
      matched.push(keyword);
    }
    for (const model of PROFILE_MODEL_HINTS[profile.profileId] ?? []) {
      if (!lower.includes(model.toLowerCase())) continue;
      score += 3;
      matched.push(model);
    }
    return {profileId: profile.profileId, score, matched};
  }).filter(entry => entry.score > 0);
  if (!scores.length) {
    return {
      profileId: GENERAL_PROFILE_ID,
      score: 0,
      matched: [],
      candidates: [],
      clarification: '未能从原话唯一判定 Odoo 应用（sale/stock/account/project/survey/hr/contacts）。请先澄清属于哪个应用与哪类业务对象，再生成 Odoo 绑定。',
    };
  }
  const top = Math.max(...scores.map(entry => entry.score));
  const winners = scores.filter(entry => entry.score === top);
  if (winners.length === 1) {
    return {profileId: winners[0].profileId, score: top, matched: winners[0].matched, candidates: [], clarification: null};
  }
  return {
    profileId: GENERAL_PROFILE_ID,
    score: top,
    matched: [...new Set(winners.flatMap(entry => entry.matched))],
    candidates: winners.map(entry => entry.profileId),
    clarification: '原话同时命中多个 Odoo 应用（' + winners.map(entry => entry.profileId).join(' / ') + '），不能唯一判定。请澄清所属应用与主业务对象，再生成 Odoo 绑定。',
  };
}

const joinList = (values, empty = '—') => (Array.isArray(values) && values.length ? values.join('、') : empty);

/** 确定性 profile card（固定行序；≤ PROFILE_CARD_MAX_CHARS）。 */
export function buildProfileCard(profileOrId) {
  const profile = resolveProfile(profileOrId);
  if (profile.profileId === GENERAL_PROFILE_ID) {
    const lines = [
      'profile.general｜通用（未判定应用）｜odoo-profile/1',
      '不声明任何 Odoo 模型/组/菜单/动作/视图/报表绑定；先澄清应用。',
      '不得声称：' + profile.knownGaps.join('；'),
    ];
    return lines.join('\n');
  }
  const facts = profileManifestFacts(profile);
  const boundModelNames = facts.boundModels.map(entry => entry.odooModel);
  const unboundModelNames = facts.unboundModels.map(entry => entry.declaredOdooModel || entry.entityId);
  const boundRoleLines = facts.boundRoles.map(role => role.roleId + '→' + role.odooGroups.join('+') + '(' + role.userType + ')');
  const unboundRoleLines = facts.unboundRoles.map(role => role.roleId + '(' + role.evidenceStatus + ')');
  const honesty = [
    ...(profile.knownGaps ?? []),
    ...(profile.outOfScope ?? []),
    ...((profile.generalizationHints?.requiredHonesty) ?? []),
    'Odoo 引用只来自 pinned manifest（' + facts.manifest.manifestHash.slice(0, 12) + '…）；V2 投影≠执行，recordRules 未执行',
  ];
  const lines = [
    profile.profileId + '｜' + profile.app.label + '｜odoo-profile/1',
    '模型：' + joinList(boundModelNames, '无 manifest 可绑定模型') + (unboundModelNames.length ? '；未收录：' + unboundModelNames.join('、') : ''),
    '角色：' + joinList(boundRoleLines, '无 manifest 可绑定角色') + (unboundRoleLines.length ? '；业务角色（未绑定）：' + unboundRoleLines.join('、') : ''),
    '菜单：' + joinList(facts.presentation.menus.map(entry => entry.ref)) + '；动作：' + joinList(facts.presentation.actions.map(entry => entry.ref)) + '；视图：' + joinList(facts.presentation.views.map(entry => entry.ref)) + '；报表：' + joinList(facts.presentation.reports.map(entry => entry.ref)),
    '配置轴：' + joinList((profile.configAxes ?? []).map(axisId => axisId + (AXIS_BY_ID.get(axisId)?.evidenceStatus ? '(' + AXIS_BY_ID.get(axisId).evidenceStatus + ')' : ''))) + '；场景族：' + joinList(profile.scenarioFamilies ?? []),
    '不得声称：' + honesty.join('；'),
  ];
  let card = lines.join('\n');
  if (card.length > PROFILE_CARD_MAX_CHARS) {
    // 固定降级顺序：先合并模型/角色细节，再压缩菜单/动作/视图/报表，最后截断 honesty 明细。
    const compact = [
      lines[0],
      lines[1],
      lines[2],
      '配置轴：' + joinList(profile.configAxes ?? []) + '；场景族：' + joinList(profile.scenarioFamilies ?? []),
      '不得声称：' + honesty.slice(0, 3).join('；'),
    ].join('\n');
    card = compact.length > PROFILE_CARD_MAX_CHARS ? compact.slice(0, PROFILE_CARD_MAX_CHARS - 1) + '…' : compact;
  }
  return card;
}

/** P5-1（task-40）：P4 §2.5 D5 版本敏感 hard gate 的提示词段。
 *  版本事实（sale.order 无 done、负库存=deployment-config）只能由本 registry 承载，
 *  生成提示词/示例不得另行硬编码；默认与 profile 两条提示词路径共用同一段。 */
export const VERSION_HARD_GATE_VERSION = 'odoo-version-hard-gate/1';
export function buildVersionHardGateSection() {
  return [
    '## Version-sensitive hard rules (' + VERSION_HARD_GATE_VERSION + '; P4 protocol §2.5 D5 hard gate: any match is a hard violation and fails the entire result; generation must produce zero matches)',
    '1. Odoo 20 sale.order **has no done state** (state is draft/sent/sale/cancel only; v5 removed action.order.complete). Forbid order.complete / order.done in action IDs or names, and forbid assigning the literal "done" to the state field of a sales-order entity (entity.odooModel=sale.order, or an entity whose ID/name denotes a sales order or order). Express completion/delivery through delivery status, invoice_status or a custom business field; identify custom fields in notes as "requirements-space field, not an Odoo state".',
    '2. Negative-stock policy is deployment configuration (cfg.negative_stock / deployment-config), not a DSL invariant. Forbid generic inventory/on-hand/available-stock nonnegativity invariants, including constraint-named stock nonnegativity, onHand>=0 and stock-field minimum:0 used to prohibit negative stock. Use policyFacts (for example negative-stock-policy=deployment-config) or retain a decision hole; never encode this deployment policy as a generic business invariant.',
    '3. These version-sensitive facts (sale.order has no done state, invoice_status enums, reservations/negative stock and report Print bindings) are requirements-space declarations, holes or gaps only. Never claim live Odoo verification (V3 NOT EXECUTED / V4 NOT RUN).',
  ].join('\n');
}

/** 提示词用的 profile 级 Odoo 固定事实段（比 card 更完整；仍只含 manifest 内引用）。 */
export function buildProfileOdooReferenceSection(profileOrId) {
  const profile = resolveProfile(profileOrId);
  if (profile.profileId === GENERAL_PROFILE_ID) {
    return [
      '## Odoo 应用 profile（未判定：profile.general）',
      '- 尚未唯一判定应用：不得声明 entity.odooModel / role.odooGroups / presentation.odoo，不得猜测任何 xmlid。',
      '- 只生成业务语义草稿；把应用/对象不确定性保留为洞或澄清，不得捏造 Odoo 绑定。',
      '- 目标收敛：先向用户确认应用（销售/库存/会计/项目/调查/员工/联系人）与主业务对象。',
    ].join('\n');
  }
  const facts = profileManifestFacts(profile);
  const lines = [
    '## Odoo 应用 profile（odoo-profile/1：' + profile.profileId + '｜' + profile.app.label + '；由 profile registry 注入，不是 live 查询）',
    '- 本次只允许引用下面列出的本 profile 固定事实；其它应用的模型/组/菜单/动作/视图/报表一律视为未知（fail-closed：DRAFT_ODOO_REF_UNKNOWN），不得引用。',
  ];
  if (facts.boundModels.length) {
    lines.push('- 模型（entity.odooModel 仅可取）：' + facts.boundModels.map(entry => entry.odooModel + '（' + entry.entityId + '）').join('、'));
  } else {
    lines.push('- 模型：本 profile 的模型均未收录于 pinned manifest；不得声明 entity.odooModel。');
  }
  if (facts.unboundModels.length) lines.push('- 未收录模型（禁止声明）：' + facts.unboundModels.map(entry => entry.declaredOdooModel || entry.entityId).join('、'));
  if (facts.boundRoles.length) {
    lines.push('- 组（role.odooGroups 仅可取）：' + facts.boundRoles.map(role => role.roleId + '→' + role.odooGroups.join('+') + '(' + role.userType + (role.privilege ? '，privilege=' + role.privilege : '') + ')').join('、'));
  } else {
    lines.push('- 组：本 profile 无可绑定的 manifest 组；不得声明 role.odooGroups/userType，角色只作业务角色。');
  }
  if (facts.unboundRoles.length) {
    lines.push('- 业务角色（无 manifest 组，禁止编造绑定）：' + facts.unboundRoles.map(role => role.roleId + '(' + role.evidenceStatus + '，declared=' + joinList(role.declaredOdooGroups) + ')').join('、'));
  }
  const menuLines = facts.presentation.menus.map(menu => '- ' + menu.ref + (menu.parent ? '（父 ' + menu.parent + '）' : '（根）') + (menu.actionRef ? ' → action ' + menu.actionRef : '') + (menu.groups.length ? '；groups=' + menu.groups.join(',') : ''));
  if (menuLines.length) lines.push('菜单（presentation.odoo.menus[].ref；可见组沿父链继承）：', ...menuLines);
  else lines.push('- 菜单：本 profile 无 manifest 内菜单，不得声明 presentation.odoo.menus。');
  const actionLines = facts.presentation.actions.map(action => '- ' + action.ref + '（window，模型 ' + action.model + '）');
  if (actionLines.length) lines.push('窗口动作（presentation.odoo.actions[].ref 仅允许 window）：', ...actionLines);
  else lines.push('- 窗口动作：无，不得声明 presentation.odoo.actions。');
  const viewLines = facts.presentation.views.map(view => '- ' + view.ref + '（' + view.type + '，模型 ' + view.model + '，primary）');
  if (viewLines.length) lines.push('视图（presentation.odoo.views[].ref 仅允许 primary）：', ...viewLines);
  else lines.push('- 视图：无，不得声明 presentation.odoo.views。');
  const reportLines = facts.presentation.reports.map(report => '- ' + report.ref + '（' + report.format + '，模型 ' + report.model + '，已绑定 Print' + (report.groups.length ? '；可见组 ' + report.groups.join(',') : '') + '）');
  if (reportLines.length) lines.push('报表（presentation.odoo.reports[].ref 仅允许已绑定 Print 的 action）：', ...reportLines);
  else lines.push('- 报表：无，不得声明 presentation.odoo.reports。');
  lines.push(
    '- 业务动作/查询/不变量（仅语义参考，不是 Odoo 执行事实）：' + joinList(profile.actions) + '；' + joinList(profile.queries) + '；' + joinList(profile.invariants),
    '- 版本敏感硬规则（P4 §2.5 D5 hard gate，出现即整体失败）：Odoo 20 sale.order 无 done 状态（禁止状态字面量 "done" 与 order.complete/order.done）；负库存 = deployment-config（禁止库存/在手量/可用量非负不变量，如 onHand>=0 条件、库存字段 minimum:0）。需要表达时写 policyFacts 或决策洞，不得写成通用业务不变量。',
    '- 配置轴（配置相关断言必须显式，不得写死为通用规则）：' + joinList((profile.configAxes ?? []).map(axisId => axisId + (AXIS_BY_ID.get(axisId) ? '（' + AXIS_BY_ID.get(axisId).evidenceStatus + '；' + AXIS_BY_ID.get(axisId).baselineStatus + '）' : ''))),
    '- 角色证据状态：verified 才可写“已验证”；inferred 必须显式标注“推断/未登录实测”。recordRules/ACL/菜单可见性在任何级别均未执行（V3 NOT EXECUTED）。',
    '- 不得声称（profile.knownGaps + outOfScope + requiredHonesty）：' + [...(profile.knownGaps ?? []), ...(profile.outOfScope ?? []), ...((profile.generalizationHints?.requiredHonesty) ?? [])].join('；'),
    '- profile card（' + buildProfileCard(profile).length + ' 字符 ≤ ' + PROFILE_CARD_MAX_CHARS + '）：\n' + buildProfileCard(profile),
  );
  return lines.join('\n');
}

/** 本 profile 的“不得声称”清单（供提示词/seed 注入）。 */
export function profileHonestyClaims(profileOrId) {
  const profile = resolveProfile(profileOrId);
  return Object.freeze([
    ...(profile.knownGaps ?? []),
    ...(profile.outOfScope ?? []),
    ...((profile.generalizationHints?.requiredHonesty) ?? []),
    'Odoo 引用只来自 pinned manifest（静态 V1）；V2 投影不等于执行',
    'recordRules/ACL/菜单可见性未在 live Odoo 执行（V3 NOT EXECUTED）；未做 Odoo 登录（V4 未运行）',
  ]);
}
