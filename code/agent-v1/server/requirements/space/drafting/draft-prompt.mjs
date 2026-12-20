import {CANONICAL_ENGLISH_DSL_GUIDANCE, CLAUSE_OBJECT_REFERENCE_GUIDANCE, ENGLISH_DSL_PROMPT, MAX_CLAUSE_INTERPRETATION_LENGTH} from './draft-language.mjs';
import {CONFIG_AXIS_IDS} from './draft-config.mjs';
import {JSON_SYNTAX_REPAIR_GUIDANCE} from '../model-json-diagnostics.mjs';
import {DRAFT_CLAUSE_KINDS, splitInputClauses} from './draft-schema.mjs';
import {verifiedKnowledgeMaterial} from '../hci/knowledge-selection-material.mjs';
// space/drafting/draft-prompt.mjs — 需求空间起草提示词（LLM-CONTRACT §5/§11）。
//
// 版本固定：`space-draft-prompt/12`。本轮只做“业务原话 → 领域草稿 JSON”的单轮起草，
// 不做多轮对话；修复回合沿用同一 system prompt，并把上一轮输出与确定性诊断附在
// user 消息里。提示词只描述语言；类型合法、候选实例化、义务闭包、阶段 Ready 全部由
// 确定性引擎判定（runner 串接 draft-schema → draft-compiler → draft-gate）。
//
// v10：明确 scenarios 与 trajectory 的组织方式、声明 ID 唯一性和 Odoo 模型引用，
// 并在修复回合提示核对记录规则字段与表现层绑定。
//
// v9（task-21 / TA-01）：schema 段从 v2.1 形状升级到 v4.1 可选 Role 扩展
// （role.odooGroups/userType/privilege/recordRules）、entity.odooModel、
// presentation.odoo（menus/actions/views/reports）。全部字段可选：旧草稿缺省这些键时
// 校验/编译结果不变；Odoo 引用只允许固定 manifest 中的真实 xmlid（fail-closed）。
//
// P4（task-31）：在 v9 之上增加 **opt-in 的 profile 注入路径**：
// - buildSystemPrompt({profileId}) / buildDraftMessages({text, profileId}) 时，用
//   Odoo profile registry（templates/odoo-profiles.mjs）注入该 profile 的
//   manifest/角色/模型/菜单/动作/视图/报表卡片与 profile 示例，替换“全 manifest 白名单”；
// - 模型/组/xmlid 一律由 registry 从 pinned manifest 派生，本文件不再硬编码销售 xmlid；
// - 默认路径不注入 profile；未知 profile fail-closed（PROFILE_UNKNOWN）；
//   autoProfile 用确定性关键词选择，无法唯一判定时退回 profile.general + 澄清。
// - V41_DRAFT_EXAMPLE 的 Odoo 事实改由 profile.sales registry 派生（业务内容不变），
//   作为“示例不再硬编码 xmlid”的回归断言对象。
import {PINNED_ODOO_MANIFEST, reportFormatForType} from './odoo-binding-manifest.mjs';
import {buildProfileExampleDraft} from '../templates/profile-drafts.mjs';
import {
  GENERAL_PROFILE_ID,
  PROFILE_VERSION,
  buildProfileOdooReferenceSection,
  buildVersionHardGateSection,
  profileManifestFacts,
  resolveProfile,
  selectProfile,
} from '../templates/odoo-profiles.mjs';

export const PROMPT_VERSION = 'space-draft-prompt/15';
/** profile 注入扩展版本（仅当显式传 profileId/autoProfile 时出现在提示词中）。 */
export const PROFILE_PROMPT_EXTENSION = 'odoo-profile-prompt/1';
export const DRAFT_SCHEMA_ID = 'aisep-rdl-space-draft/1';

// 一个完整、可直接作为输出模板的合法草稿（library 借阅上限示例）。
// 它同时是测试断言对象：validateDraft/compileDraft/validateCompiledSpace 必须接受它。
export const DRAFT_EXAMPLE = Object.freeze({
  schema: DRAFT_SCHEMA_ID,
  title: "Book borrowing, returns and limits",
  summary: "Readers can borrow and return books; strict enforcement of the three-copy limit remains a business choice.",
  domain: 'library',
  inputText: '读者可以借书和归还；每本书最多同时借 3 本，超过上限怎么处理还没定。',
  clauses: [
    {text: '读者可以借书和归还；', kind: 'behavior', targetStage: 'behavior', interpretation: "Readers may borrow and return books."},
    {text: '每本书最多同时借 3 本，超过上限怎么处理还没定。', kind: 'policy', targetStage: 'behavior', interpretation: "Each book has a limit of three simultaneous borrowed copies; exceeding it requires a business policy."},
  ],
  sources: [
    {
      id: 'source.user.1',
      kind: 'user_stated',
      text: '读者可以借书和归还；每本书最多同时借 3 本，超过上限怎么处理还没定。',
    },
  ],
  scope: {description: "Borrow and return books at one library; reservations, fines and transfers between libraries are out of scope.", deliveryCapabilities: ["Borrow books", "Return books"]},
  entities: [
    {
      id: 'entity.book',
      name: "Book",
      fields: [
        {id: 'field.book.stock', name: "Available stock", type: 'integer', unit: 'item', default: 5},
        {id: 'field.book.borrowed', name: "Borrowed copies", type: 'integer', unit: 'item', default: 0, minimum: 0},
        {id: 'field.book.overLimit', name: "Over-limit flag", type: 'bool', default: false},
      ],
    },
  ],
  roles: [{id: 'role.reader', name: "Reader"}],
  policyFacts: [{name: 'max-simultaneous-borrow', value: 3, sourceId: 'source.user.1'}],
  capabilities: [
    {id: 'capability.book.borrow', kind: 'commitment.accept', targetId: 'entity.book'},
    {id: 'capability.book.return', kind: 'commitment.accept', targetId: 'entity.book'},
  ],
  actions: [
    {
      id: 'action.book.borrow',
      name: "Borrow books",
      entityId: 'entity.book',
      inputFields: [{id: 'borrow.quantity', name: "Borrow quantity", type: 'integer', unit: 'item', minimum: 1}],
      allowedRoles: ['role.reader'],
      guard: {
        and: [
          {compare: ['gt', {input: 'borrow.quantity'}, {literal: {type: 'integer', unit: 'item', value: 0}}]},
          {compare: ['lte', {input: 'borrow.quantity'}, {field: 'field.book.stock'}]},
        ],
      },
      effects: [
        {fieldId: 'field.book.stock', expr: {sub: [{field: 'field.book.stock'}, {input: 'borrow.quantity'}]}},
        {fieldId: 'field.book.borrowed', expr: {add: [{field: 'field.book.borrowed'}, {input: 'borrow.quantity'}]}},
      ],
    },
    {
      id: 'action.book.return',
      name: "Return books",
      entityId: 'entity.book',
      inputFields: [{id: 'return.quantity', name: "Return quantity", type: 'integer', unit: 'item', minimum: 1}],
      allowedRoles: ['role.reader'],
      guard: {compare: ['lte', {input: 'return.quantity'}, {field: 'field.book.borrowed'}]},
      effects: [
        {fieldId: 'field.book.stock', expr: {add: [{field: 'field.book.stock'}, {input: 'return.quantity'}]}},
        {fieldId: 'field.book.borrowed', expr: {sub: [{field: 'field.book.borrowed'}, {input: 'return.quantity'}]}},
      ],
    },
  ],
  // P5-1（task-40）：示例不再包含“库存非负”不变量/字段下界——该写法是 Odoo 版本敏感
  // hard violation（v5 FD-03 已删 onHand>=0；负库存是 deployment-config，见 P4 §2.5 D5）。
  invariants: [],
  holes: [
    {
      id: 'hole.borrowLimit',
      kind: 'fragment',
      title: "How should the borrowing limit be enforced?",
      question: "When more than three copies of a book would be borrowed, reject the request or allow it and record an over-limit flag?",
      sourceIds: ['source.user.1'],
      targetStage: 'behavior',
      defaultOptionId: 'option.limit.enforce',
      defaultOptionBasis: {kind: 'model_assumption', sourceRefs: ['source.user.1'], rationale: "Enforce the limit during the trial while the business policy for excess borrowing awaits confirmation."},
      options: [
        {
          id: 'option.limit.enforce',
          label: "Enforce the limit",
          consequence: "Reject borrowing beyond the limit and preserve stock and borrowed counts.",
          overlay: {
            actions: [{
              id: 'action.book.borrow',
              guard: {compare: ['lte', {add: [{field: 'field.book.borrowed'}, {input: 'borrow.quantity'}]}, {literal: {type: 'integer', unit: 'item', value: 3}}]},
            }],
          },
        },
        {
          id: 'option.limit.record',
          label: "Allow borrowing and flag the excess",
          consequence: "Allow excess borrowing and set the over-limit flag for later librarian handling.",
          overlay: {
            actions: [{
              id: 'action.book.borrow',
              effects: [{
                fieldId: 'field.book.overLimit',
                expr: {compare: ['gt', {add: [{field: 'field.book.borrowed'}, {input: 'borrow.quantity'}]}, {literal: {type: 'integer', unit: 'item', value: 3}}]},
              }],
            }],
          },
        },
      ],
    },
  ],
  knowledge: [],
  trajectory: {
    id: 'trajectory.main',
    name: "Borrow twice, then return",
    initial: {'field.book.stock': 5, 'field.book.borrowed': 0, 'field.book.overLimit': false},
    steps: [
      {id: 'step.borrow.first', label: "Borrow 3 copies", actionId: 'action.book.borrow', input: {'borrow.quantity': 3}},
      {id: 'step.borrow.second', label: "Borrow 2 more copies", actionId: 'action.book.borrow', input: {'borrow.quantity': 2}},
      {id: 'step.return.one', label: "Return 1 copy", actionId: 'action.book.return', input: {'return.quantity': 1}},
    ],
  },
  notes: ["The borrowing limit is the sole business choice; its two options produce observably different outcomes on the shared trajectory."],
});

