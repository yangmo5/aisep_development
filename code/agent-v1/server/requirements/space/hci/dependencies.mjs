import {buildRequirementDependencyIndex} from '../../dependency-index.mjs';
import {canonicalHash} from '../../identity.mjs';
import {buildCandidates} from '../materialize.mjs';
import {readSpaceRecord} from '../space-store.mjs';
import {chooseWorkingCandidate} from './projection.mjs';
import {readReviewedSpecification} from './release-workbench.mjs';
import {workingIdentity} from './governance.mjs';

const at = (root, pointer) => pointer.split('/').slice(1).reduce((entry, key) => entry?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], root);

export function readWorkbenchDependencies(projectDir) {
  const space = readSpaceRecord(projectDir)?.space;
  if (!space) return {working: null, dependencyIndex: null};
  const working = workingIdentity(space);
  const candidate = chooseWorkingCandidate(buildCandidates(space), space);
  if (!candidate) return {working, dependencyIndex: null};
  const specification = readReviewedSpecification(projectDir, working, candidate);
  const native = buildRequirementDependencyIndex(specification);
  const nodes = native.nodes.map(node => {
    const object = at(specification, node.path);
    const label = object?.name ?? object?.title ?? object?.text?.slice(0, 100);
    return {...node, ...(label ? {label} : {}), ...(node.kind === 'source' && object?.text ? {sourceExcerpt: object.text.slice(0, 140)} : {}), version: `修订 ${working.revision}`};
  });
  const edges = [...native.edges];
  const known = new Set(nodes.map(node => node.id));
  const add = (object, kind, path, label, dependencies) => {
    if (known.has(object.id)) return;
    known.add(object.id);
    const contentHash = canonicalHash(object);
    nodes.push({schema: 'aisep-rdl-dependency-node/1', id: object.id, kind, module: 'space', path, label,
      contentHash, semanticHash: contentHash, version: `修订 ${working.revision}`});
    for (const [target, edgeKind, property] of dependencies) if (known.has(target)) {
      edges.push({schema: 'aisep-rdl-dependency-edge/1', from: object.id, to: target, kind: edgeKind, path: `${path}/${property}`});
    }
  };
  space.base.capabilities.forEach((capability, index) => {
    const target = nodes.find(node => node.id === (capability.targetId ?? capability.fact));
    add(capability, 'capability', `/base/capabilities/${index}`, capability.name ?? target?.label ?? '业务能力',
      [[capability.targetId, 'capability-target', 'targetId'], [capability.fact, 'capability-fact', 'fact'], ...(capability.basis ?? []).map((id, at) => [id, 'source-ref', `basis/${at}`])]);
  });
  space.base.knowledgeModuleInstances.forEach((instance, index) => add(instance, 'knowledge-instance', `/base/knowledgeModuleInstances/${index}`, instance.title,
    [...Object.entries(instance.bindings).map(([name, id]) => [id, 'knowledge-binding', `bindings/${name}`]),
      ...instance.sourceRefs.map((id, at) => [id, 'source-ref', `sourceRefs/${at}`])]));
  const dependencyIndex = {schema: native.schema, nodes, edges, indexHash: canonicalHash({schema: native.schema, nodes, edges}), nativeIndexHash: native.indexHash};
  return {working, dependencyIndex};
}
