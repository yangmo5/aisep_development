import {canonicalHash} from '../../../../identity-core.mjs';
import {isSafeSpaceId} from '../../../schema.mjs';
import {workflowError} from '../contracts.mjs';
import {validateWorkflowEvidence} from '../packets.mjs';
import {hasValidSourceBundleAddress,normalizeSourceFragmentGroups} from '../../../hci/conversation-sources.mjs';

/** Exact behavior of the verified proposed candidate, including the applied alternatives. */
export function projectAuditExecutableSpec(verification) {
  const specification = verification.validation?.specification;
  if (!specification || canonicalHash(specification) !== verification.specificationHash) {
    throw workflowError('WORKFLOW_GUARDRAIL_BLOCKED', 'Semantic audit requires the exact native verified specification.');
  }
  return structuredClone({actions: specification.model.actions, queries: specification.queryModule?.queries ?? []});
}

export const MAX_EXTRACTION_CLAUSES = 8;
export const MAX_ADJACENT_CLAUSE_CHARS = 480;

const invalidContext = message => workflowError('WORKFLOW_CONTEXT_INVALID', message);
const clauseIdFor = clause => {
  const {sourceId,start,end} = clause;
  const readable = `clause.${sourceId}.${start}.${end}`;
  return isSafeSpaceId(readable) ? readable : `clause.${canonicalHash({sourceId,start,end})}`;
};

export function buildClauseDirectory(evidence) {
  const {sources,clauses} = validateWorkflowEvidence(evidence);
  const kinds = new Map(sources.map(({id,kind})=>[id,kind]));
  return clauses.map(({sourceId,start,end})=>({clauseId:clauseIdFor({sourceId,start,end}),sourceId,start,end,
    charLen:end-start,tag:kinds.get(sourceId),status:'unparsed'}));
}

function checkIds(ids, label) {
  if (!Array.isArray(ids) || !ids.every(isSafeSpaceId)) throw invalidContext(`Provide an array of valid ${label} IDs.`);
}

export function sliceSourceClauses(evidence, clauseIds, {windowClauses=0} = {}) {
  checkIds(clauseIds,'clause');
  if (!Number.isSafeInteger(windowClauses) || windowClauses<0) throw invalidContext('The clause window must be a nonnegative integer.');
  const native = validateWorkflowEvidence(evidence);
  const bySource = new Map(native.sources.map(source=>[source.id,[]]));
  const byId = new Map();
  for (const [index,clause] of native.clauses.entries()) {
    const siblings = bySource.get(clause.sourceId);
    byId.set(clauseIdFor(clause),{sourceId:clause.sourceId,position:siblings.length});
    siblings.push(index);
  }
  const selectedSources = new Set();
  const selectedClauses = new Set();
  for (const clauseId of new Set(clauseIds)) {
    const entry = byId.get(clauseId);
    if (!entry) throw invalidContext(`Unknown clause ID ${clauseId}.`);
    const {sourceId,position} = entry;
    selectedSources.add(sourceId);
    const siblings = bySource.get(sourceId);
    const start = Math.max(0,position-windowClauses);
    const end = Math.min(siblings.length,position+windowClauses+1);
    for (let index=start;index<end;index++) selectedClauses.add(siblings[index]);
  }
  const includedSources = new Set(selectedSources);
  const interactionContext = native.interactionContext.filter(item=>{
    const ids = item.kind==='submitted-answer-bundle' ? item.sourceRefs.map(ref=>ref.sourceId) : [item.answerSourceId];
    if (!ids.some(id=>selectedSources.has(id))) return false;
    for (const id of ids) includedSources.add(id);
    return true;
  });
  return {
    sources:native.sources.filter(item=>includedSources.has(item.id)),
    clauses:native.clauses.filter((_,index)=>selectedClauses.has(index)),
    interactionContext,
  };
}

