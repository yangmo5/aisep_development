// Offline audit of the fixed first/dev inputs. No runner import or directory scan.
// node proposal/evidence/2026-12-23-intent-ui/retrieval-audit.mjs [--write]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { draftNotes } from '../../../code/kernel/gen/product-review.mjs';
import { productReviewContext } from '../../../code/agent-v1/server/knowledge/decision-guidance.mjs';
import { currentPractices, reviewPracticeScope } from '../../../code/agent-v1/server/knowledge/practices.mjs';
import { retrieveForProductReview } from '../../../code/agent-v1/server/knowledge/product-review-retrieval.mjs';
import { candidate } from './retrieval/filter.mjs';

assert.ok(!process.argv[2] || process.argv[2] === '--write', 'Only the fixed development batch is supported');
const write = process.argv[2] === '--write';
const url = name => new URL(name, import.meta.url);
const read = name => readFileSync(url(name), 'utf8');
const json = name => JSON.parse(read(name));
const digest = value => createHash('sha256').update(value).digest('hex');
const sha = name => digest(readFileSync(url(name)));
const equalSet = (a,b) => isDeepStrictEqual([...a].sort(), [...b].sort());
const difference = (a,b) => a.filter(v => !b.includes(v));
const intersect = (a,b) => a.filter(v => b.includes(v));
const sum = values => values.reduce((a,b) => a+b, 0);
const ids = Array.from({ length:16 }, (_,i) => String(i+1).padStart(2,'0'));
const dev = json('dev.json');
assert.deepEqual(dev.map(r => r.id), ids);
assert.ok(dev.every(r => r.split === 'dev'));
const practices = currentPractices.map(p => p.id);
const fixed = ['first-data','open-decisions'];
const common = ['code/kernel/gen/product-review.mjs', 'code/agent-v1/server/knowledge/decision-guidance.mjs',
  'code/agent-v1/server/knowledge/product-review-retrieval.mjs','code/agent-v1/server/knowledge/practices.mjs',
  'code/agent-v1/server/knowledge/operation-topics.mjs','code/agent-v1/server/core/activity-constraints.mjs',
  'code/agent-v1/server/requirements/space/activity.mjs','code/agent-v1/server/requirements/space/presentation-effects.mjs',
  'code/software_engineering_templates/practices/manifest.json'];
