import {operationClauses} from '../../../knowledge/operation-topics.mjs';
import {includesSearchTerm} from '../../../knowledge/search-terms.mjs';
import {templateTopicScore,retrievalIntent} from '../../knowledge/template-aliases.mjs';
import {parseClauses} from '../../knowledge/catalog.mjs';
// Lightweight RAG over the 59 engineering templates: clause-level BM25, no external deps.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createTemplateStore} from '../../../dsl/template-store.mjs';
import {readPublishedTemplateOverlay} from '../../../template-maintenance.mjs';

const SCHEMA = 'aisep-template-rag/1';
const sha256 = text => createHash('sha256').update(text).digest('hex');
const STOP = new Set(['the','and','for','with','that','this','from','into','are','was','were','has','have','not','but','you','your','our','its','can','will','should','must','may','all','any','use','using','when','where','which','how','what']);
const LEXICON = [
  ['采购', ['procurement', 'purchase']],
  ['报销', ['reimbursement', 'expense']],
  ['质检', ['quality', 'inspection', 'evidence']],
  ['检测', ['inspection', 'assessment', 'observation']],
  ['复核', ['human', 'review', 'judgment']],
  ['不确定', ['unknown', 'uncertain', 'default']],
  ['最多', ['limit', 'boundary', 'validation']],
  ['上限', ['limit', 'boundary', 'validation']],
  ['未定', ['unknown', 'clarification']],
  ['没定', ['unknown', 'clarification']],
  ['发货', ['shipment', 'shipping', 'dispatch', 'delivery']],
  ['收货', ['receiving', 'receipt', 'inbound']],
  ['补货', ['replenish', 'restock', 'inventory']],
  ['库存', ['inventory', 'stock', 'warehouse']],
  ['查询', ['query', 'history', 'search', 'report']],
  ['历史', ['history', 'audit', 'log']],
  ['应收', ['receivable', 'invoice', 'billing', 'financial']],
  ['应付', ['payable', 'invoice', 'financial']],
  ['财务', ['financial', 'finance', 'accounting']],
  ['客户', ['customer', 'client']],
  ['账期', ['term', 'due', 'payment']],
  ['封签', ['seal', 'seal number', 'seal register']],
  ['操作人', ['operator', 'user', 'audit', 'actor']],
  ['重复', ['duplicate', 'idempotent', 'retry']],
  ['提交', ['submit', 'request', 'idempotency']],
  ['扣库存', ['stock', 'deduct', 'decrement']],
  ['权限', ['permission', 'role', 'access', 'authorization']],
  ['有权', ['permission', 'authorization', 'role']],
  ['查看', ['view', 'query', 'read']],
  ['审批', ['approval', 'approve', 'workflow']],
  ['职责分离', ['separation', 'duties', 'role', 'approval']],
  ['对账', ['reconciliation', 'reconcile', 'ledger']],
  ['批次', ['batch', 'lot']],
  ['追溯', ['trace', 'traceability', 'audit']],
  ['退货', ['return', 'refund']],
  ['原因', ['reason', 'cause']],
  ['订单', ['order', 'sales']],
  ['接单', ['order', 'accept', 'sales']],
  ['发货历史', ['shipment', 'history', 'query']],
];
const TEMPLATE_HINTS = [
  [/采购|\bprocurement\b/iu, 'procurement_approval', 28],
  [/报销|\breimbursement\b/iu, 'expense_reimbursement', 28],
  [/质检|ecoatm|phone\s+(?:quality\s+)?inspection/iu, 'compliance_evidence', 18],
  [/发货|补货|库存|仓储|物流/, 'inventory_management', 18],
  [/应收|财务|对账|发票/, 'financial_reporting', 20],
  [/封签|合规|质量|证据/, 'compliance_evidence', 18],
  [/权限|有权|审计|角色权限|授权/, 'security_review', 14],
  [/订单|接单|审批|流程/, 'enterprise_workflow_app', 16],
  [/退货|退款/, 'inventory_management', 16],
  [/客户|会员|crm/, 'crm_workflow', 8],
  [/历史|查询|报表|台账/, 'data_model', 10],
];

function hintedTemplates(query) {
  const text = String(query || '');
  const weights = new Map();
  for (const [pattern, template, weight] of TEMPLATE_HINTS) {
    if (pattern.test(text)) weights.set(template, Math.max(weights.get(template) || 0, weight));
  }
  return weights;
}

