import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {hash} from '../hash.mjs';
import {inspectJSON} from '../schema.mjs';
import {commerceUiHtml} from './ui.mjs';

const COOKIE='aisep_commerce',MAX_BODY=1024*1024;
const refusal=code=>({status:'blocked',diagnostics:[{code,severity:'error',message:code}]});
const send=(res,status,value,headers={})=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});res.end(JSON.stringify(value));};
function tokenFrom(header){const matches=(header??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+'='));return matches.length===1?matches[0].slice(COOKIE.length+1):null;}
async function readJSON(req){let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>MAX_BODY)throw new Error('RESOURCE_LIMIT');chunks.push(chunk);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
/** Session minting exists only in this trusted in-process API. */
export async function startCommerceServer({runtime,actors,runId,port=0,host='127.0.0.1'}){
 if(!runtime||typeof runtime.view!=='function'||typeof runtime.execute!=='function'||!actors||typeof runId!=='string'||!runId||runId.length>256||!['127.0.0.1','localhost','::1'].includes(host))throw new TypeError('Trusted local runtime, actors and runId are required');
 const trusted=structuredClone(actors),sessions=new Map(),prefix=Buffer.from(runId).toString('base64url')+'.';let origin;
 const server=http.createServer(async(req,res)=>{try{
  const url=new URL(req.url,origin),route=url.pathname;
  if(route==='/'){
   if(!['GET','HEAD'].includes(req.method))return send(res,405,refusal('INPUT_INVALID'),{Allow:'GET, HEAD'});
   const page=commerceUiHtml.replace('__AISEP_COMMERCE_BOOT__',JSON.stringify({runId}).replaceAll('<','\\u003c'));
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"});return res.end(req.method==='HEAD'?'':page);
  }
  if(!['/api/state','/api/commands'].includes(route))return send(res,404,refusal('INPUT_INVALID'));
  const write=route==='/api/commands',method=write?'POST':'GET';if(req.method!==method)return send(res,405,refusal('INPUT_INVALID'),{Allow:method});
  const token=tokenFrom(req.headers.cookie);if(token&&!token.startsWith(prefix))return send(res,403,refusal('SESSION_RUN_MISMATCH'));
  const session=token&&sessions.get(token);if(!session||session.expiresAt<=Date.now())return send(res,401,refusal('SESSION_REQUIRED'));
  if(session.runId!==runId)return send(res,403,refusal('SESSION_RUN_MISMATCH'));
  if(!write){const state=runtime.view(session.actor);return state?send(res,200,{...state,actor:structuredClone(session.actor),runId}):send(res,401,refusal('SESSION_REQUIRED'));}
  if(req.headers.origin!==origin||req.headers['x-aisep-run-id']!==runId)return send(res,403,refusal('ORIGIN_RUN_MISMATCH'));
  let body;try{body=await readJSON(req);if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['commandId','requestId','expectedRevision','input'].includes(k))||['commandId','requestId','expectedRevision','input'].some(k=>!Object.hasOwn(body,k))||inspectJSON(body).length)throw new Error('INPUT_INVALID');}catch(e){return send(res,e.message==='RESOURCE_LIMIT'?413:400,refusal(e.message==='RESOURCE_LIMIT'?'RESOURCE_LIMIT':'INPUT_INVALID'));}
  const result=await runtime.execute(body,structuredClone(session.actor));
  const codes=result.diagnostics?.map(d=>d.code)??[];
  const status=result.status==='succeeded'?200:codes.includes('INPUT_INVALID')?400:result.status==='denied'||codes.includes('REVISION_CONFLICT')?409:result.status==='failed'?500:422;
  return send(res,status,result);
 }catch{if(!res.headersSent)send(res,500,{status:'failed',errorCode:'HTTP_FAILED'});else res.end();}});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});
 origin='http://'+(host.includes(':')?'['+host+']':host)+':'+server.address().port;
 return{url:origin,close:()=>new Promise((resolve,reject)=>{sessions.clear();server.close(e=>e?reject(e):resolve());server.closeAllConnections();}),mintSession(actor,{ttlMs=3600000}={}){
  if(!actor||!Object.hasOwn(trusted,actor.id)||hash(actor)!==hash(trusted[actor.id])||!runtime.view(trusted[actor.id]))throw new TypeError('Unknown trusted actor');
  if(!Number.isSafeInteger(ttlMs)||ttlMs<0||ttlMs>86400000)throw new TypeError('Invalid session lifetime');
  const value=prefix+randomBytes(32).toString('base64url'),resolved=structuredClone(trusted[actor.id]);sessions.set(value,{runId,actor:resolved,expiresAt:Date.now()+ttlMs});
  return{name:COOKIE,value,cookie:COOKIE+'='+value+'; Path=/; HttpOnly; SameSite=Strict',runId,actorId:resolved.id};
 }};
}
