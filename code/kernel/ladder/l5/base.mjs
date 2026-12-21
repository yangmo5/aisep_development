import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseHtml } from '../../gen/pipeline.mjs';
import { sha } from '../standalone.mjs';
import level from '../board/L5.json' with { type:'json' };
import files from '../../../../proposal/evidence/2026-12-21-K7/verified/files.json' with { type:'json' };

// A clean checkout can reconstruct the exact old delivery from its release and original generation.
// Never substitute the current exporter. Every byte is checked against the independent K7 receipt.
export async function original(base, dir) {
  if (base) {
    mkdirSync(dir);
    for (const key of Object.keys(files)) {
      const file=join(dir,key);
      mkdirSync(dirname(file),{recursive:true});
      cpSync(join(base,key),file,{errorOnExist:true,force:false});
    }
  } else {
    const release='073af59eea105770ae65184659ea22ae583d68bd';
    const src=join(dirname(dir),'K7');
    const restore=key=>{
      const bytes=execFileSync('git',['show',`${release}:code/kernel/${key}`],{cwd:import.meta.dirname,windowsHide:true});
      mkdirSync(dirname(join(src,key)),{recursive:true});
      writeFileSync(join(src,key),bytes);
    };
    for (const key of Object.keys(files)) {
      if (['version.json','contract.json','ui/index.html'].includes(key)) continue;
      restore(key.replace(/^ui\//,'client/').replace(/^(app|tests)\//,'export/').replace(/^README.md$/,'export/README.md'));
    }
    restore('export/index.mjs');
    const {exportApplication}=await import(pathToFileURL(join(src,'export/index.mjs')));
    const raw=n=>readFileSync(new URL(`../../../../proposal/evidence/2026-12-21-K6/live-2/raw/${n}.txt`,import.meta.url),'utf8');
    exportApplication({number:level.base.version,contract:JSON.parse(raw('08')),html:parseHtml(raw('07'))},dir);
  }
  const actual={};
  for (const entry of readdirSync(dir,{withFileTypes:true,recursive:true})) {
    assert.ok(!entry.isSymbolicLink());
    if (!entry.isFile()) continue;
    const file=join(entry.parentPath,entry.name);
    actual[relative(dir,file).replaceAll('\\','/')]=sha(readFileSync(file));
  }
  assert.deepEqual(actual,files);
  assert.deepEqual(JSON.parse(readFileSync(join(dir,'version.json'))),{number:4,hash:level.base.hash});
  return {source:base?'K7 original':'K7 Git + K6 archive',verifiedFiles:Object.keys(files).length,hash:level.base.hash};
}
