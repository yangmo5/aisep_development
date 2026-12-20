import {readSourceBundle} from './conversation-sources.mjs';
import {applicablePracticeEntries,resolvePractice,selectPractices} from '../../../knowledge/practices.mjs';

// Only the installed draft can supply pins. An empty bundle also records
// an opt-out. Legacy spaces without that reference can run local diagnostics only.
export function installedPracticeEntries(projectDir,space,projectId) {
  const hash=space?.events?.findLast(e=>e.kind==='space_draft_installed')?.sourceBundleHash;
  if(!hash)return null;
  try {
    const bundle=readSourceBundle(projectDir,hash,{expectedProjectId:projectId});
    const statements=(space.sources??[]).filter(s=>['user_stated','feedback'].includes(s.kind));
    const text=[...new Set([...bundle.userMessages,...statements].map(s=>s.text))].join('\n');
    return applicablePracticeEntries(bundle.knowledge,text,space);
  } catch(error) {
    if(!String(error.code).startsWith('SOURCE_BUNDLE_'))throw error;
    return [];
  }
}
export function installedPractices(projectDir,space,{legacy=false,projectId}={}) {
  const entries=installedPracticeEntries(projectDir,space,projectId);
  if(entries)return entries.map(p=>({...resolvePractice(p),origin:'pinned'}));
  if(!legacy)return [];
  const text=(space?.sources??[]).filter(s=>['user_stated','feedback'].includes(s.kind)).map(s=>s.text).join('\n');
  return selectPractices(text,space??{}).filter(p=>p.id==='stock-retry').map(p=>({...p,origin:'diagnostic'}));
}