const buildSchemaSection = canonicalNarrative => `## Output schema (aisep-rdl-space-draft/1; closed: use only the fields below)
{
 "schema":"aisep-rdl-space-draft/1",
 "title":"English title, at most 120 characters", "summary":"optional, at most 400 characters", "domain":"optional display text, at most 40 characters",
 "inputText":"exact complete original business statement, 1..20000 characters",
 "clauses":[{"text":"exact clause", "kind":"behavior|policy|observation|quality|exception|scope|goal|example|interaction_request|unknown", "targetStage":"interaction|behavior|system", "interpretation":"${canonicalNarrative ? `required, at most ${MAX_CLAUSE_INTERPRETATION_LENGTH} characters; preserve the complete meaning of this exact source clause` : 'optional, at most 200 characters'}", "objectRefs":["${canonicalNarrative ? 'required nonempty unique' : 'optional'} declared DSL object IDs; follow the special-reference kind rules"]}],
 "sources":[{"id":"optional; defaults to source.1/source.2...", "kind":"user_stated|user_answer|feedback|imported|illustrative_policy|environment|knowledge", "text":"1..4000 characters"}],
 "scope":{"description":"1..500 characters", "deliveryCapabilities":["optional capability name"]},
 "entities":[{"id":"entity.x", "name":"optional", "odooModel":"optional real model name from the pinned Odoo manifest", "fields":[
   {"id":"field.<entity>.<name>", "name":"optional", "type":"integer|bool|text|list", "unit":"integer only; defaults to 1", "default":"optional literal", "minimum":"optional integer lower bound", "sourceIds":["optional"]}
 ]}],
 "roles":[{"id":"role.x", "name":"optional", "odooGroups":["optional pinned group xmlid; 1..4"], "userType":"optional internal|portal|public; defaults to internal", "privilege":"optional display label, at most 80 characters",
   "recordRules":[{"entityId":"entity.x", "operations":["read|create|update|delete"], "scope":{"kind":"all"}}]}],
 "policyFacts":[{"name":"kebab-case", "value":"boolean, safe integer or nonempty string", "sourceId":"optional"}],
 "capabilities":[{"id":"capability.x", "kind":"commitment.accept|resource.consume|fact.observe|fact.persist|fact.promised-later-observation|quantity.conserve|external.effect", "targetId":"optional entity ID", "fact":"optional field ID", "audience":"optional string"}],
 "actions":[{"id":"action.x", "name":"optional", "entityId":"entity.x", "inputFields":[{"id":"globally unique", "name":"optional", "type":"integer|bool|text", "unit":"optional", "minimum":"optional"}],
   "allowedRoles":["optional role ID"], "notices":[{"status":"denied", "condition":"boolean expression or null", "message":"specific denial reason"}], "guard":null,
   "effects":[{"fieldId":"field.x", "expr":"expression"}]}],
 "invariants":[{"id":"constraint.x", "text":"optional", "condition":"boolean expression"}],
 "holes":[{"id":"hole.x", "kind":"fragment", "title":"at most 80 characters", "question":"at most 200 characters", "sourceIds":["optional; defaults to all"], "targetStage":"interaction|behavior|system",
   "defaultOptionId":"specific first-version option ID", "defaultOptionBasis":{"kind":"explicit_source|model_assumption", "sourceRefs":["source ID"], "rationale":"why this first version", "quote":"exact original quote when explicitly selected"},
   "options":[{"id":"option.x", "label":"at most 60 characters", "consequence":"business consequence, at most 300 characters", "overlay":{
     "actions":[{"id":"existing action ID for property patches, or new ID with complete entityId/inputFields/effects", "guard":"expression", "effects":[{"fieldId":"field.x", "expr":"expression"}], "allowedRoles":["optional"], "inputFields":["optional complete new {id,type,unit?,minimum?}"]}],
     "entities":[{"id":"entity.y", "name":"optional", "fields":[{"id":"field.y", "type":"integer|bool|text|list", "unit":"optional", "default":"optional"}]}],
     "roles":[{"id":"role.y", "name":"optional"}], "capabilities":[{"id":"capability.y", "kind":"...", "targetId":"..."}], "policyFacts":[{"name":"kebab", "value":"boolean|integer|string"}]
   }}]}],
 "knowledge":[{"module":"module.marker.readback", "factField":"field.x", "audience":"optional"}, {"module":"module.resource.commitment", "holeId":"behavior-stage fragment hole", "commitmentCapabilityId":"capability.x", "resourceCapabilityId":"capability.y"}],
 "queries":[{"id":"query.x.history", "name":"History", "sourceFieldId":"list(record) field ID", "allowedRoles":["optional role ID"], "orderByFieldId":"optional element-field ID", "businessKey":{"scope":"optional entity ID", "columns":["immutable element-field ID"]}, "filters":[{"fieldId":"scalar element-field ID", "inputFieldId":"optional unique query input ID (mutually exclusive with equals)", "equals":"optional scalar literal (mutually exclusive with inputFieldId)"}]}],
 "scenarios":[{"id":"scenario.main", "name":"at most 80 characters", "initial":{"field.x":"scalar"}, "steps":[{"id":"step.x", "label":"optional", "actorId":"optional nonempty synthetic fixture identity", "actionId":"action.x", "input":{"<inputFieldId>":"scalar"}, "expect":{"status":"allowed|denied", "state":{"<persistentFieldId>":"exact expected JSON value"}, "worldUnchanged":true}}]}],
 "trajectory":{"id":"optional; defaults to trajectory.main", "name":"at most 80 characters", "initial":{"field.x":"scalar"}, "steps":[{"id":"step.x", "label":"optional", "actorId":"optional nonempty synthetic fixture identity", "actionId":"action.x", "input":{"<inputFieldId>":"scalar"}, "expect":{"status":"allowed|denied", "state":{"<persistentFieldId>":"exact expected JSON value"}}}]},
 "presentation":{"odoo":{
   "menus":[{"id":"presentation.menu.x", "ref":"menu xmlid", "entityId":"optional entity.x", "roles":["optional role ID"], "actionRef":"optional exact action xmlid bound to the menu in the manifest"}],
   "actions":[{"id":"presentation.action.x", "ref":"window action xmlid", "entityId":"entity.x", "variant":"optional label, at most 40 characters", "mode":"optional list|form|kanban", "roles":["optional role ID"], "queryId":"optional query ID"}],
   "views":[{"id":"presentation.view.x", "ref":"primary view xmlid", "entityId":"entity.x", "type":"list|form", "primary":true}],
   "reports":[{"id":"presentation.report.x", "ref":"Print-bound report action xmlid", "entityId":"entity.x", "format":"pdf|html|text", "roles":["optional role ID"]}]
 }},
 "qualities":[{"id":"quality.x", "text":"quality requirement", "sourceIds":["source ID"], "target":{"metric":"P95 response time", "operator":"lte", "value":2, "unit":"s"}, "condition":"environment, dataset and concurrency", "verification":{"method":"measurement", "procedure":"measurement steps and evidence"}, "validationStage":"stage.system-validation"}],
 "notes":["optional, at most 8 entries"]
}
Bounds: sources 1..8, entities 1..12 with 1..12 fields each, roles 0..8, recordRules 0..8 per role, policyFacts 0..16, capabilities 0..12, actions 1..24 with 1..12 effects each, invariants 0..8, holes 0..8 with 2..4 options each, knowledge 0..3, queries 0..8. Optional scenarios: 1..5 with 1..8 steps each; omit trajectory when using scenarios. A sole trajectory has 1..8 steps; never declare actorRoles on draft steps. Optional presentation.odoo has at least one of its four categories, at most 16 entries per category and 48 total; refs must be in the pinned manifest.
For type=list declare element.fields and default:[], e.g. {"type":"list","element":{"fields":[{"id":"action","type":"text"},{"id":"quantity","type":"integer","unit":"item"}]},"default":[]}. Sources must quote inputText. Split clauses only at these exact terminators: U+3002, U+FF01, U+FF1F, ASCII !, ?, U+FF1B, ASCII ; and newline. ASCII period (.) is not a terminator. Retain each terminator at the preceding clause end, trim, and discard empty clauses and single punctuation marks, and keep even a single letter or digit. Record-rule scope may also be own, partner or allOf.`;

