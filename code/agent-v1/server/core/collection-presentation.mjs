import {checkedWorkspaceView} from './workspace-visual.mjs';
import {restoreOptionalColumns} from './collection-columns.mjs';
import {readEvolutionCandidate} from '../requirements/space/hci/evolution-candidate-store.mjs';
import {collectionViewContract} from './collection-view.mjs';
import {visualRequest} from '../../ui/shared/collection-view.js';
import {canonicalHash} from '../requirements/identity.mjs';
import {readRequirementsConversation} from '../requirements/space/hci/conversation.mjs';
import {directTextLimits} from '../requirements/text-limits.mjs';
import {compileCollection,readableCollectionVersion} from './collection-draft.mjs';

// A compact view is valid for the installed draft and text-rule edits. Never
// reuse a stale intake plan after an unrelated structural change.
export function collectionPresentation(directory,space,candidate,projection=null,expectedProject) {
  if(space?.id!=='space.llm.collection'||!candidate)return null;
  const install=space.events.find(event=>event.kind==='space_draft_installed');
  if(!install || space.events.some(event=>event.atRevision>install.atRevision &&
    event.kind!=='space_capabilities_projected' && event.kind!=='space_acceptance_reviewed' &&
    !(event.kind==='space-evolution-adopted' && (event.evolutionType==='application-environment' || /^(?:text-rule|rate-column|collection-view|collection-rules|optional-column)-/u.test(event.candidateId)))))return null;
  const turn=readRequirementsConversation(directory).turns.find(t=>t.status==='prototype'&&t.result?.draftHash===install.draftHash);
  const meta=turn?.result?.meta;
  if(!readableCollectionVersion(meta?.promptVersion)||!meta.collection)return null;
  const source=meta.collection.clarification?[meta.collection.clarification.original,meta.collection.clarification.answer].join('\n'):turn.text;
  // Match the installed hash with the original compiler behavior. Do not
  // attach a new uniqueness constraint while opening an older project.
  const legacyNumber=/^unified\/(?:[1-9]|1[01])$/u.test(meta.promptVersion);
  if(canonicalHash(compileCollection(source,meta.collection,{legacyNumber}))!==install.draftHash)return null;
  const plan=structuredClone(meta.collection);
  // Older intake receipts predate showTotals. Keep their stored draft unchanged
  // and suppress the implicit sum for measurements and charts only.
  if(projection&&plan.showTotals===undefined&&(meta.trialView||plan.fields.some(f=>/温度|高度|海拔|气温|temperature|altitude|height/iu.test(f.label))))
    plan.showTotals=/(?:总计|合计|求和|加总|总和|累计|\b(?:totals?|sum)\b)/iu.test(turn.text);
  if(space.presentation?.effects)plan.effects=structuredClone(space.presentation.effects);
  if(!restoreOptionalColumns(plan,space,candidate))return null;
  const add=candidate.model.actions.find(action=>action.id==='action.collection.add');
  if(!add)return null;
  const limits=directTextLimits(add);
  for(const field of plan.fields)if(field.kind==='text') {
    const limit=limits['add.'+field.id]??{};
    if(limit.max!==undefined)field.max=limit.max;
    else delete field.max;
    field.required=limit.min===1;
  }
  if(projection){
    // Only a sealed local artifact can be mounted. Never include model code in
    // a downloaded collection, a generated application or the canonical RDL.
    const last=space.events.findLast(e=>e===install||e.candidateId?.startsWith('collection-view-'));
    let view=null,basis=install.draftHash;
    if(last===install)view=meta.deferredView?checkedWorkspaceView(directory,turn,expectedProject):meta.trialView;
    else if(last?.candidateId?.startsWith('collection-view-')){
      const {candidateId,proposalHash,expectedWorking}=last;
      try {
        const {request}=readEvolutionCandidate(directory,'structural',{candidateId,proposalHash,expectedWorking});
        view=request.trialView;basis=expectedWorking;
      } catch { /* A missing artifact must not block the original form. */ }
    }
    if(view?.pending){
      // A new column adopted while the original chart was pending changes its query shape.
      const columns=value=>collectionViewContract({projectId:expectedProject??'current',basis,request:meta.deferredView,plan:value}).declaration.version;
      if(columns(plan)===columns(meta.collection))projection.trialView={...view,basis};
    }
    else if(view?.ok&&view.declaration?.scope){
      const {projectId}=view.declaration.scope;
      const {declaration}=collectionViewContract({projectId,basis,request:view.request,plan});
      if((!expectedProject||expectedProject===projectId)&&canonicalHash(declaration)===canonicalHash(view.declaration))projection.trialView=view;
    }
    if(!projection.trialView && (meta.deferredView||meta.interaction||space.sources.some(s=>['user_stated','feedback'].includes(s.kind)&&visualRequest(s.text))))
      projection.trialView={ok:false,error:{code:'stale'},fragment:null};
  }
  return plan;
}
