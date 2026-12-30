// Read-only probe of the current P-owned coordination assignment.
// This does not invoke a model or mutate product files.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { generationPlan } from '../../../../code/kernel/gen/route-plan.mjs';

const source = readFileSync(resolve(import.meta.dirname, '../../../../code/kernel/gen/route-coordinated.mjs'), 'utf8');
const expression = [...source.matchAll(/const renderEffort = ([^;\r\n]+);/gu)]
  .map(match => match[1]).find(value => value.includes('boost'));
assert.equal(expression, "boost ? 'low' : plan.renderEffort");
const plan = generationPlan({ tasks:[{ use:'render', effort:'high' }] }, { canParallel:false, viewStage:'render' });
const boost = true;
const forwardedEffort = boost ? 'low' : plan.renderEffort;
const result = { mode:'read-only-source-probe', actualModelCalls:0, boost,
  modelPlanRenderEffort:plan.renderEffort, sourceExpression:expression, forwardedEffort,
  preservesModelPlan:forwardedEffort === plan.renderEffort };
writeFileSync(join(import.meta.dirname, 'boost-render-boundary.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
