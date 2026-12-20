import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {execFileSync, spawn} from 'node:child_process';
import {openBrowser, resolveBrowserPath} from '../engine2/browser.mjs';

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function discoverPrimaryRole(workspaceDir, roles = []) {
  const candidates = Array.isArray(roles)
    ? roles.map(r => (typeof r === 'string' ? r : r?.id)).filter(Boolean)
    : [];
  if (!candidates.length) {
    try {
      const authSource = fs.readFileSync(path.join(workspaceDir, 'application', 'lib', 'auth.mjs'), 'utf8');
      const match = authSource.match(/DECLARED_ROLES\s*=\s*(?:Object\.freeze\()?(\[[^\]]*\])/u);
      if (match) {
        const parsed = JSON.parse(match[1].replaceAll('\'', '"'));
        if (Array.isArray(parsed)) candidates.push(...parsed.filter(r => typeof r === 'string'));
      }
    } catch { /* fall back below */ }
  }
  const nonGuest = candidates.find(id => id !== 'role.guest' && !/guest/iu.test(id));
  return nonGuest ?? candidates[0] ?? 'role.member';
}

function startAppServer(appDir, dataDir, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['server.mjs', '--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir],
      {cwd: appDir, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true},
    );
    let settled = false;
    let stderr = '';
    const rl = createInterface({input: child.stdout});
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      rl.close();
      try { child.kill(); } catch { /* ignore */ }
      reject(new Error(`Application server readiness timed out (${timeoutMs}ms). stderr: ${stderr.slice(0, 400)}`));
    }, timeoutMs);

    child.stderr.on('data', chunk => {
      stderr += String(chunk);
      if (stderr.length > 4096) stderr = stderr.slice(-4096);
    });
    child.once('error', error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rl.close();
      reject(error);
    });
    child.once('exit', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rl.close();
      reject(new Error(`Application server exited early (code=${code}). stderr: ${stderr.slice(0, 400)}`));
    });
    rl.on('line', line => {
      if (settled) return;
      try {
        const msg = JSON.parse(line);
        if (msg?.schema === 'aisep-generated-application-ready/1' && Number.isInteger(msg.port)) {
          settled = true;
          clearTimeout(timer);
          rl.close();
          resolve({child, port: msg.port});
        }
      } catch { /* ignore non-JSON log lines */ }
    });
  });
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  await new Promise(resolve => {
    const forceTimer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      resolve();
    }, 1500);
    child.once('exit', () => {
      clearTimeout(forceTimer);
      resolve();
    });
    try { child.kill(); } catch {
      clearTimeout(forceTimer);
      resolve();
    }
  });
}

/**
 * Boot the staged generated application in an isolated temp data dir, sign in via
 * headless Chromium/Edge, and audit console/CSP errors, CSS loading, user identity
 * display, and desktop layout geometry at 1440x900 and 1280x800.
 */
