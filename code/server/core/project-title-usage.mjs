import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeUsageDetail } from '../model.mjs';
import { resolveModelEffort } from '../model-registry.mjs';

// A title is a separate model request, not part of the already finished turn's
// meter. Keep the same per-call ledger shape, including an unknown on failure.
export function trackedTitleClient(client, { projectDir, requestId, mode }) {
  if (!client || typeof client.chat !== 'function') return null;
  return {
    model:client.model,
    async chat(messages, tools, options) {
      const dir = join(projectDir, 'kernel', `title-${randomUUID()}`);
      mkdirSync(dir, { recursive:true });
      const file = join(dir, 'usage.jsonl');
      writeFileSync(file, '', { flag:'wx' });
      const model = typeof client.model === 'string' ? client.model : undefined;
      const effort = options?.reasoningEffort;
      const resolved = resolveModelEffort(model, effort);
      const meta = { mode, level:requestId ?? null, stage:'projectTitle', group:'product', call:1,
        model, reasoningEffort:effort, effectiveEffort:resolved?.apiLevel ?? resolved?.canonical ?? effort };
      const record = entry => appendFileSync(file, JSON.stringify({ ...meta, ...entry }) + '\n');
      record({ event:'start', at:new Date().toISOString() });
      const start = performance.now();
      let result, error;
      try { result = await client.chat(messages, tools, options); }
      catch (cause) { error = cause; }
      const detail = normalizeUsageDetail(result?.usage);
      const sum = detail.complete ? detail.promptTokens + detail.completionTokens : null;
      const reported = detail.totalTokens ?? sum;
      const tokens = Number.isSafeInteger(reported) && reported >= 0 && (sum === null || sum === reported) ? reported : null;
      record({ event:'call', ms:Math.round(performance.now() - start),
        promptTokens:detail.promptTokens, completionTokens:detail.completionTokens,
        reasoningTokens:detail.reasoningTokens, tokens,
        ...(tokens === null && detail.totalTokens !== null && { reportedTokens:detail.totalTokens }),
        ...(result?.finishReason && { finish:result.finishReason }),
        ...(error ? { error:'MODEL_ERROR' } : tokens === null ? { error:'USAGE_UNKNOWN' } : {}) });
      if (error) throw error;
      return result;
    },
  };
}
