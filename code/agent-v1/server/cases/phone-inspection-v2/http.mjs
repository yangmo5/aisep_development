import http from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {readFile,realpath,stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ECOATM_STANDARD,ECOATM_SOURCE_DESCRIPTORS,ECOATM_POLICIES,OBSERVATION_ENUMS} from './standard-contract.mjs';

const agentRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const apiRoot='/api/phone-inspection-v2',cookieName='galaxy_inspection_v2_session',maxBody=12*1024*1024,lifetime=8*60*60*1000;
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'};
const error=(status,code,message)=>Object.assign(new Error(message),{status,code});
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const validPart=value=>/^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/u.test(value)&&!['.','..','__proto__','constructor','prototype'].includes(value);
const opaque=()=>randomBytes(32).toString('base64url');
function json(res,status,value){const bytes=Buffer.from(JSON.stringify(value)+'\n');res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':bytes.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(bytes);}
async function body(req,allowed){
 if(!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type']??''))throw error(400,'INPUT_INVALID','Use an application/json request body.');
 if(Number(req.headers['content-length'])>maxBody){req.resume();throw error(413,'BODY_TOO_LARGE','The request exceeds 12 MiB.');}
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>maxBody){req.resume();throw error(413,'BODY_TOO_LARGE','The request exceeds 12 MiB.');}chunks.push(chunk);}
 let input;try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw error(400,'INPUT_INVALID','Supply a valid JSON object.');}
 if(!plain(input)||Object.keys(input).some(key=>!allowed.includes(key)))throw error(400,'INPUT_INVALID','The request contains unsupported fields.');return input;
}
function statusFor(failure){
 if(failure.status>=400&&failure.status<600)return failure.status;
 const code=String(failure.code??'');
 if(/STALE|BUSY|CONFLICT|FINAL_REPORT_BLOCKED|REVIEW_ALREADY_SETTLED|JUDGMENT_INVALIDATED|BATCH_CORRUPT|BATCH_MEMBERSHIP_CHANGED|BATCH_STORE_INVALID/u.test(code))return 409;
 if(/NOT_FOUND/u.test(code))return 404;
 if(/UNAVAILABLE/u.test(code))return 503;
 if(/INVALID|REQUIRED|UNSUPPORTED|REJECTED|TOO_LARGE|UNREVIEWED|PHYSICAL_FACT_MUTATION/u.test(code))return 400;
 return 500;
}

