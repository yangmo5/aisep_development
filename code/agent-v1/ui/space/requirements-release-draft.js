export function createReleaseReviewDraft(project) {
  const key = `aisep.release-review.draft.${encodeURIComponent(project)}`;
  let working;
  let fields = new Map();
  let previous;
  let reviewedAcceptance;

  const sameWorking = (left, right) => left?.revision === right.revision && left?.hash === right.hash;

  function readStored() {
    try { return JSON.parse(sessionStorage.getItem(key)); }
    catch { return null; }
  }

  function save() {
    try { sessionStorage.setItem(key, JSON.stringify({working, fields: [...fields], previous, reviewedAcceptance})); }
    catch { /* The mounted review still retains edits when browser storage is unavailable. */ }
  }

  function archive(oldWorking, oldFields, acceptance) {
    const entries = [...oldFields.values()];
    if (acceptance) entries.push({label: 'Saved independent acceptance definition', value: acceptance.contract});
    if (entries.length) previous = {working: oldWorking, fields: entries};
  }

  function setWorking(next) {
    if (sameWorking(working, next)) return false;
    if (!working) {
      try {
        const stored = readStored();
        if (stored) {
          previous = stored.previous;
          const saved = new Map(stored.fields);
          if (sameWorking(stored.working, next)) {
            fields = saved;
            reviewedAcceptance = stored.reviewedAcceptance;
          } else archive(stored.working, saved, stored.reviewedAcceptance);
        } else {
          const legacyText = sessionStorage.getItem(`aisep.requirements.review.${project}`);
          if (legacyText) previous = {fields: [{label: 'Independent acceptance JSON', value: legacyText}]};
        }
      } catch { /* Ignore incomplete or inaccessible local records. */ }
    } else {
      archive(working, fields, reviewedAcceptance);
      fields = new Map();
      reviewedAcceptance = undefined;
    }
    working = next;
    save();
    return true;
  }

  return {
    setWorking,
    previous: () => previous,
    get: key => fields.get(key)?.value,
    reviewedAcceptanceFor(next) {
      if (working) return sameWorking(working, next) ? reviewedAcceptance : undefined;
      const stored = readStored();
      return sameWorking(stored?.working, next) ? stored.reviewedAcceptance : undefined;
    },
    saveReviewedAcceptance(contract, suggestionHash) {
      reviewedAcceptance = {contract: structuredClone(contract), suggestionHash};
      save();
    },
    remember(key, label, value) {
      fields.set(key, {label, value});
      save();
    },
  };
}
