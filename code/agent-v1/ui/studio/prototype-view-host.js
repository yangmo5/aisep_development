// The installed application embeds only this local capability runtime.
export function createViewRuntime(){
  // Shared by the workflow validator and the desktop host. No DOM access at import time.
  const groups = {query:'queries', command:'commands', emit:'effects'};
  const identityKeys = ['projectId','roleId','actorId'];
  const plain = value => value !== null && typeof value === 'object' && [Object.prototype,null].includes(Object.getPrototypeOf(value));
  const text = (value, max = 160) => typeof value === 'string' && value.trim() && value.length <= max;
  const identifier = value => text(value) && /^[\w.-]+$/.test(value) && !['__proto__','constructor','prototype'].includes(value);
  const only = (object, keys) => plain(object) && Object.keys(object).every(key => keys.includes(key));
  const error = (code, message) => Object.assign(new Error(message), {code});
  const stale = () => error('stale', '当前项目、工作版或试用身份已变更，请重新打开局部视图。');
  const invalid = () => error('declaration', '局部视图缺少有效的字段或操作声明。');
  const checkExpiry = expiresAt => {
    if (expiresAt === undefined) return;
    if (!Number.isSafeInteger(expiresAt)) throw invalid();
    if (expiresAt <= Date.now()) throw error('expired','局部视图的授权已过期，请重新核对权限。');
  };

  // Rebuild from the approved keys in a stable order. Never lend a mutable grant to the frame.
  function normalizeViewDeclaration(value) {
    if (!only(value,['version','scope','expiresAt',...Object.values(groups)]) || !text(value.version)) throw invalid();
    checkExpiry(value.expiresAt);
    const result = {version:value.version};
    if (value.scope !== undefined) {
      if (!only(value.scope,identityKeys) || !Object.keys(value.scope).length) throw invalid();
      result.scope = {};
      for (const key of identityKeys) if (Object.hasOwn(value.scope,key)) {
        if (!text(value.scope[key])) throw invalid();
        result.scope[key] = value.scope[key];
      }
    }
    if (value.expiresAt !== undefined) result.expiresAt = value.expiresAt;
    let budget = 512;
    function shape(spec, depth = 0) {
      if (depth > 6 || --budget < 0) throw invalid();
      if (['number','string','boolean'].includes(spec)) return spec;
      if (Array.isArray(spec) && spec.length === 1) return [shape(spec[0], depth+1)];
      if (!plain(spec)) throw invalid();
      const fields = {};
      for (const name of Object.keys(spec).sort()) {
        if (!identifier(name)) throw invalid();
        fields[name] = shape(spec[name],depth+1);
      }
      return fields;
    }
    for (const group of Object.values(groups)) {
      const entries = Object.hasOwn(value,group) ? value[group] : {};
      if (!plain(entries)) throw invalid();
      result[group] = {};
      for (const id of Object.keys(entries).sort()) {
        const sig = entries[id];
        if (!identifier(id) || !only(sig,['input','output']) || !plain(sig.input)) throw invalid();
        result[group][id] = {input:shape(sig.input), output:sig.output === null ? null : shape(sig.output)};
      }
    }
    return result;
  }

  function project(spec, value, direction, budget = {left:32768}) {
    const bad = () => error(direction, direction === 'input' ? '输入超出声明的范围。' : '返回值与声明的字段不一致。');
    if (--budget.left < 0) throw bad();
    if (spec === null) return null;
    if (Array.isArray(spec)) {
      if (!Array.isArray(value) || value.length > 512) throw bad();
      return Array.from(value, item => project(spec[0], item, direction, budget));
    }
    if (plain(spec)) {
      const keys = Object.keys(spec);
      if (!plain(value) || (direction === 'input' && !only(value,keys))) throw bad();
      return Object.fromEntries(keys.map(key => {
        if (!Object.hasOwn(value,key)) throw bad();
        return [key,project(spec[key],value[key],direction,budget)];
      }));
    }
    if (typeof value !== spec || (spec === 'number' && !Number.isFinite(value)) ||
        (spec === 'string' && (value.length > 4096 || (budget.left -= value.length) < 0))) throw bad();
    return value;
  }

  // The same shape and value budgets apply to synthetic examples and live results.
  function projectViewOutput(spec,value) {
    return project(spec,value,'output');
  }

  function readContext(getContext) {
    const value = getContext?.();
    const keys = ['version',...identityKeys];
    if (!plain(value) || !keys.every(key => text(value[key]))) throw stale();
    return Object.freeze(Object.fromEntries(keys.map(key => [key,value[key]])));
  }

  /** For trusted adapters. Each callback must still enforce record access, business rules
   * and the supplied context/signal at commit. Revocation cannot roll back an accepted write. */
  function createPrototypeViewHost({declaration,getContext,query,command,emit,signal}) {
    const grant = normalizeViewDeclaration(declaration), context = readContext(getContext);
    const handlers = {query,command,emit};
    if (signal?.aborted || grant.version !== context.version ||
        Object.entries(grant.scope ?? {}).some(([key,value]) => value !== context[key])) throw stale();
    const controller = new AbortController(), disposers = new Set();
    let expiry;
    function dispose(fn) { try { fn(); } catch { /* Continue releasing the remaining resources. */ } }
    function onDispose(fn) {
      if (typeof fn !== 'function') throw invalid();
      if (controller.signal.aborted) dispose(fn);
      else disposers.add(fn);
      return () => disposers.delete(fn);
    }
    function destroy() {
      if (controller.signal.aborted) return;
      clearTimeout(expiry);
      signal?.removeEventListener('abort',destroy);
      controller.abort(stale());
      for (const fn of [...disposers].reverse()) dispose(fn);
      disposers.clear();
    }
    function refresh() {
      if (controller.signal.aborted) return false;
      try {
        checkExpiry(grant.expiresAt);
        const active = readContext(getContext);
        if (Object.keys(context).every(key => context[key] === active[key])) return true;
      } catch { /* A lost identity or expired grant revokes the whole installation. */ }
      destroy();
      return false;
    }
    if (grant.expiresAt !== undefined) {
      const arm = () => { expiry = setTimeout(() => { if (refresh()) arm(); }, Math.min(2147483647,grant.expiresAt-Date.now())); };
      arm();
    }
    signal?.addEventListener('abort',destroy,{once:true});
    const resources = Object.freeze({context,signal:controller.signal,onDispose});
    async function invoke(kind,id,input) {
      if (!refresh()) throw stale();
      const entries = grant[groups[kind]], run = handlers[kind];
      if (!identifier(id) || !Object.hasOwn(entries,id) || typeof run !== 'function') {
        throw error('binding','当前身份没有可用的操作绑定。');
      }
      const spec = entries[id], value = project(spec.input,input,'input');
      let abort, reply;
      const cancelled = new Promise((_,reject) => {
        abort = () => reject(stale());
        controller.signal.addEventListener('abort',abort,{once:true});
      });
      try {
        reply = await Promise.race([cancelled,run(id,value,resources)]);
      } catch {
        if (!refresh()) throw stale();
        throw error('denied','操作未完成，请在原生视图核对权限和输入。');
      } finally {
        controller.signal.removeEventListener('abort',abort);
      }
      if (!refresh()) throw stale();
      return projectViewOutput(spec.output,reply);
    }
    return Object.freeze({query:(id,input)=>invoke('query',id,input), command:(id,input)=>invoke('command',id,input),
      emit:(id,payload)=>invoke('emit',id,payload),onDispose,refresh,destroy});
  }
  return {groups,error,invalid,identifier,only,text,stale,normalizeViewDeclaration,projectViewOutput,createPrototypeViewHost};
}
const {groups,error,invalid,identifier,only,text,stale,normalizeViewDeclaration,projectViewOutput,createPrototypeViewHost}=createViewRuntime();
export {normalizeViewDeclaration,projectViewOutput,createPrototypeViewHost};

