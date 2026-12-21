import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

export async function desktop({ url, users, out, level, rows }) {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined)});
  const {width,height}=level.browser;
  const page=await browser.newPage({viewport:{width,height}});
  page.setDefaultTimeout(10000);
  const errors=[], logins=[], screens=[];
  const result={width,height,logins,screens,errors,passed:false};
  page.on('pageerror',err=>errors.push(err.name));
  const row=text=>page.locator('[data-aisep-id]').filter({hasText:text});
  const shot=async name=>{
    await page.screenshot({path:`${out}/${name}.png`}); screens.push(name+'.png');
    assert.doesNotMatch(await page.locator('body').innerText(),/AISEP|试用身份|选择元素|重置试用数据|仅存于试用库/);
  };
  const logout=async()=>{
    await page.getByRole('button',{name:'退出登录'}).click();
    await page.getByLabel('账号').waitFor();
    assert.equal((await page.request.get(url+'/api/me')).status(),401);
  };
  const login=async who=>{
    const {login,password}=users[who];
    await page.getByLabel('账号').fill(login);
    await page.getByLabel('密码').waitFor();
    try { await page.getByLabel('密码').fill(password); } catch { throw new Error('Password entry failed'); }
    await page.getByLabel('密码').press('Enter');
    await page.locator('#local-session span').filter({hasText:login}).waitFor();
    logins.push(who);
    if (who!=='x') await row('周三调课').waitFor();
  };
  async function publish(text) {
    await page.getByLabel('留言内容').fill(text);
    await page.getByRole('button',{name:'发布留言'}).click();
    await row(text).waitFor();
  }
  try {
    await page.goto(url);
    await page.getByLabel('账号').waitFor(); await shot('login');
    await login('t'); await publish('明天带书');
    assert.match(await row('明天带书').innerText(),/已通过/);
    await logout(); await login('a'); await row('明天带书').waitFor(); await publish('哪本书');
    assert.match(await row('哪本书').innerText(),/待审/); await shot('author');
    await logout(); await login('b'); await row('明天带书').waitFor();
    assert.equal(await row('哪本书').count(),0); await shot('before-approval');
    await logout(); await login('t');
    await row('哪本书').waitFor(); await shot('approval');
    await row('哪本书').getByRole('button',{name:'通过'}).click();
    await row('哪本书').getByText('已通过',{exact:true}).waitFor();
    await logout(); await login('b'); await page.reload(); await row('哪本书').waitFor();
    assert.equal(await row('哪本书').getByRole('button',{name:'删除'}).count(),0);
    assert.equal(await page.locator('[data-aisep-id]').count(),4);
    await shot('after-approval');
    const before=rows();
    await logout(); await login('x'); await page.getByText('暂无访问权限').waitFor();
    assert.equal(await page.locator('[data-aisep-id],input').count(),0);
    assert.equal((await page.request.get(url+'/api/q/messages')).status(),403);
    assert.equal((await page.request.post(url+'/api/cmd/postMessage',{data:{content:'未授权'}})).status(),403);
    assert.deepEqual(rows(),before);
    await shot('outside'); await logout();
    assert.deepEqual(errors,[]);
    result.passed=true;
    return result;
  } catch (error) {
    await page.screenshot({path:`${out}/browser-failure.png`});
    throw error;
  } finally { await browser.close(); }
}
