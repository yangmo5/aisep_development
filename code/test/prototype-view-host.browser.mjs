import assert from 'node:assert/strict';
import { test } from 'node:test';

test('local Chrome exercises the actual isolated timeline, playback, revocation and fallback',{timeout:45000},async t=>{
  const {createRequire}=await import('node:module');
  const {existsSync}=await import('node:fs');
  const require=createRequire(import.meta.url);
  try {require.resolve('playwright');} catch {return t.skip('Playwright not on NODE_PATH. Run the standalone desktop experiment with Playwright.');}
  if(!existsSync(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe')) return t.skip('Set CHROME_PATH to a local desktop Chrome.');
  const {runFragmentExperiment}=await import('../agent-v1/scripts/check-prototype-view-host.mjs');
  const result=await runFragmentExperiment({widths:[1280]});
  assert.equal(result.ok,true);
  assert.equal(result.modelCalls,0);
  assert.equal(result.runs[0].nativeSurvived,true);
  assert.deepEqual(result.runs[0].feedback,{
    afterEnd:'已开始试听 · 乙 1.25 秒',declined:'未记下，请重试',saved:'已记下标记'});
});
