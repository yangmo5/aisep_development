// Offline only. Project a review checklist from the same revision as the
// renderer and trial. This module is never imported by Studio or the matcher.
import {isDeepStrictEqual as equal} from 'node:util';
import {selectPractices} from '../../agent-v1/server/knowledge/practices.mjs';
import {workingIdentity} from '../../agent-v1/server/requirements/space/hci/governance.mjs';
import {permitsTrialRole} from '../../agent-v1/server/requirements/space/hci/trial-flow.mjs';
import {requestedEffects, validEffects} from '../../agent-v1/server/requirements/space/presentation-effects.mjs';
import {collectionMatches} from '../../agent-v1/ui/studio/collection-prototype.js';
import * as renderer from '../../agent-v1/ui/studio/prototype-effects.js';
import candidate from './1.2.0.json' with {type: 'json'};

export function reviewCollection({plan, space, trial}) {
  const capabilities = [], comparisons = [];
  const report = {status: 'review-only', capabilities, comparisons, gaps: []};
  const unavailable = reason => ({...report, gaps: [reason]});
  if (space.id !== 'space.llm.collection' || !equal(workingIdentity(space), trial.working) ||
      !trial.roleId || !collectionMatches(plan, trial)) return unavailable('incompatible-view');
  const visible = op => permitsTrialRole(op, [trial.roleId]);
  const add = trial.commands.find(c => c.id === 'action.collection.add' && visible(c));
  const query = trial.queries.find(q => q.id === 'query.collection.list' && visible(q));
  if (!add || !query) return unavailable('unavailable-operation');
  capabilities.push({id: add.id, fields: add.inputs.map(i => i.id), conditions: '当前角色可以新增，字段和工作版一致',
    check: '有效输入能保存，拒绝后状态不变', limit: '试用权限不能证明正式账号隔离'},
  {id: query.id, fields: query.columns.map(c => c.id), conditions: '当前角色可查询同一工作版',
    check: '刷新后按记录核对原值与单位', limit: '仅覆盖当前角色可见的列'});

  const effects = space.presentation.effects ?? [];
  const text = space.sources.filter(s => ['user_stated', 'feedback'].includes(s.kind)).map(s => s.text).join('\n');
  const hasMoney = plan.fields.some(f => f.kind === 'money');
  if (hasMoney && !selectPractices(text, plan).some(p => p.id === 'money-boundaries')) return unavailable('money-type-conflict');
  const requested = requestedEffects(text);
  if (effects.length || requested.length) {
    // A missing binding, stale plan or an unsupported extra dependency leaves
    // the combination unverified. No synthetic fallback capability is added.
    if (effects.length !== 1 || !equal(effects, plan.effects) || !validEffects(effects, space.base.model, space.sources)) return unavailable('unverified-binding');
    const [csv] = effects;
    if (csv.kind !== 'download.csv' || csv.queryId !== query.id || !requested.length || requested.some(e => e.kind !== csv.kind) ||
        !csv.fieldIds.every(id => query.columns.some(c => c.id === id)) ||
        typeof renderer.csvText !== 'function' || typeof renderer.saveTextFile !== 'function') return unavailable('unverified-export');
    capabilities.push({id: csv.kind, fields: [...csv.fieldIds], conditions: '桌面浏览器支持文件下载，导出列来自已授权查询',
      check: '打开文件核对表头、原值、精度与可见行', limit: '绑定和序列化检查不能确认浏览器实际下载成功'});
  }
  for (const pin of trial.practices ?? []) {
    if (pin.origin !== 'pinned' || pin.version !== '1.1.0') continue;
    if (pin.id !== 'form-errors' && !(pin.id === 'money-boundaries' && hasMoney)) continue;
    const next = candidate.find(p => p.id === pin.id);
    if (next) comparisons.push({id: pin.id, from: pin.version, to: next.version, requires: capabilities.map(c => c.id)});
  }
  return report;
}