/** Project at most one neighboring excerpt on each side of each assigned clause. */
export function projectAdjacentClauseContext(evidence, clauseIds) {
  const selected = new Set(clauseIds);
  const clausesBySource = new Map(evidence.sources.map(({id}) => [id, []]));
  for (const clause of buildClauseDirectory(evidence)) clausesBySource.get(clause.sourceId).push(clause);
  function excerpt(neighbor, body, assigned, side) {
    if (!neighbor || selected.has(neighbor.clauseId)) return undefined;
    let start = neighbor.start, end = neighbor.end;
    if (side === 'before') {
      start = Math.max(start, end - MAX_ADJACENT_CLAUSE_CHARS);
      if (start > neighbor.start && /^[\uDC00-\uDFFF]/u.test(body[start])) start++;
    } else {
      end = Math.min(end, start + MAX_ADJACENT_CLAUSE_CHARS);
      if (end < neighbor.end && /^[\uD800-\uDBFF]/u.test(body[end - 1])) end--;
    }
    if (assigned.some(clause => start < clause.end && end > clause.start)) return undefined;
    return {start, end, text: body.slice(start, end)};
  }
  return evidence.sources.flatMap(({id, text}) => {
    const clauses = clausesBySource.get(id);
    const assigned = clauses.filter(({clauseId}) => selected.has(clauseId));
    if (!assigned.length) return [];
    clauses.sort((a, b) => a.start - b.start || a.end - b.end);
    return clauses.flatMap(({clauseId}, index) => {
      if (!selected.has(clauseId)) return [];
      const before = excerpt(clauses[index - 1], text, assigned, 'before');
      const after = excerpt(clauses[index + 1], text, assigned, 'after');
      return before || after ? [{clauseId, ...(before ? {before} : {}), ...(after ? {after} : {})}] : [];
    });
  });
}

/** Project sibling source bodies without enlarging the selected evidence or its quote authority. */
export function bindSourceFragmentContext(evidence, sourceBundle) {
  if (sourceBundle?.sourceFragmentGroups === undefined) return () => [];
  if (!hasValidSourceBundleAddress(sourceBundle) || !Array.isArray(sourceBundle.userMessages)) {
    throw invalidContext('Source fragment grouping requires the exact frozen source bundle.');
  }
  const groups = normalizeSourceFragmentGroups(sourceBundle.sourceFragmentGroups, sourceBundle.userMessages);
  const messages = new Map(sourceBundle.userMessages.map(source=>[source.id,source.text]));
  const admitted = new Map(evidence.sources.filter(source=>source.kind==='user_stated').map(source=>[source.id,source.text]));
  for (const group of groups) for (const id of group) {
    if (!admitted.has(id) || admitted.get(id)!==messages.get(id)) {
      throw invalidContext('Grouped fragments must preserve their exact admitted user source bodies.');
    }
  }
  return slice => {
    const selected = new Set(slice.clauses.map(clause=>clause.sourceId));
    const supplied = new Set(slice.sources.map(source=>source.id));
    const supporting = new Set(groups.filter(group=>group.some(id=>selected.has(id))).flat());
    return evidence.sources.filter(source=>supporting.has(source.id) && !supplied.has(source.id));
  };
}

const collections = {roles:'role',entities:'entity',holes:'hole',actions:'action',queries:'query',invariants:'invariant',scenarios:'scenario'};

/** Share ownership and lookup order between the compact view and exact object reader. */
export function indexSpecObjects({space,draft,declarations,units=[]} = {}) {
  const index = new Map();
  const ownerIds = new Map();
  for (const plan of [...(declarations?.units ?? []),...(declarations?.propertyUnits ?? [])]) {
    for (const key of ['actionIds','queryIds','scenarioIds','invariantIds']) {
      for (const id of plan[key] ?? []) ownerIds.set(id,plan.id);
    }
  }
  const add = (kind,object,unit) => {
    index.set(object.id,{kind,object,unit,unitId:unit?.unitId ?? ownerIds.get(object.id)});

  };
  const collect = (source,unit) => {
    for (const [key,kind] of Object.entries(collections)) for (const object of source?.[key] ?? []) add(kind,object,unit);
    if (source?.trajectory?.id) add('scenario',source.trajectory,unit);
  };
  if (space) {
    const model = space.base?.model ?? space.model ?? space;
    collect({...model,holes:space.holes ?? model.holes,
      invariants:[...(model.invariants ?? model.constraints ?? []),...(space.base ? space.constraints ?? [] : [])],
      scenarios:[...(model.scenarios ?? []),...(space.trajectories ?? [])]});
  }
  collect(declarations?.draft);
  collect(draft);
  for (const unit of units) collect(unit,unit);
  for (const {kind,object,unit,unitId} of [...index.values()]) {
    const children = kind==='entity' ? ['field',object.fields] : kind==='scenario' ? ['step',object.steps]
      : ['input',object.inputFields];
    for (const child of children[1] ?? []) index.set(child.id,{kind:children[0],object:child,unit,unitId});
  }
  return index;
}

