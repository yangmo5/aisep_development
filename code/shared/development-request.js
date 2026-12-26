export const DEVELOPMENT_PROMPT = 'Generate the web system from the current adopted requirements release and its bound development input. Read the exact adopted semantics, create and review the bound implementation plan, implement only that scope, run the required checks, and publish a version for review. Keep requirement changes in the requirements workflow.';
const legacy = 'Generate the web system from the current adopted requirements release and its bound development input. Read the exact adopted semantics, create and review the bound implementation plan, implement only that scope, run the required checks, and publish a version for review.\n\nByte-exact delivery requirement: the adopted application package declares an exact immutable file closure. Write every declared file, and for each declared SQL migration write the exact UTF-8 bytes of that migration\'s `sql` value (LF line endings, no BOM, no carriage returns, no added trailing newline). The delivery verifier compares each migration file\'s bytes and SHA-256 against the adopted SQL exactly, so a Windows text writer that normalises line endings or appends a newline fails verification.';
// Presentation only. Keep the stored messages and the execution panel exact.
export function isGeneratedRequest(event,start,execution){
  const run=e=>e?.runId??e?.run_id??e?.payload?.runId??e?.payload?.run_id;
  if(event.type!=='user_message'||start?.type!=='run_started'||!run(event)||run(event)!==run(start))return false;
  const {text,attachments,continuation}=event.payload??{},file=start.payload?.developmentInputHash;
  // Earlier run_started events only carry the file digest. The lifecycle can supply
  // its input identity when it verified that exact file for this run.
  const bound=execution?.id===run(start)&&file&&execution.developmentInputHash===file?execution.inputHash:null;
  const hash=start.payload?.inputHash??bound??file;
  if(continuation||attachments?.length||!/^([a-f0-9]{64})$/u.test(hash)||start.payload?.prompt!==text)return false;
  return [DEVELOPMENT_PROMPT,legacy].some(prefix=>text===prefix+'\nDevelopment input: '+hash);
}