const DSL_ATOMS = `{"field":"<fieldId>"}; {"input":"<inputFieldId>"}; {"literal":{"type":"integer|bool|text","unit":"integer only, defaults to 1","value":<literal>}}`;
const DSL_ACTOR_EXPRESSION = `{"actorId":true} uses only literal true and returns the trusted execution identity as text.`;
const DSL_OPERATORS = `{"add":[expr,expr]} | {"sub":[expr,expr]} | {"mul":[expr,expr]}
Addition/subtraction require equal units. Multiplication requires a dimensionless operand or a currency/quantity unit multiplied by its denominator, e.g. CNY/item * item -> CNY.
{"compare":["eq|ne|lt|lte|gt|gte",expr,expr]}; {"and":[expr,...]}; {"or":[expr,...]}; {"not":expr}; {"if":[cond,then,else]}
Collections/records: {"some":{"from":listExpr,"as":"row","where":boolExpr}}. every/filter share this shape; filter returns a list.
{"map":{"from":listExpr,"as":"row","value":expr}}; {"var":"row"} is valid only inside the collection body.
{"get":{"record":expr,"fieldId":"id"}}; {"only":listExpr} requires exactly one item; {"count":listExpr} returns a dimensionless integer.
{"update":{"record":{"var":"row"},"fields":{"remaining":expr}}} returns the same record type and preserves other fields.`;
const DSL_TYPE_RULES = `Comparison operands have equal types; guard/condition is boolean; each effect matches its target field type.
Every {"if":[condition, then, else]} has exactly three elements at every nesting level.`;

export const DRAFT_EXPRESSION_SYNTAX = `${DSL_ATOMS}
${DSL_ACTOR_EXPRESSION}
${DSL_OPERATORS}
${DSL_TYPE_RULES}`;

const DSL_ACTOR_GUIDANCE = `${DSL_ACTOR_EXPRESSION} Real authentication belongs to the application's I/O session boundary; never derive authority from an input actor, reviewer, user ID or role field. Missing trusted actor identity blocks actor-dependent execution. Model constraints are actor-independent and reject actor expressions. Optional step actorId is synthetic scenario/trajectory fixture metadata only, not authentication or an application input field.
The actorId expression does not implement authentication. When requested, preserve independent accounts, login and logout, password hashing, server-established user-and-role-bound sessions and backend authorization as application I/O obligations. Preserve distinct source-declared ordinary and senior administrator roles and independent user identities when requested. Editable identity or reviewer fields and client-provided identity headers cannot establish authority. Retain these requirements in source interpretations and delivery obligations; do not replace them with synthetic scenario metadata or claim authentication is implemented by this expression. Never assume company SSO or IAM facts; record unresolved integration choices explicitly.
`;
const DSL_SECTION = `## Expression DSL shared by guard, effects, invariants and overlays
${DSL_ATOMS}
${DSL_ACTOR_GUIDANCE}
${DSL_OPERATORS}
Key shorthand: {"hasKey":{"from":listExpr,"key":{"orderId":{"input":"ship.order"}}}} checks existence; readByKey uses the same from/key plus fieldId:"remaining" to read the unique record. updateByKey uses the same from/key plus fields:{remaining:expr} to update only the matching record; field expressions may use {"var":"keyedRow"}. Check hasKey before reading the unique row. Idempotent matching can combine request ID, order ID and quantity; conflicts match the request ID while excluding the same payload.
${DSL_TYPE_RULES} Prefer a guard or a denied notice for a refusal; do not build a deeply nested conditional inside one update expression.`;

const buildStructuralSection = ({splitProperties = false} = {}) => `## Structural capabilities: use only when required by the original business request
1. Declare actions in top-level actions[] or create a complete new action with a new ID in an option overlay.actions[] (entityId/inputFields/effects required; name/allowedRoles/guard optional). New overlay actions exist only for that option. Duplicate IDs across holes conflict.
2. list(record) fields require type:list, element.fields and default:[]. Element fields accept only id/type/name/unit, not minimum; enforce record bounds through invariants. appendRecord is valid only for a list(record) effect and must supply every element field.
3. queries[].sourceFieldId must reference a declared list(record) field. Projection includes all element fields; optional orderByFieldId must name an element field. Declare queries[].filters for every caller-parameter or fixed visibility/status condition: {fieldId,inputFieldId} for a caller-supplied value (globally unique input ID, type inferred from the element field) and {fieldId,equals} for a fixed scalar literal (for example {"fieldId":"hidden","equals":false}); the two forms are mutually exclusive, filters combine with AND, and a condition-bearing query must not be an unfiltered full scan. The compiler creates query modules and observers. Read-only operations belong in queries, not actions.
4. ${splitProperties ? 'The assembled draft may contain 1..5 planned scenarios with 1..8 steps each. Use property unit plans for independently authored paths.' : 'Optional scenarios[] contains 1..5 scenarios, each with 1..8 steps; omit trajectory when scenarios is nonempty. A single path may use trajectory.'} The compiler creates trajectories and behavior observers. Optional step.expect declares an expected allowed or denied status; optional state is a partial map of persistent fields to exact post-state JSON values (including complete record lists), worldUnchanged may only be true, notices is an array of expected notice strings, and distinctNoticesFrom names an earlier step. Expectation values come from source obligations, not observed execution; the native gates enforce every supplied assertion. The requirements workflow additionally requires explicit status on all steps, denied with worldUnchanged:true, and a successful action path from field defaults with at least one state assertion. Legacy drafts may omit expect.
5. Knowledge modules: module.marker.readback requires factField referencing a field; module.resource.commitment requires a behavior-stage fragment hole and commitmentCapabilityId/resourceCapabilityId referencing declared capabilities.`;

const STRUCTURAL_SECTION = buildStructuralSection();

const buildRulesSection = canonicalNarrative => `## Mandatory rules enforced by deterministic validation
1. Return exactly one parseable JSON object without Markdown, fences, explanations or prefixes/suffixes.
2. inputText must copy the complete user business statement exactly, including punctuation; never paraphrase or truncate it.
3. clauses must exactly match deterministic clause splitting in count, order and text. Split only at U+3002, U+FF01, U+FF1F, ASCII !, ?, U+FF1B, ASCII ; and newline; ASCII period (.) is not a terminator. Retain the terminator on the preceding clause, trim and discard empty clauses and single punctuation marks, and keep even a single letter or digit. Supply kind and targetStage; interpretation is ${canonicalNarrative ? `required, at most ${MAX_CLAUSE_INTERPRETATION_LENGTH} characters; preserve the complete meaning of this exact source clause without splitting, reordering, moving or omitting any requirement. Keep each interpretation affirmative unless the exact source clause is negative: never introduce not, cannot, never, no or without, and state independence positively (for example "a second different authenticated reviewer records the second review"). Every clause interpretation lists 1..16 declared object IDs in objectRefs, including goal, scope and observation clauses.` : 'optional, at most 200 characters'}.
4. Every source.text is a substring of inputText; every clause.text is contained in at least one source.text.
${CLAUSE_OBJECT_REFERENCE_GUIDANCE}
5. IDs start with a letter and contain only letters, digits, dot, hyphen, colon or underscore. All declaration IDs, including every scenario/trajectory step, are globally unique. Reject __proto__, prototype and constructor.
6. Declare at least one action with at least one effect. Read-only queries are queries, not actions.
7. Existing business actions belong in top-level actions[]. Option overlay.actions patches existing guard/effects/allowedRoles/inputFields, may append complete input fields {id,type,unit?,minimum?}, or declares a complete action with a new ID. Add entities, roles, capabilities or policy facts through their matching overlay collections.
8. Steps reference declared actions and only their declared input fields, including overlay-added inputs, with correctly typed values. Do not supply actorRoles; the compiler derives them.
9. Use holes:[] when no business policy remains unresolved. Each hole has 2..4 options with actual different model/behavior effects; empty or identical overlays fail.
10. Different hole choices must produce observable differences on the shared trajectory. Copy changes alone are not business holes.
11. All knowledge/query/scenario, role, capability, field and action references resolve. knowledge.factField is a declared field; query.sourceFieldId is list(record); invariant fields exist.
12. Use {"field":fieldId}, {"input":inputFieldId} and typed literals. The default integer unit is item. appendRecord applies only to list(record) field effects.
13. policyFacts.value is a boolean, safe integer or nonempty string; module.marker.readback conditions recognize boolean policy facts only.
14. Text-field default and scenario/trajectory initial may explicitly use an empty string. Other scalar values follow their type.
15. schema,inputText,clauses,title,sources,entities,actions,holes are required. Provide trajectory or nonempty scenarios. scope/notes are optional.
16. Retain unresolved business policies as holes rather than confirming them on the user's behalf. This is a proposal for later user review, installation and confirmation.
17. Keep output compact: omit unrelated example business, use short expressions and stable references, target 4500 output tokens, and never drop requirements to shorten JSON.
18. capability.targetId references an entity, not a field. A command may atomically write fields from different entities. Every hole selects a concrete first-version defaultOptionId with defaultOptionBasis. Use explicit_source with the exact quote when the user specifies the first version (for example current full shipment with partial shipment considered later); select the option matching that first-version meaning, never an alternative or example branch. Otherwise use model_assumption and explain the proposed trial choice. Option IDs and order do not imply business priority.
19. Declare queries[].businessKey={scope:stable business object ID,columns:[result-column IDs]} for history lists when the source establishes identity. Order lines may require order+line IDs; shipments may require order+batch. Technical sequence IDs cannot replace business identity. Keep mutable quantity, remainder, amount and text in payload, not keys. Omit businessKey if no reliable source-based identity is available.
For interleaved documents, persist each document's ID, unit price and remainder in its own row. Commands locate rows through explicit document IDs; map updates only matches. Do not substitute a global current document or running total. Use some for duplicates and filter/only for unique matches; check existence before reading.
20. For idempotency or duplicate detection, inspect all persisted request identities rather than only the latest one. Define which effects a repeated identity prohibits or distinguishes. notices must distinguish a same-payload retry from the same request ID with changed order/quantity. Link historical writes to document and batch identity. Distinguish quality requirements, later external validation, business configuration and environment assumptions.
21. When scope.deliveryCapabilities is nonempty, declare a matching top-level capabilities entry for every promised delivery: kind commitment.accept, targetId of the delivered entity, and an ID of the form capability.<domain>.<delivery>. Every action that delivers a promised capability must be reachable from a declared capability so the confirmed version can be scoped for release.`;

