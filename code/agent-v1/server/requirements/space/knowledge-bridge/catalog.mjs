import fs from 'node:fs';
import {createTemplateStore} from '../../../dsl/template-store.mjs';
import {canonicalHash, HASH_TEXT} from '../../identity.mjs';

const SCHEMA = 'aisep-space-knowledge-interpretation/1';
const RELEASES = new URL('./releases/', import.meta.url);
const read = url => JSON.parse(fs.readFileSync(url, 'utf8'));
export const SPACE_KNOWLEDGE_PINS = Object.freeze(Object.fromEntries(
  Object.entries(read(new URL('index.json', RELEASES))).map(([key, pin]) => [key, Object.freeze(pin)]),
));

export const REQUIREMENTS = Object.freeze(['fact.persist', 'fact.promised-later-observation', 'continuityRequired']);
export const CONTRIBUTIONS = Object.freeze([
  'save-path', 'authorized-query', 'readback-scenario', 'readback-choice', 'restart', 'history-continuity', 'related-readback',
]);
const safe = value => typeof value === 'string' && /^[a-z0-9][a-z0-9.-]{0,95}$/.test(value);
const unique = (values, key) => Array.isArray(values) && new Set(values.map(key)).size === values.length;

function check(condition, message) {
  if (!condition) throw Object.assign(new Error(message), {code: 'SPACE_KNOWLEDGE_PIN_INVALID'});
}

const isChecker = checker => safe(checker?.id) && safe(checker?.version) && HASH_TEXT.test(checker?.hash);

function sameReceipt(body, receipt) {
  const {hash, passed, ...contents} = receipt;
  return passed === true && isChecker(contents.checker) && contents.draftHash === canonicalHash({...body, status: 'draft'})
    && canonicalHash(contents) === hash && unique(contents.results, item => item.id) && contents.results.length === body.checks.length
    && body.checks.every(contract => contents.results.some(item => item.id === contract.id && item.passed === true));
}

function resolveSource(reference, templateStore) {
  const {release, diagnostics} = templateStore.resolve(reference.template);
  check(release, `Cannot resolve source ${reference.template?.id}: ${JSON.stringify(diagnostics)}`);
  const clause = release.pack.clauses.find(entry => entry.id === reference.clauseId);
  check(clause?.excerptHash === reference.excerptHash && HASH_TEXT.test(reference.excerptHash), `Clause hash differs: ${reference.clauseId}`);
  const {startByte, endByte} = clause.span;
  return {...reference, sourceHash: release.manifest.sourceHash, templateStatus: release.pack.status,
    checkerRef: clause.checkerRef ?? null, span: clause.span,
    path: `software_engineering_templates/releases/${release.id}/${release.version}/source.md`,
    text: release.sourceBytes.subarray(startByte, endByte).toString('utf8')};
}