function sectionBonus(title) {
  const value = String(title || '');
  if (/^decision rules$/i.test(value)) return 10;
  if (/^boundary check|^change review|^worked example/i.test(value)) return 5;
  if (/gap checks|audit traceability/i.test(value)) return 3;
  if (/^delivery evidence$/i.test(value)) return -7;
  if (/ppt table|references|position in aisep/i.test(value)) return -8;
  return 0;
}

function expandQuery(query) {
  const text = String(query || '').toLowerCase();
  const terms = [];
  for (const [zh, en] of LEXICON) if (text.includes(zh)) terms.push(...en);
  const english = text.match(/[a-z][a-z0-9._-]*/g) || [];
  terms.push(...english.filter(word => word.length > 1 && !STOP.has(word)));
  return [...new Set([...tokenize(query), ...terms])];
}

function tokenize(text) {
  const value = String(text || '').toLowerCase();
  const tokens = [];
  const chunks = value.match(/[a-z0-9][a-z0-9._-]*|[\u4e00-\u9fff]+/g) || [];
  for (const chunk of chunks) {
    if (/^[\u4e00-\u9fff]+$/.test(chunk)) {
      if (chunk.length === 1) tokens.push(chunk);
      else for (let index = 0; index < chunk.length - 1; index++) tokens.push(chunk.slice(index, index + 2));
    } else if (chunk.length > 1 && !STOP.has(chunk)) tokens.push(chunk);
  }
  return tokens;
}

function categoryOf(raw) {
  return /^- Category: (.+)$/m.exec(raw)?.[1]?.trim() || '';
}

// Retain previous RAG identities for existing pinned references during the transition.
function legacyId(id,title,n) {
  const key = title.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-|-$/g, '') || 'section';
  return `${id}:${key}${n ? '-'+n : ''}`;
}

