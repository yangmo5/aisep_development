import { createRequire } from 'node:module';

// Only an explicit element id can act as a stable page anchor. Inspect the
// saved page with scripts disabled and all fetches denied. A selector supplied
// by the page is not itself proof of a target or of a running page's state.
export async function inspectPageReference(html, target) {
  const match = /^css:#([A-Za-z_][\w-]*)$/u.exec(target ?? '');
  if (!match || typeof html !== 'string') return;
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH ||
    (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  let browser;
  try {
    browser = await chromium.launch({ headless:true, executablePath, timeout:10000,
      args:['--disable-background-networking', '--disable-sync'] });
    const context = await browser.newContext({ acceptDownloads:false, serviceWorkers:'block', javaScriptEnabled:false });
    await context.route('**/*', route => route.abort());
    const page = await context.newPage();
    await page.setContent(html, { waitUntil:'domcontentloaded', timeout:10000 });
    return await page.evaluate(id => {
      const matches = [...document.querySelectorAll('[id]')].filter(node => node.id === id);
      if (matches.length !== 1) return null;
      const node = matches[0];
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      if (!document.body?.contains(node) || node.closest('[hidden],[inert],[aria-hidden="true"]') ||
          /^(SCRIPT|STYLE|LINK|META|TEMPLATE)$/u.test(node.tagName) ||
          node.matches('input[type="hidden"]') || style.display === 'none' ||
          style.visibility === 'hidden' || style.visibility === 'collapse' || rect.width < 1 || rect.height < 1) return null;
      return { target:`#${id}`, label:node.tagName.toLowerCase() };
    }, match[1]);
  } catch {
    return null;
  } finally {
    await browser?.close().catch(() => {});
  }
}
