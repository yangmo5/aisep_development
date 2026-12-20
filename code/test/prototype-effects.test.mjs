import test from 'node:test';
import assert from 'node:assert/strict';
import {canStartCollection,withCollectionIntake} from '../agent-v1/server/core/collection-intake.mjs';
import {normalizeCollection,compileCollection} from '../agent-v1/server/core/collection-draft.mjs';
import {validateDraft} from '../agent-v1/server/requirements/space/drafting/draft-schema.mjs';
import {compileDraft} from '../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {collectionExample,readCollectionValue,visibleRows} from '../agent-v1/ui/studio/collection-prototype.js';
const plan=(...names)=>({title:'工作簿',record:'条目',fields:names.map(n=>typeof n==='string'?{label:n,kind:'text',required:true}:n),states:[],edit:true,remove:true});
const price=plan('名称',{label:'价格',kind:'money',required:true});
function build(text,reply){const value=normalizeCollection(reply,text);return compileCollection(text,value)}
async function intake(text,reply){const w=withCollectionIntake({modelClient:{chat:async()=>({content:JSON.stringify(reply)})},prepareIntake:async()=>({fallback:true})});const p={text,sourceBundle:{userMessages:[text]}};const res=await w.prepareIntake(p);assert.equal(res.receipt?.kind,'collection',text);return (await w.draft(p)).draft;}
test('download and navigation survive independent compilation, wrong fields fail and legacy drafts are unchanged',async()=>{
 const plain=build('做一个价目表，记录名称和价格。',price);assert.equal(plain.presentation,undefined);
 const text='记录名称和价格，能导出 CSV。';const d=await intake(text,price);assert.deepEqual(d.entities,plain.entities);
 const [e]=d.presentation?.effects??[];assert.equal(e?.kind,'download.csv');assert.deepEqual(e.fieldIds,['f1','f2']);assert.ok(text.includes(e.quote));assert.deepEqual(compileDraft(d).space.presentation.effects,[e]);
 const broken=structuredClone(d);broken.presentation.effects[0].fieldIds=['secret'];assert.equal(validateDraft(broken,{inputText:text}).valid,false);
 assert.equal(build('做个清单，记录名称和价格，不需要导出 CSV。',price).presentation,undefined);
 const link=await intake('收藏网址和标题，点标题打开网站。',plan('网址','标题'));assert.equal(link.presentation.effects[0].kind,'navigate.url');assert.deepEqual(link.presentation.effects[0].fieldIds,['f2','f1']);
 assert.throws(()=>build('收藏网址和标题，点标题打开网站。',plan('标题')));
 assert.throws(()=>build('保存物品清单并导出为 XLSX。',plan('物品')));
});
for(const [text,kind,fields] of [['做个色板，输入色号预览颜色。','preview.color',['色号']],['收藏卡片，点击翻面显示答案。','reveal.card',['正面','背面']],['写 Markdown 笔记，实时预览。','preview.markdown',['正文']],['出差清单，在地图上看位置。','plot.location',['地点','纬度','经度']]])test(kind,async()=>{
 assert.ok(canStartCollection({text,quickPrototype:true}));const draft=await intake(text,plan(...fields));assert.equal(draft.presentation?.effects?.[0]?.kind,kind);
});
test('scaled numbers round-trip without decimal drift and losing units',()=>{
 const text='记录游泳距离，比如 2.75 公里。';const spec=normalizeCollection(plan('距离（公里）'),text);const field=spec.fields[0];assert.equal(field.kind,'decimal');assert.equal(readCollectionValue(field,'2.75'),275);assert.throws(()=>readCollectionValue(field,'2.751'));assert.equal(visibleRows([{f1:275}],[field],'2.75','').length,1);assert.equal(build(text,plan('距离（公里）')).actions[0].inputFields[0].type,'integer');
});

test('download preserves independent rows, decimal places and troublesome delimiters',async()=>{
 const {csvText,publicAddress}=await import('../agent-v1/ui/studio/prototype-effects.js');
 const cols=[{id:'x',label:'作品'},{id:'p',label:'单价'}];
 assert.equal(csvText(cols,[{x:'杯,"青"\n釉',p:3650,id:10}],(f,n)=>f.id==='p'?(n/100).toFixed(2):n),'\uFEFF作品,单价\r\n"杯,""青""\n釉",36.50\r\n');
 assert.equal(csvText(cols,[],String),'\uFEFF作品,单价\r\n');
 assert.equal(publicAddress('not a URL'),null);assert.equal(publicAddress('ftp://example.org/'),null);
 assert.equal(publicAddress('https://example.org/one?two=1'),'https://example.org/one?two=1');
});