export function createSpaceKnowledgeCatalog({templateStore = createTemplateStore(), sourceCatalog = null, publishedRecords = []} = {}) {
  const stored = structuredClone(publishedRecords);
  const versionKeys = [...Object.values(SPACE_KNOWLEDGE_PINS), ...stored].map(({id, version}) => `${id}@${version}`);
  check(new Set(versionKeys).size === versionKeys.length, 'A published interpretation version is immutable');

  function resolve(pin) {
    check(safe(pin?.id) && safe(pin?.version) && HASH_TEXT.test(pin?.hash), 'An exact interpretation id, version and hash are required');
    const external = stored.find(record => record.id === pin.id && record.version === pin.version);
    let record = external;
    try {
      record ??= read(new URL(`${pin.id}@${pin.version}.json`, RELEASES));
    } catch (error) {
      if (error.code === 'ENOENT') check(false, `Unknown published interpretation ${pin.id}@${pin.version}`);
      throw error;
    }
    const {hash, ...release} = record;
    check(release.schema === SCHEMA && release.status === 'published' && release.id === pin.id && release.version === pin.version
      && hash === pin.hash && canonicalHash(release) === hash, 'Interpretation is unsealed, unpublished or differs from its pin');
    check(release.review?.kind === 'regression-suite' && typeof release.review.author === 'string' && release.review.author.length,
      'Interpretation review identity is missing');
    const resolved = verifyContents(release);
    if (external || release.review.receipt) {
      const {review, ...body} = release;
      const {receipt} = review;
      check(receipt && review.suite === receipt.checker?.id && sameReceipt(body, receipt), 'Published check receipt differs from the release');
    }
    return {...resolved, hash};
  }

  function verifyContents(release) {
    check(release.schema === SCHEMA && safe(release.id) && safe(release.version) && typeof release.title === 'string' && release.title.length,
      'Interpretation metadata is invalid');
    check(unique(release.checks, item => item.id) && release.checks.length && release.checks.every(item => safe(item.id) && item.expectation),
      'Check contracts require unique ids and expectations');
    check(unique(release.sources, item => item.id) && release.sources.length && release.sources.every(item => safe(item.id) && item.clauseId),
      'Source clauses require unique ids');
    const sources = release.sources.map(reference => resolveSource(reference, templateStore));
    const checks = release.checks.map(check => ({...check, hash: canonicalHash(check)}));
    const sourceIds = new Set(sources.map(source => source.id));
    const checkIds = new Set(checks.map(check => check.id));
    check(unique(release.rules, rule => rule.id) && release.rules.length > 0, 'Interpretation rules require unique ids');
    for (const rule of release.rules) {
      check(safe(rule.id) && rule.title && rule.explanation && rule.sourceIds?.length && rule.sourceIds.every(id => sourceIds.has(id))
        && rule.checkIds?.length && rule.checkIds.every(id => checkIds.has(id)) && rule.requires?.length
        && rule.requires.every(kind => REQUIREMENTS.includes(kind)) && Array.isArray(rule.emits)
        && rule.emits.every(kind => CONTRIBUTIONS.includes(kind)) && (rule.emits.length || rule.policy), `Invalid interpretation rule ${rule.id}`);
      check(unique(rule.requires, kind => kind) && unique(rule.emits, kind => kind) && rule.requires.includes('fact.persist')
        && rule.emits.every(kind => kind === 'save-path' || rule.requires.includes('fact.promised-later-observation')),
      `Rule ${rule.id} cannot contribute without its typed persistence and audience premises`);
      if (rule.policy) check(safe(rule.policy.id) && unique(rule.policy.allowedValues, value => value)
        && rule.policy.allowedValues.length && rule.policy.allowedValues.every(safe), `Invalid interpretation policy ${rule.id}`);
    }
    const rules = release.rules.map(rule => ({...rule, hash: canonicalHash(rule)}));
    return {...release, sources, rules, checks};
  }

  function pins() {
    return [...Object.values(SPACE_KNOWLEDGE_PINS), ...stored.map(({id, version, hash}) => ({id, version, hash}))];
  }

  function list(query = '') {
    const assets = templateStore.readRegistry().templates;
    const registered = sourceCatalog?.search(query);
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const sources = registered?.sources ?? assets.filter(asset => terms.every(term => `${asset.id} ${asset.title}`.toLowerCase().includes(term)));
    const releases = pins().map(pin => {
      const {title, sources, rules, checks, review} = resolve(pin);
      return {...pin, title, status: 'published', review, sourceCount: sources.length, ruleCount: rules.length, checkCount: checks.length};
    });
    return {totalSources: assets.length, sources, releases, existingModules: registered?.modules ?? []};
  }

  function sourceDetail(sourceId) {
    const asset = templateStore.readRegistry().templates.find(source => source.id === sourceId);
    if (!asset) return null;
    const bridgeMappings = pins().flatMap(pin => resolve(pin).sources
      .filter(source => source.template.id === sourceId)
      .map(source => ({...source, interpretation: pin, status: 'interpreted'})));
    return {asset, existingSource: sourceCatalog?.sourceDetail(sourceId) ?? null, bridgeMappings};
  }

  function checkDraft({draft, runChecks}) {
    check(draft?.status === 'draft' && !Object.hasOwn(draft, 'hash') && !Object.hasOwn(draft, 'review'), 'Provide an unsealed draft');
    check(typeof runChecks === 'function', 'A trusted server-side check runner is required');
    const interpretation = verifyContents(draft);
    // Only the runner gets the draft interpretation. The project resolver always requires a publication.
    const report = runChecks(structuredClone(interpretation));
    check(report && Array.isArray(report.results) && isChecker(report.checker), 'Check runner returned an invalid report');
    const {checker, results} = report;
    check(results.length === draft.checks.length && unique(results, item => item.id)
      && draft.checks.every(contract => results.some(item => item.id === contract.id && typeof item.passed === 'boolean')),
    'Run every declared check exactly once');
    const body = {draftHash: canonicalHash(draft), checker, results};
    return {...body, hash: canonicalHash(body), passed: results.every(result => result.passed)};
  }

  function prepareRelease({draft, runChecks, expectedCheckHash, author}) {
    check(!pins().some(pin => pin.id === draft?.id && pin.version === draft?.version), 'Interpretation id/version is already published');
    check(typeof author === 'string' && author.trim(), 'Publication requires a maintainer identity');
    const receipt = checkDraft({draft, runChecks});
    check(receipt.passed && receipt.hash === expectedCheckHash, 'Publication requires a current passing check receipt');
    const contents = {...draft, status: 'published', review: {kind: 'regression-suite', author, suite: receipt.checker.id, receipt}};
    const hash = canonicalHash(contents);
    return {pin: {id: contents.id, version: contents.version, hash}, record: {...contents, hash}};
  }

  return {list, sourceDetail, resolve, checkDraft, prepareRelease};
}
