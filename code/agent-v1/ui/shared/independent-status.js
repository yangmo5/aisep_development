// The conversation, business card and export dialog describe the same check.
// A denial with a different cause can be safe to replay without being an exact match.
export function independentStatus(check) {
  const measured=Number.isSafeInteger(check?.total) && check.total>0 && Number.isSafeInteger(check.passed)
    && check.passed>=0 && check.passed<=check.total;
  const count=measured ? `${check.passed}/${check.total}` : '';
  const differences=check?.denialDifferences ?? [];
  const unresolved=check?.aligned===false || !!check?.disagreements?.length || (measured && check.passed<check.total);
  const reasonsDiffer=check?.strictAligned===false || differences.length>0;
  const passed=measured && check.aligned===true && !unresolved && !reasonsDiffer;
  return {count,unresolved,reasonsDiffer,passed,differences};
}
