// Standardized `aisep-handoff/1` Spec-Driven Handoff Bundle builder & Acceptance Gate runner.
// Zero external dependencies, zero domain literals.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '../runtime/storage.mjs';
import { deriveBaselineQualityContracts } from '../runtime/quality.mjs';
import { compileDeliveryWorkflowSync } from '../orchestration/index.mjs';

const SKILLS_LIBRARY_ROOT = fileURLToPath(new URL('../../software_engineering_templates/', import.meta.url));

export const HANDOFF_FORMAT = 'aisep-handoff/1';
export const HANDOFF_STRATEGIES = Object.freeze({
  KERNEL_BACKED: 'kernel-backed',
  FULL_STACK_SPEC: 'full-stack-spec',
});

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const jsonText = (data) => JSON.stringify(data, null, 2) + '\n';

function normalizeStrategy(raw) {
  return raw === HANDOFF_STRATEGIES.FULL_STACK_SPEC
    ? HANDOFF_STRATEGIES.FULL_STACK_SPEC
    : HANDOFF_STRATEGIES.KERNEL_BACKED;
}

function buildHandoffMarkdown({ number, contract, presentation, labels, strategy, customPrompt = '', workflow = null, qualityContracts = [], injectedSkills = [], guidancePack = null }) {
  const subsystems = Array.isArray(presentation?.subsystems) ? presentation.subsystems : [];
  const views = Array.isArray(presentation?.views) ? presentation.views : [];
  const overrides = Array.isArray(presentation?.overrides) ? presentation.overrides : [];
  const gaps = Array.isArray(contract?.gaps) ? contract.gaps : [];

  const roleLines = (contract.roles || []).map((r) => {
    const label = labels?.roles?.[r];
    const cmds = (contract.commands || []).filter((c) => c.roles.includes(r)).map((c) => c.id);
    const qs = (contract.queries || []).filter((q) => q.roles.includes(r)).map((q) => q.id);
    return `- \`${r}\`${label ? ` (${label})` : ''}: queries=[${qs.join(', ') || 'none'}], commands=[${cmds.join(', ') || 'none'}]`;
  });

  const entityLines = (contract.entities || []).map((e) => {
    const label = labels?.entities?.[e.id];
    const cols = (e.fields || []).map((f) => `${f.id}:${f.type}${f.required ? '*' : ''}`).join(', ');
    return `- \`${e.id}\`${label ? ` (${label})` : ''}: { ${cols} }`;
  });

  const subsystemLines = subsystems.length
    ? subsystems.map((s) => {
        const grouped = views.filter((v) => v.group === s.id).map((v) => `${v.id} (${v.title})`);
        return `- \`${s.id}\` (${s.title}): ${grouped.join(', ') || 'none'}`;
      })
    : views.map((v) => `- view \`${v.id}\` (${v.title})`);

  const overrideLines = overrides.length
    ? overrides.map((o) => `- \`${o.target}\` (${o.targetLabel || o.id}): ${JSON.stringify(o.style)}`)
    : ['- None'];

  const qualityLines = qualityContracts.length
    ? qualityContracts.map((k) => `- \`${k.id}\`${k.label ? ` (${k.label})` : ''}: \`${k.metric} ${k.operator} ${k.target} ${k.unit}\`${k.conditions?.derivedDefault ? ' [baseline default]' : ''}`)
    : ['- None'];

  const waveLines = workflow?.graph?.waves?.length
    ? workflow.graph.waves.map((wave, idx) => {
        const items = wave.map((tid) => {
          const b = workflow.bindings.find((x) => x.task.id === tid);
          return `${tid} (${b?.task.component ?? ''}, skill: ${b?.routed?.owner ?? '⊥'})`;
        });
        return `- Wave ${idx + 1}: ${items.join(' · ')}`;
      })
    : ['- Direct single-step delivery'];

  const skillLines = injectedSkills.length
    ? injectedSkills.map((s) => `- \`${s.workspacePath}\` (${s.skillId})`)
    : ['- None'];

  const guidanceSection = (() => {
    if (!guidancePack) return [];
    const round = Number.isInteger(guidancePack.round) ? guidancePack.round : 0;
    const packHash = guidancePack.packHash || 'unknown';
    const matchedTemplates = Array.isArray(guidancePack.layers?.L2?.matchedTemplates)
      ? guidancePack.layers.L2.matchedTemplates
      : [];
    const templateLines = matchedTemplates.length
      ? matchedTemplates.map((t) => {
          if (typeof t === 'string') return `- \`${t}\``;
          const meta = [t.category, t.layer].filter(Boolean).join(' / ');
          return `- \`${t.id}\`${t.title ? ` (${t.title})` : ''}${meta ? ` [${meta}]` : ''}`;
        })
      : ['- None'];
    const guidanceEdges = (workflow?.graph?.edges || []).filter((e) => e.sourceId || (Array.isArray(e.sourceIds) && e.sourceIds.length));
    const edgeLines = guidanceEdges.length
      ? guidanceEdges.map((e) => {
          const refs = Array.isArray(e.sourceIds) && e.sourceIds.length ? e.sourceIds.join(', ') : e.sourceId;
          return `- \`${e.source} -> ${e.target}\` (source: \`${refs}\`)`;
        })
      : ['- None'];
    const deliveryEvidence = Array.isArray(guidancePack.slices?.processHints?.deliveryEvidence)
      ? guidancePack.slices.processHints.deliveryEvidence
      : [];
    const evidenceLines = deliveryEvidence.length
      ? deliveryEvidence.map((ev) => {
          const text = typeof ev === 'string' ? ev : ev?.text;
          const sid = typeof ev === 'object' ? ev?.sourceId : null;
          return `- ${text}${sid ? ` (\`${sid}\`)` : ''}`;
        })
      : [];
    return [
      '',
      '## 6.5 Matched Engineering Templates & Project Guidance (T_p^(r))',
      `- **Guidance Pack**: \`handoff/guidance-pack.json\` (round \`r=${round}\`, hash \`${packHash}\`)`,
      '',
      'Matched templates:',
      ...templateLines,
      '',
      'Template precedence edges (`E_template`):',
      ...edgeLines,
      ...(evidenceLines.length ? ['', 'Delivery evidence checks:', ...evidenceLines] : []),
    ];
  })();

  const gapLines = gaps.length
    ? gaps.map((g, i) => `${i + 1}. ${g.text} (sources: ${(g.sources || []).join(', ')})`)
    : ['- None (all stated business rules are covered by the executable specification)'];

  const boundaryRules = strategy === HANDOFF_STRATEGIES.FULL_STACK_SPEC
    ? [
        '1. **Strategy: `full-stack-spec`** — You may author or refactor the full-stack application freely according to this AISEP-RDL 8-tuple specification `M = <R, S, C, Q, I, K, A, P>`.',
        '2. You MUST preserve the HTTP API surface (`/api/login`, `/api/logout`, `/api/me`, `/api/caps`, `/api/q/:id`, `/api/cmd/:id`) and exact status/JSON shapes verified by `node tests/acceptance.mjs`.',
        '3. Every role boundary, guard, invariant, quality contract, and rejection non-mutation rule in `handoff/contract.json` is mandatory.',
      ]
    : [
        '1. **Strategy: `kernel-backed` (Default)** — Keep `runtime/`, `contract.json`, `app/server.mjs`, `app/accounts.mjs`, and `app/worker.mjs` intact so business rules, SQLite ACID guards, and role isolation cannot regress.',
        '2. Focus engineering enhancements on `ui/index.html` (commercial desktop SaaS polish, custom visual workflows, responsive ergonomics) and/or approved external integrations for any listed compiler diagnostics.',
        '3. Preserve all `data-aisep-*` bindings, host API calls (`/api/caps`, `/api/q/:id`, `/api/cmd/:id`), zero external CDN dependencies (self-contained local assets), and all preserved user style overrides listed below.',
      ];

  return [
    `# AISEP Spec-Driven Handoff Bundle · V${number}`,
    '',
    `- **Format**: \`${HANDOFF_FORMAT}\` (AISEP-RDL \`M = <R, S, C, Q, I, K, A, P>\`)`,
    `- **Strategy**: \`${strategy}\``,
    `- **Contract SHA-256**: \`${digest(contract)}\``,
    ...(workflow ? [
      `- **Process Methodology (Module B)**: \`${workflow.processPlan.methodology.selectedId}\` (${workflow.processPlan.characterization.complexityTier} / risk=${workflow.processPlan.characterization.riskLevel})`,
      `- **Compiled Task DAG (Module C)**: ${workflow.summary.taskCount} tasks · ${workflow.summary.edgeCount} edges · ${workflow.summary.waveCount} waves · Gamma coverage ${workflow.summary.coveredObjects}/${workflow.summary.totalObjects} (${Math.round(workflow.summary.requirementCoverageRatio * 100)}%)`,
    ] : []),
    `- **Acceptance Gate (Mandatory)**: \`node tests/acceptance.mjs\``,
    '',
    '## 1. Engineering Boundaries',
    ...boundaryRules,
    '',
    '## 1.5 Commercial UI Craft & Restraint (Mandatory)',
    '- Design a clean, generous, modern commercial desktop SaaS interface tailored to the domain.',
    '- **Strictly avoid clutter and engineering filler**: do NOT add invented English marketing subtitles, self-explanatory runtime/security badges, redundant sidebar bottom info cards, unnecessary breadcrumbs, or unrequested decorative progress/health bars.',
    '- Keep every visible widget tied directly to real business roles, queries, commands, and preserved style overrides; zero external CDN dependencies (self-contained CSS, JS, and inline SVG icons).',
    '',
    '## 2. Roles & Authorization Matrix (R)',
    ...roleLines,
    '',
    '## 3. Typed State Schema (S)',
    ...entityLines,
    '',
    '## 4. Presentation Subsystems & Views (P)',
    ...subsystemLines,
    '',
    '## 5. Quality Contracts (K)',
    ...qualityLines,
    '',
    '## 6. Compiled Task DAG & Injected Workspace Skills (Module B/C)',
    'See `handoff/compiled-workflow.json` for complete task contracts, 6-family dependency edges, Gamma traceability, and lambda_t execution constraints.',
    ...waveLines,
    '',
    'Injected workspace skill guides (read matching skills before implementing):',
    ...skillLines,
    ...guidanceSection,
    '',
    '## 7. Preserved Style Memory Overrides',
    ...overrideLines,
    '',
    '## 8. Compiler Diagnostics (Out-of-Kernel Items)',
    ...gapLines,
    ...(customPrompt && customPrompt.trim() ? ['', '## 9. Additional User Engineering Instructions', customPrompt.trim()] : []),
    '',
    '## Mandatory Verification Before Completion',
    'Run `node tests/acceptance.mjs` from the application root directory. Every scenario (A), quality contract (K), role denial, unauthenticated rejection, and non-mutation check MUST pass with exit code `0`.',
    '',
  ].join('\n');
}

function buildAcceptanceMarkdown({ contract, verification }) {
  const scenarios = Array.isArray(contract?.scenarios) ? contract.scenarios : [];
  const independent = Array.isArray(verification?.scenarios) ? verification.scenarios : [];
  return [
    '# AISEP Black-Box Acceptance Gate',
    '',
    'Execute from the exported application root:',
    '',
    '```sh',
    'node tests/acceptance.mjs',
    '```',
    '',
    `- **Authored Contract Scenarios**: ${scenarios.length}`,
    `- **Independent Black-Box Scenarios**: ${independent.length}`,
    '- **Transport**: Real HTTP loopback server over isolated temporary SQLite database (never touches production `data/app.sqlite`).',
    '- **Checks**: Unauthenticated 401 enforcement, per-role login/logout/session isolation, `/api/caps` accuracy, exact command/query outputs, and zero-mutation rollback on every denied/invalid write.',
    '',
  ].join('\n');
}

/**
 * Generates and writes the standardized `aisep-handoff/1` specification bundle
 * under `<releaseDir>/handoff/` without altering `aisep-release/1` core manifest integrity.
 */
export function writeHandoffBundle(spec, releaseDir, { strategy = HANDOFF_STRATEGIES.KERNEL_BACKED, customPrompt = '', guidancePack = spec?.guidancePack ?? null } = {}) {
  const normalizedStrategy = normalizeStrategy(strategy);
  const handoffDir = join(resolve(releaseDir), 'handoff');
  mkdirSync(handoffDir, { recursive: true });

  const contractRaw = jsonText(spec.contract);
  const presentationObj = spec.presentation || null;
  const presentationRaw = presentationObj ? jsonText(presentationObj) : null;
  const compiledWorkflow = compileDeliveryWorkflowSync(spec, { guidancePack });
  const qualityContracts = Array.isArray(spec.contract?.qualityContracts) && spec.contract.qualityContracts.length
    ? spec.contract.qualityContracts
    : deriveBaselineQualityContracts(spec.contract);

  // Inject routed engineering skills into <releaseDir>/handoff/skills/ (workspace injection, not system prompt bloat)
  const injectedSkills = [];
  const skillsDestDir = join(handoffDir, 'skills');
  const seenSkillPaths = new Set();
  for (const r of compiledWorkflow.routing.routedTasks) {
    if (!r.skillPath || seenSkillPaths.has(r.skillPath)) continue;
    seenSkillPaths.add(r.skillPath);
    const srcPath = join(SKILLS_LIBRARY_ROOT, r.skillPath);
    if (!existsSync(srcPath)) continue;
    mkdirSync(skillsDestDir, { recursive: true });
    const fileName = basename(r.skillPath);
    const content = readFileSync(srcPath, 'utf8');
    writeFileSync(join(skillsDestDir, fileName), content);
    injectedSkills.push({
      skillId: r.owner,
      sourcePath: r.skillPath,
      workspacePath: `handoff/skills/${fileName}`,
      bytes: Buffer.byteLength(content),
    });
  }

  const workflowRaw = jsonText(compiledWorkflow);
  const qualityRaw = jsonText({
    declared: Array.isArray(spec.contract?.qualityContracts) && spec.contract.qualityContracts.length > 0,
    contracts: qualityContracts,
  });
  const guidanceRaw = guidancePack ? jsonText(guidancePack) : null;
  const handoffMd = buildHandoffMarkdown({
    number: spec.number,
    contract: spec.contract,
    presentation: presentationObj,
    labels: spec.labels || {},
    strategy: normalizedStrategy,
    customPrompt,
    workflow: compiledWorkflow,
    qualityContracts,
    injectedSkills,
    guidancePack,
  });
  const acceptanceMd = buildAcceptanceMarkdown({
    contract: spec.contract,
    verification: spec.verification || null,
  });

  writeFileSync(join(handoffDir, 'contract.json'), contractRaw);
  if (presentationRaw) writeFileSync(join(handoffDir, 'presentation.json'), presentationRaw);
  writeFileSync(join(handoffDir, 'compiled-workflow.json'), workflowRaw);
  writeFileSync(join(handoffDir, 'quality-contracts.json'), qualityRaw);
  if (guidanceRaw) writeFileSync(join(handoffDir, 'guidance-pack.json'), guidanceRaw);
  writeFileSync(join(handoffDir, 'HANDOFF.md'), handoffMd);
  writeFileSync(join(handoffDir, 'ACCEPTANCE.md'), acceptanceMd);

  const files = [
    { path: 'handoff/contract.json', hash: sha256(contractRaw), bytes: Buffer.byteLength(contractRaw) },
    ...(presentationRaw ? [{ path: 'handoff/presentation.json', hash: sha256(presentationRaw), bytes: Buffer.byteLength(presentationRaw) }] : []),
    { path: 'handoff/compiled-workflow.json', hash: sha256(workflowRaw), bytes: Buffer.byteLength(workflowRaw) },
    { path: 'handoff/quality-contracts.json', hash: sha256(qualityRaw), bytes: Buffer.byteLength(qualityRaw) },
    ...(guidanceRaw ? [{ path: 'handoff/guidance-pack.json', hash: sha256(guidanceRaw), bytes: Buffer.byteLength(guidanceRaw) }] : []),
    { path: 'handoff/HANDOFF.md', hash: sha256(handoffMd), bytes: Buffer.byteLength(handoffMd) },
    { path: 'handoff/ACCEPTANCE.md', hash: sha256(acceptanceMd), bytes: Buffer.byteLength(acceptanceMd) },
  ];

  const matchedTemplates = guidancePack && Array.isArray(guidancePack.layers?.L2?.matchedTemplates)
    ? guidancePack.layers.L2.matchedTemplates
        .map((t) => (typeof t === 'string' ? t : t?.id))
        .filter(Boolean)
    : [];

  const manifest = {
    format: HANDOFF_FORMAT,
    version: spec.number,
    strategy: normalizedStrategy,
    contractHash: digest(spec.contract),
    ...(presentationRaw ? { presentationHash: sha256(presentationRaw) } : {}),
    roles: spec.contract.roles || [],
    entities: (spec.contract.entities || []).map((e) => e.id),
    subsystems: Array.isArray(presentationObj?.subsystems) ? presentationObj.subsystems : [],
    qualityContractsCount: qualityContracts.length,
    workflow: compiledWorkflow.summary,
    ...(guidancePack ? {
      guidance: {
        packHash: guidancePack.packHash ?? null,
        round: Number.isInteger(guidancePack.round) ? guidancePack.round : 0,
        matchedTemplates,
      },
    } : {}),
    injectedSkills,
    gapsCount: Array.isArray(spec.contract.gaps) ? spec.contract.gaps.length : 0,
    acceptanceCommand: 'node tests/acceptance.mjs',
    files,
  };
  writeFileSync(join(handoffDir, 'handoff-manifest.json'), jsonText(manifest));
  return { directory: handoffDir, manifest, workflow: compiledWorkflow };
}

/**
 * Reads an existing `handoff/handoff-manifest.json` from a release directory, if present.
 */
export function readHandoffManifest(releaseDir) {
  try {
    const raw = readFileSync(join(resolve(releaseDir), 'handoff', 'handoff-manifest.json'), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed?.format === HANDOFF_FORMAT ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Executes `node tests/acceptance.mjs` inside an exported release directory
 * in a bounded child process and parses the structured JSON acceptance report.
 */
export async function runReleaseAcceptance(releaseDir, { timeoutMs = 90_000 } = {}) {
  const cwd = resolve(releaseDir);
  const startedAt = Date.now();
  const childEnv = { ...process.env, NODE_PATH: '', NODE_OPTIONS: '--disable-warning=ExperimentalWarning' };

  const runOnce = (budgetMs) => new Promise((resolvePromise) => {
    const child = spawn(process.execPath, ['tests/acceptance.mjs'], {
      cwd,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const done = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({ ...payload, durationMs: Date.now() - startedAt });
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      done({ passed: false, exitCode: null, code: 'ACCEPTANCE_TIMEOUT', report: null, error: 'Acceptance run timed out.' });
    }, budgetMs);
    child.stdout.on('data', (c) => { stdout += c.toString('utf8'); });
    child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });
    child.once('error', (err) => {
      done({ passed: false, exitCode: null, code: 'ACCEPTANCE_SPAWN_ERROR', report: null, error: String(err) });
    });
    child.once('close', (exitCode) => {
      let report = null;
      try { report = JSON.parse(stdout.trim()); } catch {}
      let failure = null;
      if (stderr.trim()) {
        try { failure = JSON.parse(stderr.trim()); } catch { failure = { detail: stderr.trim().slice(0, 1200) }; }
      }
      const passed = exitCode === 0 && report !== null;
      done({
        passed,
        exitCode,
        report,
        ...(failure ? { failure } : {}),
        ...(!passed && !failure ? { error: stdout.trim().slice(0, 600) || `Exited with code ${exitCode}` } : {}),
      });
    });
  });

  const first = await runOnce(timeoutMs);
  // Retry once ONLY on an OS/runtime native crash (e.g. Windows NTSTATUS 0xC0000409) with zero JS report or failure output.
  // Never retries genuine assertion, contract, or quality-contract failures (which exit with code 1 and/or structured failure).
  const isNativeProcessCrash = !first.passed
    && Number.isInteger(first.exitCode)
    && first.exitCode !== 0
    && first.exitCode !== 1
    && first.report === null
    && !first.failure;
  if (isNativeProcessCrash) {
    const remainingMs = timeoutMs - (Date.now() - startedAt);
    if (remainingMs > 5_000) return runOnce(remainingMs);
  }
  return first;
}
