import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as workspace from '../agent-v1/ui/studio/workspace-state.js';
import * as content from '../agent-v1/ui/shared/conversation-content.js';

test('scope links keep the return view and open in the right pane, including old project-mode URLs',()=>{
  for(const [query,back] of [['mode=project&review=scope','prototype'],['tab=understanding&review=scope','understanding'],['stage=spec','prototype']]){
    const route=workspace.studioRoute(new URLSearchParams(query));
    assert.equal(route.tab,back);
    assert.equal(workspace.canvasNavigation?.(route,true).pane,'review');
    assert.equal(workspace.canvasNavigation({...route,review:false},true).pane,back);
    assert.equal(workspace.canvasNavigation(route,false).pane,back);
  }
});
test('the prototype stands alone and technical rules remain reachable from More',()=>{
  for(const [tab,phase,want] of [['prototype','requirements',[]],['dsl','requirements',['dsl']],['prototype','development',['build']],['app','delivered',['app']],['prototype','verification',['build']]]){
    const nav=workspace.canvasNavigation?.({tab},true,phase);
    assert.deepEqual(nav?.tabs,['prototype',...want]);
    assert.deepEqual([...nav.tabs,...nav.more].sort(),['app','build','dsl','prototype','understanding']);
  }
});
test('the chat gives a short first action instead of reciting a specification, but preserves real answers',()=>{
  const info={status:'prototype',result:{summary:'a lengthy internal field list',message:'an internal receipt'}};
  assert.equal(content.studioReply?.(info,'zh-CN')?.includes('原型'),true);
  assert.doesNotMatch(content.studioReply(info,'en'),/internal/);
  assert.equal(content.studioReply({status:'answer',result:{message:'A direct answer'}},'en'),'A direct answer');
  assert.equal(content.studioReply({status:'blocked',result:{blockers:[{message:'Please choose a role'}]}},'en'),'Please choose a role');
  assert.match(content.studioReply({status:'candidate',result:{}},'zh-CN'),/还没|尚未/);
});
test('only human-facing engineering messages enter the conversation, never execution logs',()=>{
  const rows=[{type:'tool_started',payload:{text:'trace'}},{type:'user_message',payload:{text:'hello'}},{type:'assistant_message',payload:{content:'world'}},{type:'run_finished'}];
  assert.deepEqual(rows.map(e=>content.engineeringMessage?.(e)),[null,{author:'user',text:'hello'},{author:'assistant',text:'world'},null]);
});

test('answering a business choice preserves the actual question in the transcript',()=>{
  const result={intake:{questions:[{text:'What happens on the boundary?'}],confirmedByRequestId:'turn-2'},message:'Please answer before we continue.'};
  assert.equal(content.studioReply({status:'intake-clarification',result},'en'),'What happens on the boundary?');
});

test('current question cards own their wording and historical answer receipts bind only to that turn',()=>{
  const intake={schema:'aisep-hci-initial-intake/1',requestId:'r1',questions:[{id:'one',text:'Choose'}],confirmedByRequestId:'r2'};
  const turn={requestId:'r1',status:'intake-clarification',result:{intake}};
  const reply={requestId:'r2',intakeRequestId:'r1',answers:[{questionId:'one',text:'a'}]};
  assert.equal(content.studioReply(turn,'en'),'');assert.equal(content.receiptFor(turn,[reply]),reply);
  assert.equal(content.receiptFor(turn,[{...reply,intakeRequestId:'unrelated'}]),undefined);
  const change={requestId:'f1',result:{clarification:{schema:'aisep-recurring-feedback-clarification/2',requestId:'f1'}}};
  assert.equal(content.receiptFor(change,[{...reply,feedbackRequestId:'f1',scopeConfirmation:{}}]),undefined);
  assert.equal(content.receiptFor(change,[{...reply,feedbackRequestId:'f1',status:'running'}]),undefined);
});
import {DEVELOPMENT_PROMPT as current} from '../agent-v1/ui/shared/project-session.js';
import {DEVELOPMENT_PROMPT as archived} from '../experiments/tier0-oneagent-vs-dsh-2026-12-12/a-group.mjs';
test('only an exact generated request tied to the same started run and current input becomes a build label',()=>{
 const input='b'.repeat(64);
 for(const prefix of [current,archived]){
  const text=prefix+'\nDevelopment input: '+input;
  const event={type:'user_message',runId:'one',payload:{text}},start={type:'run_started',runId:'one',payload:{developmentInputHash:input,prompt:text}};
  assert.equal(content.engineeringMessage(event,'zh-CN',start).text,'根据已确认的需求生成应用');
  for(const alt of [undefined,{...start,runId:'two'},{...start,payload:{...start.payload,developmentInputHash:'a'.repeat(64)}}])assert.equal(content.engineeringMessage(event,'zh-CN',alt).text,text);
  const own=text+'\n补充一个导出按钮';assert.equal(content.engineeringMessage({...event,payload:{text:own}},'zh-CN',{...start,payload:{...start.payload,prompt:own}}).text,own);
 }
});

