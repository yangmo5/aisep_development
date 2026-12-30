import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { queryArgs, send } from '../ui/protocol.mjs';
import { authenticate } from './accounts.mjs';
import { initialize, filename, contract } from './local.mjs';
import { openWorkers } from './worker.mjs';
import { signIn, home, noAccess } from './pages.mjs';
import { recordReleaseCheck, releaseCheckBasis } from './release-record.mjs';

const maxBytes = 64 * 1024;
const maxSessions = 1024;
const maxAuth = 4;
const lifetime = 8 * 60 * 60 * 1000;
const fail = (res, status, code) => send(res,status,{ error:{code} });
async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    size += chunk.length;
    if (size > maxBytes) { req.resume(); return { status:413, code:'BODY_TOO_LARGE' }; }
    chunks.push(chunk);
  }
  if (!size) return { empty:true };
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return { status:415, code:'JSON_REQUIRED' };
  try { return { input:JSON.parse(Buffer.concat(chunks).toString('utf8')) }; }
  catch { return { status:400, code:'INVALID_JSON' }; }
}

// Only the in-process acceptance runner can supply a scenario. There is no HTTP seed or role switch.
export async function start({ port=4390, file=filename, scenarioId, expectation } = {}) {
  if ((scenarioId !== undefined && file === filename) || (expectation && scenarioId === undefined)) throw new Error('Isolated data required');
  initialize(file);
  const kernel = await openWorkers({filename:scenarioId === undefined ? file : ':memory:', scenarioId, expectation});
  const sessions = new Map();
  let cookieName, url, activeAuth = 0;
  const flags = '; HttpOnly; SameSite=Strict; Path=/';
  async function route(req,res) {
    if (req.headers.host !== new URL(url).host ||
      (req.headers.origin && req.headers.origin !== url) ||
      req.headers['sec-fetch-site'] === 'cross-site') return fail(res,403,'ORIGIN');
    const { pathname, searchParams } = new URL(req.url,url);
    const key = (req.headers.cookie ?? '').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookieName+'='))?.slice(cookieName.length+1);
    if (sessions.get(key)?.expires <= Date.now()) sessions.delete(key);
    const actor = sessions.get(key)?.actor;
    if (req.method === 'GET' && pathname === '/') {
      if (!actor) return signIn(res);
      const caps = await kernel.call('caps',actor);
      return (caps.commands.length || caps.queries.length ? home : noAccess)(res);
    }
    if (!pathname.startsWith('/api/')) return fail(res,404,'NOT_FOUND');
    const post = req.method === 'POST', login = post && pathname === '/api/login';
    if (!actor && !login) return fail(res,401,'SESSION_REQUIRED');
    const parsed = post ? await body(req) : {};
    if (parsed.status) return fail(res,parsed.status,parsed.code);
    if (login) {
      if (activeAuth >= maxAuth) return fail(res,503,'BUSY');
      activeAuth++;
      let user;
      try { user = await authenticate(file, parsed.input?.login, parsed.input?.password); }
      finally { activeAuth--; }
      if (!user) return fail(res,401,'LOGIN_FAILED');
      sessions.delete(key);
      for (const [id, s] of sessions) if (s.expires <= Date.now()) sessions.delete(id);
      while (sessions.size >= maxSessions) sessions.delete(sessions.keys().next().value);
      const token = randomBytes(32).toString('base64url');
      sessions.set(token,{actor:user,expires:Date.now()+lifetime});
      res.setHeader('Set-Cookie',`${cookieName}=${token}${flags}`);
      return send(res,200,user);
    }
    if (post && pathname === '/api/logout') {
      sessions.delete(key);
      res.setHeader('Set-Cookie',`${cookieName}=${flags}; Max-Age=0`);
      return send(res,200,{status:'ok'});
    }
    if (req.method === 'GET' && pathname === '/api/me') return send(res,200,actor);
    if (req.method === 'GET' && pathname === '/api/caps') return send(res,200,{...await kernel.call('caps',actor),roles:Array.isArray(actor.roles)?[...actor.roles]:[]});
    const match = /^\/api\/(cmd|q)\/([A-Za-z][A-Za-z0-9_]*)$/u.exec(pathname);
    if (!match) return fail(res,404,'NOT_FOUND');
    const [,kind,id] = match;
    let result;
    if (kind === 'cmd' && post) {
      if (parsed.empty) return fail(res,400,'INVALID_JSON');
      result = await kernel.call('command',id,actor,parsed.input,{idempotencyKey:req.headers['idempotency-key']});
    } else if (kind === 'q' && req.method === 'GET') {
      const {input,id:row} = queryArgs(contract.queries.find(q=>q.id===id),searchParams);
      result = await kernel.call('query',id,actor,input,{id:row});
    } else return fail(res,405,'METHOD');
    return send(res, {ok:200,invalid:400,denied:403,error:500}[result.status],result);
  }
  const server = createServer((req,res)=>route(req,res).catch(()=>fail(res,500,'INTERNAL_ERROR')));
  async function close() {
    if (server.listening) {
      const closed = new Promise(resolve=>server.close(resolve));
      server.closeIdleConnections?.();
      await closed;
    }
    sessions.clear();
    await kernel.close();
  }
  try {
    await new Promise((resolve,reject)=>{
      server.once('error',reject);
      server.listen(port,'127.0.0.1',resolve);
    });
    url=`http://127.0.0.1:${server.address().port}`;
    cookieName=`local_${server.address().port}`;
    return {url,close};
  } catch (error) { await close(); throw error; }
}

if (import.meta.main) {
  const {values} = parseArgs({ options:{port:{type:'string',default:'4390'}} });
  const directory = fileURLToPath(new URL('..', import.meta.url));
  const basis = releaseCheckBasis(directory);
  try {
    const port = Number(values.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid port');
    const app = await start({port});
    recordReleaseCheck(directory, basis, 'startup', { passed:true });
    console.log(app.url);
    for (const event of ['SIGINT','SIGTERM']) process.once(event,()=>app.close());
  } catch (error) {
    recordReleaseCheck(directory, basis, 'startup', { passed:false, code:'START_FAILED' });
    throw error;
  }
}