const files = Object.fromEntries(common.map(name => [name,sha('../../../'+name)]));
const version = currentPractices[0].version;
const editions = Object.fromEntries(['.json','.zh-CN.json'].map(suffix => {
  const name = `code/software_engineering_templates/practices/${version}${suffix}`;
  return [name,sha('../../../'+name)];
}));
const auditFiles = ['dev.json','retrieval-audit.mjs','retrieval/filter.mjs','retrieval/rubric.json','retrieval/probes.json','retrieval/challenge.json','retrieval/pairs.json','retrieval/translations.json'];
const manifest = { version, files, editions, audit: Object.fromEntries(auditFiles.map(name => [name,sha(name)])) };
const compact = ({practices,checks,eligible}) => ({practices,checks,eligible});
function project(context) {
  const entries = context.trace.filter(row => row.status === 'provided');
  const checks = entries.filter(row => !row.version).map(row => row.id);
  const selected = context.practices.map(p => p.id);
  assert.ok(fixed.every(id => checks.includes(id)));
  assert.equal(checks.length, context.checks.length);
  assert.ok(equalSet(selected, entries.filter(row => row.version).map(row => row.id)));
  return { practices: selected, checks: difference(checks, fixed),
    eligible: context.practices.filter(p => p.decisionBasis).map(p => p.id) };
}
const live = (text, concepts=[]) => project(productReviewContext(text,{concepts}));
const guarded=(text,concepts)=>candidate(text,concepts,{guarded:true});
function variants(text, concepts) {
  const replay = live(text, concepts);
  const source = live(text);
  const first = candidate(text,concepts,{strict:false});
  const second = candidate(text,concepts);
  const third = guarded(text,concepts);
  for (const result of [first,second,third]) {
    assert.ok(result.practices.length <= 4);
    assert.ok(result.practices.every(id => practices.includes(id) && !['form-errors','stock-retry'].includes(id)));
    assert.deepEqual(difference(result.eligible,source.eligible), []);
    assert.deepEqual(difference(result.eligible,result.practices), []);
  }
  return {source,replay,first,second,third};
}
function archive(group, id, text, draft, ctx) {
  // Allow-list completed artifacts. Never discover cases or read raw service logs.
  assert.ok(ids.includes(id) && ['C','D'].includes(group));
  const dir=`first/dev/${group}/${id}/`;
  const source=json(dir+'source.json');
  const start=json(dir+'input-1.json'), review=json(dir+'input-2.json');
  const intake=json(dir+'intake.json'), result=json(dir+'result.json');
  assert.equal(start.stage,'productDraft');
  assert.deepEqual(start.data,{text});
  assert.equal(review.stage,'productReview');
  assert.equal(review.retry,0);
  assert.equal(read(dir+'product-draft.md'),draft);
  assert.equal(review.data.text,text);
  assert.equal(review.data.draft,draft);
  const mismatches = common.filter(name => files[name] !== source.sha256[name]);
  const checkRows = ctx.trace.filter(row => !row.version && row.status === 'provided');
  const matches = isDeepStrictEqual(review.data.checks,ctx.checks);
  // A mismatch must be reported before deriving any archived check ids by position.
  assert.ok(matches, `${dir}check texts changed, inspect first inputs before scoring`);
  const actual = {practices:review.data.practices.map(p=>p.id),
    checks:difference(checkRows.map(row=>row.id),fixed),
    eligible:review.data.practices.filter(p=>p.decisionBasis).map(p=>p.id)};
  const checksOnly = group === 'C';
  const aligned = {
    sources: mismatches.length === 0,
    checks: matches,
    practices: isDeepStrictEqual(review.data.practices,checksOnly ? [] : ctx.practices),
    trace: isDeepStrictEqual(intake.knowledge,checksOnly ? ctx.trace.filter(row=>!row.version) : ctx.trace),
    noTraceInRequest: !['knowledge','trace','diagnostics'].some(k=>Object.hasOwn(review.data,k)),
  };
  const reused = result.shared?.filter(item=>item.group==='C').map(item=>item.stage) ?? [];
  return { dir, actual, aligned, mismatches, reused, sourceDigest:source.digest,
    hashes:Object.fromEntries(['product-draft.md','input-1.json','input-2.json','intake.json','result.json','source.json'].map(name=>[name,sha(dir+name)])),
    decisions:intake.decisions.map(q=>q.text),
    dispositions:intake.understanding?.choices?.map(({disposition,question})=>question??disposition) ?? [] };
}
function auditRow({id,text}) {
  const path=`first/dev/C/${id}/product-draft.md`;
  const draft=read(path);
  const {concepts,open}=draftNotes(draft);
  const context=productReviewContext(text,{concepts});
  const C=archive('C',id,text,draft,context), D=archive('D',id,text,draft,context);
  assert.ok(D.reused.includes('productDraft'));
  if(D.reused.includes('productReview')) assert.equal(C.hashes['input-2.json'],D.hashes['input-2.json']);
  const {diagnostics}=retrieveForProductReview(text, concepts);
  const hits = diagnostics.practices.filter(p=>p.reason!=='no-match').map(({id,matchedBy,matchedConcepts,status,reason})=>({
    id,matchedBy,status,reason,concepts:matchedConcepts.map(phrase=>({phrase,
      route:reviewPracticeScope(phrase.normalize('NFKC').toLowerCase()).matched.has(id)?'scope-possible':'lexical-only'}))
  }));
  const dropOne=concepts.map(phrase=>({phrase, ...live(text,concepts.filter(p=>p!==phrase))}));
  const methods = variants(text, concepts);
  return { id, text, draft:path, concepts, open:open.length, C,D, hits,
    linkedChecks:diagnostics.checks.filter(c=>c.status==='provided' && !fixed.includes(c.id)),
    dropOne, ...methods, actual:D.actual, sourceCandidate:compact(guarded(text,[])) };
}
const rows=dev.map(({id,text})=>auditRow({id,text}));
const labels=json('retrieval/rubric.json').cases;
assert.deepEqual(labels.map(r=>r.id),ids);
const methods=['actual','source','replay','first','second','third','sourceCandidate'];
const metrics=(hit,sent,total)=>({hit,sent,total,extra:sent-hit,missed:total-hit,
  precision:sent?hit/sent:null, recall:total?hit/total:null});
