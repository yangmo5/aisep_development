import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {createEvolutionController} from './session.mjs';

const markerName = 'aisep-evolution-root.json';
const markerSchema = 'aisep-evolution-root/1';
const ui = fileURLToPath(new URL('../../../ui/', import.meta.url));
const staticAssets = new Map([
  ['/', 'evolution/index.html'], ['/app.js', 'evolution/app.js'], ['/prototype.js', 'evolution/prototype.js'],
  ['/style.css', 'evolution/style.css'], ['/ui/space/dsl-review.js', 'space/dsl-review.js'],
  ['/ui/space/dsl-review.css', 'space/dsl-review.css'],
]);
const assetTypes = {'.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8'};
const fail = (status, code, message) => Object.assign(new Error(message), {status, code});
const json = (response, status, data, headers = {}) => {
  response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', ...headers});
  response.end(`${JSON.stringify(data, null, 2)}\n`);
};

function prepareRoot(dataRoot) {
  if (!path.isAbsolute(dataRoot)) throw new Error('演示数据目录必须是绝对路径。');
  fs.mkdirSync(dataRoot, {recursive: true});
  const root = fs.realpathSync(dataRoot);
  const marker = path.join(root, markerName);
  if (!fs.existsSync(marker)) {
    if (fs.readdirSync(root).length) throw new Error(`演示数据目录需要为空或包含 ${markerName}。`);
    try { fs.writeFileSync(marker, JSON.stringify({schema: markerSchema, purpose: '需求演化 Demo 专用目录'}), {flag: 'wx'}); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  if (JSON.parse(fs.readFileSync(marker, 'utf8'))?.schema !== markerSchema) throw new Error('演示目录身份不符。');
  return root;
}

function lockRoot(root) {
  const lock = path.join(root, 'running.lock');
  try { fs.writeFileSync(lock, String(process.pid), {flag: 'wx'}); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const pid = Number(fs.readFileSync(lock, 'utf8'));
    if (Number.isSafeInteger(pid) && pid > 0) {
      try { process.kill(pid, 0); }
      catch (failure) {
        if (failure.code === 'ESRCH') {
          fs.unlinkSync(lock);
          return lockRoot(root);
        }
      }
    }
    throw new Error(`演示目录已被进程 ${pid || '未知'} 锁定。`);
  }
  return () => {
    if (fs.existsSync(lock) && fs.readFileSync(lock, 'utf8') === String(process.pid)) fs.unlinkSync(lock);
  };
}

async function bodyFor(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw fail(415, 'JSON_REQUIRED', '需要 JSON 操作。');
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 32768) throw fail(413, 'REQUEST_TOO_LARGE', '请求过长。');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw fail(400, 'JSON_INVALID', '请求 JSON 不能读取。'); }
}

export async function startEvolutionServer({dataRoot, port = 5261}) {
  const root = prepareRoot(dataRoot);
  const unlock = lockRoot(root);
  const app = createEvolutionController(root);
  const server = http.createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const {method} = request;
      const {pathname, searchParams: query} = new URL(request.url, 'http://localhost');
      if (method === 'GET' && staticAssets.has(pathname)) {
        const file = staticAssets.get(pathname);
        response.writeHead(200, {'Content-Type': assetTypes[path.extname(file)]});
        return response.end(fs.readFileSync(path.join(ui, file)));
      }
      if (method === 'GET' && pathname === '/api/health') return json(response, 200, {ok: true, mode: markerSchema});
      if (method === 'POST' && request.headers.origin && request.headers.origin !== `http://${request.headers.host}`) {
        throw fail(403, 'ORIGIN_INVALID', '请在当前 Demo 页面执行操作。');
      }
      if (pathname === '/api/evolution') {
        if (method === 'GET') return json(response, 200, {projects: app.list(), knowledge: app.knowledgeReference()});
        if (method === 'POST') { await bodyFor(request); return json(response, 201, app.create()); }
      }
      const route = /^\/api\/evolution\/([^/]+)(?:\/(snapshot|trial|change|rounds|checks|packages)(?:\/([^/]+))?)?$/u.exec(pathname);
      if (!route) throw fail(404, 'NOT_FOUND', '没有这个演示入口。');
      const [, id, action, item] = route;
      if (method === 'GET' && !action) return json(response, 200, app.read(id));
      if (method === 'POST' && action === 'change' && !item) return json(response, 200, app.change(id, await bodyFor(request)));
      if (method === 'GET' && action === 'snapshot' && !item) return json(response, 200, app.readSnapshot(id,
        {roundId: query.get('round'), side: query.get('side'), revision: query.get('revision')}));
      if (action === 'trial' && !item && ['GET', 'POST'].includes(method)) return json(response, 200,
        app.trial(id, query.get('comparison'), query.get('side'), method === 'POST' ? await bodyFor(request) : null));
      if (method === 'GET' && action === 'rounds' && item) return json(response, 200, app.roundReview(id, item));
      if (method === 'GET' && ['checks', 'packages'].includes(action) && item) return json(response, 200, app.artifact(id, action, item),
        action === 'packages' ? {'Content-Disposition': `attachment; filename="${item}.json"`} : {});
      throw fail(404, 'NOT_FOUND', '没有这个演示操作。');
    } catch (error) {
      if (!error.status) console.error(error);
      if (!response.headersSent) return json(response, error.status ?? 500, {code: error.code ?? 'DEMO_ERROR',
        message: error.status ? error.message : '演示操作失败，请查看服务端记录。', diagnostics: error.diagnostics ?? []});
      response.destroy();
    }
  });
  server.once('close', unlock);
  try {
    await new Promise((resolve, reject) => {server.once('error', reject); server.listen(port, '127.0.0.1', resolve);});
  } catch (error) {
    unlock();
    throw error;
  }
  return {baseUrl: `http://127.0.0.1:${server.address().port}`, root, close: () => new Promise(resolve => server.close(resolve))};
}