const V41_SECTION = `## Optional v4.1 Odoo Role/Presentation blocks; omission preserves the v2.1 shape
1. role.odooGroups: 1..4 real group xmlids from pinned Odoo facts. A group binds at most one AISEP role; display names and database IDs are invalid.
2. role.userType: internal|portal|public; defaults to internal. An explicit value requires odooGroups whose group closure implies the corresponding platform group, otherwise DRAFT_ROLE_USER_TYPE_MISMATCH.
3. role.privilege is an optional display label, at most 80 characters, without authorization effect.
4. role.recordRules: 0..8 {entityId,operations,scope} entries for source-declared business operations. Operations must derive from that role's action/query (read/create/update); delete is not derivable and causes DRAFT_ACCESS_DERIVATION_FAILED. scope supports {kind:"all"}, {kind:"own"|"partner",fieldId:"root text field on the same entity"}, or {kind:"allOf",clauses:[...]}; raw Odoo domains are forbidden.
An explicit same-company AND own/customer requirement must be one allOf rule. Separate rules combine with OR; adding all/own/partner for the same operation bypasses conjunction. Never infer company scope from role names, field names or profiles without source evidence.
allOf needs at least two company/own/partner clauses with root text fieldId on the same entity. company uses actor.companyIds; own actor.id; partner actor.partnerId. Row authorization may add rowField:{containerFieldId:"same-entity list(record) field",elementFieldId:"declared text column"}; retain the root fieldId. Return permission columns in queries and locate single-row commands through a stable business key. For customer scope use partner rather than own and reference the real customer field/column.
5. entity.odooModel uses only a pinned model name and participates in presentation model-chain validation. Omit it for entities without Odoo bindings.
6. presentation.odoo supports menus/actions/views/reports, at least one category, at most 16 per category and 48 total, with safe globally unique IDs. entity.odooModel must equal the model resolved from ref in the manifest (a menu uses its bound window action's model).
menus.ref is a menu xmlid; any actionRef equals the manifest-bound action. Role group closure must intersect effective visible groups inherited through parents. actions.ref is a window action, never a wrapper; its model matches the entity and roles have derived entity access; entity+variant is unique. views.ref is primary, type matches the manifest, and extension views fail DRAFT_PRESENTATION_VIEW_NOT_PRIMARY. reports.ref is a Print-bound report action, otherwise DRAFT_PRESENTATION_REPORT_UNBOUND; format matches reportType (qweb-pdf -> pdf), and role closure intersects report-visible groups.
7. Pinned-manifest validation fails closed. Missing manifest gives DRAFT_ODOO_MANIFEST_UNAVAILABLE. Never invent model/group/menu/action/view/report xmlids or claim they are configured.
8. Source-declared business record scope may use recordRules independently without Odoo bindings. Declare Odoo bindings only when the user requests them. An explicit profile deterministically injects mappable pinned bindings and ACLs after raw draft validation and before compilation, followed by strict validation.
9. This metadata is a deterministic projection. ACLs, record rules and menu visibility have not been executed in live Odoo; no summary, note or other field may claim live verification or activation.`;

const ODOO_REFERENCE_SECTION = `## Pinned Odoo facts: optional v4.1 bindings use only these offline xmlids; do not invent them or claim a live query.
Source: PINNED_ODOO_MANIFEST (schema odoo-binding-manifest/1, Odoo ${PINNED_ODOO_MANIFEST.odooVersion} / database=${PINNED_ODOO_MANIFEST.database}) with a pinned hash reproducible from this repository, not a live query.
Allowed entity.odooModel names: ${PINNED_ODOO_MANIFEST.models.join(", ")}
Allowed role.odooGroups xmlids: ${PINNED_ODOO_MANIFEST.groups.map(group => group.xmlid).join(", ")}
Menus (presentation.odoo.menus[].ref; visible groups inherit through parents):
${PINNED_ODOO_MANIFEST.menus.map(menu => '- ' + menu.xmlid + (menu.parent ? " (parent " + menu.parent + ")" : " (root)") + (menu.action ? ' → action ' + menu.action.ref : '') + (menu.groups.length ? '；groups=' + menu.groups.join(',') : '')).join('\n')}
Window actions (presentation.odoo.actions[].ref must be window):
${PINNED_ODOO_MANIFEST.actions.map(action => '- ' + action.xmlid + "(" + action.kind + (action.kind === 'window' ? ", model " + action.model : ", target " + action.target) + ")").join('\n')}
Views (presentation.odoo.views[].ref must be primary):
${PINNED_ODOO_MANIFEST.views.map(view => '- ' + view.xmlid + "(" + view.type + ", model " + view.model + ", " + view.mode + ")").join('\n')}
Reports (Print-bound actions only; format matches reportType):
${PINNED_ODOO_MANIFEST.reports.map(report => '- ' + report.xmlid + "(" + reportFormatForType(report.reportType) + ", model " + report.model + (report.bindingModel ? ", Print-bound" : ", unbound; do not reference") + (report.groups.length ? ", visible groups " + report.groups.join(',') : '') + ")").join('\n')}`;

const EXAMPLE_SECTION = `## Complete structural example: follow actual user requirements and omit unrelated business
\`\`\`json
${JSON.stringify(DRAFT_EXAMPLE)}
\`\`\``;

// This example also goes through the closed draft schema, compiler and runtime gate.
export const KEYED_DRAFT_EXAMPLE = Object.freeze({
  schema: DRAFT_SCHEMA_ID,
  title: "Repair case registration and closure",
  inputText: '维修员按工单号登记并结案，历史列出每张工单。',
  clauses: [{text: '维修员按工单号登记并结案，历史列出每张工单。', kind: 'behavior', targetStage: 'behavior'}],
  sources: [{id: 'source.user.1', kind: 'user_stated', text: '维修员按工单号登记并结案，历史列出每张工单。'}],
  entities: [{id: 'entity.case', name: "Repair case", fields: [{
    id: 'field.case.rows', name: "Case records", type: 'list',
    element: {fields: [{id: 'caseNumber', type: 'text'}, {id: 'done', type: 'bool'}]}, default: [],
  }]}],
  roles: [{id: 'role.technician', name: "Technician"}],
  actions: [
    {id: 'action.case.register', name: "Register case", entityId: 'entity.case', allowedRoles: ['role.technician'],
      inputFields: [{id: 'register.caseNumber', type: 'text'}],
      guard: {not: {hasKey: {from: {field: 'field.case.rows'}, key: {caseNumber: {input: 'register.caseNumber'}}}}},
      effects: [{fieldId: 'field.case.rows', expr: {appendRecord: {caseNumber: {input: 'register.caseNumber'}, done: {literal: {type: 'bool', value: false}}}}}]},
    {id: 'action.case.close', name: "Close case", entityId: 'entity.case', allowedRoles: ['role.technician'],
      inputFields: [{id: 'close.caseNumber', type: 'text'}],
      guard: {hasKey: {from: {field: 'field.case.rows'}, key: {caseNumber: {input: 'close.caseNumber'}}}},
      effects: [{fieldId: 'field.case.rows', expr: {updateByKey: {from: {field: 'field.case.rows'}, key: {caseNumber: {input: 'close.caseNumber'}},
        fields: {done: {literal: {type: 'bool', value: true}}}}}}]},
  ],
  holes: [],
  queries: [{id: 'query.case.history', name: "Repair case history", sourceFieldId: 'field.case.rows',
    allowedRoles: ['role.technician'], businessKey: {scope: 'entity.case', columns: ['caseNumber']}}],
  trajectory: {id: 'trajectory.case', name: "Register and close", steps: [
    {id: 'step.register', actionId: 'action.case.register', input: {'register.caseNumber': 'C-17'}},
    {id: 'step.close', actionId: 'action.case.close', input: {'close.caseNumber': 'C-17'}},
  ]},
});

