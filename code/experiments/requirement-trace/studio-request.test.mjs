import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {postStudioTurn} from './studio-request.mjs';

// To reproduce the original late response with a local stub, set the delay to 305000 ms.
const delay = Number(process.env.AISEP_TEST_RESPONSE_DELAY_MS ?? 40);
const input = {requestId:'feedback.test.1',text:'核对这一项。'};
async function fixture(t, handler) {
  const received = [];
  const server = http.createServer(async (request, response) => {
    let body = '';
    request.setEncoding('utf8');
    for await (const chunk of request) body += chunk;
    received.push({method:request.method, path:request.url, body:JSON.parse(body)});
    handler(response);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => {server.closeAllConnections();server.close();});
  return {received, post:deadline=>postStudioTurn(`http://127.0.0.1:${server.address().port}`, '/turn', input, deadline)};
}

test('a delayed Studio response is read once within the provided deadline', async t => {
  const {received,post} = await fixture(t, response => {
    setTimeout(()=>response.end(JSON.stringify({status:'clarification'})),delay);
  });
  assert.deepEqual(await post(delay+5000),{status:'clarification'});
  assert.deepEqual(received,[{method:'POST',path:'/turn',body:input}]);
});

test('a deadline cancels the wait without repeating the mutation', async t => {
  const {received,post} = await fixture(t,()=>{});
  await assert.rejects(post(350), {name:'AbortError'});
  assert.equal(received.length,1);
});

test('a blocked request preserves the server code without retrying', async t => {
  const {received,post} = await fixture(t, response=>{
    response.writeHead(409);
    response.end(JSON.stringify({error:'STALE_WORKING'}));
  });
  await assert.rejects(post(5000),{code:'STALE_WORKING'});
  assert.equal(received.length,1);
});
