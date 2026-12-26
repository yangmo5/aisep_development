// Read-only views of completed and partial dev evidence. No production client is called.
import assert from 'node:assert/strict';
import { devCases, groups, readCase } from './audit-dev.mjs';
import { reusableFromC } from './compare.mjs';

const validTokens = n => Number.isSafeInteger(n) && n >= 0;
const total = (rows, field) => rows.reduce((sum, row) => sum + (validTokens(row[field]) ? row[field] : 0), 0);
const title = { A:'直接回答', B:'冻结旧流程', C:'新流程', D:'新流程与专项实践' };
const dispositions = { asked:'已提问', given:'原话已回答', design:'设计处理', outside:'范围外', deferred:'暂缓', unresolved:'未处理' };

function evidence(group, id) {
  const recorded = readCase(group, id);
  const shared = recorded.result?.shared ?? [];
  const actual = recorded.usage.filter(row => row.event === 'call' && row.mode === 'live').map(row => {
    const failure = recorded.issues.find(issue => issue.stage === row.stage && issue.retry === row.retry);
    return { ...row, failed:Boolean(row.error || (row.finish && row.finish !== 'stop') || failure),
      validationFailed:Boolean(failure), ...(failure && { validationFailure:failure.failure }) };
  });
  const reused = shared.map(row => {
    const { num, ...input } = recorded.inputs.find(input => input.num === row.num) ?? {};
    let tokens = null;
    if (num !== undefined && row.group === 'C') {
      const source = readCase('C', id);
      const match = reusableFromC(source.dir, id, input);
      if (match?.sourceCall === row.sourceCall && match?.rawSha256 === row.rawSha256 && match?.tokens === row.tokens) {
        tokens = match.tokens;
      }
    }
    return { ...row, tokens, failed:false };
  });
  const next = actual.values();
  const unaccountedInputs = [];
  let candidate = next.next().value;
  for (const { num, stage, retry } of recorded.inputs) {
    if (shared.some(row => row.num === num)) continue;
    if (candidate?.stage === stage && candidate.retry === retry) {
      candidate.input = num;
      candidate = next.next().value;
    } else {
      unaccountedInputs.push({ num, stage, retry });
    }
  }
  return { ...recorded, group, id, actual, reused, unaccountedInputs,
    stops:recorded.usage.filter(row => row.event === 'stop') };
}

function usageTotals(rows) {
  const knownTokens = total(rows, 'tokens');
  const unknownTokenCalls = rows.filter(row => !validTokens(row.tokens)).length;
  return { calls:rows.length, tokens:unknownTokenCalls ? null : knownTokens, knownTokens, unknownTokenCalls,
    retries:rows.filter(row => row.retry > 0).length, failedCalls:rows.filter(row => row.failed).length,
    validationFailures:rows.filter(row => row.validationFailed).length };
}

function summarize(records) {
  const actual = records.flatMap(row => row.actual);
  const reused = records.flatMap(row => row.reused);
  const stops = records.flatMap(row => row.stops);
  const unaccounted = records.flatMap(row => row.unaccountedInputs);
  const stages = new Set([...actual, ...reused, ...stops, ...unaccounted].map(row => row.stage));
  const counts = (actualRows, reusedRows, stopRows, unmatchedRows) => ({
    actual:{ ...usageTotals(actualRows), ms:total(actualRows, 'ms') },
    logical:usageTotals([...actualRows, ...reusedRows]), reused:usageTotals(reusedRows),
    meterStops:stopRows.length, inputsWithoutCallEvidence:unmatchedRows.length,
  });
  return {
    cases:{ selected:records.length, successful:records.filter(row => row.result && !row.result.error).length,
      failed:records.filter(row => row.result?.error).map(row => ({ id:row.id, error:row.result.error })),
      pending:records.filter(row => !row.result).map(row => row.id) },
    sourceDigests:[...new Set(records.flatMap(row => row.source?.digest ? [row.source.digest] : []))],
    ...counts(actual, reused, stops, unaccounted),
    byStage:Object.fromEntries([...stages].map(stage => [stage, counts(...[actual, reused, stops, unaccounted]
      .map(rows => rows.filter(row => row.stage === stage)))])),
  };
}

function recommendation(result, question, index) {
  const stored = result.recommendations?.[index];
  if (!stored) return { origin:'复核首项', reason:question.reason, option:1 };
  const match = /^o(\d+)$/u.exec(stored.optionId ?? '');
  return { origin:stored.kind === 'practice' ? '已核对实践' : 'AI 建议', ...stored,
    option:match ? Number(match[1]) + 1 : null };
}

