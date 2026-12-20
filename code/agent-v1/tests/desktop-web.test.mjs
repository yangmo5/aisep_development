import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {VIEWPORTS} from '../server/engine2/hard-checks.mjs';
import {buildSystemPromptV2, loadPromptSections, PROMPT_PROFILES} from '../server/engine2/prompt.mjs';

const promptDir=fileURLToPath(new URL('../prompts/v2/',import.meta.url));
test('generated software uses the same desktop browser sizes for generation and verification',()=>{
  assert.deepEqual(VIEWPORTS,[{width:1440,height:900},{width:1280,height:800}]);
  for(const profile of PROMPT_PROFILES){
    const sections=loadPromptSections(promptDir,{profile});
    for(const phase of ['clarify','implement','verify']){
      const prompt=buildSystemPromptV2({profile,phase,sections,visibleTools:['browser_screenshot','browser_set_viewport']});
      assert.match(prompt,/desktop browser/i);
      for(const {width,height} of VIEWPORTS)assert.ok(prompt.includes(`${width}×${height}`),`${profile} ${phase} ${width}`);
      assert.doesNotMatch(prompt,/mobile|tablet|\b640\b|three (?:breakpoints|screenshots)/i);
    }
  }
});