export async function inspectStagedUi({workspaceDir, roles = []} = {}) {
  const browserPath = resolveBrowserPath();
  if (!browserPath) {
    return {
      ok: true,
      available: false,
      issues: [],
      reason: 'No local Chrome/Edge binary found; skipped headless browser UI audit.',
    };
  }

  const appDir = path.join(workspaceDir, 'application');
  const serverFile = path.join(appDir, 'server.mjs');
  const manageFile = path.join(appDir, 'manage.mjs');
  if (!fs.existsSync(serverFile) || !fs.existsSync(manageFile)) {
    return {
      ok: false,
      available: true,
      issues: ['application/server.mjs or application/manage.mjs is missing in staged workspace.'],
    };
  }

  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-ui-inspect-'));
  let serverChild = null;
  let browserHandle = null;

  try {
    const primaryRole = discoverPrimaryRole(workspaceDir, roles);
    execFileSync(process.execPath, ['manage.mjs', 'migrate', '--data-dir', tempDataDir], {
      cwd: appDir, encoding: 'utf8', windowsHide: true, timeout: 10_000,
    });
    for (const [username, password] of [['audit_alice', 'AuditPass123!'], ['audit_bob', 'AuditPass456!']]) {
      execFileSync(
        process.execPath,
        ['manage.mjs', 'user', 'add', '--data-dir', tempDataDir, '--username', username, '--password', password, '--roles', primaryRole],
        {cwd: appDir, encoding: 'utf8', windowsHide: true, timeout: 10_000},
      );
    }

    const started = await startAppServer(appDir, tempDataDir);
    serverChild = started.child;
    const baseUrl = `http://127.0.0.1:${started.port}/`;

    browserHandle = await openBrowser({timeoutMs: 15_000, loadTimeoutMs: 8_000});
    const {session} = browserHandle;
    await session.setViewport({width: 1440, height: 900});
    await session.open(baseUrl);
    await sleep(250);
    const signedOutErrors = await session.drainConsole();

    const signedOut = await session.eval(`(async () => {
      const sheets = Array.from(document.styleSheets).map(s => {
        let rules = 0;
        try { rules = s.cssRules ? s.cssRules.length : 0; } catch { rules = -1; }
        return {href: s.href || '', rules};
      });
      let canRegister = false;
      try {
        const cfg = await fetch('/auth/config').then(r => (r.ok ? r.json() : null));
        canRegister = Boolean(cfg && cfg.canRegister);
      } catch { canRegister = false; }
      const authText = Array.from(document.querySelectorAll('button, [role="tab"], a, h2, h3, label'))
        .map(n => String(n.textContent || ''))
        .join(' ');
      const hasPasswordInput = Boolean(document.querySelector('input[type="password"]'));
      const hasAuthTrigger = /登录|注册|Sign in|Register/iu.test(authText);
      return {
        title: document.title,
        hasLoginForm: hasPasswordInput || hasAuthTrigger,
        canRegister,
        hasRegisterUi: /注册|Register|Sign up/iu.test(authText),
        horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        stylesheets: sheets,
      };
    })()`);

    const loginResult = await session.eval(`(async () => {
      const res = await fetch('/auth/login', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({username: 'audit_alice', password: 'AuditPass123!'}),
      });
      return {ok: res.ok, status: res.status};
    })()`);

    await session.open(baseUrl);
    await sleep(350);
    const signedInErrors = await session.drainConsole();

    const signedIn = await session.eval(`(async () => {
      const text = document.body ? String(document.body.innerText || '') : '';
      const uuidMatches = text.match(/\\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\b/giu) || [];
      const sheets = Array.from(document.styleSheets).map(s => {
        let rules = 0;
        try { rules = s.cssRules ? s.cssRules.length : 0; } catch { rules = -1; }
        return {href: s.href || '', rules};
      });
      const themeSheet = sheets.find(s => /\\/theme\\.css(?:\\?|$)/u.test(s.href));
      const rectOf = sel => {
        const node = document.querySelector(sel);
        if (!node) return null;
        const r = node.getBoundingClientRect();
        return {x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height)};
      };
      const buttons = Array.from(document.querySelectorAll('button, input[type="submit"]'));
      const zeroButtons = buttons.filter(btn => {
        if (btn.hidden || btn.closest('[hidden]')) return false;
        const st = getComputedStyle(btn);
        if (st.display === 'none' || st.visibility === 'hidden') return false;
        const r = btn.getBoundingClientRect();
        return r.width < 8 || r.height < 8;
      }).map(btn => String(btn.textContent || btn.value || btn.id || 'button').trim().slice(0, 40));

      let metaOk = false;
      try {
        const mr = await fetch('/api/ext/meta');
        metaOk = mr.status === 200;
      } catch { metaOk = false; }

      const bodyStyle = getComputedStyle(document.body);
      return {
        title: document.title,
        signedInUserShown: text.includes('audit_alice'),
        metaOk,
        rawUuidLeakCount: uuidMatches.length,
        themeCssLoaded: Boolean(themeSheet),
        themeCssRuleCount: themeSheet ? themeSheet.rules : 0,
        bodyBg: bodyStyle.backgroundColor,
        bodyFont: bodyStyle.fontFamily.slice(0, 100),
        horizontalOverflow1440: document.documentElement.scrollWidth > window.innerWidth + 1,
        headerRect: rectOf('header'),
        mainRect: rectOf('main'),
        inlineSvgCount: document.querySelectorAll('svg').length,
        formCount: document.querySelectorAll('form').length,
        buttonCount: buttons.length,
        zeroSizeVisibleButtons: zeroButtons.length,
        emptyBody: text.trim().length < 5,
      };
    })()`);

    await session.setViewport({width: 1280, height: 800});
    await sleep(150);
    const viewport1280Errors = await session.drainConsole();
    const viewport1280 = await session.eval(`(() => {
      const main = document.querySelector('main');
      const r = main ? main.getBoundingClientRect() : null;
      return {
        horizontalOverflow1280: document.documentElement.scrollWidth > window.innerWidth + 1,
        mainTop1280: r ? Math.round(r.y) : null,
      };
    })()`);

    const allConsoleErrors = [...signedOutErrors, ...signedInErrors, ...viewport1280Errors];
    const issues = [];
    if (allConsoleErrors.length > 0) {
      issues.push(`Browser reported ${allConsoleErrors.length} console/runtime/CSP error(s): ${allConsoleErrors.slice(0, 3).map(e => e.text).join(' | ')}`);
    }
    if (!loginResult?.ok) {
      issues.push(`Test login audit_alice failed with status ${loginResult?.status ?? 'unknown'}.`);
    }
    if (!signedOut?.hasLoginForm) {
      issues.push('Signed-out screen has no visible login form with password input.');
    }
    if (signedOut?.canRegister && !signedOut?.hasRegisterUi) {
      issues.push('Self-registration is enabled (/auth/config canRegister=true), but no visible Register / 注册 switch or form was found on the signed-out screen.');
    }
    if (!signedIn?.signedInUserShown) {
      issues.push('Signed-in view does not display the authenticated username (audit_alice); check /auth/users and header rendering.');
    }
    if (!signedIn?.metaOk) {
      issues.push('GET /api/ext/meta did not return 200 while signed in.');
    }
    if (!signedIn?.themeCssLoaded || (signedIn?.themeCssRuleCount ?? 0) < 12) {
      issues.push(`theme.css is not loaded cleanly or has too few rules (loaded=${signedIn?.themeCssLoaded}, rules=${signedIn?.themeCssRuleCount ?? 0}).`);
    }
    if ((signedIn?.rawUuidLeakCount ?? 0) > 0) {
      issues.push(`Detected ${signedIn.rawUuidLeakCount} raw UUID string(s) in visible DOM text; map author IDs via /auth/users and hide internal IDs.`);
    }
    if (signedIn?.horizontalOverflow1440 || viewport1280?.horizontalOverflow1280) {
      issues.push('Page has horizontal overflow at 1440x900 or 1280x800 desktop viewport.');
    }
    if ((signedIn?.zeroSizeVisibleButtons ?? 0) > 0) {
      issues.push(`${signedIn.zeroSizeVisibleButtons} visible button(s) rendered with near-zero width/height.`);
    }
    if ((signedIn?.inlineSvgCount ?? 0) === 0) {
      issues.push('No crisp inline SVG brand mark or action icons rendered (inlineSvgCount=0).');
    }
    if (signedIn?.emptyBody) {
      issues.push('Signed-in document.body rendered empty.');
    }

    return {
      ok: issues.length === 0,
      available: true,
      browser: path.basename(browserPath),
      issues,
      consoleErrorCount: allConsoleErrors.length,
      signedOut: {...signedOut, consoleErrorCount: signedOutErrors.length},
      signedIn,
      viewport1280,
    };
  } finally {
    try { if (browserHandle) await browserHandle.close(); } catch { /* ignore */ }
    try { await stopServer(serverChild); } catch { /* ignore */ }
    try { fs.rmSync(tempDataDir, {recursive: true, force: true, maxRetries: 5, retryDelay: 80}); } catch { /* ignore */ }
  }
}
