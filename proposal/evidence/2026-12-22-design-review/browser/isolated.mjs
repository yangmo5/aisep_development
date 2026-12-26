// Selectors target the archived generated page. Use only with a disposable local copy.
import {mkdirSync as createFolder} from 'node:fs';
import {resolve as fullPath} from 'node:path';
const port=process.env.AISEP_ISOLATED_PORT;
const out=fullPath('tmp','design-review-recheck-'+Date.now());
const project=process.env.AISEP_ISOLATED_PROJECT;
if(!/^\d{4,5}$/.test(port??'') || !/^p_[A-Za-z0-9_]+$/.test(project??''))throw Error('A disposable Studio with the matching page is required. See browser/README.md.');
const url=`http://127.0.0.1:${port}/`;
const ids=(await (await fetch(url+'api/projects')).json());
const available=ids.projects??ids;
if(!Array.isArray(available)||available.length!==1||available[0].id!==project)throw Error('Use a fresh, single-project trial copy.');
createFolder(out,{recursive:true});
for (const key of ['board','nine','food','score'])createFolder(out+'/studio-'+key,{recursive:true});
export {project,url,out};
