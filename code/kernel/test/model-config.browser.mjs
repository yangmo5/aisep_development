import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { runLadder } from '../ladder/run.mjs';
import { tempFile } from './database.mjs';
import { simulation } from './ladder-simulation.mjs';

// Exercise the actual loader/client boundary using synthetic settings and no network.
for (const scenario of ['normal', 'transport failure', 'reflected settings']) {
  test(`Studio config is private in every output file including raw replies and usage (${scenario})`, async t => {
    if (scenario === 'normal') {
      try { createRequire(import.meta.url).resolve('playwright'); } catch { return t.skip('Playwright not on NODE_PATH.'); }
      if (process.platform === 'win32' && !fs.existsSync(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe')) {
        return t.skip('Set CHROME_PATH to a local desktop Chrome.');
      }
    }
    const out = join(dirname(tempFile(t)), 'run');
    const marker = 'private-test-only-value';
    const endpoint = 'https://config-only.invalid';
    const loaded = [];
    const system = Object.fromEntries(['SystemRoot','TEMP','TMP','PATH','USERPROFILE','LOCALAPPDATA','CHROME_PATH']
      .filter(k => process.env[k]).map(k => [k, process.env[k]]));
    t.mock.property(process, 'env', { ...system, AISEP_V1_MODEL: 'process-choice' });
    const read = fs.readFileSync;
    t.mock.method(fs, 'readFileSync', (path, ...args) => {
      if (!String(path).endsWith('.env')) return read(path, ...args);
      loaded.push(path);
      return `DEEPSEEK_API_KEY=${marker}\nDEEPSEEK_BASE_URL=${endpoint}\nAISEP_V1_MODEL=file-choice\n`;
    });
    const simulated = simulation((v, stage) => stage === 'binding' ? { ...v, ambiguous: ['test'] } : v);
    const replies = [], formats = [];
    let configured = false;
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      const data = JSON.parse(init.body);
      configured = url === `${endpoint}/chat/completions` && data.model === 'process-choice' &&
        init.headers.Authorization === `Bearer ${marker}` && !init.body.includes(marker);
      if (scenario === 'transport failure') throw new Error(marker);
      formats.push([data.response_format?.type, data.reasoning_effort, data.max_tokens]);
      const { content, usage } = await simulated.chat(data.messages);
      const raw = scenario === 'reflected settings' ? JSON.stringify({ leaked: marker }) : ` ${content}\n`;
      replies.push(raw);
      return Response.json({ choices: [{ message: { content: raw }, finish_reason: 'stop' }], usage });
    });
    const report = await runLadder({ out, to: 'L0' });
    assert.deepEqual(loaded, [resolve(import.meta.dirname, '../../.env')]);
    assert.ok(configured);
    assert.equal(process.env.DEEPSEEK_API_KEY, undefined);
    const forbidden = [marker, endpoint, 'file-choice', 'DEEPSEEK_API_KEY', '"apiKey"', '"baseUrl"', '"maxRetries"', '"timeoutMs"'];
    for (const entry of fs.readdirSync(out, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const bytes = read(join(entry.parentPath, entry.name));
      assert.ok(!forbidden.some(word => bytes.includes(word)), `private configuration in ${entry.name}`);
    }
    assert.ok(!forbidden.some(word => JSON.stringify(report).includes(word)));
    const usage = read(join(out, 'usage.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    if (scenario === 'normal') {
      assert.equal(report.stop, 'BINDING_INVALID');
      assert.equal(usage.length, 5);
      const json = ['json_object', undefined, 32768];
      assert.deepEqual(formats, [json, json, json, [undefined, 'high', 32768], json]);
      for (const [index, call] of usage.entries()) {
        assert.ok(call.output);
        assert.equal(read(join(out, call.output), 'utf8'), replies[index]);
      }
    } else {
      assert.equal(report.stop, scenario === 'transport failure' ? 'MODEL_ERROR' : 'PRIVATE_OUTPUT');
      assert.equal(report.usage.calls, 1);
      assert.equal(usage[0].output, undefined);
    }
  });
}
