// Interactive, reproducible Chrome driver. Commands and their outcomes are saved
// as JSON lines. Input actions operate the Studio UI, never inject a contract.
import fs from 'node:fs/promises';
import readline from 'node:readline';
import { createRequire } from 'node:module';
import * as h from './browser-harness.mjs';
const require = createRequire(import.meta.url);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const file = 'E:/AISEP_New/proposal/evidence/2026-12-30-goal/board/commands.jsonl';
const { context, page } = await h.start();
const s = {};
console.log('BOARD_READY');
const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of input) {
  let command, started = Date.now();
  try {
    command = JSON.parse(line);
    const run = new AsyncFunction('page', 'context', 'h', 's', 'require', command.code);
    const value = await run(page, context, h, s, require);
    await fs.appendFile(file, JSON.stringify({ at: new Date().toISOString(), label: command.label, code: command.code, status: 'ok', ms: Date.now() - started }) + '\n');
    console.log('BOARD_RESULT ' + JSON.stringify({ label: command.label, status: 'ok', value }));
  } catch (error) {
    await fs.appendFile(file, JSON.stringify({ at: new Date().toISOString(), label: command?.label || 'parse', code: command?.code, status: 'error', ms: Date.now() - started, error: String(error.message).slice(0, 1000) }) + '\n');
    console.log('BOARD_RESULT ' + JSON.stringify({ label: command?.label || 'parse', status: 'error', error: String(error.message).slice(0, 1000) }));
  }
}
await context.close();