function evaluate(method,field,sample=rows) {
  const good=[],partial=[],wrong=[],missing=[],empty=[];
  const side = field==='practices'?'adjacent':'adjacentChecks';
  for(const row of sample) {
    const label=labels.find(label=>label.id===row.id), expected=label[field], optional=label[side]??[];
    const actual=row[method][field];
    assert.equal(actual.length,new Set(actual).size);
    if(field==='practices') assert.ok([...expected,...optional].every(id=>practices.includes(id)));
    const tagged=list=>list.map(p=>`${row.id}/${p}`);
    good.push(...tagged(intersect(actual,expected)));
    partial.push(...tagged(intersect(actual,optional)));
    wrong.push(...tagged(difference(actual,[...expected,...optional])));
    missing.push(...tagged(difference(expected,actual)));
    if(!expected.length&&!actual.length) empty.push(row.id);
  }
  const sent=good.length+partial.length+wrong.length, total=good.length+missing.length;
  return { ...metrics(good.length,sent,total), adjacent:partial.length, wrong:wrong.length,
    ifAdjacentAllowed:sent?(good.length+partial.length)/sent:null,
    directHits:good, adjacentHits:partial, unrelated:wrong, missing, correctEmpty:empty };
}
const scores=Object.fromEntries(methods.map(method=>[method,{
  practices:evaluate(method,'practices'), checks:evaluate(method,'checks'),
}]));
const regression=(field,method)=>({lost:difference(scores.actual[field].directHits,scores[method][field].directHits),
  gained:difference(scores[method][field].directHits,scores.actual[field].directHits),
  reducedExtras:scores[method][field].extra < scores.actual[field].extra});
const comparison=Object.fromEntries(['first','second','third'].map(method=>[method,{
  practices:regression('practices',method),checks:regression('checks',method),
}]));

// Only one side is translated at a time. Keep missing concept rows out of
// this paired test, as there would be no second language to combine.
const translations=json('retrieval/translations.json');
assert.deepEqual(translations.map(r=>r.id),ids);
const paired=rows.filter(r=>r.concepts.length);
function translationTest(side) {
  const sample=paired.map(r=>{
    const t=translations.find(t=>t.id===r.id);
    assert.equal(t.concepts.length,r.concepts.length);
    const text=side==='text'?t.text:r.text, concepts=side==='concepts'?t.concepts:r.concepts;
    const out=variants(text,concepts);
    const language=s=>/\p{Script=Han}/u.test(s)?'zh':'en';
    const direction=language(text)+'→'+language(concepts.join(' '));
    assert.ok(side==='original' || ['zh→en','en→zh'].includes(direction));
    return {id:r.id,direction,replay:out.replay,third:compact(out.third)};
  });
  const scores=Object.fromEntries(['replay','third'].map(method=>[method,{
    practices:evaluate(method,'practices',sample),checks:evaluate(method,'checks',sample),
  }]));
  return {scores,sample};
}
const crossLanguage=Object.fromEntries(['original','concepts','text'].map(side=>[side,translationTest(side)]));

