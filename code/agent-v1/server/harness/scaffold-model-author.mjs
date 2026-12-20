import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {writeJsonAtomic} from '../store.mjs';
import {inspectStagedUi} from './ui-inspector.mjs';

const DEFAULT_MAX_CALLS = 18;
const DEFAULT_MAX_TOTAL_TOKENS = 800_000;
const MAX_READ_BYTES = 32 * 1024;
const MAX_CHECK_BYTES = 12 * 1024;
const SELF_CHECK_TIMEOUT_MS = 30_000;
const MAX_UI_INSPECTIONS = 2;

const BASE_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read one of the editable business files or application/public/styles.css / application/public/auth.js (bounded to 12KB). All other contracts are in the brief.',
      parameters: {
        type: 'object',
        properties: {
          path: {type: 'string', description: 'Relative file path, e.g. application/public/styles.css or application/lib/validation.mjs'},
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_checks',
      description: 'Run `node tests/run-checks.mjs` inside the staged workspace and return exit code, stdout, and stderr.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'finish',
      description: 'Complete authoring after writing every editable business file and passing run_checks with no subsequent edits.',
      parameters: {
        type: 'object',
        properties: {
          summary: {type: 'string', description: 'Concise summary of implemented files and verification status.'},
          completedNodes: {type: 'array', items: {type: 'string'}, description: 'IDs of completed task-plan nodes.'},
        },
        required: ['summary'],
      },
    },
  },
];

const INSPECT_UI_TOOL = {
  type: 'function',
  function: {
    name: 'inspect_ui',
    description: 'Boot the staged app cleanly in headless Chrome/Edge at 1440x900 & 1280x800, sign in, and report console/CSP errors, theme.css rules, username rendering, SVG icons, and layout overflow.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
};

function buildAuthorTools(requiredFiles, {hasTheme}) {
  const writeTool = {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Write complete UTF-8 contents to one of the editable business files (never tests/run-checks.mjs or sealed files).',
      parameters: {
        type: 'object',
        properties: {
          path: {type: 'string', description: `Relative writable path: ${requiredFiles.join(', ')}.`},
          content: {type: 'string', description: 'Complete UTF-8 file content.'},
        },
        required: ['path', 'content'],
      },
    },
  };
  return hasTheme ? [BASE_TOOLS[0], writeTool, BASE_TOOLS[1], INSPECT_UI_TOOL, BASE_TOOLS[2]] : [BASE_TOOLS[0], writeTool, BASE_TOOLS[1], BASE_TOOLS[2]];
}

function authorError(code, message) {
  return Object.assign(new Error(message), {code});
}

