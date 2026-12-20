import {read,put,file,hash} from './shared.mjs';import fs from 'node:fs';import assert from 'node:assert/strict';
const tag=process.argv[2];assert.match(tag,/^[A-Za-z0-9-]+$/);
const index={D01:'apply1',D02:'media4',D03:'media4',D04:'ledger4',D05:'apply1',D06:'apply2',D07:'ratio3',D08:'ratio3',D09:'ledger4',D10:'ledger4',D11:'stock3',D12:'roles3',D16:'roles3',D17:'stock3',D13:'sheet4',D14:'sheet4',D15:'sheet4',G03:'cycle6',G11:'cycle6',G01:'est7',G05:'est7',G09:'est7',G02:'nest4',G06:'nest4',G10:'media4',D18:'custody7',G04:'orders5',G08:'orders5',G07:'places4',G12:'stays2'};
const rows=[];
for(const [key,path]of Object.entries(index)){
 const n=path+'/'+key+'.json',r=read(n);assert.equal(r.key,key);assert.equal(r.calls,0);assert.equal(r.builds,0);assert.ok(r.pass);
 rows.push({key,receipt:n,sha256:hash(n),initial:r.arm+'/'+key+'-'+r.source+'.json',steps:r.steps.map(s=>s.name),pass:r.pass,modelCallsOutsideFeedback:r.calls,builds:r.builds});
}
const engineering=['price-restart-c','expense-restart-d','grid-restart','chain-first','chain-restart','chain-next','chain-next-restart','price-next-b','expense-next-b','price-next-restart','expense-next-restart'].map(tag=>{
 const n='deployment-'+tag+'.json',r=read(n),a='app-'+tag+'.json';assert.ok(r.browser&&read(a).ok&&r.after==='running');return {tag,run:r.run,revision:r.revision,directory:r.dataDirectory,receipt:n,application:a,sha256:hash(n),checks:read(a).checks};
});
put(tag+'-rollup.json',{asOf:new Date().toISOString(),scope:'Selected passing D/G browser trials across evolving versions. No customer signoff. Not the locked candidate.',rows,engineering});console.log(rows.length+' cases, '+engineering.length+' deployment checks');





