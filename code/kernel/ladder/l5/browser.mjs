import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import level from '../board/L5.json' with { type:'json' };

export async function desktop(url,users,out,binding) {
  const { chromium }=createRequire(import.meta.url)('playwright');
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined)});
  const {width,height}=level.browser;
  const page=await browser.newPage({viewport:{width,height}});
  page.setDefaultTimeout(10000);
  const [sample,control]=level.seed.samples;
  const report={width,height,version:browser.version(),logins:[],screens:[],errors:[]};
  page.on('pageerror',e=>report.errors.push(e.name));
  const row=id=>page.locator(`[data-aisep-entity="message"][data-aisep-id="${id}"]`);
  const first=row(sample.id);
  const visible=(r,text)=>r.filter({hasText:text}).waitFor({state:'visible'});
  async function login(who) {
    if (report.logins.length) {
      await page.getByRole('button',{name:'退出登录'}).click();
      await page.getByLabel('账号').waitFor();
      assert.equal((await page.request.get(url+'/api/me')).status(),401);
    }
    await page.getByLabel('账号').fill(users[who].login);
    try { await page.getByLabel('密码').fill(users[who].password); } catch { throw new Error('Password entry failed'); }
    await page.getByLabel('密码').press('Enter');
    await page.locator('#local-session span').filter({hasText:users[who].login}).waitFor();
    await visible(row(control.id),control.text);
    report.logins.push(who);
  }
  async function shot(name) {
    await visible(row(control.id),control.text);
    await page.screenshot({path:join(out,name+'.png')});
    report.screens.push(name+'.png');
  }
  try {
    await page.goto(url);
    await login('a');
    await visible(first,sample.text);
    assert.ok(await page.getByRole('button',{name:/发布|发表|发送/u}).first().isEnabled());
    await first.getByRole('textbox').click();
    await page.keyboard.insertText(sample.edit);
    await first.getByRole('button',{name:binding.edit.button,exact:true}).click();
    await visible(first,sample.edit);
    await visible(first,sample.text);
    await shot('author');
    await login('b');
    await visible(first,sample.text);
    assert.ok(!(await page.locator('body').innerText()).includes(sample.edit));
    assert.equal(await first.getByRole('textbox').count(),0);
    assert.equal(await page.locator('[data-aisep-id]').count(),180);
    await shot('reader-before');
    await login('t');
    await visible(first,sample.text);
    await visible(first,sample.edit);
    await shot('review');
    await first.getByRole('button',{name:binding.approve.button,exact:true}).click();
    await first.filter({hasText:sample.text}).waitFor({state:'detached'});
    await visible(first,sample.edit);
    await login('b');
    await page.reload();
    await visible(first,sample.edit);
    assert.ok(!(await first.innerText()).includes(sample.text));
    assert.equal(await page.locator('[data-aisep-id]').count(),180);
    await shot('reader-after');
    assert.deepEqual(report.errors,[]);
    return {...report,passed:true};
  } finally {await browser.close();}
}