const KEYED_EXAMPLE = `## Keyed persistence example: structure reference only
field.case.rows declares type:list, element.fields and default:[]. caseNumber and done are columns of this list.
Actions register and update the same list field. Query sourceFieldId references that list exactly; businessKey includes only immutable row keys. Filtered query example: "filters":[{"fieldId":"done","equals":false}] for a fixed condition, or "filters":[{"fieldId":"caseNumber","inputFieldId":"query.case.number"}] for a caller-supplied value; the two forms cannot mix on one filter and multiple filters combine with AND.
${JSON.stringify(KEYED_DRAFT_EXAMPLE)}`;

// v4.1 可选 Role/Presentation 示例：Odoo 事实（模型/组/privilege/菜单/动作/视图/报表）
// 全部由 profile.sales registry（templates/odoo-profiles.mjs）从 pinned manifest 派生，
// 本文件不硬编码任何销售 xmlid；业务内容与 v9 示例保持一致，并作为回归断言对象。
function buildSalesV41Example() {
  const facts = profileManifestFacts('profile.sales');
  const orderModel = facts.boundModels.find(entry => entry.entityId === 'order')?.odooModel ?? null;
  const role = facts.boundRoles.find(entry => entry.roleId === 'role.sales_user') ?? null;
  const matches = orderModel === null ? {menus: [], actions: [], views: [], reports: []} : {
    menus: facts.presentation.menus.filter(entry => entry.model === orderModel),
    actions: facts.presentation.actions.filter(entry => entry.model === orderModel),
    views: facts.presentation.views.filter(entry => entry.model === orderModel),
    reports: facts.presentation.reports.filter(entry => entry.model === orderModel),
  };
  const menu = matches.menus[0] ?? null;
  const action = matches.actions[0] ?? null;
  const view = matches.views[0] ?? null;
  const report = matches.reports[0] ?? null;
  return {
    schema: DRAFT_SCHEMA_ID,
    title: "Sales order role bindings and menus",
    summary: "Sales users may view and create only their own orders. Menus, actions, views and quote PDF reports bind to the Odoo sales model through a pinned manifest projection; live Odoo execution is unverified.",
    domain: 'sales',
    inputText: '销售员可以查看和新建销售订单，并按销售菜单进入报价单；只能看到自己的订单。报价单可以打印 PDF。',
    clauses: [
      {text: '销售员可以查看和新建销售订单，并按销售菜单进入报价单；', kind: 'behavior', targetStage: 'behavior'},
      {text: '只能看到自己的订单。', kind: 'policy', targetStage: 'behavior'},
      {text: '报价单可以打印 PDF。', kind: 'behavior', targetStage: 'behavior'},
    ],
    sources: [{id: 'source.user.1', kind: 'user_stated', text: '销售员可以查看和新建销售订单，并按销售菜单进入报价单；只能看到自己的订单。报价单可以打印 PDF。'}],
    entities: [{
      id: 'entity.order', name: "Sales order", ...(orderModel ? {odooModel: orderModel} : {}),
      fields: [
        {id: 'field.order.rows', name: "Order records", type: 'list', element: {fields: [{id: 'orderId', type: 'text'}, {id: 'amount', type: 'integer', unit: 'currency'}]}, default: []},
        {id: 'field.order.salesperson', name: "Sales user", type: 'text'},
      ],
    }],
    roles: [{
      id: 'role.sales', name: "Sales user",
      ...(role ? {odooGroups: [...role.odooGroups], userType: role.userType, ...(role.privilege ? {privilege: role.privilege} : {})} : {}),
      recordRules: [{entityId: 'entity.order', operations: ['read', 'create'], scope: {kind: 'own', fieldId: 'field.order.salesperson'}}],
    }],
    actions: [{
      id: 'action.order.create', name: "Create order", entityId: 'entity.order', allowedRoles: ['role.sales'],
      inputFields: [{id: 'create.orderId', name: "Order number", type: 'text'}],
      guard: {not: {hasKey: {from: {field: 'field.order.rows'}, key: {orderId: {input: 'create.orderId'}}}}},
      effects: [
        {fieldId: 'field.order.rows', expr: {appendRecord: {orderId: {input: 'create.orderId'}, amount: {literal: {type: 'integer', unit: 'currency', value: 0}}}}},
        {fieldId: 'field.order.salesperson', expr: {literal: {type: 'text', value: '当前用户'}}},
      ],
    }],
    holes: [],
    queries: [{id: 'query.order.history', name: "Order history", sourceFieldId: 'field.order.rows', allowedRoles: ['role.sales'], businessKey: {scope: 'entity.order', columns: ['orderId']}}],
    ...(menu || action || view || report ? {presentation: {odoo: {
      ...(menu ? {menus: [{id: 'presentation.menu.quotations', ref: menu.ref, entityId: 'entity.order', roles: ['role.sales'], ...(menu.boundActionRef && menu.boundActionRef === menu.windowActionRef ? {actionRef: menu.boundActionRef} : {})}]} : {}),
      ...(action ? {actions: [{id: 'presentation.action.orders', ref: action.ref, entityId: 'entity.order', variant: 'orders', mode: 'list', roles: ['role.sales']}]} : {}),
      ...(view ? {views: [{id: 'presentation.view.order.form', ref: view.ref, entityId: 'entity.order', type: view.type, primary: true}]} : {}),
      ...(report ? {reports: [{id: 'presentation.report.saleorder', ref: report.ref, entityId: 'entity.order', format: report.format, roles: ['role.sales']}]} : {}),
    }}} : {}),
    trajectory: {id: 'trajectory.sales', name: "Create an order and read its history", steps: [{id: 'step.create', label: "Create order", actionId: 'action.order.create', input: {'create.orderId': 'SO-1'}}]},
  };
}

export const V41_DRAFT_EXAMPLE = Object.freeze(buildSalesV41Example());


const V41_EXAMPLE_SECTION = `## Minimal v4.1 Role/Presentation example: use only the listed pinned xmlids and only when business needs Odoo bindings; omission preserves the v2.1 shape
\`\`\`json
${JSON.stringify(V41_DRAFT_EXAMPLE)}
\`\`\``;

/** profile 路径的示例：profile.sales 复用 v4.1 销售示例（Odoo 事实同样由 registry 派生）；
 * 其余 profile 使用 templates/profile-drafts.mjs 的确定性示例；profile.general 不提供示例。 */
export function buildProfileDraftExample(profileId) {
  const profile = resolveProfile(profileId);
  if (profile.profileId === GENERAL_PROFILE_ID) return null;
  if (profile.profileId === 'profile.sales') return structuredClone(V41_DRAFT_EXAMPLE);
  return buildProfileExampleDraft(profile.profileId);
}

/** profile 示例段（profile 路径替代 v9 的 library/v4.1 两个示例段，控制提示词预算）。 */
export function buildProfileExampleSection(profileOrId) {
  const profile = resolveProfile(profileOrId);
  const example = buildProfileDraftExample(profile.profileId);
  if (!example) {
    return [
      "## Odoo application profile: undetermined (profile.general)",
      "- No profile example or Odoo bindings are available. Draft business semantics first and retain clarification in notes or business holes.",
    ].join('\n');
  }
  return [
    "## Profile example: use only the pinned facts above; omitting optional blocks preserves the v2.1 shape.",
    '```json',
    JSON.stringify(example),
    '```',
  ].join('\n');
}

/** 仅在 profile 路径添加到 user 消息的要求。 */
function buildProfileUserInstruction(resolution) {
  if (!resolution) return null;
  const prefix = resolution.auto ? " (autoProfile: " + resolution.profileId + "; matches: " + (resolution.matched.length ? resolution.matched.join(", ") : "none") + ")" : '';
  if (resolution.profileId === GENERAL_PROFILE_ID) {
    return "6) No unique Odoo application was selected (profile.general). " + prefix + "Do not declare entity.odooModel, role.odooGroups or presentation.odoo. Retain application/object uncertainty in notes or holes and clarify before generating bindings. " + (resolution.clarification ? "Clarification: " + resolution.clarification : '');
  }
  const profile = resolveProfile(resolution.profileId);
  return "6) This entry injects Odoo profile " + profile.profileId + " (" + profile.app.label + '). ' + prefix
    + "After raw draft validation and before compilation/gates, the pipeline deterministically injects entity.odooModel, role.odooGroups, presentation.odoo and mappable ACLs from this profile pinned manifest, then validates strictly. Omit unlisted entities, roles and pages. Retain explicitly requested business recordRules; optional Odoo bindings may be omitted. Any supplied binding must use a listed model/group/menu/action/view/report; otherwise omit it and record the gap in notes. Never invent xmlids or claim live Odoo execution (V3 NOT EXECUTED / V4 NOT RUN).";
}


