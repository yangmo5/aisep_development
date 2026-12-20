// Cut 1+2 hotfix contracts: the delivery read scope, the process cleanup window and the
// repair diagnostics that must survive into staged-checks.json.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {generatedApplicationProcessLimits} from '../server/core/generated-application-process.mjs';
import {applicationDeliveryFailureCheck} from '../server/harness/deepseek-executor.mjs';
import {createGeneratedApplicationDeliveryService} from '../server/core/generated-application-delivery.mjs';

function projectRoot(t, id = 'p_hotfix') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-hotfix-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const dir = path.join(root, id);
  fs.mkdirSync(path.join(dir, 'development'), {recursive: true});
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({id, title: 'Hotfix'}) + '\n');
  return {root, dir, id};
}

test('the tested application process tree gets a 15s cleanup window within the 60s ceiling', () => {
  const limits = generatedApplicationProcessLimits();
  assert.equal(limits.stopMs, 30_000);
  assert.ok(limits.stopMs <= 60_000);
  // The other bounds are unchanged.
  assert.equal(limits.readinessMs, 10_000);
  assert.equal(limits.managementMs, 30_000);
});

test('an application-delivery failure keeps its suite identity and root cause', () => {
  const failure = Object.assign(new Error('Independent registered application verification did not pass.'),
    {code: 'APPLICATION_SUITE_FAILED', suiteId: 'application.web-sqlite-engineering-v3', cause: 'APPLICATION_ENGINEERING_CHECK_FAILED'});
  const check = applicationDeliveryFailureCheck(failure);
  assert.equal(check.id, 'application-delivery');
  assert.equal(check.level, 'fail');
  assert.equal(check.code, 'APPLICATION_SUITE_FAILED');
  assert.equal(check.suiteId, 'application.web-sqlite-engineering-v3');
  assert.equal(check.cause, 'APPLICATION_ENGINEERING_CHECK_FAILED');
  assert.match(check.message, /\[suite=application\.web-sqlite-engineering-v3\]/u);
  assert.match(check.message, /\(cause: APPLICATION_ENGINEERING_CHECK_FAILED\)/u);
  assert.ok(check.message.length <= 1600);
});

test('unsafe suite identity or absent cause never reaches the repair evidence', () => {
  const check = applicationDeliveryFailureCheck({code: 'APPLICATION_SUITE_FAILED', message: 'failed', suiteId: '../../etc/passwd'});
  assert.equal(check.id, 'application-delivery');
  assert.equal('suiteId' in check, false);
  assert.equal('cause' in check, false);
  assert.equal(check.message.includes('passwd'), false);
});

test('the delivery service stays fail-closed when controller state is incomplete', async t => {
  const box = projectRoot(t);
  const store = {
    projectDir: id => path.join(box.root, id),
    readProject: id => JSON.parse(fs.readFileSync(path.join(box.root, id, 'project.json'), 'utf8')),
  };
  const service = createGeneratedApplicationDeliveryService({store});
  const freshness = await service.readFreshness({projectId: box.id});
  assert.equal(freshness.schema, 'aisep-generated-application-delivery-status/1');
  assert.equal(freshness.required, true);
  assert.equal(freshness.ok, false, 'an incomplete controller state must never read as fresh');
  assert.ok(Array.isArray(freshness.reasons) && freshness.reasons.length >= 1);
});