function controls(name) {
  const variantsByName={replay:live,first:(t,h)=>candidate(t,h,{strict:false}),second:candidate,third:guarded};
  const input=json(`retrieval/${name}.json`);
  const items=name==='pairs'?input.flatMap(({positive,negative,concepts,target})=>[
    {kind:'positive',text:positive,concepts,expected:[target]},
    {kind:'exclusion',text:negative,concepts,expected:[]},
  ]):input;
  const samples=items.map(({kind,text,concepts,expected},i)=>{
    const outputs=variants(text,concepts);
    const results=Object.entries(variantsByName).map(([key,fn])=>{
      const both=outputs[key], request=fn(text,[]).practices, hint=fn('',concepts).practices;
      const exact=equalSet(both.practices,expected);
      const joint=exact && expected.length>0 && !intersect(expected,[...request,...hint]).length;
      return [key,{...compact(both),exact,joint,request,hint}];
    });
    return {n:i+1,kind,text,concepts,expected,...Object.fromEntries(results)};
  });
  const totals={};
  for(const key of Object.keys(variantsByName)) {
    totals[key]={};
    for(const kind of new Set(samples.map(p=>p.kind))) {
      const cases=samples.filter(p=>p.kind===kind);
      totals[key][kind]={n:cases.length, exact:cases.filter(p=>p[key].exact).length,
        joint:cases.filter(p=>p[key].joint).length, failures:cases.filter(p=>!p[key].exact).map(p=>p.n)};
    }
  }
  const paired={};
  if(name==='pairs') for (const key of Object.keys(variantsByName)) {
    paired[key]=input.map((_,i)=>samples[2*i][key].exact && samples[2*i+1][key].exact);
  }
  return {totals,paired,samples};
}
const probes=controls('probes'), challenge=controls('challenge'), pairs=controls('pairs');

// Sensitivity to irrelevant concepts. Each source is paired with every other
// non-empty set, including related requests. No swap is an independent user.
function swaps() {
  const buckets={replay:[],first:[],second:[],third:[]};
  let pairs=0;
  for (const [i,source] of rows.entries()) {
    const label=labels[i];
    for (const other of rows) {
      if (source.id===other.id || !other.concepts.length) continue;
      pairs++;
      const predictions=variants(source.text, other.concepts);
      for (const [method,invalid] of Object.entries(buckets)) {
        const wrong=difference(predictions[method].practices,[...label.practices,...(label.adjacent??[])]);
        if(wrong.length) invalid.push([source.id,other.id,wrong]);
      }
    }
  }
  return {pairs, failures:Object.fromEntries(Object.entries(buckets).map(([k,v])=>[k,{pairs:v.length,
    references:sum(v.map(([, ,bad])=>bad.length)), examples:v.slice(0,8)}]))};
}
const shuffled=swaps();

