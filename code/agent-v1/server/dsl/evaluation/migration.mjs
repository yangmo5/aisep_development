import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hashBytes} from '../hash.mjs';
import {migrateLegacyIR} from '../preservation.mjs';
import {analyzeChange} from '../changes.mjs';

const fail = (code, message) => {throw Object.assign(new Error(`${code}: ${message}`), {code});};

/** A preservation and impact proposal only; no candidate is saved, adopted or executed here. */
export function proposeSchemaMigration(raw, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).some(key => !['sourceRef', 'migrationVersion', 'baseSnapshot', 'nextSnapshot', 'bindings'].includes(key))) fail('MIGRATION_INPUT_INVALID', 'Only source and impact-analysis options are accepted');
  if (!(typeof raw === 'string' || Buffer.isBuffer(raw))) fail('MIGRATION_INPUT_INVALID', 'Original source bytes or text are required');
  const migration = migrateLegacyIR(raw, {sourceRef: options.sourceRef ?? 'source.legacy', migrationVersion: options.migrationVersion ?? 'legacy-preservation/1'});
  let impact;
  if (!options.baseSnapshot || !options.nextSnapshot) impact = {status: 'not_evaluated', added: [], updated: [], deleted: [], affected: [], staleEvidence: [], diagnostics: [{code: 'IMPACT_CONTEXT_REQUIRED', severity: 'error', message: 'Provide both exact base and next snapshots to evaluate impact'}]};
  else {
    const analysis = analyzeChange(options.baseSnapshot, options.nextSnapshot, options.bindings ?? {});
    impact = {status: analysis.diagnostics.length ? 'blocked' : 'evaluated', ...analysis};
  }
  return {schema: 'aisep-schema-migration-proposal/1', id: 'migration.' + randomUUID(), state: 'proposed', recordedAt: new Date().toISOString(), adopted: false, execution: 'not_run', baseline: null, decisions: [], preservation: migration.preservation, candidate: migration.candidate, diagnostics: migration.diagnostics, impact, requiredActions: ['review-preservation', 'resolve-uncompiled', 'review-scope', 'independent-adoption', 'compile', 'run']};
}

function write(file, bytes) {
  const descriptor = fs.openSync(file, 'wx');
  try {fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor);} finally {fs.closeSync(descriptor);}
}

/** Immutable proposal artifacts remain separate from the project current-revision pointer. */
export function saveSchemaMigrationProposal(projectDir, proposal) {
  if (typeof projectDir !== 'string' || !projectDir || proposal?.schema !== 'aisep-schema-migration-proposal/1' || !/^migration\.[a-f0-9-]{36}$/.test(proposal?.id ?? '') || proposal.state !== 'proposed' || proposal.adopted !== false || proposal.execution !== 'not_run' || proposal.baseline !== null || !Array.isArray(proposal.decisions) || proposal.decisions.length || proposal.preservation?.encoding !== 'base64') fail('MIGRATION_INPUT_INVALID', 'An unadopted preserved migration proposal is required');
  const original = Buffer.from(proposal.preservation.rawBytes, 'base64');
  if (hashBytes(original) !== proposal.preservation.contentHash || original.length !== proposal.preservation.byteLength) fail('MIGRATION_INPUT_INVALID', 'Preserved original bytes differ');
  const root = path.resolve(projectDir, 'dsl', 'migrations'), directory = path.join(root, proposal.id);
  fs.mkdirSync(root, {recursive: true});
  try {fs.mkdirSync(directory);} catch (error) {if (error.code === 'EEXIST') fail('MIGRATION_PROPOSAL_IMMUTABLE', 'Migration proposal already exists'); throw error;}
  const originalFile = path.join(directory, 'original.json'), proposalFile = path.join(directory, 'proposal.json'), impactFile = path.join(directory, 'impact.json');
  write(originalFile, original); write(proposalFile, JSON.stringify(proposal, null, 2) + '\n'); write(impactFile, JSON.stringify(proposal.impact, null, 2) + '\n');
  return {id: proposal.id, directory, originalFile, proposalFile, impactFile, contentHash: proposal.preservation.contentHash, adopted: false, execution: 'not_run'};
}