function comparison({ id, text }, records) {
  const flows = Object.fromEntries(records.map(row => {
    const { group, result, inputs, issues, reused } = row;
    const artifacts = `./${group}/${id}/`;
    if (!result) return [group, { pending:true, artifacts }];
    if (result.error) return [group, { error:result.error, diagnostic:result.diagnostic ?? result.failure, artifacts }];
    if (group === 'A') return [group, { natural:result.natural, artifacts }];
    const review = inputs.find(input => input.stage === 'productReview')?.data;
    return [group, {
      brief:result.brief,
      questions:result.decisions.map(({ text, options, reason, quote }, index) => ({
        text, options, recommendation:recommendation(result, { reason }, index), ...(quote && { quote }),
      })),
      draftOpen:review && Object.hasOwn(review, 'open') ? review.open : null,
      routes:result.understanding?.choices ?? null,
      knowledge:result.knowledge ?? null,
      practicesSent:(review?.practices ?? []).map(({ id, version, hash }) => ({ id, version, hash })),
      reviewCorrections:issues.filter(issue => issue.stage === 'productReview').map(({ retry, failure }) => ({ retry, failure })),
      reused:reused.map(({ stage, retry, sourceCall }) => ({ stage, retry, sourceCall })),
      artifacts,
    }];
  }));
  return { id, text, flows };
}

function markdown(cases) {
  const lines = ['# 开发题人工对照', '',
    '逐题查看实际生成的业务理解、问题、选项和处理去向。从项目根目录运行 `node proposal/evidence/2026-12-23-intent-ui/review-dev.mjs --criteria 01` 可查看对应离线判据。', ''];
  for (const { id, text, flows } of cases) {
    lines.push(`## ${id}`, '', text, '');
    for (const [group, flow] of Object.entries(flows)) {
      if (flow.pending) {
        lines.push(`**${group} ${title[group]}** · 等待回执`, '');
        continue;
      }
      lines.push('<details>', `<summary>${group} ${title[group]}</summary>`, '');
      if (flow.error) lines.push(`运行失败 · ${flow.error}`, '');
      else if (group === 'A') lines.push(flow.natural, '');
      else {
        lines.push(flow.brief, '');
        if (!flow.questions.length) lines.push('零题。', '');
        for (const [index, question] of flow.questions.entries()) {
          const rec = question.recommendation;
          lines.push(`**${index + 1}. ${question.text}**`, '');
          for (const [option, value] of question.options.entries()) lines.push(`- ${option + 1}. ${value}`);
          lines.push('', `${rec.origin} · 第 ${rec.option ?? '未知'} 项${rec.practice ? ` · ${rec.practice.id}@${rec.practice.version}` : ''} · ${rec.reason}`, '');
        }
        if (flow.routes?.length) {
          lines.push('**草案分歧去向**', '');
          for (const route of flow.routes) lines.push(`- ${route.text} → ${dispositions[route.disposition] ?? route.disposition}${route.question ? ` ${route.question}` : ''}${route.quote ? ` · 「${route.quote}」` : ''}${route.reason ? ` · ${route.reason}` : ''}`);
          lines.push('');
        } else {
          lines.push(group === 'B' ? '旧流程回执未记录分歧去向。' : '回执没有分歧去向条目。', '');
        }
        if (flow.practicesSent.length) {
          lines.push(`复核实际收到 ${flow.practicesSent.map(p => `${p.id}@${p.version}`).join('、')}。`, '');
        }
      }
      const links = [`[结果回执](${flow.artifacts}result.json)`];
      if (group !== 'A' && !flow.error) links.push(`[产品草案](${flow.artifacts}product-draft.md)`);
      lines.push(links.join(' · '), '', '</details>', '');
    }
  }
  return lines.join('\n');
}

const [format = '--markdown', ...ids] = process.argv.slice(2);
assert.ok(['--markdown', '--json', '--criteria', '--stats', '--calls'].includes(format), 'review-dev.mjs [--markdown|--json|--criteria|--stats|--calls] [dev-id ...]');
assert.ok(ids.every(id => devCases.some(row => row.id === id)), 'Unknown dev case');
const selected = devCases.filter(row => !ids.length || ids.includes(row.id));
if (format === '--criteria') {
  console.log(JSON.stringify(selected.map(({ id, domain, must, avoid }) => ({ id, domain, must, avoid })), null, 2));
} else {
  const byCase = selected.map(row => [row, groups.map(group => evidence(group, row.id))]);
  const records = byCase.flatMap(([, rows]) => rows);
  if (format === '--stats') {
    console.log(JSON.stringify({ scope:'first/dev', ids:selected.map(row => row.id),
      counting:'Actual is live meter call evidence. Logical adds verified reuse at source usage. Retry counts attempts with retry > 0. Failures count rejected attempts once. Meter stops are separate. Tokens are provider-reported counts, with no inferred price.',
      groups:Object.fromEntries(groups.map(group => [group, summarize(records.filter(row => row.group === group))])),
    }, null, 2));
  } else if (format === '--calls') {
    console.log(JSON.stringify(records.filter(row => row.inputs.length || row.result).map(row => ({
      group:row.group, id:row.id, live:row.actual, reused:row.reused, stops:row.stops, inputsWithoutCallEvidence:row.unaccountedInputs,
    })), null, 2));
  } else {
    const cases = byCase.map(([row, rows]) => comparison(row, rows));
    console.log(format === '--json' ? JSON.stringify(cases, null, 2) : markdown(cases));
  }
}