// A small HTML vocabulary. Produce inert node descriptions, never a document or live markup.
const tags = ['section','header','footer','div','h2','h3','h4','p','strong','small','span','button','output','ul','li'];
function template(html) {
  const bad = () => error('html','局部视图只能包含文本、布局和按钮，请检查标签和属性。');
  const stack = [{children:[]}], ids = new Set();
  let count = 0;
  for (const part of html.match(/<[^<]*?(?:>|(?=<)|$)|[^<]+/g) ?? []) {
    const parent = stack.at(-1);
    if (!part.startsWith('<')) { parent.children.push(part); continue; }
    if (part.startsWith('</')) {
      if (stack.length === 1 || part !== `</${parent.tag}>`) throw bad();
      stack.pop();
      continue;
    }
    const match = /^<([a-z0-9]+)((?:\s+(?:id|class|role|title|aria-label|aria-live)="[^"<>]*")*)\s*>$/.exec(part);
    if (!match || !tags.includes(match[1]) || stack.length > 16 || ++count > 256) throw bad();
    const node = {tag:match[1],attrs:{},children:[]};
    for (const [,key,value] of match[2].matchAll(/([\w-]+)="([^"]*)"/g)) {
      if (Object.hasOwn(node.attrs,key)) throw bad();
      if (key === 'id') {
        if (!identifier(value) || ids.has(value)) throw bad();
        ids.add(value);
      }
      node.attrs[key] = value;
    }
    parent.children.push(node);
    stack.push(node);
  }
  if (stack.length !== 1 || !count) throw bad();
  return stack[0].children;
}