// These are the shallow operand slots of the native flat Modeling wire codec.
// Literal values and declaration or binding IDs can never be followed as node IDs.
const singleOperands = ['left','right','arg','condition','then','else','record','from','where'];
function nodeReferences(node) {
  return [
    ...singleOperands.map(key=>node[key]),
    ...(node.op==='map' ? [node.value] : []),
    ...(node.args ?? []),
    ...Object.values(node.fields ?? {}),
    ...Object.values(node.key ?? {}),
  ].filter(ref=>typeof ref==='string');
}

export function flatExpressionNodes({kind,object,unit}, roots) {
  if (!unit?.nodes) return [];
  roots ??= kind==='action' ? [object.guard,...object.effects.map(effect=>effect.expr),...(object.notices ?? []).map(notice=>notice.condition)]
    : kind==='invariant' ? [object.condition] : [];
  const byId = new Map(unit.nodes.map(node=>[node.id,node]));
  const reachable = new Set();
  const pending = roots.filter(ref=>typeof ref==='string');
  while (pending.length) {
    const id = pending.pop();
    if (reachable.has(id)) continue;
    const node = byId.get(id);
    if (!node) throw invalidContext(`Unknown expression node ${id} in ${unit.unitId}.`);
    reachable.add(id);
    pending.push(...nodeReferences(node));
  }
  return unit.nodes.filter(node=>reachable.has(node.id));
}

export function readSpecDetails({space,draft,declarations,units,objectIds} = {}) {
  checkIds(objectIds,'object');
  const index = indexSpecObjects({space,draft,declarations,units});
  return {objects:[...new Set(objectIds)].map(id=>{
    const entry = index.get(id);
    if (!entry) throw invalidContext(`Unknown spec object ID ${id}.`);
    const {kind,object,unitId} = entry;
    const nodes = flatExpressionNodes(entry);
    return structuredClone({id,kind,object,...(unitId ? {unitId} : {}),...(nodes.length ? {nodes} : {})});
  })};
}

// Order extraction work only. Repeated words never establish a contradiction,
// authorize a default or produce a question without checking the source bodies.
export function priorityClauseIds(evidence) {
  if(evidence.sources.length!==1 || evidence.interactionContext?.length)return [];
  const source=evidence.sources[0].text;
  const optional=/可选|非必[填需须]|不强制|\boptional\b|\bnot required\b/iu;
  const obligation=/必须|应当|强制|必填|不得|需要|\b(?:must|required|shall|always|never)\b|[*\p{L}][：:]\s*[\p{L}]/iu;
  if(!optional.test(source))return [];
  const units=buildClauseDirectory(evidence).map(({clauseId,start,end})=>{
    const text=source.slice(start,end).toLowerCase();
    const tokens=new Set(text.match(/[a-z]{3,}/g)?.filter(w=>!['the','and','with','shall','must','required','optional','for','are','can','not'].includes(w)));
    for(const match of text.matchAll(/(?=(\p{Script=Han}{2}))/gu))tokens.add(match[1]);
    return {clauseId,tokens,optional:optional.test(text),mandatory:obligation.test(text)};
  });
  const choices=units.filter(c=>c.optional), rules=units.filter(c=>!c.optional && c.mandatory);
  // This is a scheduling optimization. Let the normal extractor handle very
  // large cross products instead of retaining an unbounded number of pairs.
  if(choices.length*rules.length>16_384)return [];
  const pairs=[];
  for(const a of choices)for(const b of rules){
    const terms=[...a.tokens].filter(t=>b.tokens.has(t));
    const score=terms.reduce((sum,t)=>sum+(/^[a-z]/u.test(t)?2:1),0);
    if(score>=4)pairs.push({a,b,score});
  }
  const ids=new Set();
  for(const {a,b} of pairs.sort((x,y)=>y.score-x.score)){
    if(ids.size+Number(!ids.has(a.clauseId))+Number(!ids.has(b.clauseId))>MAX_EXTRACTION_CLAUSES)break;
    ids.add(a.clauseId);ids.add(b.clauseId);
  }
  return [...ids];
}