export function assembledDraftForRepair(draft) {
  const {inputText, sources, clauses, ...previousDraft} = draft;
  if (Array.isArray(clauses)) previousDraft.clauseKinds = clauses.map(({kind, targetStage, interpretation, objectRefs}) => ({kind, targetStage, ...(interpretation ? {interpretation} : {}), ...(objectRefs ? {objectRefs} : {})}));
  return previousDraft;
}

const REPAIR_REFERENCE_GUIDANCE = [
  "For recordRules.scope.fieldId, verify a declared root text field on the matching entityId; a list element column cannot replace it. Preserve company and own/customer clauses, root fields, rowField mappings and operations when repairing allOf. Resolve overlap between independent rules and conjunction from the original source; do not replace conjunction with independent rules.",
  "For presentation model mismatch, use entityId to find the declared entity.odooModel and compare it with ref's model in the pinned manifest. Select a semantically matching entity/ref or omit an unmappable binding.",
];

/** Declaration-owned native shapes, without the native final-draft return envelope. */
export function buildDraftDeclarationMetadataGuidance({splitProperties = false} = {}) {
  return `Shared metadata belongs inside draft in the declaration response. Every object is closed; ? marks an optional property in the shapes below, never a literal JSON key. Ordinary actions/queries/scenarios/invariants remain empty arrays here. Nested expressions are native DSL only in option overlays${splitProperties ? '.' : '; legacy trajectory is metadata owned by this stage.'}
scope: {description:string(1..500),deliveryCapabilities?:string(1..80)[0..16]}. Every promised delivery has a declared commitment.accept capability targeting its entity. notes: string(1..500)[0..8].
entities: {id,name?:string(1..80),odooModel?:pinnedModel,fields:Field[1..12]}[1..12]. Field is {id,type:integer|bool|text|list,name?:string(1..80),unit?:string(1..40),default?:typedJSON,minimum?:safeInteger,sourceIds?:sourceId[],element?:{fields:Column[]}}. Only integer permits unit/minimum; integer unit defaults to "1". A list requires element.fields and default:[]; Column is {id,type:integer|bool|text,name?:string(1..80),unit?:integerUnit}. List element IDs are local to their record. Text defaults may be empty strings (at most 2000 characters); Boolean/integer defaults match their type. Do not use minimum in element columns.
roles: {id,name?:string(1..80),odooGroups?:pinnedGroupXmlid[1..4],userType?:internal|portal|public,privilege?:string(1..80),recordRules?:Rule[0..8]}[0..8]. Rule is {entityId,operations:(read|create|update|delete)[1..4],scope:{kind:all}|{kind:own|partner,fieldId,rowField?:{containerFieldId,elementFieldId}}|{kind:allOf,clauses:[{kind:company|own|partner,fieldId,rowField?:{containerFieldId,elementFieldId}},...]}}. allOf requires at least two clauses; fields are root text fields on the same entity, optional rowField maps a same-entity list text column. Separate rules combine with OR, clauses with AND. Only source-backed rules and operations derived from actions/queries are allowed; delete is not derivable. Odoo references obey the supplied pinned manifest and selected profile.
policyFacts: {name:kebabCase(1..80),value:boolean|safeInteger|nonemptyString,sourceId?:sourceId,axisId?:registeredAxis}[0..16]. capabilities: {id,kind:commitment.accept|resource.consume|fact.observe|fact.persist|fact.promised-later-observation|quantity.conserve|external.effect,targetId?:entityId,fact?:fieldId,audience?:string(1..120)}[0..12]. References must resolve; a field fact names a persistent field.
holes: {id,kind:fragment,title:string(1..80),question:string(1..200),options:Option[2..4],sourceIds?:sourceId[],targetStage?:interaction|behavior|system,defaultOptionId:optionId,defaultOptionBasis:Basis}[0..8]. Basis is {kind:explicit_source|model_assumption,sourceRefs:sourceId[1..8],rationale:string(1..300),quote?:exactSourceText}. explicit_source requires quote occurring verbatim in a referenced user_stated source and the original inputText; use it when the user selects the first-version policy. Otherwise use model_assumption with a concrete reasoned trial choice, without claiming user adoption. defaultOptionId names one of this hole's actual options. Preserve an explicit first-version selection; option order never implies priority.
Option is {id,label:string(1..60),consequence:string(1..300),overlay:Overlay}. Overlay permits only entities,roles,capabilities,policyFacts,actions. Each option must cause an actual distinct observable structural/behavior change on a shared path; empty or identical overlays and wording-only differences fail. Overlay entities (at most 4) permit {id,name?,fields?:Field[0..12]}; new entities require fields. Overlay fields use Field without sourceIds and may patch fields or add valid declarations. Overlay roles (at most 8) permit only {id,name?}; capabilities (at most 12) and policyFacts (at most 16) use their native shapes above. Never invent independent IDs that conflict across holes.
Overlay actions (at most 8) permit {id,guard?:nativeExpression|null,effects?:{fieldId,expr:nativeExpression}[1..12],allowedRoles?:roleId[0..16],inputFields?:(existingInputId|Input)[0..16]}. Existing action patches cannot redeclare name/entityId/sourceRefs. New action IDs require entityId,inputFields,effects and permit name:string(1..80),sourceRefs:sourceId[] plus the patch properties. Input is {id,type:integer|bool|text,name?:string(1..80),unit?:integerUnit(1..40),minimum?:safeInteger}; no default/sourceIds/element. Input IDs are globally unique; reused input declarations retain identical type/unit/minimum. Effect field IDs are distinct. Only integer inputs permit unit/minimum. Overlay guards are Boolean; effects match target types. Preserve the complete native expressions and source references.
knowledge: ({module:module.marker.readback,factField:fieldId,audience?:string(1..120)}|{module:module.resource.commitment,holeId,commitmentCapabilityId,resourceCapabilityId})[0..3]. factField resolves to a persistent field; commitment knowledge names a behavior-stage fragment hole and actual declared capabilities.
qualities: {id,text:string(1..800),sourceIds:sourceId[1..8],target:{metric:string(1..100),operator:eq|lt|lte|gt|gte,value:safeInteger,unit:string(1..40)},condition:string(1..2000),verification:{method:measurement|test|inspection,procedure:string(1..2000)},validationStage:stage.system-validation|stage.behavior}[0..32]. condition retains the original environment, dataset, workload and concurrency. procedure retains the actual load script, measurement steps and required evidence; never substitute a vague promise of later validation. Every source quality clause has a grounded measurable quality declaration. A quality target is a verification obligation, never proof of observed runtime performance.
${splitProperties ? '' : "Legacy trajectory: {id?:safeId,name:string(1..80),initial?:{persistentFieldId:typedJSON},steps:Step[1..8]}. Step is {id,actionId,input:{inputFieldId:typedScalar},label?:string(1..80),actorId?:fixtureIdentity(1..4000),expect:{status:allowed|denied,state?:{persistentFieldId:exactJSON},worldUnchanged?:true,notices?:string(1..4000)[0..8],distinctNoticesFrom?:earlierStepId}}. Never include actorRoles. Calls resolve against planned base/overlay actions with exact typed inputs. Denials require worldUnchanged:true; at least one successful path from declared defaults asserts persistent post-state. trajectory and nonempty scenarios are mutually exclusive, so reserve no scenario IDs for a sole legacy trajectory. New normal generation prefers planned scenarios in behavior units. Preserve a supplied legacy trajectory exactly during protected repair.\n"}presentation: {odoo:{menus?:{id,ref,entityId?,roles?:roleId[],actionRef?}[],actions?:{id,ref,entityId,variant?:string(1..40),mode?:list|form|kanban,roles?:roleId[],queryId?}[],views?:{id,ref,entityId,type:list|form,primary:true}[],reports?:{id,ref,entityId,format:pdf|html|text,roles?:roleId[]}[]}}. At least one category; at most 16 entries/category and 48 total. All refs are pinned real xmlids; entity/model/role/query references resolve, menus use their bound action and views are primary. Profile finalization owns binding injection; this metadata cannot claim live platform execution.
configConditions: {id,axisId:registeredAxis,enabled:boolean,sourceIds?:sourceId[],invariantIds?:plannedInvariantId[],actionIds?:plannedActionId[],entityIds?:entityId[],fieldIds?:fieldId[],note?:string(0..300)}[0..16]. One condition per axis. Registered axes only: ${CONFIG_AXIS_IDS.join('|')}. Do not invent platform configuration facts. References name actual declarations or planned behavior IDs.
dslVersion may preserve aisep-dsl/1 or aisep-dsl/2; a generation contract requires aisep-dsl/2. generation is {schema:aisep-draft-generation/1,profileId:string(1..120),bindingPolicy:required|not-applicable,bindingSource?:injected|model-declared,evidence?:{v3?:EXECUTED|NOT EXECUTED|NOT RUN,v4?:EXECUTED|NOT EXECUTED|NOT RUN},bindingNotApplicableReason?:string(1..400)}. Preserve trusted prior generation metadata; new binding finalization and execution evidence remain server-owned. Never manufacture EXECUTED evidence.
${splitProperties ? `The server assembles exact source properties. Return one clauseKinds record per exact transcript clause in original order. Each record contains kind (${DRAFT_CLAUSE_KINDS.join('|')}), targetStage (interaction|behavior|system), a nonempty English interpretation up to ${MAX_CLAUSE_INTERPRETATION_LENGTH} characters, and objectRefs with 1..16 distinct planned DSL object IDs. Omit the text field.` : `Source properties remain exact and stage-owned: inputText is 1..20000 characters; sources is {id?:safeId,kind:user_stated|user_answer|feedback|imported|illustrative_policy|environment|knowledge,text:string(1..4000)}[1..8]. Explicit clauses is {text:string(1..2000),kind:behavior|policy|observation|quality|exception|scope|goal|example|interaction_request|unknown,targetStage?:interaction|behavior|system,interpretation?:string(0..${MAX_CLAUSE_INTERPRETATION_LENGTH}),objectRefs?:safeId[1..16]}[]. Compact source assembly uses clauseKinds with the same kind/targetStage/interpretation/objectRefs, without text. The stage's nativeOptions and clauseOrder decide which source form to return. Do not synthesize reference material as user evidence.`}
${splitProperties ? 'Leave presentation translations and transport helpers to the server.' : "Only when nativeOptions.canonicalNarrative is true, optional draft.presentationTranslations is {locale:\"zh-CN\",entries:[{text:\"exact English narrative field value\",translation:\"Chinese display translation\"}]} with at most 800 entries. It is a display resource for this stage's owned prose; copy original English values exactly and exclude source excerpts/literal business data. Native preprocessing owns stripping this resource. Do not add it beside the declaration envelope's schema/draft/units. Transport-only helper properties such as sliceBindings require their separately supplied native context and are not metadata to invent in this assignment."}`;
}
export const DRAFT_DECLARATION_METADATA_GUIDANCE = buildDraftDeclarationMetadataGuidance();

/** Semantic fragments shared with decomposed Modeling, excluding return schemas and examples. */
export function buildDraftSemanticGuidance({profileId = null, declarationOverlays = false, splitProperties = false} = {}) {
  const profile = profileId === null || profileId === undefined ? null : resolveProfile(profileId);
  return [declarationOverlays ? DSL_SECTION : `${DSL_ACTOR_GUIDANCE}\n${DSL_TYPE_RULES}`,
    splitProperties ? buildStructuralSection({splitProperties}) : STRUCTURAL_SECTION, V41_SECTION, buildVersionHardGateSection(),
    profile ? buildProfileOdooReferenceSection(profile) : ODOO_REFERENCE_SECTION,
    ...REPAIR_REFERENCE_GUIDANCE, CANONICAL_ENGLISH_DSL_GUIDANCE,
    'Imported materials remain separate frozen reference sources. Preserve applicable rules, exact source IDs, units, conditions and exceptions. A request to apply a standard does not establish company adoption, physical facts or human approval; retain provenance and every requested source-backed criterion.',
    ...(declarationOverlays ? [CLAUSE_OBJECT_REFERENCE_GUIDANCE] : [])].join('\n\n');
}

function assembledRepair(repair) {
  const {previousRaw, diagnostics} = repair;
  try {
    return {previousDraft: assembledDraftForRepair(JSON.parse(previousRaw)), diagnostics};
  } catch {
    return {...(previousRaw ? {previousResponse: previousRaw} : {}), diagnostics};
  }
}

export function buildSystemPrompt({compact = false, profileId = null, canonicalNarrative = false} = {}) {
  const profile = profileId === null || profileId === undefined ? null : resolveProfile(profileId);
  if (!profile) {
    // 默认路径使用通用提示和固定 manifest，不注入特定应用 profile。
    return [
      "You draft AISEP requirements-space domain JSON from the original user business statement for deterministic validation.",
      `Prompt version: ${PROMPT_VERSION}`,
      '',
      "Propose a draft only. The existing deterministic engine decides typing, materialization, obligation closure and stage readiness. Self-declared success has no authority; return only draft JSON.",
      '',
      buildSchemaSection(canonicalNarrative),
      '',
      DSL_SECTION,
      '',
      STRUCTURAL_SECTION,
      '',
      buildRulesSection(canonicalNarrative),
      '',
      V41_SECTION,
      '',
      buildVersionHardGateSection(),
      '',
      ODOO_REFERENCE_SECTION,
      '',
      compact ? KEYED_EXAMPLE : EXAMPLE_SECTION,
      '',
      V41_EXAMPLE_SECTION,
      '',
      "Return exactly one JSON object matching the schema.",
    ].join('\n');
  }
  // profile 路径（opt-in）：只注入该 profile 的固定事实 + profile 示例，替换全局 manifest 白名单。
  return [
    "You draft AISEP requirements-space domain JSON from the original user business statement for deterministic validation.",
    `Prompt version: ${PROMPT_VERSION} (profile extension ${PROFILE_PROMPT_EXTENSION})`,
    '',
    "Propose a draft only. The existing deterministic engine decides typing, materialization, obligation closure and stage readiness. Self-declared success has no authority; return only draft JSON.",
    '',
    buildSchemaSection(canonicalNarrative),
    '',
    DSL_SECTION,
    '',
    STRUCTURAL_SECTION,
    '',
    buildRulesSection(canonicalNarrative),
    '',
    V41_SECTION,
    '',
    buildVersionHardGateSection(),
    '',
    buildProfileOdooReferenceSection(profile),
    '',
    buildProfileExampleSection(profile),
    '',
    "Return exactly one JSON object matching the schema.",
  ].join('\n');
}

/**
 * 构建起草对话消息。修复回合沿用同一 system prompt，并在 user 消息中附上
 * 上一轮输出与确定性诊断，要求“只输出完整修正 JSON”。
 *
 * @param {{text:string, repair?:{previousRaw?:string, diagnostics?:Array<{code:string,message:string,path?:string}>}|null}} options
 * @returns {Array<{role:string, content:string}>}
 */
/** 把来源包内可引用的来源 ID 渲染成提示里的白名单（kind 决定“用户原话 / 材料 / 固定参考”）。 */
export function sourceBundlePromptLines(sourceBundle) {
  if (!sourceBundle || typeof sourceBundle !== 'object') return null;
  const lines = [];
  for (const item of Array.isArray(sourceBundle.userMessages) ? sourceBundle.userMessages : []) {
    lines.push('- ' + item.id + ": original user statement (kind=user_stated; quote verbatim)");
  }
  for (const item of Array.isArray(sourceBundle.userMaterials) ? sourceBundle.userMaterials : []) {
    lines.push('- ' + item.id + (verifiedKnowledgeMaterial(item)
      ? ": selected Knowledge reference \"" + item.name + "\" (kind=knowledge; reference or proposed default only, never a user statement)"
      : ": original material \"" + item.name + "\" (kind=imported; quote verbatim)"));
  }
  for (const item of Array.isArray(sourceBundle.knowledge) ? sourceBundle.knowledge : []) {
    lines.push('- ' + item.id + ": pinned reference \"" + item.title + "\" (kind=knowledge, version " + item.version + "; reference or proposed default only, never a user statement)");
  }
  if (!lines.length) return null;
  const profile = sourceBundle.profile;
  return "Server-frozen source bundle for this turn (hash " + String(sourceBundle.hash ?? '').slice(0, 12) + '...):\n' + lines.join('\n')
    + (profile ? "\nCase reference: " + profile.id + " (" + profile.version + ', pinned manifestHash ' + String(profile.manifestHash).slice(0, 12) + '...). ' : '')
    + "\nReference only the listed IDs. User-source text must quote the original exactly; pinned reference text must match the bundle. Knowledge supplies references, proposed defaults and constraints. Policies such as full/partial shipment, shortages and visibility require user statements or adopted decisions; never relabel knowledge as user_stated.";
}

export function buildDraftMessages({text, repair = null, assembleSources = false, sliceContext = null, normContext = null, profileId = null, autoProfile = false, sourceBundle = null, canonicalNarrative = false} = {}) {
  const original = String(text ?? '').trim();
  // profile 注入是 opt-in：仅当显式 profileId 或 autoProfile=true 时解析。
  const resolution = profileId !== null && profileId !== undefined
    ? {profileId: resolveProfile(profileId).profileId, auto: false, matched: [], clarification: null}
    : autoProfile ? {...selectProfile(original), auto: true} : null;
  const activeProfileId = resolution ? resolution.profileId : null;
  const profileInstruction = buildProfileUserInstruction(resolution);
  const messages = [{role: 'system', content: buildSystemPrompt({compact: assembleSources, profileId: activeProfileId, canonicalNarrative})}];
  const englishContract = () => ({role: 'system', content: ENGLISH_DSL_PROMPT
    + '\nExact source clause order: ' + JSON.stringify(splitInputClauses(original).map(({text: clause}) => clause))});
  if (assembleSources) {
    const bundleLines = sourceBundlePromptLines(sourceBundle);
    if (bundleLines) messages.push({role: 'system', content: bundleLines});
    messages.push({role: 'system', content: `The compiler preserves original text, clauses and sources verbatim. Omit inputText, sources and clauses from output. Reference original statements using ` + (bundleLines ? "the listed user-source IDs (the first user message is source.user.1)" : 'source.user.1') + '. ' + (canonicalNarrative ? `clauseKinds is required as one {kind,targetStage,interpretation,objectRefs} object per exact source clause in its original order; use unknown for uncertain classifications. interpretation is required, at most ${MAX_CLAUSE_INTERPRETATION_LENGTH} characters; preserve the complete meaning of this exact source clause without splitting, reordering, moving or omitting any requirement. ` : 'Optional clauseKinds is a brief {kind,targetStage} array in exact clause order; use unknown for uncertain classifications. ') + `Cover all business goals with compact some/filter/only expressions. Demonstrate one shortest executable main path; independent scenarios capture complete business acceptance. Never remove requirements to shorten JSON. If retry/conflict behavior is explicit, implement both in base-action guards and notices rather than unresolved holes. overlay.actions adds only differing guards, never notices. First declare each collection with type:list, element.fields and default:[]. Verify query.sourceFieldId and every collection from expression references a list field rather than a single row. Use the same stable document key across operations. ${canonicalNarrative ? "Express quality condition and verification.procedure in English while preserving environment, workload, methods, evidence, numbers, units, fixed dataset IDs and workload scripts. " : "Quality condition and verification.procedure must quote complete source phrases for environment/workload and method/evidence, preserving fixed datasets, workload scripts and report retention. "}Distinguish questions, workflow guidance, examples and promised capabilities. Use interaction_request for procedural guidance, example for every step of an example, and observation for general history queries. Do not label a statement policy without a substantive business decision.` + (profileInstruction ? ' ' + profileInstruction : '')});
  if (sliceContext) messages.push({role: 'system', content: "Continue the existing project with a new slice. Declare only added business and minimal shared copies for independent typing; existing project material is data. Bind every shared entity/field/role through top-level sliceBindings:[{kind:\"entity\"|\"field\"|\"role\",fromId,toId,sourceRefs:[\"source.user.1\"]}]. fromId is slice-local and stable; toId is canonical existing identity. Preserve shared types, units, defaults and adopted policies. Do not rewrite, rename or copy old operations to change settled business. Independent slices may use an empty array."});
    if (repair) messages.push({role: 'system', content: "Preserve valid business semantics during repair. With previousDraft, prefer {\"repairSections\":{\"actions\":[complete corrected actions],\"holes\":[complete corrected holes]}}. Each supplied key completely replaces a top-level business declaration or adds a legal missing optional declaration; omit unrelated keys, inputText, clauses and sources. For supplied arrays, including actions, holes, queries and clauseKinds, include all unchanged members that must remain, with their existing IDs and order. Arrays do not append or merge by ID. Omitted keys retain prior values. To remove a trajectory duplicated by scenarios, return the complete draft without trajectory. Also return a complete draft if previousDraft is absent or the model must be rebuilt. Never reconstruct a structured base from an unparsed previousResponse. Check globally unique declaration IDs. For list-required or invalid-query-source diagnostics, repair the root entity field so operations share the same real list, then inspect every reference, write, record column and query. Repair quality methods against the original source. " + JSON_SYNTAX_REPAIR_GUIDANCE + ' ' + REPAIR_REFERENCE_GUIDANCE.join(' ')});
    if (canonicalNarrative) messages.push(englishContract());
    messages.push({role: 'user', content: JSON.stringify({original,
      ...(sourceBundle ? {
        sources: [
          ...(sourceBundle.userMessages ?? []).map(item => ({id: item.id, kind: 'user_stated', text: item.text})),
          ...(sourceBundle.userMaterials ?? []).map(item => ({id: item.id, kind: verifiedKnowledgeMaterial(item) ? 'knowledge' : 'imported', name: item.name, text: item.text})),
          ...(sourceBundle.knowledge ?? []).map(item => ({id: item.id, kind: 'knowledge', title: item.title, version: item.version, text: item.text})),
        ],
      } : {}),
      ...(sliceContext ? {existingProject: sliceContext} : {}),
      ...(repair ? assembledRepair(repair) : {})})});
    return messages;
  }
    if (normContext) messages.push({role: 'system', content: "Template defaults apply only when unspecified by the user. User statements prevail; cite the template ID and clause title for adopted defaults, and resolve conflicts in favor of the user:\n" + String(normContext).slice(0, 12000)});
  if (canonicalNarrative) messages.push(englishContract());
  if (!repair) {
    messages.push({
      role: 'user',
      content: [
        "Draft requirements-space JSON from the original business statement below.",
        "Mandatory requirements:",
        "1) Copy the statement exactly into inputText without paraphrasing, punctuation changes or truncation.",
        "2) Split clauses only at U+3002, U+FF01, U+FF1F, ASCII !, ?, U+FF1B, ASCII ; and newline; ASCII period (.) is not a terminator. Retain terminators on preceding clauses, trim, discard empty clauses and single punctuation marks, and keep even a single letter or digit, and supply kind/targetStage.",
        "3) Every source.text is a substring of inputText; every clause.text is contained in at least one source.text.",
        "4) Retain unresolved business choices in holes; use an empty array for explicit policies. Return JSON only.",
        "5) Declare role.recordRules for explicit source-based record scope. Declare Odoo group/model/menu/action/view/report bindings only when requested; use pinned facts and never invent xmlids.",
        ...(profileInstruction ? ['', profileInstruction] : []),
        '',
        "Original business statement begins; copy exactly into inputText:",
        '---',
        original,
        '---',
        "Original business statement ends.",
        '',
        "Return only the draft JSON object.",
      ].join('\n'),
    });
    return messages;
  }
  const diagnostics = Array.isArray(repair.diagnostics) ? repair.diagnostics : [];
  const previousRaw = typeof repair.previousRaw === 'string' ? repair.previousRaw : '';
  const clippedPrevious = previousRaw.length > 24000 ? `${previousRaw.slice(0, 24000)}
... (previous output truncated)` : previousRaw;
  const diagnosticLines = diagnostics.length
    ? diagnostics.slice(0, 64).map((diagnostic, index) => {
      const code = typeof diagnostic?.code === 'string' ? diagnostic.code : 'DRAFT_UNKNOWN';
      const path = typeof diagnostic?.path === 'string' && diagnostic.path ? ` path=${diagnostic.path}` : '';
      const message = typeof diagnostic?.message === 'string' ? diagnostic.message : '';
      return `${index + 1}. [${code}]${path} ${message}`.trim();
    }).join('\n')
    : "(No readable deterministic diagnostic was returned. Inspect JSON structure, references and types.)";
  messages.push({
    role: 'user',
    content: [
      "The previous draft failed deterministic validation. Return the complete corrected draft JSON using the diagnostics below, without explanation or a patch-only response.",
      '',
      "Original statement: copy it exactly to inputText and derive clauses:",
      '---',
      original,
      '---',
      '',
      "Previous output (JSON text):",
      '---',
      clippedPrevious || "(empty)",
      '---',
      '',
      "Deterministic diagnostics (unchanged code, path and message):",
      diagnosticLines,
      '',
      "Repair requirements:",
      "- Match inputText exactly to the original statement. Match clauses to deterministic splitting in order, count and text, with kind and targetStage on each.",
      "- Each source.text is an inputText substring and covers each clause.text through at least one source. Apply this to DRAFT_SOURCE_NOT_VERBATIM, DRAFT_SOURCE_CLAUSES_MISMATCH, DRAFT_SOURCE_COVERAGE_INCOMPLETE and DRAFT_INPUT_TEXT_MISMATCH.",
      "- Use only schema fields; resolve all action/hole/trajectory/query/scenario/knowledge references. Every hole overlay must change the model.",
      "- For DRAFT_OVERLAY_NEW_ACTION_UNSUPPORTED or action merge errors, declare complete actions at top level. overlay.actions patches existing actions or declares complete new entityId/inputFields/effects.",
      "- For DRAFT_SCHEMA_INVALID, text default/initial may be \"\"; other values follow their type.",
      '- For DRAFT_JSON_INVALID, ' + JSON_SYNTAX_REPAIR_GUIDANCE,
      "- Different options of one hole may use the same policyFact name; the compiler namespaces them. JSON must not contain comments or concatenated strings.",
      "- Omit actorRoles from draft steps; policyFacts.value is a boolean, safe integer or nonempty string.",
      "- For DRAFT_ODOO_MANIFEST_UNAVAILABLE, DRAFT_ODOO_REF_*, DRAFT_ROLE_*, DRAFT_ACCESS_* or DRAFT_PRESENTATION_* use only pinned Odoo facts. Omit unmappable optional v4.1 blocks rather than inventing xmlids.",
      ...(profileInstruction ? [profileInstruction] : []),
      ...REPAIR_REFERENCE_GUIDANCE.map(rule => '- ' + rule),
      "Return only the complete corrected JSON object.",
    ].join('\n'),
  });
  return messages;
}