/** The local server establishes operator/reviewer identity; JSON never does. */
export function createPhoneInspectionV2HttpServer({service,reviewer,uiDir=path.join(agentRoot,'ui/phone-inspection-v2'),sharedUiDir=path.join(agentRoot,'ui/shared')}={}){
 if(!reviewer||reviewer.role!=='human'||typeof reviewer.id!=='string'||!reviewer.id.trim())throw error(400,'HUMAN_REVIEWER_REQUIRED','A server-configured human operator is required.');
 if(!service||typeof service.getInspection!=='function')throw error(400,'SERVICE_REQUIRED','A v2 inspection application service is required.');
 const identity=Object.freeze({id:reviewer.id,role:'human',...(typeof reviewer.label==='string'?{label:reviewer.label}:{})}),uiRoot=path.resolve(uiDir),sharedRoot=path.resolve(sharedUiDir),sessions=new Map();let baseUrl='';
 function origin(req){if(req.headers['sec-fetch-site']==='cross-site'||req.headers.origin!==undefined&&req.headers.origin!==baseUrl)throw error(403,'ORIGIN_REJECTED','Use the inspection application origin.');}
 function findSession(req){const values=String(req.headers.cookie??'').split(';').map(value=>value.trim()).filter(value=>value.startsWith(cookieName+'='));if(values.length!==1)return null;const id=values[0].slice(cookieName.length+1),session=sessions.get(id);if(!session||session.expiresAt<=Date.now()){sessions.delete(id);return null;}return session;}
 function authorize(req){const session=findSession(req);if(!session)throw error(401,'SESSION_REQUIRED','Open an inspection application session first.');if(req.method!=='GET'){const supplied=Buffer.from(String(req.headers['x-csrf-token']??'')),expected=Buffer.from(session.csrfToken);if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected))throw error(403,'CSRF_REJECTED','A valid session CSRF token is required.');}return session;}
 async function asset(res,root,relative){const extension=path.extname(relative);if(!mime[extension]||root===sharedRoot&&extension==='.html')throw error(404,'NOT_FOUND','The asset does not exist.');let target;try{const actualRoot=await realpath(root);target=await realpath(path.resolve(root,relative));if(!target.startsWith(actualRoot+path.sep)||!(await stat(target)).isFile())throw new Error('outside');}catch{throw error(404,'NOT_FOUND','The asset does not exist.');}const bytes=await readFile(target);res.writeHead(200,{'Content-Type':mime[extension],'Content-Length':bytes.length,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'});res.end(bytes);}
 function binary(res,value,download=false){if(!(value?.bytes instanceof Uint8Array)||typeof value.type!=='string')throw error(500,'ASSET_INVALID','The saved asset cannot be read.');const name=/^[A-Za-z0-9._-]{1,180}$/u.test(value.name??'')?value.name:download?'inspection-report.json':'inspection-image';res.writeHead(200,{'Content-Type':value.type,'Content-Length':value.bytes.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(download?{'Content-Disposition':`attachment; filename="${name}"`}:{})});res.end(value.bytes);}
 async function route(req,res){
  if(!baseUrl||req.headers.host!==new URL(baseUrl).host)throw error(403,'HOST_REJECTED','Use the server exact local address.');
  const rawPath=String(req.url??'').split('?')[0];if(/\\|%(?:2e|2f|5c|00)/iu.test(rawPath))throw error(404,'NOT_FOUND','The route does not exist.');
  let pathname;try{pathname=decodeURIComponent(new URL(req.url,baseUrl).pathname);}catch{throw error(404,'NOT_FOUND','The route does not exist.');}
  if(pathname==='/health'||pathname===apiRoot+'/health'){if(req.method!=='GET')throw error(405,'METHOD_NOT_ALLOWED','Use GET for health.');origin(req);return json(res,200,{ok:true,status:'ok',schema:'galaxy-phone-inspection-health/2',scope:'ecoatm.fullcase',capabilities:service.capabilities});}
  if(!pathname.startsWith('/api/')){
   if(req.method!=='GET')throw error(405,'METHOD_NOT_ALLOWED','Use GET for assets.');
   if(['/','/phone-inspection','/phone-inspection/','/phone-inspection-v2','/phone-inspection-v2/'].includes(pathname))return asset(res,uiRoot,'index.html');
   for(const [prefix,root]of[['/ui/phone-inspection-v2/',uiRoot],['/ui/shared/',sharedRoot]])if(pathname.startsWith(prefix))return asset(res,root,pathname.slice(prefix.length));
   throw error(404,'NOT_FOUND','The route does not exist.');
  }
  origin(req);
  if(pathname===apiRoot+'/session'){
   if(req.method!=='GET')throw error(405,'METHOD_NOT_ALLOWED','Use GET for a session.');let session=findSession(req);
   if(!session){for(const [id,value]of sessions)if(value.expiresAt<=Date.now())sessions.delete(id);if(sessions.size>=64)throw error(503,'SESSION_LIMIT','Too many browser sessions are open.');const id=opaque();session={csrfToken:opaque(),expiresAt:Date.now()+lifetime};sessions.set(id,session);res.setHeader('Set-Cookie',`${cookieName}=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${lifetime/1000}`);}
   return json(res,200,{csrfToken:session.csrfToken,reviewer:{id:identity.id,label:identity.label??identity.id},capabilities:service.capabilities});
  }
  authorize(req);
  if(pathname===apiRoot+'/schema'&&req.method==='GET')return json(res,200,{schema:'galaxy-acquisition-ui-contract/2',observations:OBSERVATION_ENUMS,standard:ECOATM_STANDARD,sources:ECOATM_SOURCE_DESCRIPTORS,policies:ECOATM_POLICIES});
  if(pathname!==apiRoot&&!pathname.startsWith(apiRoot+'/'))throw error(404,'NOT_FOUND','The route does not exist.');
  const parts=pathname.slice(apiRoot.length).split('/').filter(Boolean);
  if(!parts.length){if(req.method==='GET')return json(res,200,{inspections:await service.listInspections()});if(req.method==='POST')return json(res,201,await service.createInspection(await body(req,['deviceId'])));throw error(405,'METHOD_NOT_ALLOWED','Use GET or POST for inspections.');}
  if(!parts.every(validPart))throw error(404,'NOT_FOUND','The route does not exist.');
  if(parts[0]==='batches'){
   if(parts.length===1){if(req.method==='GET')return json(res,200,{batches:await service.listBatches()});if(req.method==='POST')return json(res,201,await service.createBatch(await body(req,['name','inspectionIds'])));throw error(405,'METHOD_NOT_ALLOWED','Use GET or POST for inspection batches.');}
   if(parts.length===2){if(req.method==='GET')return json(res,200,await service.getBatch({batchId:parts[1]}));throw error(405,'METHOD_NOT_ALLOWED','Use GET to read an inspection batch.');}
   throw error(404,'NOT_FOUND','The route does not exist.');
  }
  const inspectionId=parts[0];
  if(parts.length===1&&req.method==='GET')return json(res,200,await service.getInspection({inspectionId}));
  if(parts.length===3&&req.method==='GET'){if(parts[1]==='images')return binary(res,await service.readImage({inspectionId,imageId:parts[2]}));if(parts[1]==='reports')return binary(res,await service.readReport({inspectionId,filename:parts[2]}),true);}
  const allowed={images:['expectedRevision','name','type','dataUrl','note','annotations','sessionId','observe'],notes:['expectedRevision','note'],evidence:['expectedRevision','component','observations','provenance','imageIds','note'],reassess:['expectedRevision','component'],reviews:['expectedRevision','checkId','expectedJudgmentId','decision','reason','amendedJudgment'],report:['expectedRevision']};
  if(parts.length===2&&Object.hasOwn(allowed,parts[1])){
   if(req.method!=='POST')throw error(405,'METHOD_NOT_ALLOWED','This operation requires POST.');const input={inspectionId,...await body(req,allowed[parts[1]])},context={operator:identity,reviewer:identity};let value;
   if(parts[1]==='images')value=await service.addImage(input);else if(parts[1]==='notes')value=await service.addNote(input,context);else if(parts[1]==='evidence')value=await service.submitEvidence(input,context);else if(parts[1]==='reassess')value=await service.reassess(input);else if(parts[1]==='reviews')value=await service.review(input,context);else value=await service.exportReport(input);
   return json(res,200,value);
  }
  throw error(404,'NOT_FOUND','The route does not exist.');
 }
 const server=http.createServer((req,res)=>{route(req,res).catch(failure=>{if(res.headersSent){res.end();return;}const status=statusFor(failure);json(res,status,{error:{code:status===500?'INTERNAL_ERROR':failure.code??'REQUEST_FAILED',message:status===500?'The inspection request could not be completed.':failure.message}});});});
 server.requestTimeout=180000;server.headersTimeout=30000;
 return {server,get baseUrl(){return baseUrl;},async listen({port=0,host='127.0.0.1'}={}){if(!['127.0.0.1','::1','localhost'].includes(host))throw error(400,'LISTEN_ADDRESS_INVALID','Use a loopback listen address.');if(!Number.isSafeInteger(port)||port<0||port>65535)throw error(400,'PORT_INVALID','The port must be an integer from 0 to 65535.');if(server.listening)return server.address().port;await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,()=>{server.removeListener('error',reject);resolve();});});baseUrl=`http://${host==='::1'?'[::1]':host}:${server.address().port}`;return server.address().port;},async close(){sessions.clear();if(server.listening)await new Promise((resolve,reject)=>{server.close(failure=>failure?reject(failure):resolve());server.closeIdleConnections();});baseUrl='';}};
}
