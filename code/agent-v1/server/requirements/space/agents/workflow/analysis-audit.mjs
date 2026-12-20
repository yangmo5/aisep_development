import {canonicalHash} from '../../../identity-core.mjs';
import {isCanonicalEnglish} from '../../drafting/draft-language.mjs';
import {jsonClone,plainWorkflowObject as plain,workflowError,workflowRoleQuoteMatches,validateWorkflowRoleResult} from './contracts.mjs';
import {ANALYSIS_GAP_GUIDANCE} from './analysis-gap-guidance.mjs';

export const ANALYSIS_AUDIT_SCHEMA='aisep-requirements-analysis-audit/1';
const exact=(value,keys)=>plain(value)&&keys.every(key=>Object.hasOwn(value,key))&&Object.keys(value).every(key=>keys.includes(key));
const list=(value,max)=>Array.isArray(value)&&value.length<=max;
const unique=items=>new Set(items).size===items.length;
const key=span=>`${span.sourceId}:${span.start}:${span.end}`;
const overlaps=(left,right)=>left.sourceId===right.sourceId&&left.start<right.end&&right.start<left.end;
const sameSpan=(left,right)=>left.sourceId===right.sourceId&&left.start===right.start&&left.end===right.end;
const check=(condition,path,message)=>{
  if(!condition)throw workflowError('WORKFLOW_ANALYSIS_AUDIT_INVALID',message,[{code:'WORKFLOW_ANALYSIS_AUDIT_INVALID',path,message}]);
};
const quoteLinks=(analysis,evidence)=>workflowRoleQuoteMatches({requirements:analysis.requirements,decisions:analysis.decisions},{evidence});
const indexesFor=(links,kind,index)=>links.find(link=>link.path===`/${kind}/${index}/sourceQuote`)?.matches??[];

/** Exact quote coverage is a dispatch signal, never proof of correct interpretation. */
export function analysisCoverageSignals(evidence,analysis) {
  const matches=quoteLinks(analysis,evidence).flatMap(link=>link.matches);
  const sources=new Map(evidence.sources.map(source=>[source.id,source.text]));
  const unaccountedClauses=evidence.clauses.filter(clause=>{
    const body=sources.get(clause.sourceId);let cursor=clause.start;
    const intervals=matches.filter(match=>overlaps(match,clause)).sort((a,b)=>a.start-b.start||b.end-a.end);
    for(const interval of intervals) {
      if(body.slice(cursor,Math.min(clause.end,interval.start)).trim())return true;
      cursor=Math.max(cursor,Math.min(clause.end,interval.end));
      if(cursor===clause.end)return false;
    }
    return Boolean(body.slice(cursor,clause.end).trim());
  });
  return {gapIds:analysis.gaps.map(gap=>gap.id),unaccountedClauses:jsonClone(unaccountedClauses)};
}

