// 只读对比。使用现有测试夹具，不调用模型、启动构建或模拟真人采用。
import assert from 'node:assert/strict';
import {collection, memberPrice, taskFixture} from '../../../code/agent-v1/tests/effect-handoff-fixture.mjs';
import {buildDevelopmentTaskPlan, developmentTaskImpact, validateDevelopmentTaskPlan}
  from '../../../code/agent-v1/server/engine2/development-task-plan.mjs';
const versions = [
  ['作品目录，可导出 CSV 并打开网址', taskFixture()],
  ['增加九折会员价并导出', taskFixture(collection(memberPrice).spec)],
  ['会员价按分四舍五入', taskFixture(collection(memberPrice, {roundingChange: true}).spec)]
];
const plans = versions.map(([, args]) => buildDevelopmentTaskPlan(args));
const snapshots = plans.map((plan, i) => {
  assert.ok(validateDevelopmentTaskPlan(plan).valid);
  return {input: versions[i][0], method: plan.planning.methodology.selected.id,
    stages: plan.planning.methodology.selected.stages,
    nodeCount: plan.nodes.length, edgeCount: plan.edges.length,
    executionAuthority: plan.executionAuthority, executionScheduled: plan.executionScheduled};
});
const comparisons = plans.slice(1).map((nextPlan, i) => {
  const previousPlan = plans[i];
  const {addedTaskIds, changedTaskIds, invalidatedTaskIds, unaffectedTaskIds, reuseRequiresArtifactVerification, executionAuthorized}
    = developmentTaskImpact({previousPlan, nextPlan});
  assert.ok(invalidatedTaskIds.includes('verify.effect.download.csv'));
  assert.ok(unaffectedTaskIds.includes('implement.contract.data.entity.collection'));
  return {before: versions[i][0], after: versions[i + 1][0], addedTaskIds, changedTaskIds,
    invalidatedTaskIds, unaffectedTaskIds, reuseRequiresArtifactVerification, executionAuthorized};
});
console.log(JSON.stringify({synthetic: true, planningOnly: true, snapshots, comparisons}, null, 2));