function normalizeRelative(rel) {
  return String(rel ?? '').trim().replaceAll('\\', '/').replace(/^\.\//u, '');
}

function confinedPath(baseDir, relPath) {
  const root = path.resolve(baseDir);
  const resolved = path.resolve(root, relPath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return null;
  return resolved;
}

function accumulateUsage(total, usage) {
  if (!usage || typeof usage !== 'object') return;
  const input = Number(usage.prompt_tokens ?? usage.input_tokens ?? 0);
  const output = Number(usage.completion_tokens ?? usage.output_tokens ?? 0);
  const combined = Number(usage.total_tokens ?? (input + output));
  if (Number.isFinite(input) && input > 0) total.inputTokens += input;
  if (Number.isFinite(output) && output > 0) total.outputTokens += output;
  if (Number.isFinite(combined) && combined > 0) total.totalTokens += combined;
}

function parseToolArgs(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return {};
  return JSON.parse(raw);
}

function summarizePlanNodes(taskPlan) {
  const nodes = Array.isArray(taskPlan?.nodes) ? taskPlan.nodes : [];
  return nodes.map(node => ({
    id: node.id,
    kind: node.kind ?? null,
    stage: node.stage ?? null,
    executionKind: node.executionKind ?? null,
    title: node.title ?? '',
  }));
}

/**
 * Run the bounded task-plan-driven AI scaffold author against a staged V3 workspace.
 * Writes ONLY editable business files (and optional tests/run-checks.mjs) plus
 * `<task.root>/task-plan-execution.json`, and requires `run_checks` to pass before finish.
 */
export async function runScaffoldModelAuthor({
  task,
  modelClient,
  modelSelection = null,
  diagnostics = '',
  signal = null,
  onEvent = null,
  maxCalls = DEFAULT_MAX_CALLS,
  maxTotalTokens = DEFAULT_MAX_TOTAL_TOKENS,
}) {
  if (!task?.root || !task?.workspaceDir) {
    throw authorError('SCAFFOLD_AUTHOR_TASK_INVALID', 'A staged harness task with root and workspaceDir is required.');
  }
  if (!modelClient || typeof modelClient.chat !== 'function') {
    throw authorError('HARNESS_UNAVAILABLE', 'Model client is not configured for scaffold authoring.');
  }

  const startedAt = new Date().toISOString();
  const briefPath = path.join(task.root, 'inputs', 'brief.md');
  const taskPlanPath = path.join(task.root, 'inputs', 'task-plan.json');
  const brief = fs.existsSync(briefPath) ? fs.readFileSync(briefPath, 'utf8') : String(task.prompt ?? '');
  const taskPlan = fs.existsSync(taskPlanPath) ? JSON.parse(fs.readFileSync(taskPlanPath, 'utf8')) : {nodes: []};

  const requiredFiles = Array.isArray(task.scaffoldModelFiles) && task.scaffoldModelFiles.length
    ? task.scaffoldModelFiles.map(normalizeRelative)
    : ['application/lib/validation.mjs', 'application/public/index.html', 'application/public/app.js'];
  const writableAllowlist = new Set(requiredFiles);
  const readableAllowlist = new Set([...requiredFiles, 'application/public/auth.js', 'application/public/styles.css']);

  const filesWritten = new Set();
  const checkRuns = [];
  const uiInspections = [];
  const hasTheme = requiredFiles.includes('application/public/theme.css');
  const authorTools = buildAuthorTools(requiredFiles, {hasTheme});
  let dirtySinceLastCheck = false;
  let lastCheckPassed = false;
  let lastSummary = '';
  let completedNodeIds = [];
  let calls = 0;
  let toolCalls = 0;
  let nudges = 0;
  const usage = {inputTokens: 0, outputTokens: 0, totalTokens: 0};

  const requiredWrittenOnDisk = () => requiredFiles.every(rel => {
    const abs = confinedPath(task.workspaceDir, rel);
    return Boolean(abs && fs.existsSync(abs));
  });

  const executeTool = async (name, args) => {
    if (name === 'read_file') {
      const rel = normalizeRelative(args?.path);
      if (!rel) return {ok: false, code: 'PATH_INVALID', message: 'A relative path is required.'};
      if (!readableAllowlist.has(rel)) {
        return {
          ok: false,
          code: 'SEALED_CONTRACT_IN_BRIEF',
          message: `Sealed or already summarized in brief.md (${rel}). Do not inspect backend files; write the 3 editable files directly from the brief contracts.`,
        };
      }
      const target = confinedPath(task.workspaceDir, rel);
      if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
        return {ok: false, code: 'FILE_NOT_FOUND', message: `File not found: ${rel}`};
      }
      const raw = fs.readFileSync(target, 'utf8');
      const truncated = raw.length > 12 * 1024;
      return {ok: true, path: rel, truncated, content: truncated ? raw.slice(0, 12 * 1024) : raw};
    }

    if (name === 'write_file') {
      const rel = normalizeRelative(args?.path);
      if (!rel || !writableAllowlist.has(rel)) {
        return {
          ok: false,
          code: 'SEALED_OR_DISALLOWED_PATH',
          message: `Path '${rel}' is sealed or outside the writable allowlist (${[...writableAllowlist].join(', ')}).`,
        };
      }
      if (typeof args?.content !== 'string') {
        return {ok: false, code: 'CONTENT_INVALID', message: 'write_file requires string content.'};
      }
      const target = confinedPath(task.workspaceDir, rel);
      if (!target) {
        return {ok: false, code: 'SEALED_OR_DISALLOWED_PATH', message: `Path '${rel}' escapes the staged workspace.`};
      }
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, args.content, 'utf8');
      filesWritten.add(rel);
      dirtySinceLastCheck = true;
      lastCheckPassed = false;
      return {ok: true, path: rel, bytes: Buffer.byteLength(args.content, 'utf8')};
    }

    if (name === 'run_checks') {
      const child = spawnSync(process.execPath, ['tests/run-checks.mjs'], {
        cwd: task.workspaceDir,
        encoding: 'utf8',
        timeout: SELF_CHECK_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 256 * 1024,
      });
      const stdout = String(child.stdout ?? '').slice(0, MAX_CHECK_BYTES);
      const stderr = String(child.stderr ?? '').slice(0, MAX_CHECK_BYTES);
      const ok = !child.error && child.status === 0;
      lastCheckPassed = ok;
      if (ok) dirtySinceLastCheck = false;
      const runRecord = {ok, exitCode: child.status ?? null, error: child.error?.message ?? null, stdout, stderr};
      checkRuns.push({at: new Date().toISOString(), ok, exitCode: runRecord.exitCode});
      onEvent?.({kind: 'checks', ok, exitCode: runRecord.exitCode});
      return runRecord;
    }

    if (name === 'inspect_ui') {
      if (!hasTheme) {
        return {ok: false, code: 'TOOL_UNAVAILABLE', message: 'inspect_ui is only enabled for custom theme workspaces.'};
      }
      if (uiInspections.length >= MAX_UI_INSPECTIONS) {
        return {ok: false, code: 'INSPECT_UI_CAP_REACHED', message: `inspect_ui is limited to ${MAX_UI_INSPECTIONS} call(s) per run. Finish with current verified fixes.`};
      }
      if (!requiredWrittenOnDisk()) {
        return {ok: false, code: 'MISSING_REQUIRED_FILES', message: `Write all required files before calling inspect_ui: ${requiredFiles.join(', ')}.`};
      }
      const inspection = await inspectStagedUi({workspaceDir: task.workspaceDir, roles: task.roles ?? []});
      uiInspections.push({at: new Date().toISOString(), ok: inspection.ok, issues: inspection.issues ?? [], consoleErrorCount: inspection.consoleErrorCount ?? 0});
      onEvent?.({kind: 'inspect_ui', ok: inspection.ok, issues: inspection.issues?.length ?? 0});
      return inspection;
    }

    if (name === 'finish') {
      if (!requiredWrittenOnDisk()) {
        return {
          ok: false,
          code: 'MISSING_REQUIRED_FILES',
          message: `Every required business file must exist before finishing: ${requiredFiles.join(', ')}.`,
        };
      }
      if (!lastCheckPassed || dirtySinceLastCheck) {
        return {
          ok: false,
          code: 'RUN_CHECKS_REQUIRED',
          message: 'Run run_checks and pass all checks after your latest write_file before calling finish.',
        };
      }
      lastSummary = typeof args?.summary === 'string' && args.summary.trim()
        ? args.summary.trim().slice(0, 4000)
        : 'Implemented all editable business files and passed tests/run-checks.mjs.';
      completedNodeIds = Array.isArray(args?.completedNodes)
        ? args.completedNodes.filter(id => typeof id === 'string')
        : summarizePlanNodes(taskPlan).filter(n => n.executionKind !== 'source').map(n => n.id);
      return {ok: true, finished: true};
    }

    return {ok: false, code: 'UNKNOWN_TOOL', message: `Unsupported tool: ${name}`};
  };

  const planSummary = summarizePlanNodes(taskPlan);
  const systemMessage = hasTheme ? [
    'You are the bounded AISEP application scaffold author and product UI designer.',
    'All backend HTTP routes, payload keys, auth.js APIs, validation contracts, and reset styles (styles.css) are already in the brief.',
    `Editable business files (exactly ${requiredFiles.length}): ${requiredFiles.join(', ')}.`,
    '',
    'Domain-Adaptive UI & Product Craft Protocol (MANDATORY):',
    '1. Sealed Kernel + Open Product Layer: Core RDL mutations MUST go through `/api/commands/*`. Put bespoke non-authority capabilities in `application/lib/extensions.mjs` (`handleExtensionRequest(ctx)` under `/api/ext/*`, backed by `ctx.extStore` in sibling `extensions.sqlite` — never import `fs`/`sqlite`/`db.mjs`/`repository.mjs`/`auth.mjs`). Use `/api/ext/meta` for real record creation timestamps, and optionally add mood/category/color metadata, user profiles, or safe read-only guest summaries when useful for this domain.',
    '2. Visual Identity (`application/public/theme.css`): Craft an original palette, surface hierarchy, and local font pairing (e.g. `"Noto Serif SC", "Songti SC", serif` headings + crisp sans body where editorial warmth fits; clean high-contrast workspace/registry aesthetic where operational tools fit). NEVER hardcode one look across unrelated domains.',
    '3. Offline CSS & Strict CSP: Zero `@import`, zero `http(s)` URLs in CSS, zero `<style>` or `style="..."` or `<script>` inline blocks in HTML. `styles.css` only supplies box-sizing/[hidden]/focus-visible resets; `theme.css` owns the entire visual layout and polish.',
    '4. Desktop Architecture (`1440x900` & `1280x800`): Use a spacious aligned container (`min(1180px, calc(100% - 48px))`) for header and main. Eliminate nested gray boxes ("box-inside-box"). Design the most natural desktop layout and auth flow (clean modal or card with Login + Register when `register()` is enabled, optional guest preview when appropriate).',
    '5. Identity, Timestamps & Polish: Put a crisp inline `<svg>` brand mark beside `<h1>`, and SVG action icons via `createElementNS` (never pill-inside-pill buttons). Hash `actorId`/username across 6 avatar classes (`.avatar--0`..`.avatar--5`) + smart 1-2 char monogram. NEVER show raw UUIDs or internal `id`s; map authors via `GET /auth/users` and show relative timestamps from `GET /api/ext/meta`. Include client search & sort, character counters, clean empty states, subtle hover/press motion, and fixed non-shifting banners showing exact Chinese 409 messages (`res.data?.error?.message`).',
    '6. Workflow: Write the backend (`validation.mjs`, `extensions.mjs`) and frontend (`index.html`, `theme.css`, `app.js`) files cleanly across 2–3 focused turns (avoid cramming all 5 large files into one huge slow response) -> call `run_checks` -> call `inspect_ui` once to verify real Chrome rendering & fix any issues -> re-run `run_checks` if edited -> call `finish`.',
  ].join('\n') : [
    'You are the bounded AISEP application scaffold author.',
    'Every HTTP path, payload key, auth.js API, validation contract, and CSS utility class is ALREADY specified in the brief below.',
    'Write the 3 editable business files directly with `write_file`, verify with `run_checks` (tests/run-checks.mjs is sealed and must NOT be modified), then immediately call `finish`.',
    `Editable business files: ${requiredFiles.join(', ')}.`,
    'Do not probe backend behavior by editing tests/run-checks.mjs or reading repository.mjs / http.mjs. Start writing the 3 files immediately.',
  ].join('\n');

  const userParts = [
    `# Task Plan Nodes (taskPlanHash: ${task.taskPlanHash ?? 'none'})\n${JSON.stringify(planSummary, null, 2)}`,
    brief,
  ];
  if (diagnostics) userParts.push(diagnostics);

  const messages = [
    {role: 'system', content: systemMessage},
    {role: 'user', content: userParts.join('\n\n')},
  ];

  const chatOptions = {
    requestTimeoutMs: 240_000,
    ...(modelSelection?.provider ? {provider: modelSelection.provider} : {}),
    ...(modelSelection?.model ? {model: modelSelection.model} : {}),
    ...(modelSelection?.reasoningEffort ? {reasoningEffort: modelSelection.reasoningEffort} : {}),
    ...(signal ? {signal} : {}),
  };

  let finished = false;
  while (!finished) {
    if (signal?.aborted) throw signal.reason ?? authorError('HARNESS_CANCELLED', 'Scaffold authoring aborted.');
    if (calls >= maxCalls) {
      throw authorError('SCAFFOLD_AUTHOR_BUDGET_EXCEEDED', `Scaffold author reached the call limit (${maxCalls}).`);
    }
    if (usage.totalTokens >= maxTotalTokens) {
      throw authorError('SCAFFOLD_AUTHOR_BUDGET_EXCEEDED', `Scaffold author reached the token limit (${maxTotalTokens}).`);
    }

    calls += 1;
    onEvent?.({kind: 'model', call: calls, model: modelSelection?.model ?? null});
    const response = await modelClient.chat(messages, authorTools, chatOptions);
    accumulateUsage(usage, response?.usage);
    onEvent?.({kind: 'usage', calls, toolCalls, usage: {...usage}});
    if (usage.totalTokens > maxTotalTokens) {
      throw authorError('SCAFFOLD_AUTHOR_BUDGET_EXCEEDED', `Scaffold author exceeded token budget (${usage.totalTokens} > ${maxTotalTokens}).`);
    }

    const rawCalls = Array.isArray(response?.toolCalls) ? response.toolCalls : [];
    if (rawCalls.length > 0) {
      messages.push({
        role: 'assistant',
        content: response.content || '',
        tool_calls: rawCalls.map(call => ({
          id: call.id,
          type: 'function',
          function: {
            name: call.name,
            arguments: typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {}),
          },
        })),
      });

      for (const call of rawCalls) {
        if (signal?.aborted) throw signal.reason ?? authorError('HARNESS_CANCELLED', 'Scaffold authoring aborted.');
        toolCalls += 1;
        onEvent?.({kind: 'tool', tool: call.name, call: calls});
        let args;
        let result;
        try {
          args = parseToolArgs(call.arguments);
          result = await executeTool(call.name, args);
        } catch (err) {
          result = {ok: false, code: 'TOOL_ARGUMENT_ERROR', message: String(err?.message ?? err)};
        }
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(result),
        });
        if (call.name === 'finish' && result?.ok === true && result?.finished === true) {
          finished = true;
        }
      }
      continue;
    }

    if (requiredWrittenOnDisk() && lastCheckPassed && !dirtySinceLastCheck) {
      lastSummary = String(response?.content ?? '').trim().slice(0, 4000) || 'Completed editable business files and passed run_checks.';
      completedNodeIds = planSummary.filter(n => n.executionKind !== 'source').map(n => n.id);
      finished = true;
      break;
    }

    messages.push({role: 'assistant', content: String(response?.content ?? '')});
    nudges += 1;
    if (nudges > 2) {
      throw authorError('SCAFFOLD_AUTHOR_INCOMPLETE', 'Model stopped calling tools before all editable files passed run_checks.');
    }
    messages.push({
      role: 'user',
      content: 'Continue using tools: write all editable business files with `write_file`, run `run_checks` until it passes, then call `finish`.',
    });
  }

  const endedAt = new Date().toISOString();
  const executionRecord = {
    schema: 'aisep-task-plan-execution/1',
    taskPlanHash: task.taskPlanHash ?? null,
    model: modelSelection?.model ?? modelClient.model ?? null,
    calls,
    toolCalls,
    usage,
    filesWritten: [...filesWritten],
    checksPassed: lastCheckPassed,
    checkRuns,
    uiInspections,
    nodes: planSummary.map(node => ({
      ...node,
      status: completedNodeIds.includes(node.id) || node.executionKind === 'source' ? 'completed' : 'executed',
    })),
    summary: lastSummary,
    startedAt,
    endedAt,
  };
  const taskPlanExecutionPath = path.join(task.root, 'task-plan-execution.json');
  writeJsonAtomic(taskPlanExecutionPath, executionRecord);

  return {
    ok: true,
    finishReason: 'stop',
    calls,
    toolCalls,
    usage,
    summary: lastSummary,
    uiInspections,
    taskPlanExecutionPath,
  };
}
