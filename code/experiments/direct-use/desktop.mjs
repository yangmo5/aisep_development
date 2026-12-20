// Probe the desktop verification path against the HTML saved by replay.mjs.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {runHardChecks,VIEWPORTS} from '../../agent-v1/server/engine2/hard-checks.mjs';

const output=path.resolve(process.argv[2]);
const html=fs.readFileSync(path.join(output,'copy.html'));
const preview=http.createServer((req,res)=>{
  if(req.url!=='/p/florist/live/'){res.writeHead(204);res.end();return;}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);
});
preview.listen(0,'127.0.0.1');
await once(preview,'listening');
try {
  const report=await runHardChecks({store:{projectDir:()=>output},pid:'florist',
    workspace:{readFile:(_,name)=>name==='index.html'?html.toString():null},
    previewBaseUrl:`http://127.0.0.1:${preview.address().port}`});
  const viewportChecks=report.checks.filter(c=>['no-horizontal-overflow','responsive-screenshots'].includes(c.id));
  const {viewports,screenshotCount}=report.metrics;
  const warnings=report.checks.filter(c=>c.level==='warn'||c.level==='fail').map(({id,level,message})=>({id,level,message}));
  const sizes=viewports.map(({screenshot})=>{
    const data=fs.readFileSync(path.resolve(output,screenshot));
    return {width:data.readUInt32BE(16),height:data.readUInt32BE(20)};
  });
  const summary={viewports,screenshotCount,sizes,viewportChecks,warnings};
  fs.writeFileSync(path.join(output,'desktop.json'),JSON.stringify(summary,null,2)+'\n');
  console.log({sizes,warnings});
  assert.equal(screenshotCount,VIEWPORTS.length);
  assert.deepEqual(viewports.map(({width,height})=>({width,height})),VIEWPORTS);
  assert.deepEqual(sizes,VIEWPORTS);
  assert.deepEqual(viewportChecks.map(c=>c.level),['info','info']);
  assert.deepEqual(warnings.filter(c=>['tap-targets','heading-structure'].includes(c.id)),[]);
} finally {preview.close()}
