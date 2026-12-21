import { readFileSync } from 'node:fs';
import { policies, prototypeHtml } from '../ui/page.mjs';
import { send } from '../ui/protocol.mjs';

const read = file => readFileSync(new URL(file,import.meta.url),'utf8').replaceAll('\r\n','\n');
const login = read('login.html');
const app = read('../ui/index.html');
const client = read('../ui/aisep-client.js');
const blocked = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>访问受限</title></head><body><main><h1>暂无访问权限</h1><p>请退出后换用有权限的账号。</p></main></body></html>';
const bar = `<style>
#local-session{display:flex;align-items:center;justify-content:flex-end;gap:12px;padding:8px 24px;border-bottom:1px solid var(--line);font:13px var(--font);color:var(--ink-2);background:var(--surface)}
</style><div id="local-session"><span></span><button type="button" class="compact">退出登录</button></div>
<script>(()=>{
 const bar=document.getElementById('local-session'),button=bar.querySelector('button'),label=bar.querySelector('span');
 fetch('/api/me').then(r=>r.json()).then(user=>{label.textContent=user.id});
 button.addEventListener('click',async()=>{
   try {const r=await fetch('/api/logout',{method:'POST'});if(r.ok||r.status===401){location.replace('/');return}}catch{}
   label.textContent='退出失败，请重试';
 });
 window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
})();</script>`;

function build(source, signedIn, inject = '') {
  const normalized = /<head\b/iu.test(source) ? source : source.replace(/<html\b[^>]*>/iu, tag=>tag+'<head></head>');
  const page = prototypeHtml(normalized, inject);
  const html = signedIn ? page.replace(/<body\b[^>]*>/iu, tag => tag+bar) : page;
  const { scripts, styles } = policies(html);
  const csp = `default-src 'none'; script-src ${scripts}; style-src ${styles}; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;
  return res => send(res,200,html,'text/html; charset=utf-8',csp);
}
export const signIn = build(login,false);
export const home = build(app,true,`<script>${client}</script>`);
export const noAccess = build(blocked,true);