export function createTemplateRagIndex({templateStore = createTemplateStore(), dataRoot} = {}) {
  const registry = templateStore.readRegistry();
  const documents = [];
  const titles = new Map();
  for (const asset of registry.templates) {
    const file = path.join(templateStore.root, asset.path);
    let raw = '';
    const overlay = dataRoot ? readPublishedTemplateOverlay(dataRoot, asset.id) : null;
    try { raw = overlay?.content ?? fs.readFileSync(file, 'utf8'); } catch { continue; }
    const sourceHash = sha256(raw);
    const category = categoryOf(raw);
    titles.set(asset.id, overlay?.title ?? asset.title);
    for (const [n,clause] of parseClauses(asset.id, raw).entries()) {
      const title = overlay?.title ?? asset.title;
      const titleText = [title, category, clause.title].join(' ');
      const bodyText = [title, category, clause.title, clause.text].join(' ');
      const tokens = tokenize(bodyText);
      if (!tokens.length) continue;
      documents.push({templateId: asset.id, templateTitle:title, templateVersion:overlay?.version ?? 'registered',
        sourceHash, registeredHash:asset.sourceHash, sourcePath:asset.path,
        sourceState:overlay ? 'published-working-copy' : 'registered-source',
        category, clauseId: clause.id, legacyClauseId:legacyId(asset.id,clause.title,n), excerptHash:sha256(clause.text),
        title: clause.title, text: clause.text, tokens, titleTokens: new Set(tokenize(titleText)), length: tokens.length});
    }
  }
  const df = new Map();
  for (const doc of documents) for (const token of new Set(doc.tokens)) df.set(token, (df.get(token) || 0) + 1);
  const avgLength = documents.reduce((sum, doc) => sum + doc.length, 0) / Math.max(1, documents.length);

  function search(query, {limit = 5, hybrid = true} = {}) {
    const intent=hybrid?retrievalIntent(query):{text:String(query),excluded:[]};
    const text=intent.text.trim();
    const terms = hybrid ? expandQuery(text) : tokenize(text);
    if (!terms.length) return [];
    const distinct = new Set(terms);
    const hinted = hybrid ? hintedTemplates(text) : new Map();
    const operations = hybrid ? operationClauses(text) : new Set();
    const topics = new Map();
    if (hybrid) for (const [id,title] of titles) {
      const score=templateTopicScore(id,title,text);
      if(score)topics.set(id,score);
    }
    for (const doc of documents) if (operations.has(doc.clauseId) && !topics.has(doc.templateId)) topics.set(doc.templateId, 0);
    const N = documents.length;
    const k1 = 1.2, b = 0.75;
    const scored = documents.map(doc => {
      // A thread reference covers both posts and replies. Leave it out when
      // replies were explicitly excluded, while keeping other web suggestions.
      if(intent.excluded.includes('replies')&&doc.clauseId==='web_application:posts-and-replies')return {score:0};
      let score = 0, matches = 0;
      if (hybrid && /^(?:aisep usage|ppt table|position in aisep)$/i.test(doc.title)) return {score:0};
      for (const term of distinct) {
        let tf = 0;
        for (const token of doc.tokens) if (token === term) tf++;
        if (!tf) continue;
        if (term.length >= 4) matches++;
        const idf = Math.log(1 + (N - (df.get(term) || 0) + 0.5) / ((df.get(term) || 0) + 0.5));
        score += idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * doc.length / avgLength));
        if (doc.titleTokens.has(term)) score += idf * 0.8;
      }
      // A lone shared word is weak evidence beside a matching operation or title.
      // Keep literal search available, and retain independently requested topics.
      if (hybrid && topics.size && !topics.has(doc.templateId) && !hinted.has(doc.templateId)
          && doc.sourceState !== 'published-working-copy' && matches < 2) return {score:0};
      if (hybrid && text.length >= 2 && includesSearchTerm(doc.text.toLowerCase(),text.toLowerCase())) score += 60;
      if (operations.has(doc.clauseId)) score += 56;
      const direct = topics.get(doc.templateId) ?? 0;
      if (direct || score > 0) score += Math.max(direct, hinted.get(doc.templateId) ?? 0);
      if (hybrid && score > 0) score += sectionBonus(doc.title);
      return {...doc, tokens: undefined, titleTokens: undefined, score};
    }).filter(item => item.score > 0).sort((a, b) => b.score - a.score);
    // Do not let four clauses from a single topic hide another requested operation.
    if(hybrid && topics.size>1) {
      const leaders = new Map();
      for(const item of scored)if(topics.has(item.templateId)&&!leaders.has(item.templateId))leaders.set(item.templateId,item);
      const strongest = new Set([...leaders.values()].slice(0,Math.min(3,limit)));
      for (const item of strongest) item.topicLeader = true;
      scored.sort((a,b)=>Number(strongest.has(b))-Number(strongest.has(a)));
    }
    const seen = new Set();
    const results = [];
    for (const item of scored) {
      const key = item.templateId + ':' + item.title;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(item);
      if (results.length >= limit) break;
    }
    return results;
  }
  return {schema: SCHEMA, documentCount: documents.length, templateCount: registry.templates.length, search};
}

export function buildRagMaterial(results, query) {
  if (!Array.isArray(results) || !results.length) return null;
  const selected = [], omitted = [];
  const lines = ['# Retrieved template defaults', '',
    'Use these references only for applicable engineering details the user left open. Examples, values and file names are illustrative.',
    'Explicit decisions take priority. Surface conflicts, preserve missing business facts and never infer approval.',
    'Record the template, clause, version and content hash. Keep unresolved facts unknown. Show proposed defaults for prototype review before adoption.',
    'Query: ' + String(query || '').slice(0, 200), ''];
  for (const item of results.slice(0, 4)) {
    const block = ['## ' + item.templateTitle + ' · ' + item.title,
      'Template: ' + item.templateId + ' | Clause: ' + item.clauseId,
      'Version: ' + (item.templateVersion ?? 'registered') + ' | Source SHA-256: ' + (item.sourceHash ?? 'unavailable'),
      'Excerpt SHA-256: ' + (item.excerptHash ?? sha256(item.text || '')), String(item.text || ''), ''];
    if ([...lines, ...block].join('\n').length > 4000) {
      omitted.push({templateId:item.templateId, clauseId:item.clauseId, reason:'complete-clause-exceeds-budget'});
      continue;
    }
    selected.push({...item});
    lines.push(...block);
  }
  if(!selected.length)return null;
  const ids = selected.map(item => item.templateId).filter((id, index, list) => list.indexOf(id) === index).slice(0, 2);
  const text = lines.join('\n');
  return {name:'template-norms-rag-' + ids.join('-') + '.md', text, results:selected, omitted, prompt:text};
}

export const isTemplateNormMaterialName = name => typeof name === 'string'
  && (name.startsWith('template-norms-') || name.startsWith('模板规范'));
