// Read-only checks of the three local instances present at review time. No project data is persisted here.
import fs from 'node:fs';
const result=[];
for(const port of [4318,4332,4334]){
 const routes=['/api/requirements-space/knowledge','/api/requirements-space/knowledge?q=库存','/api/requirements-space/knowledge?q=inventory','/api/requirements-space/knowledge?source=inventory_management','/api/knowledge','/api/templates','/api/template-rag?mode=hybrid&limit=6&q=库存'];
 if(port===4334)routes.push('/api/projects/p_20261214_44c166/requirement-space/knowledge');
 for(const route of routes){
  try{const r=await fetch(`http://127.0.0.1:${port}${route}`,{method:'GET',redirect:'error',signal:AbortSignal.timeout(5000)});const j=await r.json();
   result.push({port,route,status:r.status,error:j.error,templates:j.templates?.length,sources:j.sources?.length,asset:j.asset?.id,modules:j.modules?.length,results:j.results?.length,inMaterial:j.material?.results?.length,
     ...(j.pins?{projectPins:j.pins.length,availableUpgrades:j.availableUpgrades?.length,hasLastReceipt:!!j.lastReceipt,hasParticipation:!!j.participation}:{})});
  }catch(e){result.push({port,route,error:e.name});}
 }
}
console.log(result.map(r=>r.status??r.error));fs.writeFileSync(new URL('./http.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