test('missing custom visualization is reported even when the base list passed its flow checks',()=>{
  for(const [locale,pattern] of [['zh-CN',/视图.*未|未.*视图/],['en',/view.*unavailable/i]]){
    const result={readiness:{status:'passed'},meta:{collection:{layout:'board'},trialView:{ok:false,error:{code:'syntax'}}}};
    const reply=content.studioReply({status:'prototype',result},locale);
    assert.match(reply,pattern);assert.doesNotMatch(reply,/ready|做好|syntax/);
    result.meta.trialView.ok=true;assert.doesNotMatch(content.studioReply({status:'prototype',result},locale),pattern);
  }
});
test('the first action describes what the reader can actually try, with one line in either language',()=>{
  for(const [kind,zh,en] of [['grid',/点选/iu,/select/i],['path',/两点|两个点/u,/two points/i],['apportion',/分摊/u,/split/i],['fulfillment',/库存|用料/u,/stock|materials/i],['reviewForm',/复核/u,/review/i],['reconcile',/差额/u,/difference/i]]){
    const result={readiness:{status:'passed'},meta:{surface:{kind}}};
    for(const [locale,match]of [['zh-CN',zh],['en',en]]){
      const reply=content.studioReply({status:'prototype',result},locale);assert.match(reply,match);assert.ok(reply.length<100);assert.doesNotMatch(reply,/\n/);
      const failed={...result,readiness:{status:'failed'}};assert.match(content.studioReply({status:'prototype',result:failed},locale),/没跑通|failed/);
    }
  }
});

test('a browser build label matches the semantic input and keeps the independent file hash on the run',()=>{
 const semantic='e'.repeat(64),file='f'.repeat(64),text=current+'\nDevelopment input: '+semantic;
 const event={type:'user_message',runId:'job',payload:{text}};
 const start={type:'run_started',runId:'job',payload:{prompt:text,developmentInputHash:file,inputHash:semantic}};
 assert.equal(content.engineeringMessage(event,'zh-CN',start).text,'根据已确认的需求生成应用');
 const mismatch={...start,payload:{...start.payload,inputHash:'d'.repeat(64),developmentInputHash:semantic}};
 assert.equal(content.engineeringMessage(event,'zh-CN',mismatch).text,text);
 assert.equal(content.engineeringMessage({...event,payload:{text,continuation:true}},'zh-CN',start).text,text);
 const legacy={...start,payload:{prompt:text,developmentInputHash:file}};
 const matched={id:'job',developmentInputHash:file,inputHash:semantic};
 assert.equal(content.engineeringMessage(event,'en',legacy,matched).text,'Build the app from the confirmed requirements');
 for(const patch of [{id:'wrong'},{inputHash:null},{developmentInputHash:'d'.repeat(64)}]){
   assert.equal(content.engineeringMessage(event,'en',legacy,{...matched,...patch}).text,text);
 }
});

test('a late result identifies the approved business version and never invites deployment of another draft',()=>{
 const start={runId:'older',type:'run_started',payload:{businessVersion:'V2',inputHash:'e'.repeat(64),developmentInputHash:'f'.repeat(64)}};
 const end={runId:'older',type:'run_finished',payload:{executor:'local',status:'completed'}};
 for(const locale of ['zh-CN','en']){
   const result=content.engineeringMessage(end,locale,start);assert.match(result.text,/V2/);
   assert.doesNotMatch(result.text,/V3|deploy|部署/iu);assert.doesNotMatch(content.engineeringMessage(end,locale,{...start,runId:'newer'}).text,/V2/);
   const other=content.engineeringMessage({...end,payload:{executor:'deepseek',status:'stopped'}},locale,start);assert.match(other.text,/V2/);
 }
});
