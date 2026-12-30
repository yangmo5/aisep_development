// Read-only diagnosis of this synthetic run. No model calls and no project writes.
// node diagnose.mjs <project-directory>
import fs from 'node:fs';
import path from 'node:path';
const project = process.argv[2];
if (!project) throw Error('Pass the isolated project directory');
const kernel = path.join(project, 'kernel');
const dirs = fs.readdirSync(kernel, {withFileTypes:true}).filter(e => e.isDirectory()).map(e => e.name);
const read = (dir, file) => JSON.parse(fs.readFileSync(path.join(kernel, dir, file), 'utf8'));
const failed = dirs.find(dir => fs.existsSync(path.join(kernel, dir, 'preservation-failure.json')));
if (!failed) throw Error('No preservation failure found');
const contracts = dirs.filter(dir => fs.existsSync(path.join(kernel, dir, 'contract.json')));
const previous = contracts.find(dir => dir !== failed && read(dir, 'contract.json').entities.some(e => e.id === 'purchaseOrder'));
if (!previous) throw Error('Previous purchase order contract not found');
const before = read(previous, 'contract.json');
const candidate = read(failed, 'contract.json');
const expectations = read(failed, 'expectations.json');
const comparison = read(failed, 'comparison.json');
const diagnosis = read(failed, 'preservation-failure.json');
const query = candidate.queries.find(q => q.id === 'materialList');
const scenarioReads = expectations.scenarios.flatMap(s => s.steps
  .filter(step => step.query === 'materialList' && step.expect?.status === 'ok' && step.expect.rows?.length)
  .map(step => ({scenario:s.id, roles:step.actor.roles, passed:comparison.passedIds.includes(s.id)})));
const stockQuery = before.queries.find(q => q.id === 'stockOrders');
const approval = before.commands.find(c => c.id === 'approveOrder');
const result = {
  previousContract: previous,
  previousEntities: before.entities.map(e => e.id),
  previousApprovalEffects: approval.effects.map(({op,entity}) => ({op,entity})),
  previousStockView: {query:stockQuery.id, entity:stockQuery.entity, fields:stockQuery.fields},
  failedCandidate: failed,
  diagnostic: diagnosis,
  candidateMaterialQuery: {roles:query.roles, fields:query.fields},
  positiveMaterialReadRoles: [...new Set(scenarioReads.filter(s=>s.passed).flatMap(s=>s.roles))],
  positiveMaterialReadCount: scenarioReads.filter(s=>s.passed).length,
  observation: 'Candidate grants more roles than its passed non-empty materialList scenarios exercise. This does not establish that all grants are authorized or that the guard is wrong.',
  limitation: 'This script summarizes archived artifacts; it does not rerun the preservation guard or substitute for browser behavior.'
};
console.log(JSON.stringify(result, null, 2));
