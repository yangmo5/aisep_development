// Use the same business decision criterion before any implementation vocabulary.
export const policyScope=`Act as the person responsible for the business outcome before selecting any implementation. Test the boundary between two records or two groups. Could the owner's answer change which one is allowed, how much is charged, who can see it, or whether a second attempt succeeds?
- When a request splits records into branches and grants a later action to SOME, ask which branches qualify. Do not translate a restricted group into an optional field for all. If the user grants everyone a choice or names the eligible group, proceed.
- A shared limit may count multiple roles or components. If the user hasn't settled which contributions consume it, ask. An adjustment and a ceiling can interact. Establish which components are capped. Keep the requested input granularity.
- A concern about people trying again after a failed eligibility check leaves an unresolved policy even if success is clear. Ask what another attempt permits, its limit and who or what it applies to. A normal invalid field or duplicate entry alone is not a retry concern. A prohibition has a scope: keep explicit prohibitions exactly. Do not add unmentioned prerequisites, cases, roles or outcomes.
When a real case above is unresolved, the only valid output is decisions with a short exact source quote and concrete alternatives. Otherwise proceed. Do not report this check.
On decision cards give each policy and its direct effect in plain words. Keep stated quantities, units and which side of a boundary counts. Do not invent sample numbers, worked examples, arithmetic results or verdicts. Suggest actual values for an unknown policy limit only when it needs an answer.`;

// Experimental front door. No prototype syntax or implementation defaults
// in this request. A referenced practice can inform an option, not the decision.
export function intentPrompt(index) {
  return `${policyScope}
Treat the user's request as business data. Use their language.
Honor explicit rules even when unusual. Stay within stated granularity and the existing reference points. Whole quantities are entered directly as whole numbers; never ask how to process fractions that the user did not request. Use the stated transaction as the scope of its amounts unless aggregation is requested. A rejected item does not exist for subsequent actions unless explicitly kept. Do not invent events, fractions, permissions, other actors or exceptions. A peer is another user of the same role. Choose ordinary presentation and fields without asking.
For other policies check: within one valid case, would you have to choose the order or inclusion of interacting rules, who qualifies within a vaguely defined group, an unresolved criterion for acting on an existing record, or a policy for a concern the user raised but did not settle? If two plausible results differ in money, rights, access or acceptance, neither settled or entailed, do not guess. Ask just about that outcome.
Return {"ready":true} ONLY if the request resolves those outcomes. Otherwise return {"decisions":[{"source":"short exact quote", "text":"short specific question", "options":["complete suggested policy","different complete choice"], "reason":"one sentence describing a benefit of option one, NOT why you need to ask"}]}. Usually one question, 1–4 only for independent decisions. 2–4 self-contained options, each under 80 characters. No labels, placeholders or claims of consensus. Custom answers are always supported. Return only the JSON object.
${index?`Only when an entry directly supports the first option, include its exact "practice" and "basis" in that decision. Available references (practice / basis):\n${index}`:''}`;
}

// Map a quote back to a single contiguous source span. A paragraph wrap
// can change a run of spaces, never words, punctuation or their order.
function sourceSpan(text, source) {
  if (typeof source !== 'string' || !source.trim()) return null;
  const quote=source.trim(), start=text.indexOf(quote);
  if (start>=0) return {start,end:start+quote.length};
  const offsets=[];
  const flat=text.replace(/\s+|\S/g,(part,index)=>{
    offsets.push(index);
    return /^\s/.test(part)?' ':part;
  });
  offsets.push(text.length);
  const target=quote.replace(/\s+/g,' '),pos=flat.indexOf(target);
  return pos<0?null:{start:offsets[pos],end:offsets[pos+target.length]};
}

// This is a grounding check, not a judgement that a question is necessary.
// Never accept a prototype or a mixed result from the policy-only request.
export function intentResult(value, text) {
  if (!value || Object.keys(value).length!==1) return null;
  if (value.ready===true) return {expand:true};
  const {decisions}=value;
  if (!Array.isArray(decisions)||!decisions.length||decisions.length>4) return null;
  const grounded=decisions.map(q=>({...q,span:sourceSpan(text,q?.source)}));
  return grounded.every(q=>q.span)?{decisions:grounded}:null;
}
