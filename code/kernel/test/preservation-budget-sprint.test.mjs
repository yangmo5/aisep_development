import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { healPreservationRegression } from '../gen/plan-and-revise.mjs';
import { createCoordLedger } from '../gen/coord-ledger.mjs';
import { example } from './example.mjs';
import { tempFile } from './database.mjs';

function fixture(t, consumed = 0) {
  const text = 'Members may create their own records.';
  const addition = 'Add a separate outside auditor.';
  const old = example();
  old.sources = [{id:'request',text}];
  const contract = structuredClone(old);
  contract.roles.push('auditor');
  contract.sources.push({id:'addition',text:addition});
  const wrong = [{role:'auditor',relation:'subset',parent:'member',
    citations:[{source:'addition',quote:addition}],exceptions:[]}];
  const independent = [{role:'auditor',relation:'independent',
    citations:[{source:'addition',quote:addition}],exceptions:[]}];
  const reason = Object.assign(new Error('ROLE_CONTINUITY_REVIEW_REQUIRED'), {
    code:'ROLE_CONTINUITY_REVIEW_REQUIRED', peerFixes:consumed,
    diagnostic:{reason:'ROLE_CONTINUITY_CONFLICT',role:'auditor'},
  });
  return {preservation:{status:'rejected',reason}, ledger:createCoordLedger(), lane:'lane-3-local-rule',
    totalPeerFixes:0, maxFixRounds:1, checked:{contract,roleContinuity:wrong},
    initial:{contract}, previous:{contract:old,verification:{sources:[{id:'s1',text}]}},
    sources:[{text},{text:addition}], dir:dirname(tempFile(t)),
    orchestration:{preserve(){throw new Error('must not preserve an unreviewed candidate');},
      roleContinuitySources:{history:[text],current:[addition]}},
    execution:{ask:()=>async()=>JSON.stringify({roleContinuity:independent})}};
}

test('an earlier role correction consumes the remaining preservation budget', async t => {
  const data=fixture(t,1);
  let revisions=0;
  const result=await healPreservationRegression({...data,async revise(){revisions++;return data.checked;}});
  assert.equal(revisions,0);
  assert.equal(result.healed,false);
  assert.equal(result.totalPeerFixes,1);
});

test('a nested role review cannot spend a second correction after the outer budget is exhausted', async t => {
  const data=fixture(t);
  let revisions=0;
  const result=await healPreservationRegression({...data,async revise(_failure,_send,candidate){
    revisions++;
    const contract=structuredClone(candidate.contract);
    contract.commands[0].guard=false;
    return {...candidate,contract};
  }});
  assert.equal(revisions,1);
  assert.equal(result.healed,false);
  assert.equal(result.totalPeerFixes,1);
});
