import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runForumChecks, matchesBinding} from './forum-hide.mjs';

const binding = {projectId:'local',baselineId:'baseline',releaseHash:'r',inputHash:'i',planHash:'p',runId:'run',attempt:1,revision:'rev_001',buildHash:'build'};
function makeAdapter(fault) {
  const state = {topics:['t-1','t-2'].map(topicId=>({topicId,title:'Topic',body:'Topic text',authorName:'Alice'})),
    replies:['r-1','r-2','r-3'].map(replyId=>({replyId,topicId:'t-1',body:'Text',authorName:'Alice',hidden:replyId === 'r-1'})),
    users:['member','moderator'].map(username=>({username,role_ids_json:JSON.stringify(['role.'+username])}))};
  return {
    db() { if (fault === 'missing') throw Error('Missing data'); return structuredClone(state); },
    async login(role) {return {ok:true,detail:['role.'+(fault === 'role'?'moderator':role)]};},
    async createReply({role,...data}) {state.replies.push({...data,hidden:false});return {status:200};},
    async hideReply(target,role) {
      if (role === 'member') {
        if (fault === 'side effect') state.replies[1].body = 'changed';
        return {status:403};
      }
      const item = state.replies.find(row=>row.replyId === target);
      if (!item || item.hidden) return {status:409};
      if (fault === 'deny all') return {status:403};
      item.hidden = true; return {status:200};
    },
    async visibleReplies(topicId) {
      const rows = state.replies.filter(row=>row.topicId === topicId && !row.hidden);
      if (fault !== 'order') rows.sort((a,b)=>a.replyId.localeCompare(b.replyId));
      return {status:200,json:{rows}};
    },
  };
}
test('the frozen forum oracle catches extra writes, silent denial, identity drift, missing reads and wrong ordering',async () => {
  const run = fault => runForumChecks({adapter:makeAdapter(fault),binding});
  const positive = await run();
  assert.ok(positive.ok,JSON.stringify(positive));
  assert.equal(positive.steps.length,4);
  assert.equal(matchesBinding(positive,binding),true);
  for (const key of Object.keys(binding)) assert.equal(matchesBinding(positive,{...binding,[key]:'changed'}),false);
  for (const fault of ['side effect','deny all','role','order','missing']) assert.equal((await run(fault)).ok,false,fault);
});
