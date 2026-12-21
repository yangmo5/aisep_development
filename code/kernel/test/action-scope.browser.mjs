import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname,join } from 'node:path';
import { readFileSync,writeFileSync } from 'node:fs';
import { desktop } from '../ladder/browser.mjs';
import { tempFile } from './database.mjs';

async function exercise(t, variant) {
  const contract=JSON.parse(readFileSync(new URL('../gen/library.json',import.meta.url)));
  const dir=dirname(tempFile(t)), uiFile=join(dir,'index.html');
  const level={browser:{by:'a', do:'write',input:{Title:'selected'}}};
  const binding={actors:{a:{id:'a',roles:['reader']}},actions:{write:{id:'borrow',entity:'loan',inputs:{Title:'title'}}},
    button:'Save',queries:[{id:'loans',entity:'loan',fields:{Title:'title'}}]};
  const markup=variant==='radio' ? '<label><input type="radio" name="title" value="first">First</label><label><input type="radio" name="title" value="selected">Selected</label>'
    : variant==='legacy' ? '<label for="real">Title</label><input name="custom" id="real">'
    : '<label for="real">Title</label><input id="real" data-aisep-input="title" name="title">';
  const attr=variant==='legacy' ? '' : 'data-aisep-command="borrow"';
  writeFileSync(uiFile,`<!doctype html><html><head></head><body>
    <section ${attr}><label>Title<input name="title" id="other"></label></section>
    <section id="active" ${attr}><span id="title">text</span>${markup}${variant==='ambiguous' ? '<input name="title">' : ''}<button type="button" hidden>Save</button></section>
    <main></main><script>
    const button=document.querySelector('button');
    aisep.caps().then(()=>setTimeout(()=>{button.hidden=false},180));
    button.onclick=async()=>{
      const el=document.querySelector('#active input:checked') || document.querySelector('#active input');
      const {id}=await aisep.command('borrow',{title:el.value});
      const row=document.createElement('p');row.dataset.aisepEntity='loan';row.dataset.aisepId=id;row.textContent=el.value;document.querySelector('main').append(row);
    };</script></body></html>`);
  return desktop({dir,level,contract,uiFile,binding});
}

test('the actual button scopes same-named controls even when another region uses the same command',async t=>{
  try{createRequire(import.meta.url).resolve('playwright');}catch{return t.skip('Playwright not on NODE_PATH.');}
  for(const kind of ['tagged','legacy','radio']) assert.equal((await exercise(t,kind)).passed,true,kind);
  await assert.rejects(exercise(t,'ambiguous'),/Non-unique control/);
});
