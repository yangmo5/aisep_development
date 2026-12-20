import {readEvolutionCandidate} from '../requirements/space/hci/evolution-candidate-store.mjs';
import {currentDisplay} from '../requirements/space/hci/linked-records.mjs';
import {requestedEffects,resolveEffects} from '../requirements/space/presentation-effects.mjs';
// Additive display projection. The native source ledger and pinned HCI core keep
// ownership of meaning; a clause quotation must never alias another source.
import {listSpaceEvents,readSpaceRecord} from '../requirements/space/space-store.mjs';
import {workingIdentity} from '../requirements/space/hci/governance.mjs';
import {spaceInternalApi} from '../requirements/space/service.mjs';
import {chooseWorkingCandidate} from '../requirements/space/hci/projection.mjs';
import {compareSourceTextRanges} from './source-text-ranges.mjs';
import {collectionPresentation} from './collection-presentation.mjs';

export const WORKBENCH_SOURCE_CATALOG_SCHEMA = 'aisep-workbench-source-catalog/1';

export function enrichWorkbenchSources(view, space) {
  if (!view || view.schema !== 'aisep-hci-workbench/1') return view;
  const working = workingIdentity(space);
  if (!space || !view.workingDraft?.hash || view.workingDraft.hash !== working.hash || view.workingDraft.revision !== working.revision) {
    throw Object.assign(new Error('The exact source catalog no longer matches the workbench working version.'), {code: 'HCI_SOURCE_WORKING_STALE'});
  }
  return {...view, sourceCatalog: {
    schema: WORKBENCH_SOURCE_CATALOG_SCHEMA,
    working: {revision: working.revision, hash: working.hash},
    entries: structuredClone(Array.isArray(space.sources) ? space.sources : []),
  }};
}

export function enrichProjectWorkbenchSources(projectDir, view, projectId) {
  const space=readSpaceRecord(projectDir)?.space;
  const result=enrichWorkbenchSources(view,space);
  // These preview flows are separate from conversation turns. Show only the
  // verbatim feedback of applied changes in the current project's chronology.
  const applied=space?.events?.filter(e=>e.kind==='space-evolution-adopted' &&
    /^(?:optional-column|collection-view|collection-rules|linked-display|surface|reframe)-[a-f0-9]{24}$/u.test(e.candidateId))??[];
  if(applied.length&&result?.sourceCatalog){
    const stamps=new Map(listSpaceEvents(projectDir).map(e=>[e.id,e.at]));
    const texts=new Map(space.sources.filter(s=>s.kind==='feedback').map(s=>[s.id,s.text]));
    result.appliedFeedback=applied.flatMap(e=>{
      let text=texts.get('source.evolution.'+e.candidateId);
      let details={};
      if(/^(surface|reframe)-/u.test(e.candidateId))try{
        const {candidateId,expectedWorking,proposalHash}=e;
        const {text:original,answer,rule,design}=readEvolutionCandidate(projectDir,'structural',{candidateId,expectedWorking,proposalHash}).request;
        // A structured choice in the preview belongs in the receipt, not the user's quotation.
        if(text===original+(answer?'\n'+answer:'')){
          text=original;
          details={candidateId};
          if(design){
            const {kind,editor,reviewer,approved,item}=design;
            details.reframe={kind,editor,reviewer,approved,item};
          }
          if(rule?.rate)details.rate=rule.rate;
          if(rule?.recheck)details.recheck=rule.recheck;
          if(rule?.inTransit)details.inTransit=true;
          // Describe only the event that was actually applied. Newer working
          // rules may have different values and must not rewrite this reply.
          if(rule&&Object.keys(rule).length===1){
            const [kind]=Object.keys(rule);
            if(['reverseView','union','release','copyList','compareTargets','singlePrint','sum'].includes(kind)&&rule[kind]===true)details.adjustment={kind};
            if(kind==='group'&&typeof rule.group==='string'&&rule.group.trim())details.adjustment={kind,name:rule.group};
            if(kind==='perUnit'&&typeof rule.perUnit?.name==='string'&&rule.perUnit.name.trim()&&
              ['string','number'].includes(typeof rule.perUnit.size)&&/^\d{1,10}(?:\.\d{1,6})?$/u.test(rule.perUnit.size)&&Number(rule.perUnit.size)>0){
              details.adjustment={kind,name:rule.perUnit.name,size:rule.perUnit.size};
            }
          }
        }
      }catch{/* The source itself is retained even when a local receipt is missing. */}
      if(e.candidateId.startsWith('collection-rules-'))try{
        const {candidateId,expectedWorking,proposalHash}=e;
        const {form}=readEvolutionCandidate(projectDir,'structural',{candidateId,expectedWorking,proposalHash}).request;
        details={candidateId,form,labels:space.presentation.queryLabels['query.collection.list']};
      }catch{/* Original feedback is still available. */}
      if(e.candidateId.startsWith('linked-display-'))try{
        const {candidateId,expectedWorking,proposalHash}=e;
        const {rule}=readEvolutionCandidate(projectDir,'structural',{candidateId,expectedWorking,proposalHash}).request;
        const parent=space.base.model.queries.find(q=>q.id===rule.queryId)?.name;
        if(rule.publication){
          details={candidateId,publication:rule.publication};
          if(rule.publication.answer&&text?.endsWith('\n'+rule.publication.answer))text=text.slice(0,-1-rule.publication.answer.length);
        }
        if(rule.kind==='repeat')details={candidateId,repeat:rule};
        if(rule.kind==='transaction')details={candidateId,transaction:rule};
        if(rule.kind==='activity')details={candidateId,activity:rule.summary??true};
        if(rule.kind==='visual'&&parent)details={candidateId,visual:true};
        if(rule.kind==='design'&&parent)details={candidateId,design:rule.layout};
        if(rule.kind==='capacity'&&parent)details={candidateId,capacity:{parent,limit:rule.limit}};
      }catch{/* Historical projects may no longer hold a comparison. */}
      return text?[{id:e.id,at:stamps.get(e.id),previousHash:e.expectedWorking.hash,text,...details}]:[];
    });
  }
  const basis=result?.understanding?.basis;
  if (!basis?.candidateId || !space?.sourceLedger?.clauses?.length || basis.working?.hash!==result.workingDraft?.hash ||
      basis.working.revision!==result.workingDraft.revision) return result;
  // Reuse the same cached, materialized candidate as the workbench. Reading
  // space.base here would silently ignore the chosen fragments and policies.
  const candidate=chooseWorkingCandidate(spaceInternalApi.computation(projectDir,space).candidates,space);
  if (candidate?.id!==basis.candidateId || (candidate.specIdentity?.specHash??candidate.specHash??null)!==basis.specificationHash) return result;
  const rows=compareSourceTextRanges(space,candidate.model);
  const collection=collectionPresentation(projectDir,space,candidate,result,projectId);
  if(collection)result.collection=collection;
  const display=currentDisplay(projectDir,space,{includeView:true,projectId});
  if(display)result.linkedDisplay=display;
  const interactions=workingInteractions(space,{...candidate.model,queries:candidate.queryModule?.queries??[]},collection);
  if(interactions)result.interactions=interactions;
  return rows.length?{...result,textRangeReview:{working:result.sourceCatalog.working,candidateId:candidate.id,
    specificationHash:basis.specificationHash,rows}}:result;
}

