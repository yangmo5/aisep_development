import {createHash} from 'node:crypto';
import {canonicalHash,HASH_TEXT} from '../../identity.mjs';

const selectionSchema='aisep-knowledge-selection/1';
const templateSchema='aisep-template-selection/1';
const evidenceSchema='aisep-verified-knowledge-material/1';
const sha=text=>createHash('sha256').update(text,'utf8').digest('hex');
const closed=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
 &&Object.keys(value).length===keys.length&&Object.keys(value).every(key=>keys.includes(key));
const bounded=(value,max)=>typeof value==='string'&&value.trim().length>0&&value.length<=max&&!value.includes('\0');
const reject=(code,message)=>{throw Object.assign(new Error(message),{code,status:400});};

export function parseKnowledgeSelection(value) {
 if(value?.schema===templateSchema&&closed(value,['schema','sourceId','snapshot','excerptIds'])
  &&closed(value.snapshot,['id','version','hash'])&&bounded(value.sourceId,180)&&/^[a-zA-Z][a-zA-Z0-9._-]*$/.test(value.sourceId)
  &&value.snapshot.id===value.sourceId&&bounded(value.snapshot.version,100)&&HASH_TEXT.test(value.snapshot.hash??'')
  &&Array.isArray(value.excerptIds)&&value.excerptIds.length===1&&bounded(value.excerptIds[0],1000))return structuredClone(value);
 if(!closed(value,['schema','sourceId','snapshot','excerptIds'])||value.schema!==selectionSchema
  ||!bounded(value.sourceId,1000)||!value.sourceId.startsWith('project-background:')
  ||!closed(value.snapshot,['id','version','hash'])||!bounded(value.snapshot.id,180)||!bounded(value.snapshot.version,100)
  ||!HASH_TEXT.test(value.snapshot.hash??'')||value.sourceId!=='project-background:'+value.snapshot.id
  ||!Array.isArray(value.excerptIds)||!value.excerptIds.length||value.excerptIds.length>128
  ||value.excerptIds.some(id=>!bounded(id,1000))||new Set(value.excerptIds).size!==value.excerptIds.length) {
  reject('CONVERSATION_KNOWLEDGE_INVALID','Select exact Knowledge excerpts with their current snapshot identity.');
 }
 return structuredClone(value);
}

function selectionText(selection,chosen) {
 const {snapshot}=selection;
 const header=`Knowledge reference: ${snapshot.id} @ ${snapshot.version}\nSnapshot hash: ${snapshot.hash}\nProvided reference; source interpretation and requirements adoption remain separate.\n`;
 return header+chosen.map(excerpt=>{
  const {snapshot:ignored,...identity}=excerpt.provenance??{};
  return `\nSource: ${JSON.stringify(identity)}\n${excerpt.text}`;
 }).join('\n');
}

// Only server-normalized materials may carry this marker. parseTurn discards
// client-supplied markers; frozen conversation contexts retain the exact binding.
export function verifiedKnowledgeMaterial(material) {
 const evidence=material?.readEvidence;
 return typeof material?.text==='string'&&material.knowledgeSelection&&closed(evidence,['schema','textHash','selectionHash'])
  &&evidence.schema===evidenceSchema&&evidence.textHash===sha(material.text)
  &&evidence.selectionHash===canonicalHash(material.knowledgeSelection);
}

export async function bindKnowledgeSelectionMaterials(materials,{sourceDetail,storedMaterials=[]}={}) {
 const result=[];
 for(const material of materials) {
  if(!Object.hasOwn(material,'knowledgeSelection')){result.push(material);continue;}
  const selection=parseKnowledgeSelection(material.knowledgeSelection);
  const stored=storedMaterials.find(item=>item.id===material.id&&item.name===material.name&&item.text===material.text
   &&canonicalHash(item.knowledgeSelection)===canonicalHash(selection)&&verifiedKnowledgeMaterial(item));
  if(stored){result.push(structuredClone(stored));continue;}
  if(typeof sourceDetail!=='function')reject('CONVERSATION_KNOWLEDGE_UNAVAILABLE','The selected Knowledge source cannot be verified. Reopen the Knowledge library and try again.');
  let detail;
  try{detail=await sourceDetail(selection.sourceId);}catch{reject('CONVERSATION_KNOWLEDGE_UNAVAILABLE','The selected Knowledge source could not be read. Reopen the Knowledge library and try again.');}
  const asset=detail?.existingSource??detail?.asset;
  if(selection.schema===templateSchema){
   if(!asset||asset.id!==selection.sourceId||asset.sourceHash!==selection.snapshot.hash||
      (asset.managedVersion??'registered')!==selection.snapshot.version)
     reject('CONVERSATION_KNOWLEDGE_STALE','模板已经更新，请重新选择条款。 The template has changed. Select the clause again.');
   const clause=asset.clauses?.find(c=>c.id===selection.excerptIds[0]);
   if(!clause||clause.text!==material.text)reject('CONVERSATION_KNOWLEDGE_CHANGED','请使用所选条款原文。 Attach the exact selected clause.');
   result.push({...material,knowledgeSelection:selection,readEvidence:{schema:evidenceSchema,textHash:sha(material.text),selectionHash:canonicalHash(selection)}});
   continue;
  }
  if(asset?.id!==selection.sourceId||asset.kind!=='project-background'||detail?.provenance?.kind!=='project-background'
   ||canonicalHash(detail.provenance.snapshot)!==canonicalHash(selection.snapshot)) {
   reject('CONVERSATION_KNOWLEDGE_STALE','The selected Knowledge snapshot changed or is unavailable. Select its excerpts again.');
  }
  const selected=new Set(selection.excerptIds),chosen=(Array.isArray(detail.excerpts)?detail.excerpts:[]).filter(item=>selected.has(item.id));
  if(chosen.length!==selection.excerptIds.length||chosen.some((item,index)=>item.id!==selection.excerptIds[index]
   ||typeof item.text!=='string'||canonicalHash(item.provenance?.snapshot)!==canonicalHash(selection.snapshot))
   ||selectionText(selection,chosen)!==material.text) {
   reject('CONVERSATION_KNOWLEDGE_CHANGED','The selected Knowledge text or excerpt identities differ. Add the exact excerpts again.');
  }
  result.push({...material,knowledgeSelection:selection,readEvidence:{schema:evidenceSchema,textHash:sha(material.text),selectionHash:canonicalHash(selection)}});
 }
 return result;
}

export function feedbackMaterialText(material) {
 return material.readOnly===true&&typeof material.text==='string'&&material.textHash===sha(material.text)
  ?material.text:(material.clauses??[]).map(clause=>clause.text).join('\n');
}
