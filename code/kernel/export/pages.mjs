import { existsSync, readFileSync } from 'node:fs';
import { policies, prototypeHtml } from '../ui/page.mjs';
import { send } from '../ui/protocol.mjs';

const read = file => readFileSync(new URL(file,import.meta.url),'utf8').replaceAll('\r\n','\n');
const esc = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const loginTemplate = read('login.html');
const app = read('../ui/index.html');
const client = read('../ui/aisep-client.js');

function resolveAppBrand() {
  let title = '';
  let summary = '';
  let chips = [];
  try {
    const pUrl = new URL('../handoff/presentation.json', import.meta.url);
    if (existsSync(pUrl)) {
      const pres = JSON.parse(readFileSync(pUrl, 'utf8'));
      if (typeof pres?.brandTitle === 'string' && pres.brandTitle.trim()) title = pres.brandTitle.trim();
      if (Array.isArray(pres?.subsystems) && pres.subsystems.length) {
        chips.push(...pres.subsystems.map(s => s.title).filter(Boolean));
      } else if (Array.isArray(pres?.views) && pres.views.length) {
        chips.push(...pres.views.slice(0, 4).map(v => v.title).filter(Boolean));
      }
    }
  } catch {}
  if (!title) {
    const m = /<title>([^<]+)<\/title>/iu.exec(app);
    if (m?.[1]?.trim()) title = m[1].trim();
  }
  try {
    const c = JSON.parse(read('../contract.json'));
    const roleCount = Array.isArray(c.roles) ? c.roles.length : 0;
    const entityCount = Array.isArray(c.entities) ? c.entities.length : 0;
    summary = `已配置 ${roleCount} 类业务角色与 ${entityCount} 个核心业务对象，登录后将自动按账号角色展示对应工作区。`;
    if (!chips.length && Array.isArray(c.roles)) chips = c.roles.slice(0, 6);
  } catch {
    summary = '输入您的工作账号以进入系统工作区。';
  }
  const finalTitle = title || '工作台应用';
  const mark = [...finalTitle][0] || 'A';
  const chipHtml = chips.slice(0, 6).map(c => `<span class="chip">${esc(c)}</span>`).join('');
  return loginTemplate
    .replaceAll('{{APP_TITLE}}', esc(finalTitle))
    .replaceAll('{{APP_MARK}}', esc(mark))
    .replaceAll('{{APP_SUMMARY}}', esc(summary))
    .replaceAll('{{APP_CHIPS}}', chipHtml);
}

const login = resolveAppBrand();
const blocked = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>访问受限</title><style>body{margin:0;min-height:100vh;background:#f6f7f9;color:#0f172a;font:14px/1.55 system-ui,-apple-system,"Segoe UI","PingFang SC",sans-serif}main{max-width:440px;margin:96px auto;padding:28px 32px;background:#fff;border:1px solid rgba(15,23,42,.08);border-radius:12px;box-shadow:0 1px 2px rgba(15,23,42,.04)}h1{margin:0 0 8px;font-size:18px;font-weight:600;letter-spacing:-.01em}p{margin:0;color:#475569;font-size:13px}</style></head><body><main><h1>暂无访问权限</h1><p>当前账号未被授予可访问的功能，请点击右上角退出后换用其他账号。</p></main></body></html>';
const bar = `<style>
#local-session{display:flex;align-items:center;justify-content:flex-end;gap:10px;padding:8px 24px;border-bottom:1px solid rgba(15,23,42,.08);font:12.5px system-ui,-apple-system,"Segoe UI","PingFang SC",sans-serif;color:#475569;background:#fff}
#local-session span{font-weight:500;color:#0f172a;font-variant-numeric:tabular-nums}
#local-session button{height:28px;padding:0 10px;border:1px solid rgba(15,23,42,.12);border-radius:7px;background:#fff;color:#334155;font:inherit;font-weight:500;cursor:pointer}
#local-session button:hover{background:#f8fafc;border-color:rgba(15,23,42,.22);color:#0f172a}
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
  const page = prototypeHtml(source, inject);
  const html = signedIn ? page.replace(/<body\b[^>]*>/iu, tag => tag+bar) : page;
  const { scripts, styles } = policies(html);
  const csp = `default-src 'none'; script-src ${scripts}; style-src ${styles}; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;
  return res => send(res,200,html,'text/html; charset=utf-8',csp);
}
export const signIn = build(login,false);
export const home = build(app,true,`<script>${client}</script>`);
export const noAccess = build(blocked,true);