// Only derive projections at read time, never backfill a working version. The
// command permissions and actual rows are rechecked in the current trial.
export function workingInteractions(space,model,collection){
  const expectations=space.sources.filter(s=>['user_stated','feedback'].includes(s.kind)&&typeof s.text==='string')
    .flatMap(s=>requestedEffects(s.text).map(e=>({...e,sourceId:s.id})));
  if(!expectations.length)return null;
  const bindings=collection?.effects?.filter(e=>e.queryId==='query.collection.list'&&e.kind!=='play.audio')??[];
  const audio=expectations.find(e=>e.kind==='play.audio');
  const player=audio&&audioBinding(model,audio);
  if(player)bindings.push(player.effect);
  const {bound,gaps}=resolveEffects({expectations,bindings,model,sources:space.sources});
  return {bound,gaps,...(player&&bound.includes(player.effect)?{audio:player.inputs}:{})};
}
function audioBinding(model,expected){
  const actions=model.actions??[],q=model.queries?.[0],fields=q?.resultType?.elementType?.fields;
  if(actions.length!==2||model.queries?.length!==1||q.inputFields?.length||!fields)return null;
  const matches=(field,re)=>re.test(field.id.split('.').at(-1)+' '+(field.name??''));
  const label=/name|title|名称|名字|文件名/iu,ref=/source|ref|path|uri|来源|路径|引用/iu;
  const add=actions.find(a=>a.inputFields.length===2&&a.inputFields.every(i=>i.valueType.kind==='text')&&matches(a,/drag|drop|import|upload|add|拖|导入|加入|新增/iu));
  const play=actions.find(a=>a.inputFields.length===1&&a.inputFields[0].valueType.kind==='integer'&&matches(a,/play|listen|audition|preview|播放|试听/iu));
  const changes=a=>a?.effects?.length===1&&a.effects[0].fieldId===q.source?.id;
  if(!add||!play||!changes(add)||!changes(play))return null;
  const name=add.inputFields.find(f=>matches(f,label)),source=add.inputFields.find(f=>matches(f,ref));
  const column=re=>fields.find(f=>f.valueType?.kind==='text'&&matches(f,re))?.id;
  const nameColumn=column(label),refColumn=column(ref);
  if(!name||!source||name===source||!nameColumn||!refColumn||refColumn===nameColumn)return null;
  return {effect:{...expected,id:'effect.play.audio',version:1,queryId:q.id,fieldIds:[refColumn]},
    inputs:{add:add.id,name:name.id,ref:source.id,play:play.id,number:play.inputFields[0].id,queryId:q.id,nameColumn,refColumn}};
}
