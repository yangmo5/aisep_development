import { isDeepStrictEqual } from 'node:util';
import { version } from '../../kernel/gen/change.mjs';
import { digest } from '../../kernel/runtime/storage.mjs';
import { recoverCommandCheckpoints, recheckPersistedCommandCheckpoints } from '../../kernel/gen/preservation-command-checkpoints.mjs';

const nonempty = value => typeof value === 'string' && value.trim();

// A receipt is useful only while its source can still be traced to the
// request adopted in this project's SQLite history. For now a chain of
// several preview drafts is deliberately unsupported: its intermediate
// decisions may have been discarded or superseded before adoption.
export function checkpointHistoryAnchors({ filename, turns }) {
  const trustedVersion = number => {
    try { return version(filename, number); } catch { return undefined; }
  };
  const trustedOriginals = number => {
    const adopted = trustedVersion(number), prior = trustedVersion(number - 1);
    const journal = typeof turns === 'function' ? turns() : turns;
    if (!adopted || !prior || !nonempty(adopted.request) || !Array.isArray(journal)) return [];
    const sameRequest = journal.filter(turn => turn?.requestId === adopted.request);
    if (sameRequest.length !== 1) return [];
    let current = sameRequest[0];
    const preview = current.result?.preview;
    if (current.status !== 'note' || current.result?.presentationOnly ||
        preview?.base?.revision !== prior.number || preview.base.hash !== digest(prior.contract) ||
        preview.parentRequestId != null || !isDeepStrictEqual(preview.steps, [adopted.request])) return [];
    const seen = new Set(), chain = [];
    while (current) {
      if (!nonempty(current.requestId) || seen.has(current.requestId)) return [];
      seen.add(current.requestId);
      chain.unshift(current);
      const ownerId = current.feedbackRequestId ?? current.intakeRequestId;
      if (!ownerId) break;
      const matches = journal.filter(turn => turn?.requestId === ownerId);
      if (matches.length !== 1) return [];
      const owner = matches[0], card = owner.result?.intake ?? owner.result?.clarification;
      if (!card || card.requestId !== ownerId || card.revision !== prior.number ||
          card.working?.hash !== digest(prior.contract) || card.previewRequestId != null ||
          !Array.isArray(card.questions) || !Array.isArray(current.answers) || !current.answers.length) return [];
      const ids = new Set(card.questions.map(question => question.id));
      const used = new Set();
      if (current.answers.some(answer => !ids.has(answer?.questionId) || used.has(answer.questionId) ||
          !nonempty(answer.text) || !used.add(answer.questionId))) return [];
      current = owner;
    }
    const texts = [];
    for (const turn of chain) {
      if (nonempty(turn.text)) texts.push(turn.text);
      const replies = (turn.answers ?? []).map(answer => answer.text);
      texts.push(...replies);
      if (replies.length > 1) texts.push(replies.join('\n'));
    }
    return [...new Set(texts.filter(nonempty))];
  };
  return { trustedVersion, trustedOriginals };
}

// The ordinary guard runs first. A bounded independent review is attempted
// only for an adopted, inline, insert-only history when the old and new
// results conflict. The original guard still checks scope/roles and reconstructs
// every matching checkpoint; this wrapper never approves a model-authored one.
export function createCheckpointPreserver({ previous, originals, ask, preserve, trustedVersion, trustedOriginals,
  beforeExtern, checkCurrent = () => {}, mayReview = () => false }) {
  let reviewed = false;
  let invocations = 0;
  async function preserveWithCheckpoints(candidate, afterExtern) {
    const firstInvocation = invocations++ === 0;
    const entries = previous.verification?.preservationCommandCheckpoints ?? [];
    if (!Array.isArray(entries)) {
      throw Object.assign(new Error('BUSINESS_REGRESSION'), { code:'BUSINESS_REGRESSION', diagnostic:{ reason:'CHECKPOINT_RECEIPT_INVALID' } });
    }
    const clean = { ...candidate, verification: { ...candidate.verification } };
    delete clean.verification.preservationCommandCheckpoints;
    if (entries.length) {
      clean.verification.preservationCommandCheckpoints = structuredClone(entries);
      recheckPersistedCommandCheckpoints(previous, clean, { beforeExtern, afterExtern, trustedVersion, trustedOriginals });
      checkCurrent();
    }
    try {
      return await preserve(clean, afterExtern, false);
    } catch (error) {
      if (error?.code !== 'BUSINESS_REGRESSION' || error.diagnostic?.reason !== 'OUTCOME_EVIDENCE_MISSING' ||
          entries.length || reviewed || !firstInvocation || !mayReview(clean) ||
          !isDeepStrictEqual(previous.contract.roles, clean.contract.roles) ||
          !isDeepStrictEqual(previous.contract.queries, clean.contract.queries)) throw error;
      // Every original stored in the receipt must be recoverable from the
      // candidate's source list when this version is later rechecked.
      if (!Array.isArray(originals) || !originals.length || !originals.every(text =>
        clean.verification.sources?.some(source => source.kind !== 'question' && source.text === text))) {
        throw Object.assign(new Error('BUSINESS_REGRESSION'), { code:'BUSINESS_REGRESSION',
          diagnostic:{ reason:'CHECKPOINT_SOURCE_ANCHOR_REQUIRED' } });
      }
      reviewed = true;
      try {
        const recovered = await recoverCommandCheckpoints({ previous, candidate:clean, originals, ask,
          beforeExtern, afterExtern, trustedVersion, trustedOriginals });
        checkCurrent();
        return await preserve(recovered, afterExtern, true);
      } catch (failure) {
        // The caller can account for this single review in its existing
        // correction ledger and must not launch a second recovery for it.
        if (failure && typeof failure === 'object') {
          failure.checkpointReviewUsed = true;
          // Existing generic recovery handles BUSINESS_REGRESSION by asking
          // for another repair. Once this review was spent, stop that path.
          if (failure.code === 'BUSINESS_REGRESSION') failure.code = 'CHECKPOINT_REVIEW_UNRESOLVED';
        }
        throw failure;
      }
    }
  }
  preserveWithCheckpoints.reviewUsed = () => reviewed;
  return preserveWithCheckpoints;
}