/** All audit references bind authoritative evidence; question context and Knowledge cannot resolve facts. */
export function validateAnalysisAuditArtifact(input,packet) {
  let value;
  try {value=jsonClone(input,'WORKFLOW_ANALYSIS_AUDIT_INVALID');}
  catch(error){throw error;}
  check(exact(value,['schema','evidenceHash','analysisHash','clauses','gaps','correctedAnalysis'])
    &&value.schema===ANALYSIS_AUDIT_SCHEMA,'','Return the closed Analysis audit artifact.');
  check(value.evidenceHash===canonicalHash(packet.evidence)&&value.evidenceHash===packet.evidenceHash,
    '/evidenceHash','The audit must bind the exact complete authoritative evidence and question context.');
  check(value.analysisHash===canonicalHash(packet.inputAnalysis)&&value.analysisHash===packet.analysisHash,
    '/analysisHash','The audit must bind the exact original Analysis result.');
  try {validateWorkflowRoleResult('analysis',value.correctedAnalysis,packet);}
  catch(error){throw workflowError('WORKFLOW_ANALYSIS_AUDIT_INVALID','The corrected Analysis violates its native result contract.',error.diagnostics);}
  const corrected=value.correctedAnalysis,sources=new Map(packet.evidence.sources.map(source=>[source.id,source.text]));
  const english=text=>typeof text==='string'&&text.trim().length>0&&text.length<=4000&&!text.includes('\0')
    &&isCanonicalEnglish(text,[...sources.values()]);
  const validSpan=span=>exact(span,['sourceId','start','end'])&&sources.has(span.sourceId)&&Number.isSafeInteger(span.start)
    &&Number.isSafeInteger(span.end)&&span.start>=0&&span.end>span.start&&span.end<=sources.get(span.sourceId).length;
  const spans=items=>list(items,32)&&items.every(validSpan)&&unique(items.map(key));
  const validIndexes=(items,values)=>list(items,values.length)&&unique(items)
    &&items.every(index=>Number.isSafeInteger(index)&&index>=0&&index<values.length);
  const links=quoteLinks(corrected,packet.evidence),oldIds=packet.inputAnalysis.gaps.map(gap=>gap.id),newIds=corrected.gaps.map(gap=>gap.id);
  const allIds=[...new Set([...oldIds,...newIds])];
  check(list(value.gaps,64)&&value.gaps.length===allIds.length&&unique(value.gaps.map(gap=>gap?.id))
    &&value.gaps.every(gap=>allIds.includes(gap?.id)),'/gaps','Account for every original and corrected gap ID exactly once.');
  const byGap=new Map();
  value.gaps.forEach((gap,index)=>{
    const at=`/gaps/${index}`;
    check(exact(gap,['id','disposition','rationale','blockedObligations','resolutions','requirementIndexes','decisionIndexes'])
      &&['answered','delegated','keep','conflict','unsupported'].includes(gap.disposition)&&english(gap.rationale)
      &&spans(gap.blockedObligations)&&spans(gap.resolutions)
      &&validIndexes(gap.requirementIndexes,corrected.requirements)&&validIndexes(gap.decisionIndexes,corrected.decisions),at,
    'Gap dispositions require a rationale, exact authoritative spans and valid corrected Analysis indexes.');
    const retained=newIds.includes(gap.id),original=oldIds.includes(gap.id);
    check(['keep','conflict'].includes(gap.disposition)?retained:original&&!retained,`${at}/disposition`,
      'Keep or conflict retains that exact gap ID; answered, delegated and unsupported remove an original gap only.');
    if(gap.disposition==='unsupported') {
      check(!gap.blockedObligations.length&&!gap.resolutions.length&&!gap.requirementIndexes.length&&!gap.decisionIndexes.length,at,
        'An unsupported question has no explicit blocked source obligation or invented resolution. Explain the unsupported scope.');
    } else {
      check(gap.blockedObligations.length>0,`${at}/blockedObligations`,'Every genuine or resolved gap must link its explicit blocked source obligation.');
      if(gap.disposition==='delegated') {
        check(gap.resolutions.length>0&&gap.decisionIndexes.length>0&&!gap.requirementIndexes.length,at,
          'Delegation requires an exact delegation span and a reasoned corrected decision proposal.');
        check(gap.decisionIndexes.every(index=>indexesFor(links,'decisions',index).some(match=>gap.resolutions.some(span=>overlaps(match,span)))),at,
          'Each delegated proposal must quote the exact resolution/delegation source.');
      } else {
        check(gap.requirementIndexes.length>0&&!gap.decisionIndexes.length,at,'The gap must link actual corrected source requirements.');
        const anchor=gap.disposition==='answered'?gap.resolutions:gap.blockedObligations;
        check(gap.requirementIndexes.every(index=>indexesFor(links,'requirements',index).some(match=>anchor.some(span=>overlaps(match,span)))),at,
          'Each requirement link must quote the exact obligation or supplied resolution.');
        check(gap.disposition==='answered'?gap.resolutions.length>0:gap.disposition==='conflict'?gap.resolutions.length>=2:gap.resolutions.length===0,at,
          'Answered gaps require supplied resolutions, conflicts require two distinct source spans, and unknowns cannot invent a resolution.');
      }
    }
    byGap.set(gap.id,gap);
  });
  check(list(value.clauses,10000)&&value.clauses.length===packet.evidence.clauses.length,'/clauses',
    'Audit every native source clause exactly once in its supplied order; do not omit context or unknown fragments.');
  const usedRequirements=new Set(),usedDecisions=new Set(),usedGaps=new Set();
  value.clauses.forEach((clause,index)=>{
    const at=`/clauses/${index}`,native=packet.evidence.clauses[index];
    check(exact(clause,['sourceId','start','end','disposition','rationale','requirementIndexes','decisionIndexes','gapIds'])
      &&sameSpan(clause,native)&&english(clause.rationale)&&['requirement','proposal','context','unknown'].includes(clause.disposition)
      &&validIndexes(clause.requirementIndexes,corrected.requirements)&&validIndexes(clause.decisionIndexes,corrected.decisions)
      &&list(clause.gapIds,32)&&unique(clause.gapIds)&&clause.gapIds.every(id=>newIds.includes(id)),at,
    'Each disposition must retain the exact native clause span, explain its meaning and link only actual corrected outputs.');
    if(clause.disposition==='requirement')check(clause.requirementIndexes.length>0,at,'Requirement fragments need corrected requirement indexes.');
    else if(clause.disposition==='proposal')check(clause.decisionIndexes.length>0,at,'Proposal fragments need corrected decision indexes.');
    else check(!clause.requirementIndexes.length&&!clause.decisionIndexes.length,at,'Context and unknown fragments cannot silently assert requirements or proposals.');
    if(clause.disposition==='context')check(!clause.gapIds.length,at,'Context alone does not create a blocking business gap.');
    clause.requirementIndexes.forEach(index=>{
      check(indexesFor(links,'requirements',index).some(match=>overlaps(match,native)),at,'A requirement index must quote this exact source fragment.');
      usedRequirements.add(index);
    });
    clause.decisionIndexes.forEach(index=>{
      check(indexesFor(links,'decisions',index).some(match=>overlaps(match,native)),at,'A decision index must quote this exact motivating source fragment.');
      usedDecisions.add(index);
    });
    clause.gapIds.forEach(id=>{
      check(byGap.get(id).blockedObligations.some(span=>overlaps(span,native)),at,'A retained gap must link the obligation in this exact source fragment.');
      usedGaps.add(id);
    });
  });
  check(usedRequirements.size===corrected.requirements.length&&usedDecisions.size===corrected.decisions.length&&usedGaps.size===newIds.length,
    '/clauses','Every corrected requirement, proposal and retained gap needs an exact source-fragment disposition link.');
  return value;
}

