// Render only local operator instructions. Studio never receives the account password.
export function desktopActions(current, projectId, locale) {
  const install=current?.desktop;
  if(!install||!projectId||current.projectId!==projectId||!current.current||!['running','stopped'].includes(current.status)||
     install.revision!==current.revision||install.buildHash!==current.buildHash||!/^rev_\d+$/.test(current.revision)||
     ![current.buildHash,current.inputHash].every(x=>/^[a-f0-9]{64}$/.test(x))||
     ![install.program,install.database,install.dataDirectory].every(p=>typeof p==='string'&&p&&!/[\r\n\0]/.test(p)))return null;
  const windows=/^[a-z]:\\/i.test(install.program),quote=arg=>"'"+arg.replaceAll("'",windows?"''":"'\\''")+"'";
  const flags=new URLSearchParams({revision:current.revision,build:current.buildHash,input:current.inputHash});
  return {filename:`aisep-${projectId}-${current.revision}.zip`,download:`/api/projects/${encodeURIComponent(projectId)}/desktop-package?${flags}`,
    setup:`node ${quote(install.program)} setup --data-dir ${quote(install.dataDirectory)} --lang ${locale==='zh-CN'?'zh-CN':'en'}`,
    database:install.database,windows};
}

export async function checkedArchive(response) {
  if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='application/zip')throw new Error('archive unavailable');
  const blob=await response.blob();
  if(await blob.slice(0,4).text()!=='PK\x03\x04')throw new Error('invalid archive');
  return blob;
}

export function desktopPanel({actions,el,zh}) {
  const tr=(cn,en)=>zh?cn:en;
  const instructions=el('section',{class:'desktop-setup'});
  const command=el('textarea',{rows:3,spellcheck:'false',readonly:'',value:actions.setup,
    'aria-label':tr('本机账号开通命令','Local account setup command')});
  const status=el('span',{role:'status',class:'app-meta'});
  const copy=el('button',{type:'button',class:'btn small',text:tr('复制开通命令','Copy setup command'),
    'data-testid':'studio-copy-setup',on:{click:async()=>{
      try{await navigator.clipboard.writeText(actions.setup);status.textContent=tr('已复制，请在本机终端中运行。','Copied. Run this in the local terminal.');}
      catch{command.closest('details').open=true;command.focus();command.select();status.textContent=tr('已选中命令，按 Ctrl+C 复制。','Command selected. Press Ctrl+C to copy.');}
    }}});
  const downloadStatus=el('p',{role:'status',class:'app-meta'});
  const download=async event=>{
    event.preventDefault();
    const source=event.currentTarget;
    if(source.getAttribute('aria-busy')==='true')return;
    source.setAttribute('aria-busy','true');
    downloadStatus.textContent=tr('正在核对版本并打包…','Checking the version and preparing the ZIP…');
    try{
      const blob=await checkedArchive(await fetch(actions.download,{cache:'no-store'}));
      const url=URL.createObjectURL(blob);
      try{
        const link=document.createElement('a');link.href=url;link.download=actions.filename;link.click();
        downloadStatus.textContent=tr('已请求下载。可在浏览器下载列表中查看。','Check the download in your browser.');
      }finally{setTimeout(()=>URL.revokeObjectURL(url),30000);}
    }catch{
      downloadStatus.textContent=tr('暂时无法下载。请刷新应用状态，核对当前安装版本后重试。','Download unavailable. Refresh the app status, check the installed version and try again.');
    }finally{source.removeAttribute('aria-busy');}
  };
  const where=actions.windows?'PowerShell':tr('终端','the terminal');
  instructions.append(el('h3',{text:tr('第一次登录','First sign-in')}),
    el('p',{text:tr(`在本机 ${where} 运行开通命令，选择角色并设置密码。每位成员单独开通，已有账号可直接登录。`,`Run the setup command in ${where} on this computer. Choose a role and password for each person. Existing users can sign in directly.`)}),
    el('details',{},el('summary',{text:tr('本机账号与数据位置','Local accounts and data')}),
      el('p',{class:'app-meta',text:tr('开通账号','Create an account')}),command,
      el('div',{class:'desktop-actions'},copy,status),
      el('p',{class:'app-meta',text:tr('当前数据库','Current database')}),el('code',{text:actions.database})),
    el('div',{class:'desktop-package'},el('h3',{text:tr('独立使用','Run independently')}),
      el('p',{text:tr('下载的副本从空库开始。解压后用 Node.js 24 运行。Windows 可依次双击 01-setup 和 02-start。','The downloaded copy starts empty. Extract it and use Node.js 24. On Windows, run 01-setup and then 02-start.')}),
      el('a',{class:'btn small',href:actions.download,on:{click:download},'data-testid':'studio-desktop-package',text:tr('下载独立应用 · ZIP','Download desktop app · ZIP')}),downloadStatus,
      el('p',{class:'app-meta',text:tr('当前账号和记录留在本机。需要保留它们升级时，请在此项目中生成新版。','This installation keeps its accounts and records. Upgrade from this project to preserve them.')})));
  return instructions;
}
