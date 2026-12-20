// Full source snapshots for the next requirements iteration, not adopted DSL.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createTemplateStore} from '../../dsl/template-store.mjs';
import {readPublishedTemplateOverlay} from '../../template-maintenance.mjs';
import {canonicalHash} from '../../requirements/identity.mjs';
import {createProjectKnowledgeStore, verifyProjectKnowledgeSnapshot} from '../../knowledge/project-knowledge.mjs';

const repositoryRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const sha256 = value => createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const invalid = message => {throw new Error('Inspection template context content identity: ' + message);};
const sectionExcerpt = (text, heading) => {
  const lines = text.split('\n');
  const start = lines.findIndex(line => line.trimEnd() === '## ' + heading);
  if (start < 0) invalid('default source section is missing: ' + heading);
  const next = lines.findIndex((line, index) => index > start && /^##\s/u.test(line));
  return lines.slice(start, next < 0 ? undefined : next).join('\n').trim();
};
const sectionSources = (items, templates) => items.map(item => {
  const template = templates.find(source => source.id === item.templateId);
  if (!template) invalid('default source template is missing');
  const excerpt = sectionExcerpt(template.text, item.section);
  return {id:item.id, templateId:template.id, templateVersion:template.version,
    sourceHash:template.sourceHash, section:item.section, excerpt, excerptHash:sha256(excerpt)};
});

export function verifyPhoneInspectionTemplateContext(snapshot) {
  const {hash, ...content} = snapshot ?? {};
  if (content.schema !== 'aisep-phone-inspection-template-context/2' || canonicalHash(content) !== hash) invalid('snapshot hash differs');
  verifyProjectKnowledgeSnapshot(content.projectKnowledge);
  if (canonicalHash(content.baseline) !== content.baselineHash) invalid('baseline hash differs');
  if (content.baselineHash !== content.projectKnowledge.metadataHash || content.baselinePath !== content.projectKnowledge.metadataPath) invalid('project knowledge selection differs');
  if (JSON.stringify(content.templates.map(item => item.id)) !== JSON.stringify(content.baseline.engineeringTemplateIds)) invalid('template selection differs');
  for (const template of content.templates) if (sha256(template.text) !== template.sourceHash) invalid('template hash differs');
  const {hash:engineeringHash, ...engineeringContent} = content.engineeringLibrary;
  if (engineeringHash !== canonicalHash(engineeringContent) || engineeringContent.root !== 'software_engineering_templates'
    || canonicalHash(engineeringContent.templates) !== canonicalHash(content.templates.map(({id, version, sourceHash, registeredHash, sourceState}) => ({id, version, sourceHash, registeredHash, sourceState})))) invalid('engineering library identity differs');
  if (canonicalHash(sectionSources(content.baseline.defaults, content.templates)) !== canonicalHash(content.defaultSources)) invalid('default source sections differ');
  if (canonicalHash(sectionSources(content.baseline.engineeringPlanSources, content.templates)) !== canonicalHash(content.engineeringPlanSources)) invalid('engineering plan sections differ');
  for (const source of content.standards) {
    const pin = content.projectKnowledge.sources.find(item => item.id === source.id);
    if (!pin || pin.role !== source.role || pin.path !== source.path || pin.fileSha256 !== source.fileSha256 || pin.ledgerHash !== source.ledgerHash) invalid('background standard identity differs');
  }
  if (content.standards.length !== content.projectKnowledge.sources.length) invalid('standard selection differs');
  const active = content.standards.filter(item => item.role === 'active');
  if (active.length !== 1 || active[0].id !== 'ecoatm' || content.standards.find(item => item.id === 'ctia')?.role !== 'reference-only') invalid('active standard differs');
  const standard = active[0];
  if (standard.fileSha256 !== standard.ledger.standard.fileSha256 || canonicalHash(standard.ledger) !== standard.ledgerHash) invalid('ledger identity differs');
  if (JSON.stringify(standard.sources.map(item => item.pdfPage)) !== JSON.stringify([3,4,5,6,7,8,9])) invalid('active source page coverage differs');
  if (canonicalHash(standard.sources) !== canonicalHash(standard.ledger.sources)) invalid('source ledger pages differ');
  for (const source of standard.sources) {
    if (source.fileSha256 !== standard.fileSha256 || source.standardId !== 'ecoatm' || sha256(source.text) !== source.textSha256) invalid('source page identity differs');
    for (const clause of source.clauses) if (source.text.slice(clause.start, clause.end) !== clause.text) invalid('source clause span differs');
  }
  return {ok:true, hash, templateCount:content.templates.length, activeSourcePages:standard.sources.length};
}

export function buildPhoneInspectionTemplateContext({dataRoot, root = repositoryRoot, templateStore} = {}) {
  const projectKnowledge = createProjectKnowledgeStore({root}).snapshot('galaxy-phone-inspection');
  const baselinePath = projectKnowledge.metadataPath;
  const baseline = projectKnowledge.metadata;
  const store = templateStore ?? createTemplateStore({root:path.join(root, 'software_engineering_templates')});
  const assets = store.readRegistry().templates;
  const templates = baseline.engineeringTemplateIds.map(id => {
    const asset = assets.find(item => item.id === id);
    if (!asset) invalid('unregistered template ' + id);
    const overlay = dataRoot ? readPublishedTemplateOverlay(dataRoot, id) : null;
    const text = overlay?.content ?? fs.readFileSync(path.join(store.root, asset.path), 'utf8');
    const sourceHash = sha256(text);
    if (overlay && overlay.contentHash !== sourceHash) invalid('published template hash differs');
    return {id, title:overlay?.title ?? asset.title, version:overlay?.version ?? 'registered',
      sourceState:overlay ? 'published-working-copy' : 'registered-source', path:asset.path,
      registeredHash:asset.sourceHash, sourceHash, text};
  });
  const standards = baseline.standardSources.map(source => {
    const fileSha256 = sha256(fs.readFileSync(path.join(root, source.path)));
    if (source.role === 'reference-only') return {...source, fileSha256, gradingAuthority:false};
    const ledger = read(path.join(root, source.ledgerPath));
    return {...source, fileSha256, gradingAuthority:true, ledgerHash:canonicalHash(ledger), ledger,
      sources:ledger.sources.filter(item => source.pages.includes(item.pdfPage))};
  });
  const engineeringContent = {root:'software_engineering_templates',
    templates:templates.map(({id, version, sourceHash, registeredHash, sourceState}) => ({id, version, sourceHash, registeredHash, sourceState}))};
  const content = {schema:'aisep-phone-inspection-template-context/2', baselinePath,
    baselineHash:canonicalHash(baseline), baseline, projectKnowledge,
    engineeringLibrary:{...engineeringContent, hash:canonicalHash(engineeringContent)}, templates,
    defaultSources:sectionSources(baseline.defaults, templates),
    engineeringPlanSources:sectionSources(baseline.engineeringPlanSources, templates), standards,
    state:'prepared-context-only', harnessConsumption:null, adoptedDslMutation:false};
  const snapshot = {...content, hash:canonicalHash(content)};
  verifyPhoneInspectionTemplateContext(snapshot);
  return snapshot;
}
