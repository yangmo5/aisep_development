// Isolated UI probe. The browser receives only local Studio modules and synthetic definitions.
const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');
const ui = path.resolve(__dirname, '../../../code/agent-v1/ui');

async function probe() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.AISEP_CHECK_BROWSER || undefined });
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 800}});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://studio.invalid') return route.abort();
      if (url.pathname === '/') return route.fulfill({contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><main style="width:380px"></main>'});
      const file = path.resolve(ui, '.' + url.pathname);
      if (!file.startsWith(ui + path.sep) || !file.endsWith('.js')) return route.abort();
      await route.fulfill({path: file, contentType: 'text/javascript'});
    });
    await page.goto('https://studio.invalid/');
    const observations = await page.evaluate(async () => {
      const {el} = await import('/dom.js');
      const {mountProjectSummary} = await import('/studio/project-summary.js');
      const log = document.querySelector('main');
      const summary = mountProjectSummary({log,el,tr:cn=>cn});
      const op = name => ({name,allowedRoles:['member']});
      const definition = (id,restricted) => ({
        working:{hash:id.toString().repeat(64),revision:id},
        roles:[{id:'member',name:'成员'}], commands:[op('发布留言'),op('回复')],
        businessRules:restricted?[{kind:'otherAuthor',label:'回复',id:'reply-other'}]:[]
      });
      const draw = (trial,base) => {
        summary.render({project:'sample',trial,working:trial.working,translator:{locale:'zh-CN'},
          preview:Boolean(base),changedFrom:base});
        const area = log.querySelector('.project-summary');
        return {heading:area.querySelector('strong').textContent,
          rows:Array.from(area.querySelectorAll(':scope > dl:not(.summary-stack) > div'),n=>[n.querySelector('dt').textContent,n.querySelector('dd').textContent]),
          highlighted:Array.from(area.querySelectorAll('.summary-change'),n=>n.textContent),
          more:!area.querySelector('header button').hidden};
      };
      const a=definition(1,false), b=definition(2,true), c=definition(3,false);
      return {initial:draw(a),addRestriction:draw(b,a),withRestriction:draw(b),
        removeRestriction:draw(c,b),backToOriginal:draw(b)};
    });
    assert.deepEqual(errors, []);
    assert.equal(observations.withRestriction.rows.length, 2);
    assert.deepEqual(observations.withRestriction.rows,observations.backToOriginal.rows);
    assert.deepEqual(observations.removeRestriction.rows,observations.initial.rows);
    console.log(JSON.stringify({browser:browser.version(),synthetic:true,scope:'summary DOM only',observations},null,2));
  } finally {
    await browser.close();
  }
}
probe().catch(e => { console.error(e); process.exitCode=1; });