// These interventions test the production mechanism only. Neither the altered
// requests nor the ids are inputs to training, filtering or development scoring.
function intervention(id,change,replace,concepts) {
  const row=rows.find(r=>r.id===id);
  const text=replace ? row.text.replace(...replace) : row.text;
  if(replace) assert.notEqual(text,row.text);
  const ctx=productReviewContext(text,{concepts});
  return {id,change,text,concepts,...project(ctx),blocked:ctx.trace.filter(r=>r.status==='excluded').map(r=>r.id)};
}
const interventions=[
  intervention('01','仅保留撤销概念',null,['单笔撤销']),
  intervention('01','仅保留否定概念',null,['无历史']),
  intervention('01','对照肯定概念',null,['历史']),
  intervention('09','仅保留完成概念',null,['勾选完成']),
  intervention('10','移除角色词，保持禁止披露姓名',['reviewers’','contributors’'],[]),
  intervention('10','移除原话角色词，保留一个角色概念',['reviewers’','contributors’'],['reviewer anonymity']),
  intervention('10','仅加强可见性句式',['can see','can only see'],[]),
  intervention('16','只保留累计概念',null,['款色码累计']),
  intervention('16','通用数量概念对照',null,['数量']),
  intervention('16','改用英文的数量概念',null,['quantities']),
];
const counts = {
  cases:rows.length, sharedDrafts:rows.filter(r=>r.D.reused.includes('productDraft')).length,
  sharedReviews:rows.filter(r=>r.D.reused.includes('productReview')).length,
  emptyConcepts:rows.filter(r=>!r.concepts.length).map(r=>r.id),
  recorded: rows.filter(r=>r.actual.practices.length).map(r=>r.id),
  checksOnly: rows.filter(r=>r.actual.checks.length && !r.actual.practices.length).map(r=>r.id),
  fixedOnly: rows.filter(r=>!r.actual.checks.length&&!r.actual.practices.length).map(r=>r.id),
  exactPairs:rows.filter(r=>[r.C,r.D].every(a=>Object.values(a.aligned).every(Boolean))).length,
  distinctDigests:[...new Set(rows.flatMap(r=>[r.C.sourceDigest,r.D.sourceDigest]))],
  existingEligible:rows.filter(r=>r.actual.eligible.length).map(r=>r.id),
};
const results={manifest, counts, scores, comparison, interventions, shuffled, probes, challenge, pairs, crossLanguage, rows};
const printList = list => list.length ? list.join('、') : '—';
const percent=n=>n==null?'—':`${(100*n).toFixed(1)}%`;
const scoreRows = ['actual','source','replay','first','second','third','sourceCandidate'];
const names={actual:'D 归档',source:'现行只用原话',replay:'现行原话与概念',first:'候选一',second:'候选二',third:'候选三',sourceCandidate:'候选三只用原话'};
function summaryTable(field) {
  return ['| 方法 | 送入 | 直接 | 相邻 | 无关 | 直接精确率 | 含相邻精确率 | 直接召回 |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...scoreRows.map(method=>{
      const s=scores[method][field];
      return `| ${names[method]} | ${s.sent} | ${s.hit} | ${s.adjacent} | ${s.wrong} | ${percent(s.precision)} | ${percent(s.ifAdjacentAllowed)} | ${s.hit}/${s.total} |`;
    })].join('\n');
}
function outcomes(set) {
  return ['| 组别 | 现行 | 候选一 | 候选二 | 候选三 | 候选三失败序号 |','|---|---:|---:|---:|---:|---|',
    ...Object.keys(set.totals.second).map(kind=>{
      const cells=['replay','first','second','third'].map(key=>set.totals[key][kind]);
      return `| ${kind} | ${cells.map(c=>`${c.exact}/${c.n}`+(kind.includes('→')?`（${c.joint}）`:'')).join(' | ')} | ${printList(cells[3].failures)} |`;
    })].join('\n');
}
const matrix = [
  '# 开发集逐项对照', '',
  `C、D 各 ${counts.cases} 份首次复核输入。相同首轮草案 ${counts.sharedDrafts} 份，D 记录复用 C 复核 ${counts.sharedReviews} 份。回放与两组输入、展示记录和相关代码指纹全部吻合 ${counts.exactPairs} 题。缺少可解析概念的题号为 ${printList(counts.emptyConcepts)}。`, '',
  '每个计数单位是一题与一条知识的配对。相邻项仅有部分适用性，直接召回的分母来自 [人工判读](rubric.json)。下表都剔除了每题固定的 first-data 和 open-decisions。', '',
  '## 专项实践', '', summaryTable('practices'),'',
  '## 条件检查', '', summaryTable('checks'),'',
  '## 原话与同一份概念的对照', '',
  '题号链接指向 C 的原始草案。D 列链接指向本题首次复核输入。复用情况来自该题 result.json 的 shared。候选列只列离线预测。', '',
  '| 题 | 概念数 | D 复核 | D 专项 | 候选一专项 | 候选二专项 | 候选三专项 | D 条件检查 | 候选三条件检查 |',
  '|---|---:|---|---|---|---|---|---|---|',
  ...rows.map(r=>`| [${r.id}](../${r.draft}) | ${r.concepts.length} | [${r.D.reused.includes('productReview')?'复用 C':'单独复核'}](../${r.D.dir}input-2.json) | ${printList(r.actual.practices)} | ${printList(r.first.practices)} | ${printList(r.second.practices)} | ${printList(r.third.practices)} | ${printList(r.actual.checks)} | ${printList(r.third.checks)} |`), '',
  '## 逐题判断与仍缺的直接项', '',
  '| 题 | 判断依据 | 候选三仍缺的专项 | 候选三仍缺的检查 |','|---|---|---|---|',
  ...rows.map((r,i)=>`| ${r.id} | ${labels[i].why} | ${printList(difference(labels[i].practices,r.third.practices))} | ${printList(difference(labels[i].checks,r.third.checks))} |`), '',
  '## 现行检索的局部干预', '', '每次沿用本题原话，只做表中变化，概念列是全部输入。左侧题号不传给检索。', '',
  '| 题 | 干预 | 概念 | 送入实践 | 条件检查 | 排除记录 |','|---|---|---|---|---|---|',
  ...interventions.map(r=>`| ${r.id} | ${r.change} | ${printList(r.concepts)} | ${printList(r.practices)} | ${printList(r.checks)} | ${printList(r.blocked)} |`),'',
  '## 同题单侧翻译', '',
  '仅取首轮有概念的 14 题，保留一侧原文，只对另一侧做[人工翻译](translations.json)。原话翻译与概念翻译分别运行，两组不合并。末列列出直接命中的题号和实践。', '',
  '| 输入 | 方法 | 直接实践 / 送入 | 直接召回 | 条件检查直接命中 / 送入 | 直接命中的实践 |',
  '|---|---|---:|---:|---:|---|',
  ...Object.entries(crossLanguage).flatMap(([side,test])=>Object.entries(test.scores).map(([method,{practices:p,checks:c}])=>
    `| ${{original:'原始双侧',concepts:'仅译概念',text:'仅译原话'}[side]} | ${names[method]} | ${p.hit}/${p.sent} | ${p.hit}/${p.total} | ${c.hit}/${c.sent} | ${printList(p.directHits)} |`)), '',
  '## 人工构造的中英文对照', '',
  '箭头从原话语言指向概念语言。成绩按整组专项集合精确相等计。括号内是两边缺一不可的正例数，分别去掉概念或原话都不能独立命中。排除与干扰项也按完整集合判断。', '',
  '### 首批反例', '', outcomes(probes),'', '### 候选二固定后追加的反例', '', outcomes(challenge),'',
  '### 候选三固定后追加的正反对', '', outcomes(pairs),'',
  '每对只改原话里的要求，概念完全相同。样本序号按一正一反展开。两边都正确才算通过。','',
  ...Object.entries(pairs.paired).map(([key,pass])=>`- ${names[key]}通过 ${pass.filter(Boolean).length}/${pass.length} 对。`),'',
  '## 错配概念的压力测试', '',
  `每条原话依次配其他题非空的概念组，共 ${shuffled.pairs} 对。每对只要送入一条无关专项就记一次。相邻项不计入。原话与别题概念可能相关，这些组合不是新用户样本。`, '',
  ...Object.entries(shuffled.failures).map(([key,s])=>`- ${names[key]}有 ${s.pairs} 对出现无关专项，共 ${s.references} 条。`),'',
  '详见 [逐项数据](audit.json)、[初批对照](probes.json)、[追加对照](challenge.json) 和 [正反对](pairs.json)。','',
].join('\n');
for (const [name,output] of [['audit.json',JSON.stringify(results,null,2)+'\n'],['matrix.md',matrix]]) {
  if(write) writeFileSync(url('retrieval/'+name),output);
  else assert.equal(digest(read('retrieval/'+name)),digest(output),`${name} differs from archived audit`);
}
console.log(write?'Wrote retrieval evidence':'Verified saved evidence',counts);
console.log(summaryTable('practices'),summaryTable('checks'),outcomes(probes),outcomes(challenge),outcomes(pairs),pairs.paired,shuffled,comparison);