// Layout code commonly binds `top` or `parent`. Recognize simple local declarations,
// properties and object keys without treating a declaration in a sibling block as local.
// This is a conservative diagnostic, not the isolation boundary or a full JS parser.
function referencesContext(code) {
  if (!/\b(?:top|parent|self|location)\b/.test(code)) return false;
  const scopes = [new Set()];
  let previous = '';
  for (const {0:token,index} of code.matchAll(/[\w$]+|\S/g)) {
    if (token === '{') scopes.push(new Set());
    if (token === '}' && scopes.length > 1) scopes.pop();
    if (/^(?:top|parent|self|location)$/.test(token)) {
      if (['const','let','var'].includes(previous)) scopes.at(-1).add(token);
      else if (previous !== '.' && !scopes.some(scope=>scope.has(token))) {
        const key = (previous === '{' || previous === ',') && /^\s*:/.test(code.slice(index+token.length));
        if (!key) return true;
      }
    }
    previous = token;
  }
  return false;
}

// Early diagnostics only. Permission enforcement is on each host call. Generated JS runs
// exclusively in a dedicated worker of the opaque frame, never in either window.
export function checkViewSource(candidate, declaration) {
  if (!only(candidate,['version','html','css','js']) || !text(candidate.html,24576) ||
      typeof candidate.css !== 'string' || candidate.css.length > 24576 || !text(candidate.js,65536)) {
    throw error('source','局部视图内容缺失、过大或含有额外字段。');
  }
  const {version,html,css,js} = candidate;
  if (version !== declaration.version) throw stale();
  const nodes = template(html);
  if (/[<>@\\]|\/\*|\b(?:url|image|image-set|src|paint|element|expression)\s*\(/i.test(css)) {
    throw error('css','局部视图样式不能加载资源。');
  }
  // Ignore ordinary quoted labels and literal ids when looking for API names. Keep
  // offsets so the literal argument can still be checked against the original text.
  const code = js.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    part => ' '.repeat(part.length));
  if (referencesContext(code) || /\b(?:document|window|globalThis|navigator|fetch|XMLHttpRequest|WebSocket|WebTransport|EventSource|Worker|SharedWorker|BroadcastChannel|indexedDB|sessionStorage|localStorage|caches|setInterval|setTimeout|importScripts|import|postMessage|eval|Function)\b/.test(code)) {
    throw error('js','请使用局部呈现接口和已声明的操作。');
  }
  for (const match of code.matchAll(/\bview\b/g)) {
    const tail = js.slice(match.index + 4);
    if (/^\s*\.\s*onDestroy\s*\(/.test(tail)) continue;
    const call = /^\s*\.\s*(query|command|emit)\s*\(\s*(['"])([\w.-]+)\2\s*,/.exec(tail);
    if (!call || !Object.hasOwn(declaration[groups[call[1]]],call[3])) {
      throw error('binding','局部视图引用了未获准的查询、操作或事件。');
    }
  }
  return {source:{version,html,css,js},nodes};
}

// Serialized as trusted bootstrap code. The candidate is passed as a function in a
// dedicated worker. It never receives a DOM object, file URL, host identity or port.
function runViewWorker(main) {
  'use strict';
  const send = postMessage.bind(self), calls = new Map(), buttons = new Map(), cleanup = [];
  const fail = () => send({type:'error'});
  let next = 0;
  function invoke(kind,id,input) {
    const seq = ++next;
    return new Promise(resolve => {
      calls.set(seq,resolve);
      send({type:'call',kind,id,input,seq});
    });
  }
  const view = Object.freeze({
    query:(id,input)=>invoke('query',id,input), command:(id,input)=>invoke('command',id,input),
    emit:(id,payload)=>invoke('emit',id,payload), onDestroy:fn=>cleanup.push(fn),
  });
  const ui = Object.freeze({
    add:(parent,tag,id,text='',className='')=>send({type:'add',parent,tag,id,text,className}),
    text:(id,text)=>send({type:'text',id,text}),
    style:(id,property,value)=>send({type:'style',id,property,value}),
    on(id,fn) { buttons.set(id,fn);send({type:'listen',id}); },
  });
  self.onunhandledrejection = fail;
  self.onmessage = async ({data}) => {
    if (data.type === 'dispose') {
      for (const fn of cleanup.reverse()) { try { fn(); } catch { /* Continue cleanup. */ } }
      send({type:'disposed'});
      return;
    }
    if (data.type === 'reply') {
      const call = calls.get(data.seq);
      calls.delete(data.seq);
      call?.(data.value);
      return;
    }
    if (data.type === 'click') {
      try { await buttons.get(data.id)();send({type:'done'}); } catch { fail(); }
    }
  };
  main(view,ui).then(()=>send({type:'ready'}),fail);
}

// The only script allowed in the opaque iframe. Interpret a bounded set of UI
// operations. Even worker messages are untrusted: no arbitrary HTML, styles,
// properties, event names or forwarded worker ports. Only actual clicks grant
// a single command/effect; a query cannot confer that permission.
function renderViewFrame() {
  'use strict';
  function start(event) {
    if (event.source !== parent || !event.ports[0]) return;
    removeEventListener('message',start);
    const port = event.ports[0], {nodes,css,program,tags} = event.data;
    let worker, disposed=false, ready=false, busy=false, gesture=false, remaining=2048, count=0;
    const send = message => port.postMessage(message);
    const fail = (code='runtime') => { if (!disposed) send({type:'error',code}); };
    function require(condition) { if (!condition) throw Error(); }
    const byId = id => {
      const node = typeof id === 'string' && document.getElementById(id);
      require(node && document.body.contains(node));
      return node;
    };
    function build(item) {
      if (typeof item === 'string') return document.createTextNode(item);
      const element = document.createElement(item.tag);
      for (const [name,value] of Object.entries(item.attrs)) element.setAttribute(name,value);
      element.append(...item.children.map(build));
      return element;
    }
    function paint(message) {
      const {type,id,text} = message;
      if (type === 'add' || type === 'text') require(typeof text === 'string' && text.length <= 4096);
      if (type === 'add') {
        require(++count <= 512 && tags.includes(message.tag) && typeof id === 'string' &&
          /^[\w.-]{1,160}$/.test(id) && !document.getElementById(id));
        require(typeof message.className === 'string' && message.className.length <= 160);
        const node = document.createElement(message.tag);
        node.id=id;node.className=message.className;node.textContent=text;
        byId(message.parent).append(node);
        return;
      }
      const node = byId(id);
      if (type === 'text') node.textContent = text;
      else if (type === 'style') {
        const {property,value} = message;
        const name = property === 'backgroundColor' ? 'background-color' : property;
        require(['left','top','width','height','color','background-color','opacity','transform'].includes(name));
        require(typeof value === 'string' && value.length <= 100 && /^[\w%.,# ()+-]+$/.test(value) && CSS.supports(name,value));
        node.style.setProperty(name,value);
      } else {
        require(type === 'listen' && node.tagName === 'BUTTON');
        node.onclick = e => {
          if (!e.isTrusted || !ready || busy || disposed) return;
          busy=true;gesture=true;remaining=2048;
          send({type:'busy'});
          worker.postMessage({type:'click',id});
        };
      }
    }
    function receive({data}) {
      try {
        if (disposed) {
          if (data.type === 'disposed') {worker.terminate();send({type:'disposed'});}
          return;
        }
        require(--remaining >= 0);
        switch (data.type) {
          case 'ready':
            require(!ready && document.body.innerText.trim().length);
            ready=true;send({type:'ready'});break;
          case 'done':
            require(busy);gesture=false;busy=false;send({type:'done'});break;
          case 'call': {
            const {kind,id,input,seq} = data;
            require(['query','command','emit'].includes(kind) && Number.isSafeInteger(seq));
            if (ready && !busy) { fail('gesture');return; }
            if (kind !== 'query') {
              if (!gesture) { fail('gesture');return; }
              gesture=false;
            }
            send({type:'call',kind,id,input,seq});break;
          }
          case 'error': fail();break;
          default: paint(data);
        }
      } catch { fail(); }
    }
    try {
      const sheet = document.createElement('style');
      // Give the fragment the whole declared viewport. Its own CSS may override the reset.
      sheet.textContent = 'body{margin:0}\n'+css;document.head.append(sheet);
      document.body.replaceChildren(...nodes.map(build));
      const url = URL.createObjectURL(new Blob([program],{type:'text/javascript'}));
      try { worker = new Worker(url); } finally { URL.revokeObjectURL(url); }
      worker.onerror = event => { event.preventDefault();fail(); };
      worker.onmessageerror = () => fail();
      worker.onmessage = receive;
      port.onmessage = ({data}) => {
        if (disposed) return;
        if (data.type === 'dispose') disposed=true;
        worker.postMessage(data);
      };
      addEventListener('pagehide',()=>worker.terminate(),{once:true});
    } catch { fail(); }
  }
  addEventListener('message',start);
}

function frameDocument() {
  const nonce = crypto.randomUUID().replaceAll('-','');
  const policy = `default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; frame-src 'none'; ` +
    `worker-src blob:; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">` +
    `<meta name="referrer" content="no-referrer"></head><body><script nonce="${nonce}">(${renderViewFrame})();</script></body></html>`;
}

async function digest(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return Array.from(hash, b => b.toString(16).padStart(2,'0')).join('');
}

const fallbackReasons = {
  stale:'当前项目、工作版或试用身份已变更', revoked:'本次试用授权已撤销', expired:'授权已过期', integrity:'内容与获准的绑定不一致',
  declaration:'声明不完整', binding:'缺少可用的查询、操作或事件', input:'提交的字段超出声明', output:'读取的字段不符合声明',
  denied:'操作未完成，请核对输入或权限', gesture:'需要点击对应按钮才能操作', timeout:'局部视图响应超时',
  runtime:'局部视图未能运行', source:'候选内容无效', html:'布局不受支持', css:'样式不受支持', js:'脚本不受支持',
};

/** Mount beside the native UI. Pass a validated fragment and a separately approved
 * declaration. Call refresh synchronously on identity/version changes (or abort signal).
 * ready resolves {ok,error}; destroy immediately revokes access and returns a promise
 * for DOM removal. A failed mount never replaces native controls or their drafts. */
export function mountPrototypeView({container,fragment,declaration,getContext,query,command,emit,signal,
  onFallback,title='局部交互',timeoutMs=5000,height=300} = {}) {
  const ready = Promise.withResolvers(), removed = Promise.withResolvers();
  let host, frame, port, notice, watch, timer, forceRemoval, stopped=false, inflight=0;
  function remove() {
    clearTimeout(forceRemoval);
    port?.close();frame?.remove();removed.resolve();
  }
  function stop(reason) {
    if (stopped) return removed.promise;
    stopped = true;
    clearTimeout(timer);watch?.disconnect();
    host?.destroy();
    if (frame && port && frame.isConnected) {
      frame.hidden = true;
      port.postMessage({type:'dispose'});
      forceRemoval = setTimeout(remove,120);
    } else remove();
    const code = Object.hasOwn(fallbackReasons,reason) ? reason : 'runtime';
    const problem = reason ? {code,message:`${title}暂不可用，${fallbackReasons[code]}。可继续使用原生视图，核对后重试。`}
      : {code:'destroyed',message:'局部视图已关闭。'};
    ready.resolve({ok:false,error:problem});
    if (reason) {
      if (container?.isConnected) {
        notice = document.createElement('p');notice.setAttribute('role','status');notice.textContent=problem.message;
        container.append(notice);
      }
      try { onFallback?.(problem); } catch { /* The native status is already visible. */ }
    }
    return removed.promise;
  }
  function destroy() { notice?.remove();return stop(); }
  function refresh() { return !stopped && !!host?.refresh(); }
  function arm() { clearTimeout(timer);timer=setTimeout(()=>stop('timeout'),timeoutMs); }
  async function receive({data}) {
    if (stopped) { if (data.type === 'disposed') remove();return; }
    if (!refresh()) return;
    if (data.type === 'error') { stop(data.code);return; }
    if (data.type === 'ready') {
      clearTimeout(timer);frame.hidden=false;ready.resolve({ok:true,error:null});return;
    }
    if (data.type === 'busy') { arm();return; }
    if (data.type === 'done') { clearTimeout(timer);return; }
    if (data.type !== 'call' || !Object.hasOwn(groups,data.kind) || ++inflight > 8) { stop('binding');return; }
    try {
      const value = await host[data.kind](data.id,data.input);
      if (refresh()) port.postMessage({type:'reply',seq:data.seq,value});
    } catch (e) { stop(e.code ?? 'runtime'); }
    finally { inflight--; }
  }
  async function install() {
    const grant = normalizeViewDeclaration(declaration);
    host = createPrototypeViewHost({declaration:grant,getContext,query,command,emit,signal});
    host.onDispose(()=>stop(grant.expiresAt <= Date.now() ? 'expired' : signal?.aborted ? 'revoked' : 'stale'));
    if (!container?.isConnected || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) throw invalid();
    const {version,html,css,js,sourceHash,declarationHash} = fragment ?? {};
    const {source,nodes} = checkViewSource({version,html,css,js},grant);
    arm();
    const [actual,pin] = await Promise.all([digest(source),digest(grant)]);
    if (!refresh()) return;
    if (!container.isConnected) {destroy();return;}
    if (sourceHash !== actual || declarationHash !== pin) {stop('integrity');return;}
    const channel = new MessageChannel();
    port=channel.port1;port.onmessage=receive;
    frame=document.createElement('iframe');
    frame.title=title;frame.hidden=true;frame.referrerPolicy='no-referrer';
    frame.setAttribute('sandbox','allow-scripts');
    frame.style.cssText='border:0;width:100%;max-width:100%;';
    frame.height=String(Number.isFinite(height) ? Math.min(800,Math.max(100,height)) : 300);
    frame.srcdoc=frameDocument();
    frame.addEventListener('load',()=>{
      if (!refresh()) return;
      const program = `(${runViewWorker})(async function(view,ui){"use strict";\n${js}\n})`;
      frame.contentWindow.postMessage({nodes,css,program,tags},'*',[channel.port2]);
    },{once:true});
    watch=new MutationObserver(()=>{ if(!frame.isConnected || frame.parentNode !== container) destroy(); });
    watch.observe(document,{childList:true,subtree:true});
    container.append(frame);
  }
  install().catch(e=>stop(e.code ?? 'runtime'));
  return Object.freeze({ready:ready.promise,refresh,destroy});
}
