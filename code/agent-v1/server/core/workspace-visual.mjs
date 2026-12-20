import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {spaceDir} from '../requirements/space/space-store.mjs';
import {writeJsonAtomic} from '../store.mjs';
import {canonicalHash} from '../requirements/identity.mjs';
import {makeCollectionView,collectionViewContract} from './collection-view.mjs';

// Only an original conversation can schedule a custom view. Project opens,
// live reads, filters, preview clicks and restarts never start generation.
const active=new Map();
const pathFor=(dir,hash)=>join(spaceDir(dir),'workspace-views',canonicalHash(hash)+'.json');
export function savedWorkspaceView(dir,hash){
  const file=pathFor(dir,hash);
  if(active.has(file))return {pending:true,elapsedMs:Math.max(0,Date.now()-active.get(file))};
  try{return JSON.parse(readFileSync(file,'utf8'));}catch{return {ok:false};}
}
export function scheduleWorkspaceView(dir,projectId,turn,modelClient){
  const {meta,draftHash}=turn.result??{};
  const plan=meta?.collection??meta?.display?.visualPlan;
  if(turn.status!=='prototype'||!meta?.deferredView||!plan)return;
  const file=pathFor(dir,draftHash);if(active.has(file))return;
  try{readFileSync(file);return;}catch(error){if(error.code!=='ENOENT')return;}
  const start=Date.now();
  active.set(file,start);
  const store=result=>writeJsonAtomic(file,{...result,elapsedMs:Date.now()-start});
  void makeCollectionView({projectId,basis:draftHash,plan,request:meta.deferredView,modelClient})
    .then(store,()=>store({ok:false})).catch(()=>{}).finally(()=>active.delete(file));
}
export function checkedWorkspaceView(dir,turn,expectedProject){
 const {meta,draftHash}=turn.result,plan=meta.collection??meta.display?.visualPlan;
 const view=meta.deferredView?savedWorkspaceView(dir,draftHash):meta.trialView;
 if(view?.pending)return view;
 // A failed design still incurred work. Return its metering without any generated code.
 if(!view?.ok)return view?.meta&&view.request===meta.deferredView&&(!expectedProject||view.declaration?.scope?.projectId===expectedProject)
   ?{ok:false,meta:view.meta,elapsedMs:view.elapsedMs}:{ok:false};
 const projectId=view.declaration?.scope?.projectId;
 if(!plan||!projectId||expectedProject&&projectId!==expectedProject||meta.deferredView&&view.request!==meta.deferredView)return {ok:false};
 const expected=collectionViewContract({projectId,basis:draftHash,plan,request:view.request});
 return canonicalHash(expected.declaration)===canonicalHash(view.declaration)?view:{ok:false};
}