export const ANALYSIS_AUDIT_PROMPT=`Perform the one bounded Analysis coverage and clarification audit. This is an assignment within Analysis, not a new business role. Original sources remain authoritative working inputs; synthetic evaluation facts can guide this draft without becoming a real human transcript, adoption, confirmation or release. Generated questions only interpret paired answers; Knowledge and prior model outputs do not supply missing user facts.
Return only {schema:"${ANALYSIS_AUDIT_SCHEMA}",evidenceHash,analysisHash,clauses,gaps,correctedAnalysis}. Copy the supplied hashes exactly. correctedAnalysis uses the normal closed Analysis result {requirements:[{text,sourceQuote}],gaps:[{id,question,reason,kind:"user-fact"|"design-choice"}],knowledgeQuestions:[],affectedObjectIds:[],decisions:[{text,rationale,sourceQuote}]}; preserve every explicit obligation and reasoned delegation while keeping objective unknowns unknown. Read all supplied sources before correcting the analysis. Never force gaps empty or accept the candidate merely because an answer or quote exists.
${ANALYSIS_GAP_GUIDANCE}
clauses must contain exactly one item for each evidence.clauses entry in the exact supplied order, with only {sourceId,start,end,disposition,rationale,requirementIndexes,decisionIndexes,gapIds}. Copy native UTF-16 spans exactly. disposition is requirement, proposal, context or unknown. Explain each fragment, including provenance/context disclaimers and genuine unknowns. requirement links at least one corrected requirements index; proposal links at least one corrected decisions index. Either primary disposition may also link the other output kind when one native clause explicitly supports both a duty and a design proposal. Context/unknown link neither. Every primary and secondary index is zero-based, unique and must quote that exact source fragment. Context has no gapIds; an unknown need not be a blocking gap. Every corrected requirement/decision needs a fragment link.
gaps must account exactly once for the union of original inputAnalysis.gaps IDs and correctedAnalysis.gaps IDs, with only {id,disposition,rationale,blockedObligations,resolutions,requirementIndexes,decisionIndexes}. disposition is answered, delegated, keep, conflict or unsupported. Each span is exactly {sourceId,start,end} into evidence.sources only; at most 32 unique spans per array. Use the explicit obligation that the question blocks. answered removes an original ID and links exact supplied resolutions and corrected requirement indexes quoting them. delegated removes an original ID and links exact delegation plus corrected decision indexes quoting that delegation. keep retains an actual indispensable unknown with exact blocked obligation, corrected requirement indexes quoting it and no resolutions. conflict retains an actual source conflict with the blocked obligation, at least two distinct conflicting source spans and corrected requirement indexes. unsupported removes only a question with no indispensable explicit in-scope obligation; all its links are empty and the rationale explains the unsupported scope. Do not dismiss a genuine blocked business obligation as unsupported or claim a missing fact has been supplied. Every retained/new gap ID must appear on its blocked clause disposition. Never resolve a fact from generated options, Knowledge, a previous answer model or synthetic provenance alone.
Check links in both directions. For every clause.gapIds entry, that gap.blockedObligations must contain a real blocked obligation with the same sourceId overlapping this exact native clause: span.start < clause.end and clause.start < span.end. A merely related absence or constraint fragment does not automatically establish a blocked obligation; identify the actual obligation it prevents. Do not append spurious blocked spans to satisfy the link check. After correcting requirements or decisions, recheck all clause and gap indexes against the final correctedAnalysis arrays; never retain an old index merely because it once referred to related text. Each primary or secondary clause index must point to a sourceQuote whose exact source match overlaps that same clause. Recheck every link before returning, including links outside a reported repair diagnostic.
All generated text and rationales are nonempty English strings of at most 4000 characters. Standard Analysis limits remain 128 requirements, 64 decisions, 32 gaps, 16 Knowledge questions and 16000 total Knowledge question characters; sourceQuote copies exact original case and punctuation, at most 20000 characters. At most 64 union gap dispositions. Exact fragment coverage and valid links are accountability checks, not semantic proof. No mutation, invented fact, human approval or downstream execution is authorized. One corrected result only; no recursive audit.`;
