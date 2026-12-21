import {describeCollectionRules} from '../shared/collection-rules.js';
import {createTranslator} from '../shared/i18n.js?v=20261215card';
import {isEngineeringInput, orderConversationEntries} from '../shared/conversation-flow.js';
import {ConversationView} from '../conversation.js?v=20261214publication';
import {renderImagePreview, openImageAnnotationEditor} from '../design-preview/image-annotations.js';
import {prepareRequirementImages} from '../shared/requirements-images.js';
import {loadConversationDraft, saveConversationDraft} from '../shared/conversation-drafts.js';
import {currentIntakeChoices,adjustmentReply,turnDuration,workTime,turnSummary,phaseLabel,messagePresentation, referenceDisplayLabel, statusPresentation, studioReply, engineeringMessage} from '../shared/conversation-content.js?v=20261219adjustments';
import {answerBatch, mountClarificationCard, questionTurn, questionKind, receiptFor, presentQuestion, showChoice, delegation} from './clarification-card.js?v=20261216library';
import {createAgentTracePanel} from './agent-trace.js';

// Match the server's material count, draft-source size and conversation budget.
const materialCountMax = 5;
const materialTextMax = 4000;
const conversationTextMax = 20000;

function materialProblem(materials) {
  if (!Array.isArray(materials) || materials.length > materialCountMax) return 'Attach up to 5 material files.';
  for (const material of materials) {
    if (!material || typeof material.name !== 'string' || material.name.length > 180 ||
        !/\.(?:txt|md|markdown|csv|tsv)$/i.test(material.name) || typeof material.text !== 'string' ||
        !material.text.trim() || material.text.includes('\0')) {
      return 'Choose nonempty UTF-8 TXT, Markdown, CSV or TSV materials with names up to 180 characters.';
    }
    if (material.text.length > materialTextMax) {
      return `${material.name} contains ${material.text.length} characters. Each source material can contain up to 4,000 characters. Select a smaller source part and try again.`;
    }
  }
  return '';
}

function submissionSourceProblem(fields) {
  const materials = fields.materials ?? [];
  const problem = materialProblem(materials);
  if (problem) return problem;
  const descriptions = fields.imageDescriptions ?? [];
  if (typeof (fields.text ?? '') !== 'string' || !Array.isArray(descriptions) || descriptions.some(item => typeof item?.text !== 'string')) {
    return 'Provide a message and valid image descriptions.';
  }
  const sourceText = [fields.text ?? '', ...materials.map(material => material.text), ...descriptions.map(item => item.text)]
    .filter(part => part.trim()).join('\n');
  return sourceText.length > conversationTextMax
    ? `The message, materials and image descriptions contain ${sourceText.length} characters in total. Submit up to 20,000 characters at a time.`
    : '';
}

// The conversation stays mounted when the prototype or detail view is rerendered.
export function mountRequirementsConversation({root, canvas = null, getProject, getWorkingHash, getWorking, getAppliedFeedback=()=>[], createProject, refreshWorkbench, onSubmissionComplete = null, previewLimit = null, readyForSurface = null, localQuestion = null, currentTrialReference = null, explainSelection = null, getCaseProfileId = null, onLocateReference = null, isCurrentReference = null, getTranslation = createTranslator,
  getInteractionPhase = () => 'requirements', isInteractionReady = () => true, previewOnly = () => false, sendEngineering = null, answerEngineering = null, api,
  draftStorage = {load:loadConversationDraft,save:saveConversationDraft}, createEngineeringView = options => new ConversationView(options)}) {
  const log = root.querySelector('#hci-conversation-log');
  const workflowCandidate = root.querySelector('#studio-conversation-workflow');
  const workflowHost = workflowCandidate?.dataset.workflowCard === 'true' ? workflowCandidate : null;
  const form = root.querySelector('#hci-conversation-form');
  const textarea = form.elements.message;
  const topic = form.elements.topic;
  const intent = form.elements.intent;
  const files = form.elements.materials;
  const send = form.querySelector('button[type="submit"]');
  const status = root.querySelector('#hci-conversation-status');
  const referenceLabel = root.querySelector('#hci-conversation-reference');
  const statusNotice = document.createElement('section');
  statusNotice.className = 'studio-conversation-notice';
  statusNotice.dataset.conversationNotice = 'true';
  statusNotice.setAttribute('role', 'status');
  statusNotice.setAttribute('aria-live', 'polite');
  statusNotice.hidden = true;
  const statusSummary = document.createElement('p');
  statusSummary.className = 'studio-conversation-notice-summary';
  const statusDetails = document.createElement('details');
  statusDetails.className = 'studio-conversation-status-details';
  statusDetails.hidden = true;
  const statusActions = document.createElement('div');
  statusActions.className = 'studio-conversation-notice-actions';
  statusActions.hidden = true;
  statusNotice.append(statusSummary, statusDetails, statusActions);
  if (canvas) log.after(statusNotice);
  else log.insertBefore(statusNotice, workflowHost);
  status.textContent = '';
  status.hidden = true;
  function statusLine(value, {resume = false} = {}) {
    const shown = statusPresentation(value);
    statusSummary.textContent = shown.summary;
    statusNotice.hidden = !shown.summary;
    statusDetails.hidden = !shown.details;
    statusDetails.replaceChildren();
    if (shown.details) {
      const summary = document.createElement('summary'); summary.textContent = 'Technical details';
      const content = document.createElement('pre'); content.textContent = shown.details;
      statusDetails.append(summary, content);
    }
    statusActions.replaceChildren();
    statusActions.hidden = !resume;
    if (resume) statusActions.append(button(getTranslation().locale==='zh-CN'?'重试':'Try sending again', () => void resumePending()));
  }
  const materialLabel = document.createElement('div');
  materialLabel.className = 'hci-conversation-materials';
  materialLabel.hidden = true;
  if (referenceLabel && referenceLabel.parentElement) referenceLabel.after(materialLabel);
  let reference = null;
  // Ephemeral, read-only context is never restored as a quotation from storage.
  // A manual quote takes precedence. Changing rows while typing requires reattaching.
  const trialChip=root.querySelector('#studio-trial-reference');
  const selectionNote=root.querySelector('#studio-selection-note');
  let visibleTrial=null, dismissed=false, trialKey='';
  function syncTrialReference() {
    if(!trialChip)return;
    const next=!reference && getInteractionPhase()==='requirements'?currentTrialReference?.():null;
    const key=JSON.stringify(next??null);
    if(key===trialKey){syncSelectionNote();return;}
    if(textarea.value.trim())dismissed=true;
    else if(next)dismissed=false;
    const follow=log.scrollHeight-log.clientHeight-log.scrollTop<32;
    visibleTrial=next;trialKey=key;
    renderTrialChip();
    if(follow)log.scrollTop=log.scrollHeight;
  }
  function syncSelectionNote(){
    if(!selectionNote)return;
    const note=visibleTrial && !dismissed && !turns.length?explainSelection?.():'';
    selectionNote.hidden=!note;
    const paragraph=selectionNote.querySelector('p');
    if(paragraph.textContent!==(note||''))paragraph.textContent=note||'';
  }
  function renderTrialChip(){
    syncSelectionNote();
    trialChip.replaceChildren();
    if(!visibleTrial)return;
    const tr=(cn,en)=>getTranslation().locale==='zh-CN'?cn:en;
    const toggle=button(dismissed?tr('引用当前选择','Attach selection'):tr('移除','Remove'),()=>{
      dismissed=!dismissed;renderTrialChip();textarea.focus();
    });
    toggle.dataset.testid='trial-reference-toggle';
    if(!dismissed){
      trialChip.append(node('span',visibleTrial.quote,'studio-element-reference-label'));
      if(visibleTrial.presentation)appendReferenceLocation(trialChip,visibleTrial);
    }
    trialChip.append(toggle);
  }
  let extraMaterials = [];
  let projectContext = 0;
  let conversationRead = 0;
  let activeSubmission = null,clock=null,previewTurn=null,localDecision=null;
  let pendingQuestionSubmission = null;
  let workingKey = null;
  let turns = [];
  const intakeAnswers = new Map();
  const questionDrafts = new Map();
  const positions = new Map();
  const applicationIoReviews = new Map();
  const agentTraces = new Map();
  let engineeringEvents = [];
  const engineeringRuns = new Map();
  const engineeringViews = new Map();
  const requirementActions = new Map();
  const pendingRequirementActions = new Set();
  let draftImages = [];
  const imageDescriptions = new Map();
  let mountedProject = getProject() || '__startup__', draftVersion = 0;
  function draftSnapshot() {
    return {...(localDecision?{localDecision:{...localDecision}}:{}),text:textarea.value,topic:topic.value,intent:intent.value,reference:structuredClone(reference),materials:structuredClone(extraMaterials),
      images:structuredClone(draftImages),descriptions:Object.fromEntries(imageDescriptions),
      positions:Array.from(positions),intakeAnswers:Array.from(intakeAnswers,([hash,answers])=>[hash,Array.from(answers)]),
      questionDrafts:Array.from(questionDrafts,([hash,answers])=>[hash,Array.from(answers,([id,value])=>[id,{...value}])])};
  }
  function persistDraft() {
    draftVersion++;
    saveDraftSnapshot(mountedProject,draftSnapshot());
  }
  function saveDraftSnapshot(project,snapshot) {
    const context=projectContext;
    const failed=error=>{if(context===projectContext && project===mountedProject)statusLine(error.message);};
    try {void Promise.resolve(draftStorage.save(project,snapshot)).catch(failed);}catch(error){failed(error);}
  }
  async function restoreDraft(project,context,version) {
    try {
      const draft=await draftStorage.load(project);
      if (!draft || projectContext!==context || mountedProject!==project || draftVersion!==version) return;
      localDecision=draft.localDecision??null;
      textarea.value=draft.text ?? '';topic.value=draft.topic || 'Project overview';intent.value=draft.intent || 'requirements';
      reference=draft.reference ?? null;extraMaterials=structuredClone(draft.materials ?? []);draftImages=structuredClone(draft.images ?? []);
      imageDescriptions.clear();for(const [id,text] of Object.entries(draft.descriptions ?? {})) imageDescriptions.set(id,text);
      positions.clear();for(const [hash,id]of draft.positions ?? [])positions.set(hash,id);
      intakeAnswers.clear();for(const [hash,answers] of draft.intakeAnswers ?? []) intakeAnswers.set(hash,new Map(answers));
      questionDrafts.clear();for(const [hash,answers] of draft.questionDrafts ?? []) questionDrafts.set(hash,new Map(answers));
      setReference(reference,{persist:false});renderMaterials();renderImageDrafts();render();
    } catch(error){if(projectContext===context)statusLine(error.message);}
  }
  const imageList = node('div', '', 'studio-image-drafts');
  const imageInput = node('input');
  imageInput.type = 'file'; imageInput.accept = 'image/png,image/jpeg,image/webp,image/gif'; imageInput.multiple = true;
  imageInput.setAttribute('aria-label', 'Upload images');
  imageInput.addEventListener('change', async () => {
    const context = projectContext;
    try {
      for (const file of Array.from(imageInput.files ?? [])) {
        if (file.size > 5 * 1024 * 1024 || draftImages.length >= 4) throw new Error('Attach up to 4 images, each no larger than 5 MB.');
        const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
        if (context !== projectContext) return;
        const item = {id: `image.${crypto.randomUUID()}`, name: file.name, type: file.type, dataUrl, annotations: [], note: ''};
        draftImages = [...draftImages, item];
      }
      renderImageDrafts();
      persistDraft();
    } catch (error) { if (context === projectContext) statusLine(error.message); }
    imageInput.value = '';
  });
  const upload = node('label', '', 'studio-upload');
  upload.setAttribute('aria-label', 'Attach images');
  upload.setAttribute('title', 'Attach images');
  upload.append(imageInput);
  form.querySelector('.studio-chat-actions')?.prepend(upload);
  textarea.closest('label')?.after(imageList);

  function renderImageDrafts() {
    imageList.replaceChildren();
    for (const item of draftImages) {
      const card = node('div', '', 'studio-image-draft');
      card.append(renderImagePreview(item, {onOpen: () => openImageAnnotationEditor({item, onSave: updated => {
        draftImages = draftImages.map(image => image.id === item.id ? updated : image); renderImageDrafts();persistDraft();
      }})}), button('Remove', () => { draftImages = draftImages.filter(image => image.id !== item.id);imageDescriptions.delete(item.id); renderImageDrafts();persistDraft(); }));
      const description = node('textarea'); description.rows = 2; description.placeholder = 'What should we notice or change in this image?';
      description.value = imageDescriptions.get(item.id) ?? '';
      description.addEventListener('input', () => {imageDescriptions.set(item.id, description.value);persistDraft();});
      card.append(description); imageList.append(card);
    }
  }

  function destroyEngineeringViews() {
    for (const {view,host} of engineeringViews.values()) { view.stopTicker(); for (const card of view.cards.values()) view.clearQuestionKeyHandler(card);host.remove(); }
    engineeringViews.clear();
    canvas?.events.replaceChildren();
    if (canvas) for(const item of log.querySelectorAll('[data-engineering-message]')) item.remove();
  }

  const endpoint = project => `/api/projects/${encodeURIComponent(project)}/requirement-space/conversation`;
  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  function button(text, onClick) {
    const element = node('button', text, 'btn small');
    element.type = 'button';
    element.addEventListener('click', onClick);
    return element;
  }

  function allowRequirementAction() {
    if(!isInteractionReady()){statusLine('Loading the project. Try again shortly.');return false;}
    if(getInteractionPhase()!=='requirements'){statusLine('Requirements are closed for this build. Start a new requirements discussion to make a change.');return false;}
    return true;
  }

  function syncRequirementActions() {
    // Reading the project may change where a message is routed. Keep draft
    // edits available while the destination is unknown, including on reload.
    send.disabled=Boolean(activeSubmission || pendingQuestionSubmission || (getProject()&&!isInteractionReady()));
    const locked=!isInteractionReady() || getInteractionPhase()!=='requirements' || Boolean(activeSubmission || pendingQuestionSubmission);
    for(const [control,blocked]of requirementActions)control.disabled=locked || pendingRequirementActions.has(control) || blocked();
  }

  function requirementButton(text,onClick,blocked=()=>false) {
    const control=button(text,async()=>{
      if(!requirementActions.has(control) || !allowRequirementAction() || activeSubmission || pendingQuestionSubmission || pendingRequirementActions.has(control) || blocked())return;
      pendingRequirementActions.add(control);syncRequirementActions();
      try{return await onClick();}finally{pendingRequirementActions.delete(control);syncRequirementActions();}
    });
    requirementActions.set(control,blocked);syncRequirementActions();
    return control;
  }

  function setReference(next, options = {}) {
    reference = next;
    if (options.intent) {
      if (intent.options && !Array.from(intent.options).some(option => option.value === options.intent)) {
        const option = node('option', 'Feedback on selection');
        option.value = options.intent;
        intent.append(option);
      }
      intent.value = options.intent;
    }
    referenceLabel.replaceChildren();
    if (next) {
      referenceLabel.append(node('span', referenceDisplayLabel(next), 'studio-element-reference-label'));
      appendReferenceLocation(referenceLabel, next);
      referenceLabel.append(button(getTranslation().ui('reference.remove'), () => {
        if (intent.type === 'hidden' && intent.value === 'feedback') intent.value = 'requirements';
        setReference(null);
      }));
    }
    syncTrialReference();
    if(options.persist!==false)persistDraft();
    syncRequirementActions();
  }

  // Manual trial references can include a business number. They are scoped to
  // the person who selected them. Keep the author's text and attachments intact.
  function changeTrialUser(){
    if(!reference?.presentation)return;
    setReference(null,{intent:'requirements'});
    statusLine(getTranslation().locale==='zh-CN'?'已切换试用身份，原引用已移除。可在当前页面重新选择。':'Trial user changed. Select an item in the current view to attach it.');
  }

  function renderMaterials() {
    materialLabel.replaceChildren();
    for (const material of extraMaterials) {
      const chip = node('span', '', 'hci-material-chip');
      chip.append(node('span', 'Knowledge · ' + material.name));
      const remove = button('Remove', () => {
        extraMaterials = extraMaterials.filter(item => item !== material);
        renderMaterials();
        persistDraft();
      });
      remove.className = 'hci-material-remove';
      chip.append(remove);
      materialLabel.append(chip);
    }
    materialLabel.hidden = !extraMaterials.length;
  }

  function addMaterial(material) {
    if (!material || typeof material.name !== 'string' || typeof material.text !== 'string') {
      statusLine('Choose a named text material to attach.');
      return false;
    }
    let name = material.name.trim() || 'Knowledge material';
    if (!/\.(?:txt|md|markdown|csv|tsv)$/i.test(name)) name += '.md';
    const text = material.text;
    const nextMaterials = [...extraMaterials.filter(item => item.name !== name), {name, text,
      ...(material.knowledgeSelection?{knowledgeSelection:structuredClone(material.knowledgeSelection)}:{})}];
    const problem = materialProblem(nextMaterials);
    if (problem || nextMaterials.length + (files.files?.length ?? 0) > materialCountMax) {
      statusLine(problem || 'Attach up to 5 material files.');
      return false;
    }
    extraMaterials = nextMaterials;
    renderMaterials();
    persistDraft();
    statusLine('');
    return true;
  }

  function clearMaterials({persist=true}={}) {
    extraMaterials = [];
    renderMaterials();
    if(persist)persistDraft();
  }

  function appendReferenceLocation(container, ref) {
    if (!onLocateReference || (!ref?.objectId && !ref?.presentation)) return;
    if (isCurrentReference && !isCurrentReference(ref)) {
      if(!getWorking?.())return;
      container.append(node('small',getTranslation().locale==='zh-CN'?'原型已更新，请重新选择':'Earlier version · Select the element again','hci-muted'));
      return;
    }
    container.append(button(getTranslation().ui('reference.locate'), () => onLocateReference(ref)));
  }

  const matchesWorking = basis => {
    const working = getWorking?.();
    return Boolean(working && basis && working.revision === basis.revision && working.hash === basis.hash);
  };

  function questionReceipt(questions, answers, source) {
    const detail = node('details', '', 'studio-question-receipt');
    detail.setAttribute('data-testid', 'studio-question-receipt');
    detail.append(node('summary', getTranslation().ui('intake.answered')));
    for (const question of questions ?? []) {
      const answer = answers?.find(item => item.questionId === question.id);
      if (!answer) continue;
      const entry = node('div', '', 'studio-intake-answer');
      const t=getTranslation(),choice=question.options?.find(option=>option.text===answer.text);
      entry.append(node('strong',presentQuestion(question,t,source)));
      const impact=choice && showChoice(question,choice,t,source).impact;
      if(impact && impact!==answer.text)entry.append(node('p',impact));
      entry.append(node('p',answer.text,'requirement-message'));
      detail.append(entry);
    }
    return detail;
  }

  function displayQuestions(turn){
    const card=turn.result.intake??turn.result.clarification;
    return card.questions.map(q=>{
      const gap=turn.workflowAnalysis?.analysis?.gaps?.find(g=>g.id===q.id && g.question===q.text);
      let localized=turn.result.questionTranslations?.find(item=>item.id===q.id)?.zhCN??gap?.zhCN;
      // Preserve the submitted wording and option values. Only correct display
      // copy where both the source term and its English meaning are explicit.
      if(localized&&/\bservice orders?\b/i.test(q.text)){
        const original=turns.slice(0,turns.indexOf(turn)+1).map(t=>t.text).join('\n');
        if(original.includes('服务单')&&!original.includes('会话单')){
          const match=v=>v.replaceAll('会话单','服务单');
          localized={question:match(localized.question),options:localized.options.map(o=>({...o,label:match(o.label),text:match(o.text)}))};
        }
      }
      const images=q.id==='images'&&!q.options?turn.images?.filter(image=>!turn.imageDescriptions?.some(row=>row.imageId===image.id)):null;
      return {...q,...(localized?{zhCN:localized}:{}),...(images?.length?{images}:{})};
    });
  }
  function renderQuestions(turn) {
    const {intake,clarification}=turn.result,card=intake??clarification;
    const hash=intake?card.hash:card.questionnaireHash,owner=getProject(),context=projectContext;
    const saved=intakeAnswers.get(hash)??new Map(),drafts=questionDrafts.get(hash)??new Map();
    intakeAnswers.set(hash,saved);questionDrafts.set(hash,drafts);
    const current=()=>{
      if(context!==projectContext || owner!==getProject())return false;
      const active=questionTurn(turns,getWorking?.());
      return active?.requestId===turn.requestId && (active.result.intake?.hash??active.result.clarification?.questionnaireHash)===hash;
    };
    const fields=intake?{intent:'confirm-intake',intakeRequestId:card.requestId,intakeHash:hash}:
      {intent:'confirm-feedback',feedbackRequestId:card.requestId,questionnaireHash:hash,expectedRevision:card.revision};
    return mountClarificationCard({questions:displayQuestions(turn),hash,feedback:!intake,t:getTranslation(),source:turn.text,saved,drafts,positions,node,
      button:requirementButton,register:control=>{requirementActions.set(control,()=>context!==projectContext);return control;},
      persist:persistDraft,preview:value=>{if(current())canvas?.onChoice?.({...value,projectId:owner,requestId:turn.requestId,source:turn.text});},
      submit:answers=>submitQuestionAnswers(hash,{...fields,answers},current)});
  }

  function renderAnswers(turn,receipt,entry,notes,t) {
    const answers=receipt.answers.filter(a=>a.text);
    const shownInSummary=canvas?.onTranscript && receipt.status==='prototype' &&
      matchesWorking(receipt.result?.readiness?.working) && turn.result?.intake?.projectId===mountedProject &&
      receipt.intakeRequestId===turn.requestId && !answers.some(a=>a.text===delegation);
    if(shownInSummary||answers.length>1||answers.some(a=>a.text.length>130)){
      const all=questionReceipt(displayQuestions(turn),receipt.answers,turn.text);
      all.querySelector('summary').textContent=t.locale==='zh-CN'?`已答 ${answers.length} 题 · 查看问答`:`${answers.length} answered · View questions and answers`;
      entry.append(all);return;
    }
    const lines=node('div','','studio-answers');
    for(const q of displayQuestions(turn)){
      const answer=receipt.answers.find(row=>row.questionId===q.id);if(!answer)continue;
      const choice=q.options?.find(o=>o.text===answer.text);
      const label=choice?showChoice(q,choice,t).label:answer.text===delegation?t.ui('intake.ai'):answer.text;
      const line=node('div','','studio-answer-line');
      line.append(node('span',presentQuestion(q,t,turn.text)),node('strong',label.length>130?label.slice(0,129)+'…':label));
      lines.append(line);
    }
    if(lines.childElementCount)entry.append(lines);
    if(notes!==entry)notes.append(questionReceipt(displayQuestions(turn),receipt.answers,turn.text));
  }

  async function submitQuestionAnswers(hash, fields, isCurrent) {
    if(activeSubmission || pendingQuestionSubmission || !allowRequirementAction())return;
    const context=projectContext, preparation={};
    pendingQuestionSubmission=preparation;send.disabled=true;syncRequirementActions();
    try {
      const attachments=await prepareRequirementImages(draftImages,imageDescriptions);
      if(pendingQuestionSubmission!==preparation || context!==projectContext)return;
      if(!allowRequirementAction())return;
      if(!isCurrent()) {statusLine(getTranslation().locale==='zh-CN'?'题目已更新，请刷新后核对当前问题。':'These questions have changed. Refresh to see the current questions.');return;}
      if(attachments.images.some(image=>!attachments.imageDescriptions.some(description=>description.imageId===image.id))){
        statusLine(getTranslation().locale==='zh-CN'?'请为每张新附的图片补充说明。':'Add a short description of what we should notice in each attached image.');return;
      }
      const previous=readPending(getProject());
      const payload={...fields,...(attachments.images.length?attachments:{})};
      const same=previous?.answers && (previous.intakeHash??previous.questionnaireHash)===hash;
      if(same){
        // Recover a lost response before deciding whether these edits need a new request.
        const accepted=await recoverAnswer(getProject(),previous);
        if(accepted!==false || context!==projectContext || !isCurrent())return;
      }
      // Transfer the preparation lock directly to the request lock.
      pendingQuestionSubmission=null;
      const done=await submit(same && JSON.stringify(previous.answers)===JSON.stringify(fields.answers) &&
        JSON.stringify(previous.images)===JSON.stringify(payload.images) && JSON.stringify(previous.imageDescriptions)===JSON.stringify(payload.imageDescriptions)?previous:payload);
      if(done&&context===projectContext){intakeAnswers.delete(hash);questionDrafts.delete(hash);positions.delete(hash);persistDraft();}
    } catch(error) {if(context===projectContext)statusLine(error.message);}
    finally {
      if(pendingQuestionSubmission===preparation)pendingQuestionSubmission=null;
      if(context===projectContext&&!activeSubmission&&!pendingQuestionSubmission)send.disabled=false;
      syncRequirementActions();
    }
  }

  function appendSuggestion(suggestion, target = null) {
    const draft = textarea.value;
    const next = `\n${draft}\n`.includes(`\n${suggestion}\n`) ? draft :
      draft + (draft && !draft.endsWith('\n') ? '\n' : '') + suggestion;
    const problem = submissionSourceProblem({text:next, materials:extraMaterials});
    if (problem) { statusLine(problem); return false; }
    if (target) setReference(target, {intent:'feedback', persist:false});
    textarea.value = next;
    persistDraft();
    textarea.focus?.();
    return true;
  }

  function appendFeedbackDraft({reference:target, text}) {
    if (!target || !text?.trim() || !allowRequirementAction() || activeSubmission || pendingQuestionSubmission ||
        !getProject() || target.projectId !== getProject() || mountedProject !== getProject() ||
        !matchesWorking({revision:target.workingRevision,hash:target.workingHash}) || !isCurrentReference?.(target)) return false;
    // Preserve a selection, quoted question, attachment or earlier reference already being edited.
    const different = reference && (Object.keys(reference).length !== Object.keys(target).length ||
      Object.keys(reference).some(key=>reference[key] !== target[key]));
    if (different || !['feedback','requirements'].includes(intent.value)) {
      statusLine(getTranslation().locale === 'zh-CN' ? '请先处理草稿中已有的引用或问题。' : 'Finish the existing reference or question first.');
      return false;
    }
    const added = appendSuggestion(text.trim(),target);
    if (added) statusLine(getTranslation().locale === 'zh-CN' ? '已写入草稿，检查后再发送。' : 'Added to your draft. Review before sending.');
    return added;
  }

  function optionalQuestions(turn) {
    const gaps = turn.workflowAnalysis?.analysis?.gaps;
    if (turn.status !== 'prototype' || !Array.isArray(gaps)) return null;
    const present = value => typeof value === 'string' && value.trim().length > 0;
    const questions = gaps.filter(gap => gap?.required === false && present(gap.id) && present(gap.question));
    if (!questions.length) return null;
    const t = getTranslation(), zh = t.locale === 'zh-CN';
    const basis = turn.orchestrationInstallation?.working, owner = getProject();
    const blocked = () => !owner || owner !== getProject() || !matchesWorking(basis) || Boolean(reference) || intent.value !== 'requirements';
    const panel = node('details', '', 'studio-optional-questions');
    panel.append(node('summary', zh ? `可选补充 · ${questions.length} 个问题` : `Optional decisions · ${questions.length}`));
    panel.append(node('p', matchesWorking(basis)
      ? (zh ? '可以先试用。点击建议会填入草稿，编辑后再发送。' : 'Try the prototype first, or add a suggestion to your draft. Edit it before sending.')
      : (zh ? '这些问题对应较早的版本，仅供回看。' : 'These questions refer to an earlier version.'), 'hci-muted'));
    for (const gap of questions) {
      const group = node('section');
      group.append(node('strong', t.narrative(gap.question)));
      for (const option of Array.isArray(gap.options) ? gap.options : []) {
        if (!present(option?.id) || !present(option.label) || !present(option.text)) continue;
        const suggestion = option.text.trim();
        const add = requirementButton(t.narrative(option.label), () => appendSuggestion(suggestion), blocked);
        add.title = suggestion;
        group.append(add);
      }
      panel.append(group);
    }
    return panel;
  }

  function renderStoryQuestions(card) {
    if (card?.schema !== 'aisep-authored-story-questions/1' || !Array.isArray(card.questions)) return null;
    const questions = card.questions.filter(question => typeof question?.text === 'string' && Array.isArray(question.options));
    if (!questions.length) return null;
    const panel = node('section', '', 'studio-feedback-scope studio-initial-intake');
    panel.setAttribute('data-testid', 'studio-story-question-card');
    panel.setAttribute('aria-label', 'Design draft questions');
    panel.append(node('small', 'Design draft', 'hci-muted'), node('strong', 'Questions'));
    for (const question of questions) {
      const group = node('fieldset', '', 'studio-question-card');
      group.append(node('legend', question.text));
      const supplied = question.options.filter(option => typeof option?.id === 'string' && typeof option.label === 'string');
      const options = [...supplied, {id: '__ai__', label: 'Let AI decide'}, {id: '__other__', label: 'Other'}];
      const list = node('div', '', 'studio-question-options');
      list.setAttribute('role', 'list');
      for (const option of options) {
        const item = node('div', '', 'studio-question-option');
        item.setAttribute('role', 'listitem');
        item.setAttribute('style', 'cursor: default');
        item.append(node('span', option.label));
        list.append(item);
      }
      group.append(list);
      const draft = supplied.find(option => option.id === question.draftChoiceId);
      if (draft) group.append(node('small', 'Draft choice', 'hci-muted'), node('p', draft.text || draft.label, 'requirement-message'));
      panel.append(group);
    }
    return panel;
  }

  function renderClarification(clarification, turn) {
    const tr=(cn,en)=>getTranslation().locale==='zh-CN'?cn:en;
    const panel = node('section', '', 'studio-feedback-scope studio-clarification');
    if (clarification.code === 'IMAGE_EVIDENCE_DESCRIPTION_REQUIRED') {
      panel.append(node('strong',tr('图片中哪些内容需要体现？','What should we notice?')),node('p',tr('请按图片补充要求。系统将以你的文字说明为准。','Describe each image. We will use your text as the requirement.')));
      const descriptions = [];
      for (const image of clarification.images ?? []) {
        const label = node('label', image.name); const input = node('textarea'); input.rows = 3; input.required = true;
        input.value = imageDescriptions.get(image.id) ?? '';
        input.addEventListener('input', () => {imageDescriptions.set(image.id, input.value);persistDraft();});
        label.append(input); panel.append(label); descriptions.push({image, input});
      }
      panel.append(requirementButton(getTranslation().ui('intake.submit'), async () => {
        const missing = descriptions.find(({input}) => !input.value.trim());
        if (missing) { missing.input.focus(); return; }
        await submit({text: turn.text, topic: turn.topic, intent: turn.intent || 'requirements', materials: (turn.materials ?? []).map(({name,text,knowledgeSelection})=>({name,text,
          ...(knowledgeSelection?{knowledgeSelection:structuredClone(knowledgeSelection)}:{})})),
          reference:turn.reference ?? null,images: turn.images ?? [], imageDescriptions: [...(turn.imageDescriptions ?? []).filter(item=>!descriptions.some(({image})=>image.id===item.imageId)),
            ...descriptions.map(({image, input}) => ({imageId: image.id, evidenceHash: image.evidenceHash, text: input.value}))]});
      }));
      return panel;
    }
    // Ordinary feedback is grounded on the server. This card is a short business
    // question about which declared area the turn changes, not a technical object
    // picker, and the typed confirmation keeps the server-side scope contract.
    panel.append(node('strong',tr('你想修改哪一项？','Which part should change?')));
    if (clarification.question !== turn.result?.message) panel.append(node('p', getTranslation().narrative(clarification.question)));
    const scopeKinds = {action: 'Action', query: 'View', entity: 'Record', field: 'Field', role: 'Role',
      hole: 'Rule to decide', decision: 'Decision', scenario: 'Scenario', step: 'Step', presentation: 'Display'};
    if (!matchesWorking(clarification.working)) {
      panel.append(node('p', 'The requirements have changed. Select the part you want to change in the current version.', 'hci-muted'));
      return panel;
    }
    const options = node('div', '', 'studio-feedback-options'),extra=node('details');
    extra.append(node('summary',tr('更多匹配项','More matches')));
    for (const candidate of clarification.candidates ?? []) {
      if (!candidate.reference || !candidate.objectId) continue;
      const option = requirementButton(candidate.label || candidate.objectId, () => {
        if (!matchesWorking(clarification.working)) {
          statusLine('The requirements have changed. Select the part you want to change again.');
          return;
        }
        if (textarea.value.trim() && textarea.value !== turn.text) {
          statusLine(tr('输入框里还有草稿，请先处理草稿。','You have an unfinished message. Send it or clear it before returning to this question.'));
          return;
        }
        textarea.value = turn.text;
        topic.value = turn.topic;
        extraMaterials = (turn.materials ?? []).filter(material => material?.name && material?.text);
        draftImages=structuredClone(turn.images ?? []);
        for(const description of turn.imageDescriptions ?? [])imageDescriptions.set(description.imageId,description.text);
        renderImageDrafts();
        renderMaterials();
        setReference({...candidate.reference, quote: candidate.reference.quote || candidate.label || candidate.objectId}, {intent: 'feedback'});
        textarea.focus();
        persistDraft();
      });
      const row = node('div', '', 'studio-feedback-option');
      row.append(option);
      const kind = scopeKinds[candidate.objectKind];
      if (kind) row.append(node('small', kind, 'hci-muted'));
      (options.childElementCount<3?options:extra).append(row);
    }
    if(extra.childElementCount>1)options.append(extra);
    if (options.childElementCount) panel.append(options);
    else panel.append(node('p', tr('请在对话中写清要修改的部分再发送。','Tell us which part you want to change, then send your feedback again.'), 'hci-muted'));
    return panel;
  }

  function renderRelatedScope(card) {
    const panel = node('section', '', 'studio-feedback-scope studio-initial-intake');
    panel.setAttribute('data-testid', 'studio-related-scope-card');
    panel.append(node('strong', 'Update related requirements'));
    const targets = (card.targets ?? []).map(({kind,parentId,id,objectHash}) => ({kind,...(parentId ? {parentId} : {}),id,objectHash}));
    const targetKey = target => JSON.stringify([target?.kind,target?.parentId ?? null,target?.id]);
    const targetHashes = new Map(targets.map(target => [targetKey(target),target.objectHash]));
    const confirmed = turns.some(turn => {
      const confirmation = turn.scopeConfirmation;
      if (turn.feedbackRequestId !== card.requestId || confirmation?.scopeHash !== card.scopeHash ||
        !Array.isArray(confirmation.targets) || confirmation.targets.length !== targets.length || targetHashes.size !== targets.length) return false;
      const actualKeys = new Set(confirmation.targets.map(targetKey));
      return actualKeys.size === targets.length && confirmation.targets.every(target =>
        targetHashes.has(targetKey(target)) && targetHashes.get(targetKey(target)) === target?.objectHash);
    });
    const list = node('ul');
    for (const target of card.targets ?? []) {
      const item = node('li');
      item.append(node('strong', target.label || target.id), node('small', ` · ${target.kind} · ${target.parentId ? `${target.parentId} › ` : ''}${target.id}`, 'hci-muted'),
        node('p', target.reason, 'hci-muted'));
      list.append(item);
    }
    panel.append(list);
    if (confirmed) {
      panel.append(node('p', 'These related requirements can be included. You will review the proposed changes before applying them.', 'hci-muted'));
      return panel;
    }
    panel.append(node('p', 'This change also affects the requirements above. Continue to include them in the proposal; nothing is applied yet.', 'hci-muted'));
    const context = projectContext;
    const blocked = () => context !== projectContext || card.projectId !== getProject() || !matchesWorking(card.working) || card.status !== 'awaiting_confirmation';
    if (card.projectId !== getProject()) panel.append(node('p', 'This request belongs to another project. Open that project to continue.', 'hci-muted'));
    else if (!matchesWorking(card.working)) panel.append(node('p', 'The requirements have changed. Send your feedback again for the current version.', 'hci-muted'));
    panel.append(requirementButton('Continue', () => submit({intent:'confirm-feedback',feedbackRequestId:card.requestId,expectedRevision:card.revision,
      scopeConfirmation:{scopeHash:card.scopeHash,targets}}), blocked));
    return panel;
  }

  function renderImpact(impact) {
    const t = getTranslation();
    const labels = new Map([...(impact.writable ?? []), ...(impact.dependencies ?? []), impact.target]
      .filter(Boolean).map(entry => [entry.objectId, t.narrative(entry.label) || entry.objectId]));
    const section = node('section', '', 'studio-feedback-scope');
    if (impact.target) section.append(node('strong', `${t.locale==='zh-CN'?'涉及':'Affects'} · ${t.narrative(impact.target.label) || impact.target.objectId}`));
    const detail = node('details');
    detail.append(node('summary', t.locale==='zh-CN'?'影响范围':'What this affects'));
    for (const [label, items] of [[t.locale==='zh-CN'?'可能修改的需求':'Requirements that may change', impact.writable], [t.locale==='zh-CN'?'相关需求':'Related requirements', impact.dependencies]]) {
      if (!items?.length) continue;
      detail.append(node('h4', label));
      const list = node('ul');
      for (const item of items) list.append(node('li', [t.narrative(item.label) || item.objectId, t.term('reason', impactReason(item.reason))].filter(Boolean).join(' · ')));
      detail.append(list);
    }
    section.append(detail);
    if (impact.changes?.length) {
      section.append(node('h4', 'Proposed changes'));
      const list = node('ul');
      for (const change of impact.changes) list.append(node('li', `${t.term('change', change.kind)} ${labels.get(change.objectId) || change.objectId}`));
      section.append(list);
    }
    return section;
  }

  function stopClock(){
    if(!clock)return;
    clearInterval(clock.timer);clock=null;
  }
  function startClock(id,key,start=Date.now(),local=false){
    stopClock();
    const owner=getProject(),current=clock={id,key,start,local};
    let reading=false,lastPoll=0;
    current.timer=setInterval(async()=>{
      if(clock!==current||getProject()!==owner)return;
      const now=Date.now(),locale=getTranslation().locale;
      if(current.time)current.time.textContent=workTime(Math.max(0,now-start),locale,true);
      if(local||reading||now-lastPoll<1250||!owner||now-start<750)return;
      reading=true;lastPoll=now;
      try{
        const response=await api(endpoint(owner)+'?progress='+encodeURIComponent(id));
        if(clock!==current||getProject()!==owner)return;
        const step=response?.steps?.at(-1);
        if(step&&current.label){current.key=step.key;current.label.textContent=phaseLabel(step.key,locale);}
      }catch{/* Progress is advisory. The original submission owns the result. */}
      finally{reading=false;}
    },250);
    current.timer?.unref?.();
  }
  function liveWork(parent){
    const locale=getTranslation().locale;
    const item=node('div','','studio-work-live');
    clock.label=node('span',phaseLabel(clock.key,locale));clock.time=node('time',workTime(Date.now()-clock.start,locale,true));
    clock.time.setAttribute('aria-live','off');item.append(clock.label,clock.time);parent.append(item);
  }
  function workReceipt(body,turn,locale,lines=turnSummary(turn,locale)){
    let ms=turnDuration(turn);
    if(turn.requestId&&turn.finishedAt){
      const key=`aisep.wait:${getProject()}:${turn.requestId}:${turn.finishedAt}`;
      try{const client=sessionStorage.getItem(key);if(client&&Number.isFinite(+client)&&+client>=0)ms=+client;}catch{}
    }
    if(ms===null)return;
    const zh=locale==='zh-CN',elapsed=workTime(ms,locale);
    const value=zh?`用时 ${elapsed}`:`Took ${elapsed}`;
    if(!lines.length){body.append(node('small',value,'studio-work-time'));return;}
    const details=node('details','','studio-work-receipt');
    details.append(node('summary',value+(zh?' · 查看过程':' · View work')));
    const list=node('ul');for(const line of lines)list.append(node('li',line));
    details.append(list);body.append(details);
  }
  // A local comparison has no accepted turn yet. Keep the draft and temporary
  // transcript together until the user applies or discards the preview.
  function beginPreview(text,time,phase){
    const current=previewTurn={text,createdAt:time?.createdAt??new Date().toISOString()};
    if(textarea.value===text){textarea.value='';persistDraft();}
    startClock('preview',phase??'preview',Date.now(),true);statusLine('');render();log.scrollTop=log.scrollHeight;
    return {finish(message,lines){
      if(current!==previewTurn)return;
      stopClock();Object.assign(current,{message,lines,finishedAt:time?.finishedAt??new Date().toISOString()});render();log.scrollTop=log.scrollHeight;
      return {createdAt:current.createdAt,finishedAt:current.finishedAt};
    },clear(restore){
      if(current!==previewTurn)return;
      if(clock?.local)stopClock();previewTurn=null;statusLine('');
      if(restore&&!textarea.value){textarea.value=text;persistDraft();}
      render();
    }};
  }
  function render() {
    const t = getTranslation();
    const owner = getProject();
    syncSelectionNote();
    const traceRequests = new Set(turns.filter(turn => turn.orchestrationAvailable === true).map(turn => turn.requestId));
    for (const [requestId, trace] of agentTraces) {
      if (traceRequests.has(requestId)) continue;
      agentTraces.delete(requestId);
      trace.dispose();
    }
    const active = document.activeElement;
    const pendingTurn=questionTurn(turns,getWorking?.());
    if(!pendingTurn?.result?.intake && !pendingTurn?.result?.clarification?.questions)canvas?.onChoice?.(null);
    const priorCard=active?.closest?.('.studio-clarification');
    const focused=priorCard && {turn:priorCard.closest('article')?.id,question:active.closest('fieldset')?.dataset.id,
      option:active.dataset.optionId,image:active.dataset.imageId,editor:active.tagName==='TEXTAREA',start:active.selectionStart,end:active.selectionEnd};
    requirementActions.clear();
    // Studio provides independent hosts. Other workbenches still render in the log.
    if (canvas) {
      canvas.actions.replaceChildren();
      canvas.notes.replaceChildren();
      canvas.traces.replaceChildren();
    }
    for(const element of Array.from(log.children)) if(element.dataset.testid!=='project-understanding' && !element.dataset.runId && !element.dataset.engineeringMessage && element!==workflowHost && element!==statusNotice)element.remove();
    const appliedFeedback=canvas?getAppliedFeedback():[];
    for (const turn of turns) {
      // An identical resubmission on the same base can resolve an unanswered
      // target prompt. Render it once with the actual outcome. Preserve the log.
      const clarification=turn.result?.clarification;
      if(turn.status==='clarification' && clarification?.code==='FEEDBACK_TARGET_REQUIRED' && !turn.reference &&
         !turn.materials?.length&&!turn.images?.length&&!turn.answers?.length&&!clarification.candidates?.length &&
         appliedFeedback.some(m=>m.previousHash && m.previousHash===clarification.working?.hash && m.text===turn.text && m.at>=turn.createdAt))continue;
      const entry = node('article', '', 'requirement-turn');
      entry.id = `turn-${turn.requestId}`;
      entry.dataset.messageId = turn.requestId;
      entry.dataset.conversationTime = turn.createdAt || '';
      const work = canvas ? node('section','','studio-turn-work') : entry;
      const notes = canvas ? node('section','','studio-turn-notes') : entry;
      if(!canvas) entry.append(node('small', turn.topic, 'hci-muted'));
      const messageText = typeof turn.text === 'string' ? turn.text : '';
      const kind=questionKind(turn);
      if (messageText.trim() && !(canvas && ['adopt','application-environment','confirm-intake','confirm-feedback'].includes(turn.intent))) {
        entry.append(node('p', messageText, 'requirement-message'));
      }
      for (const file of turn.materials ?? []) entry.append(node('small', file.name, 'hci-muted'));
      for (const image of turn.images ?? []) entry.append(renderImagePreview(image));
      const ref = turn.reference;
      if (ref?.quote || ref?.objectId || ref?.presentation) {
        const quote = node('blockquote', canvas?.recordLabel?.(ref) ?? referenceDisplayLabel(ref));
        if (!canvas && ref.messageId) quote.append(button('Locate original source', () => {
          const target = document.getElementById(`turn-${ref.messageId}`);
          target?.querySelector('.requirement-message-detail')?.setAttribute('open', '');
          target?.scrollIntoView({block: 'nearest'});
        }));
        appendReferenceLocation(canvas?notes:quote, ref);
        entry.append(quote);
      }
      const result = turn.result;
      if(canvas && turn.status==='running' && clock?.id===turn.requestId){
        const body=node('div','','agent-body');body.append(node('span','AISEP','agent-name'));liveWork(body);entry.append(body);
      }
      if (!canvas && turn.status === 'running') entry.append(node('p', 'Updating the requirements and checking the prototype…', 'hci-muted'));
      if (result) {
        const agent = node('div', '', 'requirement-agent');
        const body = node('div', '', 'agent-body');
        body.append(node('span', 'AISEP', 'agent-name'));
        const plan = turn.status==='prototype' && result.meta?.collection;
        const process = turn.status==='prototype' && result.meta?.process;
        const localApp = result.proposal?.operation==='application-environment' && result.authoring?.source==='deterministic-direct-compiler';
        const concise = canvas && (canvas.reply?.(turn) ?? studioReply(turn,t.locale,text=>t.narrative(text)));
        if(canvas&&(concise||kind))workReceipt(kind?entry:body,turn,t.locale);
        if (canvas && concise) {
          const gap=result.unimplemented;
          const reply=gap ? node('div') : body;
          reply.append(node('p',concise,'requirement-reply'));
          if(gap){
            reply.dataset.kernelUnimplemented='true';
            if(gap.quotes.length>1 || gap.quotes[0]?.length>96){
              const details=node('details','','studio-message-details');
              details.append(node('summary',t.locale==='zh-CN'?`查看 ${gap.quotes.length} 处原话`:`View original requests (${gap.quotes.length})`));
              for(const text of gap.quotes)details.append(node('p',text,'requirement-reply'));
              reply.append(details);
            }
            body.append(reply);
          }
        }
        if (plan) {
          const zh=t.locale==='zh-CN';
          const detail=node('details','','studio-message-details');
          detail.append(node('summary',zh?'查看首版规则':'First version rules'));
          const list=node('ul','','studio-collection-summary');
          for(const f of plan.fields) {
            const parts=[f.label,f.required?(zh?'必填':'Required'):(zh?'选填':'Optional')];
            if(f.kind==='money')parts.push(zh?'按元输入，精确到分':'Two decimal places');
            if(f.kind==='date')parts.push(zh?'日期':'Date');
            if(f.kind==='choice')parts.push(f.options.join(' / '));
            if(f.min!==undefined)parts.push((zh?'最小值 ':'Min ')+(f.kind==='money'?f.min/100:f.min));
            if(f.max!==undefined)parts.push(f.kind==='text'?(zh?`最多 ${f.max} 字`:`${f.max} characters max`):(zh?'最大值 ':'Max ')+(f.kind==='money'?f.max/100:f.max));
            list.append(node('li',parts.join(' · ')));
          }
          if(plan.states.length)list.append(node('li',(zh?'状态 · ':'Status · ')+plan.states.join(' / ')));
          if(plan.calculation)detail.append(node('p',`${plan.calculation.label} = ${plan.calculation.display}`,'studio-formula-note'));
          const states=plan.states;
          const help=plan.calculation?(zh?'试着固定一次结果，再改一个数字看差额。':'Pin a result, then change a number to compare the difference.'):
            plan.layout==='board' && plan.drag===false?(zh?'添加一张卡，用状态菜单换列。':'Add a card and use the status menu to change columns.'):
            plan.layout==='board' && states.length>2?(zh?`试试从「${states[0]}」直接拖到「${states.at(-1)}」。现在允许跳过中间步骤。`:
              `Try dragging a card from “${states[0]}” to “${states.at(-1)}”. You can currently skip intermediate steps.`):
            (zh?'先添加一条记录，试试是否符合你的流程。':'Try adding a record to see how the workflow fits.');
          detail.append(list);
          if (canvas) notes.append(detail);
          else body.append(node('p',help,'requirement-reply'),detail);
        } else if (process && !canvas) {
          const zh=t.locale==='zh-CN';
          const help={
            approval:zh?'试试门槛上下两笔申请，再切换角色办理。':'Try requests on both sides of the threshold, then switch roles to process them.',
            receiving:zh?'收货后试试重发同一张回执，再做质检。':'Try resending the same receipt, then inspect the delivery.',
            loan:zh?'提交一笔借用，比较借出和归还前后的余量。':'Submit a request, then compare availability before and after issue and return.',
            workflow:zh?'选一张单据，按提示切换角色继续办理。':'Pick a record and switch roles to try the next step.',
          };
          body.append(node('p',help[process.kind]??t.narrative(result.summary),'requirement-reply'));
        } else if (localApp) {
          work.dataset.localAppProposal=turn.requestId;
          const zh=t.locale==='zh-CN';
          const proposalHost=canvas ? work : body;
          const replacing=Boolean(result.proposal.replaces);
          proposalHost.append(node('h3',replacing?(zh?'更新后的应用方案':'Updated app proposal'):(zh?'应用方案':'App proposal'),'requirement-lead'),
            node('p',replacing?(zh?'已按当前操作更新。沿用原来的电脑浏览器应用和 SQLite 数据库，原型试填不会写入正式数据。采用后还需确认生成。':'The updated operations use the existing desktop web app and SQLite database. Trial data stays in the prototype. Review before building.'):zh?'在电脑浏览器中使用，按角色登录。正式应用从空库开始，试用数据留在原型。采用后还需确认生成。':'Desktop browser, role-based sign-in and a new SQLite database. Trial data stays in the prototype. Review the updated scope after adoption, then confirm to build.','requirement-reply'));
          const details=node('details','','studio-message-details');
          details.append(node('summary',zh?'查看应用方案明细':'App proposal details'),node('pre',JSON.stringify(result.proposal.contract,null,2),'hci-pre'));
          proposalHost.append(details);
        } else if (canvas && result.summary && result.summary!==concise && !process && !result.intake && turn.status!=='prototype') {
          const details=node('details','','studio-message-details');
          details.append(node('summary',t.locale==='zh-CN'?'初步理解':'Initial interpretation'),node('p',t.narrative(result.summary),'requirement-reply'));
          notes.append(details);
        } else if (!canvas && result.summary) body.append(node('p', t.narrative(result.summary), 'requirement-lead'));
        if (!canvas && !localApp && !plan && !process && result.message && result.message !== result.summary) {
          const reply = messagePresentation(t.narrative(result.message));
          body.append(node('p', reply.preview, 'requirement-reply'));
          if (reply.collapsed) {
            const detail = node('details', '', 'studio-message-details');
            detail.append(node('summary', t.locale==='zh-CN'?'查看完整回复':'Read full response'), node('p', reply.full, 'requirement-reply'));
            body.append(detail);
          }
        }
        agent.append(node('span', 'A', 'agent-avatar'), body);
        if (canvas ? concise : result.intake?.questions?.[0]?.id!=='approval-equality') entry.append(agent);
        const authoredStory = turn.artifactOrigin === 'authored-requirement-target' && turn.status === 'note';
        if (authoredStory) {
          const questions = renderStoryQuestions(result.storyQuestions);
          if (questions) work.append(questions);
        } else {
          if(kind){
            const receipt=receiptFor(turn,turns);
            if(receipt)renderAnswers(turn,receipt,entry,notes,t);
            else if(turn===pendingTurn){
              const panel=['intake','feedback'].includes(kind)?renderQuestions(turn):renderClarification(result.clarification,turn);
              panel.dataset.clarification='true';entry.append(panel);
            }else if(turn===turns.at(-1) && !result.intake?.confirmedByRequestId){
              entry.append(node('p',t.locale==='zh-CN'?'需求版本已更新，请按当前版本重新说明。':'Requirements changed. Send your feedback for the current version.','hci-muted'));
            }
          }
          const optional = optionalQuestions(turn);
          if (optional) notes.append(optional);
          if (result.scopeProposal?.schema === 'aisep-feedback-structural-scope/1') work.append(renderRelatedScope(result.scopeProposal));
          if (result.impact?.schema === 'aisep-hci-feedback-impact/1') notes.append(renderImpact(result.impact));
          if (result.repaired) notes.append(node('small', `The issue was corrected. Check ${result.attempts.length} passed.`));
        }
        const blockers = result.blockers ?? [];
        const diagnostics = result.validation?.diagnostics ?? result.diagnostics ?? [];
        const failedAttempts = (result.attempts ?? []).filter(attempt => attempt.diagnostics?.length);
        const diagnosticText = item => [t.term('reason', item.code), item.path, t.narrative(item.message)].filter(Boolean).join(' · ');
        if (blockers.length || diagnostics.length || failedAttempts.length) {
          const panel = node('details');
          if(!canvas && turn.status==='blocked' && blockers.length && !result.summary && !result.message)
            work.append(node('p',t.narrative(blockers[0].message) || t.term('reason',blockers[0].code),'studio-review-blocker'));
          panel.append(node('summary', t.locale==='zh-CN'?'查看检查详情':'View check details'), ...blockers.map(item => node('p', diagnosticText(item))));
          if (failedAttempts.length) {
            for (const [index, attempt] of failedAttempts.entries()) {
              const group = node('details');
              group.append(node('summary', `Check attempt ${attempt.n ?? attempt.attempt ?? index + 1} (${attempt.diagnostics.length} issues)`),
                ...attempt.diagnostics.map(item => node('p', diagnosticText(item))));
              panel.append(group);
            }
          } else panel.append(...diagnostics.map(item => node('p', diagnosticText(item))));
          notes.append(panel);
        }
      }
      if (turn.status === 'blocked' && result?.retryable && (turn.retryCount ?? 0) < 2) {
        const label=turn.answers?.length?(t.locale==='zh-CN'?'重新分析回答':'Retry analysis'):(t.locale==='zh-CN'?'重新发送':'Try this message again');
        work.append(requirementButton(label, () => submit({requestId: turn.requestId, retry: true})));
      }
      if (turn.status === 'candidate' && !turns.some(receipt => receipt.status === 'adopted' && receipt.result?.candidateId === turn.requestId)) {
        if (canvas && !work.dataset.localAppProposal) work.prepend(node('h3',t.locale==='zh-CN'?'待核对的修改':'Proposed changes'));
        const ioChoices=result.proposal?.operation==='application-environment' ? result.proposal.ioBasis?.choices??[] : [];
        const ioReviewKey=JSON.stringify([turn.requestId,result.proposalHash,result.proposal?.ioBasis]);
        if(!applicationIoReviews.has(ioReviewKey))applicationIoReviews.set(ioReviewKey,new Set());
        const reviewedIo=applicationIoReviews.get(ioReviewKey);
        if(ioChoices.length){
          const panel=node('section','','requirement-candidate-details');
          panel.append(node('h4','Suggested engineering choices'),node('p','Check each suggestion and the source it uses. A suggestion may go beyond what the source explicitly says.','hci-muted'));
          for(const choice of ioChoices){
            const binding=result.proposal.contract?.ioBindings?.find(binding=>binding.id===choice.bindingId);
            const group=node('div');
            group.append(node('strong',choice.bindingId),node('p',binding?.purpose??''),node('p',choice.rationale));
            for(const anchor of choice.anchors??[]){
              group.append(node('small',`${anchor.operationId} · ${anchor.semanticPlanId} · ${anchor.mapping?.slot} ${anchor.mapping?.path} · ${(anchor.obligationIds??[]).join(', ')}`));
              for(const span of anchor.sourceSpans??[]){
                group.append(node('small',`${span.sourceId} [${span.start}, ${span.end})`),node('blockquote',span.text));
              }
            }
            const label=node('label'),checkbox=node('input');checkbox.type='checkbox';checkbox.dataset.ioBasisReview=choice.bindingId;
            checkbox.checked=reviewedIo.has(choice.bindingId);
            checkbox.addEventListener('change',()=>{if(checkbox.checked)reviewedIo.add(choice.bindingId);else reviewedIo.delete(choice.bindingId);syncRequirementActions();});
            label.append(checkbox,node('span','I have reviewed this suggestion and its source.'));
            group.append(label);panel.append(group);
          }
          work.append(panel);
        }
        const diff = result.preview?.diff ?? [];
        const environmentReplacements = result.proposal?.operation === 'application-environment'
          ? (result.changes ?? []).filter(change => change.kind === 'environment-source-replacement' && change.before?.contract && change.after?.contract) : [];
        if (diff.length || environmentReplacements.length) {
          const count = diff.length || environmentReplacements.length;
          if (!canvas || !work.dataset.localAppProposal) work.append(node('p', t.locale==='zh-CN'?`共 ${count} 项修改，请核对后采用。`:`${count} proposed ${count === 1 ? 'change' : 'changes'}. Review before applying.`, 'hci-muted'));
          const details = node('details', '', 'requirement-candidate-details');
          details.append(node('summary',t.locale==='zh-CN'?'修改详情':'Change details'));
          for (const change of diff) details.append(node('p', t.narrative(change.summary ?? change.label ?? change.path ?? ''), 'hci-muted'));
          for (const change of environmentReplacements) {
            for (const [label, snapshot] of [['Current environment', change.before], ['Proposed environment', change.after]]) {
              const contract = node('details');
              contract.append(node('summary', label), node('p', `${snapshot.sourceId}\n${snapshot.sourceHash}`, 'hci-pre'),
                node('pre', JSON.stringify(snapshot.contract, null, 2), 'hci-pre'));
              details.append(contract);
            }
          }
          work.append(details);
        }
        const working = getWorking();
        const basis = result.generation ?? result.preview?.generation;
        const stale = Boolean(result.impact?.working && !matchesWorking(result.impact.working) || working && basis && (
          (basis.workingRevision != null && basis.workingRevision !== working.revision) ||
          (basis.workingHash && basis.workingHash !== working.hash)));
        if (canvas && !stale && result.proposal?.operation==='application-environment') work.dataset.pendingApplication='true';
        if (stale) work.append(node('p', 'This proposal is for an earlier version and can no longer be applied. Its details are still available.', 'hci-muted'));
        work.append(button(t.locale==='zh-CN'?'预览修改':'View proposed changes', () => root.dispatchEvent(new CustomEvent('requirements-candidate', {bubbles: true, detail: turn}))));
        const adoption = (text, fields = {}) => {
          const reviewed = ['structural-evolution', 'application-environment'].includes(result.proposal?.operation)
            ? {reviewedChanges: (result.changes ?? []).map(change => change.id)} : {};
          return requirementButton(text, () => submit({text, topic: turn.topic, intent: 'adopt', candidateId: turn.requestId, ...reviewed, ...fields}),
            ()=>!working || stale || ioChoices.some(choice=>!reviewedIo.has(choice.bindingId)));
        };
        const adopt = adoption(result.proposal?.operation==='application-environment' ? (t.locale==='zh-CN'?'采用应用方案':'Adopt app proposal') : (t.locale==='zh-CN'?'采用修改':'Apply changes'));
        if(canvas)adopt.classList.add('primary');
        work.append(adopt);
        if (result.guardRepairAvailable) work.append(adoption('Apply the fix and keep the current policy', {preserveCurrentPolicy: true}));
      }
      if (owner && traceRequests.has(turn.requestId)) {
        const requestId = turn.requestId;
        let trace = agentTraces.get(requestId);
        if (!trace) {
          const context = projectContext;
          trace = createAgentTracePanel({api, url: `${endpoint(owner)}/${encodeURIComponent(requestId)}/orchestration`,
            projectId: owner, requestId, make: node,
            isCurrent: () => context === projectContext && owner === getProject() && agentTraces.get(requestId) === trace});
          agentTraces.set(requestId, trace);
        }
        trace.update(turn, t.locale);
        (canvas?.traces ?? entry).append(trace.element);
      }
      if (canvas) {
        if (notes.childElementCount) canvas.notes.append(notes);
        if (work.childElementCount) {
          work.dataset.requestId=turn.requestId;
          const pending=work.querySelector('button,input,textarea,select');
          (pending ? canvas.actions : canvas.notes).append(work);
        }
      }
      if (!canvas || entry.childElementCount) log.append(entry);
    }
    // Read-only projection. Do not fabricate a conversation turn, pending question
    // or user approval from a local preview. Unapplied drafts stay in the composer.
    for(const message of appliedFeedback){
      const entry=node('article','','requirement-turn');
      entry.dataset.messageId=message.id;
      entry.dataset.conversationTime=message.at||'';
      const reply=node('div','','requirement-agent'),body=node('div','','agent-body');
      const zh=t.locale==='zh-CN';
      body.append(node('span','AISEP','agent-name'));
      const adjustment=message.adjustment&&adjustmentReply(message.adjustment,t.locale);
      if(adjustment||message.publication||message.form||message.repeat||message.transaction||message.capacity||message.design||message.visual||message.reframe||message.recheck||message.rate||message.inTransit||message.activity){
        const {limit,parent}=message.capacity??{};
        let time;try{time=JSON.parse(sessionStorage.getItem('aisep.elapsed:'+message.candidateId));}catch{}
        if(time)workReceipt(body,time,t.locale,[zh?'在副本中核对变更。用时不含等待你确认的时间。':'Checked the change in a copy. Time excludes your review.']);
        if(message.publication){
          const p=message.publication;
          if(p.answer)body.append(node('p',p.answer,'studio-answer-line'));
          const reply=p.type==='reviewedPost'?(zh?`${p.reviewer}的新内容也要先审核，允许本人审核。`:'New reviewer posts also require approval. Self-approval is allowed.'):p.type==='immediate'?(zh?'已改为发出后立即可见。管理权限还需明确。':'Posts are visible immediately. Management permissions remain open.'):
            p.type==='direct'?(zh?`${p.reviewer}的新内容直接可见，原有记录保留原状态。`:`New posts by ${p.reviewer} are visible immediately. Prior entries keep their status.`):
              (zh?`已采用先审后发。${p.reviewer}通过后，其他人才能看到这条内容。`:`Other users see a post after ${p.reviewer} approves it.`);
          body.append(node('p',reply,'requirement-reply'));
        }else if(message.form){
          const notes=describeCollectionRules(message.form,message.labels,zh);
          body.append(node('p',zh?'已经更新清单，原有记录都在。':'The list is updated. All prior entries remain.','requirement-reply'));
          const list=node('ul','','studio-collection-summary');for(const text of notes)list.append(node('li',text));body.append(list);
        }else if(message.inTransit){
          body.append(node('p',zh?'旧调拨都已保留。新调拨会先扣库存、记在途。对方收到货点一次「确认收货」，库存才会增加。':
            'Past transfers remain settled. New shipments leave stock on dispatch and enter the receiving site only when it confirms receipt.','requirement-reply'));
        }else if(message.reframe?.kind==='transfer'){
          body.append(node('p',zh?'现在可以按地点分别入库和调拨了。先录一笔库存，再从这行点「调拨」，两边库存和流水会一起更新。':
            'You can now check stock in at each location. Add some stock and select Transfer on its row to update the journal and balances.','requirement-reply'));
        }else if(message.reframe?.kind==='reviewForm'){
          const {editor,reviewer,approved=zh?'已通过':'Approved',item}=message.reframe;
          body.append(node('p',zh?`现在${editor}可以直接提交${item}，不用再指定个人。${reviewer}通过后会标为「${approved}」。如果退回，原提交人可以看到意见、修改后再提交。`:
            `${editor} can submit a ${item} without picking a recipient. Approval by ${reviewer} marks it “${approved}”. The original author can read any return comments, revise and resubmit.`,'requirement-reply'));
        }else if(message.recheck){
          const fields=message.recheck.join(zh?'、':', ');
          body.append(node('p',zh?`已通过的记录可以继续编辑。改动${fields}才需要重审，其他修改仍保留通过状态。`:
            `Approved entries can be edited. Only changes to ${fields} require another review. Other edits keep the approval.`,'requirement-reply'));
        }else if(message.rate){
          const {from,was,now,dayLabel}=message.rate;
          body.append(node('p',zh?`已按「${dayLabel}」确定价格。从 ${from} 起，单价由 ${was} 调为 ${now}。已经结算的记录仍用原价。`:
            `Pricing follows “${dayLabel}”. From ${from} the rate changes from ${was} to ${now}. Settled entries keep the original price.`,'requirement-reply'));
        }else if(message.repeat){
          const {verb,limit,reserve,unit}=message.repeat;
          body.append(node('p',zh?`已采用${verb}规则。每次至少预留 ${reserve} ${unit}，写明原因。超过 ${limit} 次后逐次批准。旧任务已保留。`:`Applied the retry policy. Keep ${reserve} ${unit} in reserve and record a reason. Each repeat after ${limit} needs approval. Existing jobs are preserved.`,'requirement-reply'));
        }else if(message.transaction){
          const {fee,label,start,minutes}=message.transaction;
          const duration=minutes%60?(zh?`${minutes} 分钟`:`${minutes} minutes`):(zh?`${minutes/60} 小时`:`${minutes/60} hours`);
          const rules=[fee!=null&&(zh?`新单的${label}为 ${fee} 元`:`New fee ${fee} CNY`),start&&(zh?`${start}满 ${duration}后失效`:`Expires after ${duration}`)].filter(Boolean);
          body.append(node('p',zh?`已采用。${rules.join('，')}。旧单金额不变，副本里的试填记录没有带回。`:`Applied. ${rules.join('. ')}. Existing amounts are unchanged. Preview entries stayed in the copy.`,'requirement-reply'));
        }else if(message.activity){
          const sum=typeof message.activity==='object'?(zh?message.activity.zh:message.activity.en):'';
          body.append(node('p',(sum?sum+'。':'')+(zh?'原有记录和设置均已保留。':'Existing entries and settings were preserved.'),'requirement-reply'));
        }else if(message.visual)body.append(node('p',zh?'新视图已经放在列表上方。搜索或增添记录后，它会跟着更新。':'The new view is above your list. It updates when you search or add records.','requirement-reply'));
        else if(message.design)body.append(node('p',zh?'新布局已经用上了。原来的记录和业务规则都保留了。':'The new layout is in place. Records and business rules stay unchanged.','requirement-reply'));
        else if(adjustment&&!message.capacity)body.append(node('p',adjustment,'requirement-reply'));
        else body.append(node('p',zh?`已采用新规则，每个${parent}的上限是 ${limit}。原来的记录都在，刚才在副本里试填的内容没有带回来。`:`Applied the limit of ${limit} per ${parent}. Original records stayed in place. Test entries stayed in the copy.`,'requirement-reply'));
      }else body.append(node('p',zh?'已更新原型，原有记录已保留。':'Updated the prototype and kept your records.','requirement-reply'));
      reply.append(body);entry.append(node('p',message.text,'requirement-message'),reply);log.append(entry);
    }
    if(canvas&&localDecision&&!previewTurn){
      const {hash,source,working,question}=localDecision,context=projectContext;
      const row=node('article','','requirement-turn');row.id='local-decision';
      row.append(node('p',source,'requirement-message'));
      const saved=intakeAnswers.get(hash)??new Map(),drafts=questionDrafts.get(hash)??new Map();
      intakeAnswers.set(hash,saved);questionDrafts.set(hash,drafts);
      const current=()=>context===projectContext&&hash===localDecision?.hash&&working===getWorkingHash();
      const back=()=>{localDecision=null;textarea.value=source;persistDraft();render();textarea.focus();};
      const optionLabels=localDecision.card?null:t.locale==='zh-CN'?question.options:['Immediately after posting',question.id==='reviewer-posts'?'After approval, including self-approval':'After approval'];
      const questions=localDecision.card?.questions??[{id:question.id,required:true,text:t.locale==='zh-CN'?question.text:question.id==='reviewer-posts'?'When should other users see posts by a reviewer?':'When should other users see a new submission?',
        options:question.options.map((text,i)=>({id:`answer-${i}`,text,label:optionLabels[i]}))}];
      const panel=mountClarificationCard({questions,hash,feedback:true,t,source,saved,drafts,positions,node,button:requirementButton,
        register:control=>{requirementActions.set(control,()=>!current());return control;},persist:persistDraft,preview:()=>{},
        submit:async answers=>{
          if(!current()||!answers[0]?.text||textarea.value.trim()){
            statusLine(t.locale==='zh-CN'?'项目或草稿已变化，请核对后重新发送。':'The project or draft changed. Review it before resending.');return;
          }
          if(localDecision.card){
            const {requestId,questionnaireHash,revision}=localDecision.card;
            const reply={requestId,questionnaireHash,expectedRevision:revision,answers};
            if(readyForSurface)await readyForSurface();
            if(!current()||textarea.value.trim())return;
            const expand=()=>{
              if(!current()||activeSubmission||textarea.value.trim())return;
              localDecision=null;textarea.value=[source,...answers.map(a=>a.text)].join('\n');persistDraft();render();
              continueAnalysis=true;try{form.requestSubmit();}finally{continueAnalysis=false;}
            };
            if(previewLimit(source,()=>{if(current()){localDecision=null;intakeAnswers.delete(hash);questionDrafts.delete(hash);positions.delete(hash);persistDraft();render();}},null,expand,false,reply))return;
            statusLine(t.locale==='zh-CN'?'请回到当前试用原型再提交。':'Return to the current trial to submit.');return;
          }
          const answer=answers[0].text;localDecision=null;intakeAnswers.delete(hash);questionDrafts.delete(hash);
          textarea.value=source+'\n'+answer;persistDraft();render();form.requestSubmit();
        }});
      panel.dataset.clarification='true';
      panel.querySelector('.studio-question-nav').prepend(requirementButton(t.locale==='zh-CN'?'修改原话':'Edit request',back,()=>Boolean(textarea.value.trim())));
      row.append(panel);log.append(row);
    }
    if(canvas&&previewTurn){
      const row=node('article','','requirement-turn');row.dataset.conversationTime=previewTurn.createdAt;row.dataset.preview='true';
      row.append(node('p',previewTurn.text,'requirement-message'),node('span','AISEP','agent-name'));
      if(previewTurn.finishedAt){workReceipt(row,previewTurn,t.locale,previewTurn.lines);row.append(node('p',previewTurn.message,'requirement-reply'));}
      else if(clock?.local)liveWork(row);
      log.append(row);
    }
    syncRequirementActions();
    canvas?.onUpdate();
    renderEngineering();
    if(focused?.question && document.activeElement!==active){
      const question=Array.from(document.getElementById(focused.turn)?.querySelectorAll('fieldset')??[]).find(f=>f.dataset.id===focused.question&&!f.hidden);
      const input=focused.editor?Array.from(question?.querySelectorAll('textarea:not([hidden])')??[]).find(el=>el.dataset.imageId===focused.image):
        Array.from(question?.querySelectorAll('input')??[]).find(r=>r.dataset.optionId===focused.option);
      input?.focus({preventScroll:true});
      if(focused.editor && input)input.setSelectionRange(focused.start,focused.end);
    }
    if (active?.closest?.('.studio-agent-trace') && (canvas?.traces ?? log).contains(active)) active.focus({preventScroll: true});
  }

  function renderEngineering() {
    const runGroups = new Map();
    for (const event of engineeringEvents) {
      const id = event.runId || event.run_id || event.payload?.runId || event.payload?.run_id || 'engineering';
      if (!runGroups.has(id)) runGroups.set(id, []);
      runGroups.get(id).push(event);
    }
    for (const [runId, events] of runGroups) {
      let group=engineeringViews.get(runId);
      if(!group){
        const host=node('section','','studio-engineering-conversation');host.dataset.conversationTime=events[0]?.time || events[0]?.createdAt || '';host.dataset.runId=runId;
        const owner=getProject(),context=projectContext;
        const view=createEngineeringView({locale:getTranslation().locale,root:host,scrollContainer:canvas?.events ?? log,getProjectId:getProject,publicationInWorkflow:Boolean(canvas || workflowHost),
          onAnswer:async(id,answer)=>{
            if(context!==projectContext || owner!==getProject())throw new Error('The project changed. Answer in the current project.');
            const result=await answerEngineering?.(id,answer);
            if(!result || result.ok===false)throw Object.assign(new Error('The answer has not been acknowledged. Retry the original answer.'),{status:503,code:'ENGINEERING_ANSWER_NOT_ACCEPTED'});
            return result;
          },onToast:(message,_tone,_duration,metadata)=>{
            if(context!==projectContext || owner!==getProject())return;
            if(metadata?.representedInTranscript===true && metadata.runId===runId)return;
            statusLine(message);
          }});
        view.setEngine('v2');group={host,view,seen:new Set()};engineeringViews.set(runId,group);(canvas?.events ?? log).append(host);
      }
      const start=events.find(event=>event.type==='run_started');
      for(const event of events){
        const key=Number.isSafeInteger(event.seq)?event.seq:JSON.stringify(event);
        const message=canvas && engineeringMessage(event,getTranslation().locale,start,engineeringRuns.get(runId));
        if(group.seen.has(key)) {
          const prior=group.messages?.get(key);
          if(prior&&message&&prior.textContent!==message.text)prior.textContent=message.text;
          continue;
        }
        group.view.applyEvent(event);
        group.seen.add(key);
        if(!message) continue;
        const row=node('article','','requirement-turn');
        row.dataset.engineeringMessage='true';
        row.dataset.conversationTime=event.time || event.createdAt || '';
        if(message.author==='user') {
          const line=node('p',message.text,'requirement-message');
          (group.messages??=new Map()).set(key,line);
          row.append(line);
        }
        else row.append(node('span','AISEP','agent-name'),node('p',message.text,'requirement-reply'));
        log.append(row);
      }
    }
    // Keep the live workflow form outside historical chronology. Moving records before
    // it leaves the same host and focused controls attached at the end of the log.
    const ordered=orderConversationEntries(Array.from(log.children).filter(element=>element.dataset.testid!=='project-understanding'&&element!==workflowHost && element!==statusNotice).map(element=>({element,createdAt:element.dataset.conversationTime})));
    ordered.forEach(({element},index)=>{if(log.children[index]!==element)log.insertBefore(element,log.children[index] ?? null);});
    canvas?.onTranscript?.();
  }

  function syncWorking() {
    syncRequirementActions();
    const working = getWorking();
    const key = working ? `${working.revision}:${working.hash}` : null;
    if (key === workingKey) return;
    workingKey = key;
    const scroll = log.scrollTop;
    if (reference) setReference(reference,{persist:false});
    render();
    log.scrollTop = scroll;
  }

  function resetProject({keepComposer} = {}) {
    const previous=draftSnapshot();
    dismissed=false;visibleTrial=null;trialKey='';
    saveDraftSnapshot(mountedProject,previous);
    projectContext++;stopClock();previewTurn=null;localDecision=null;
    activeSubmission = null;
    pendingQuestionSubmission = null;
    turns = [];
    engineeringEvents = [];
    engineeringRuns.clear();
    destroyEngineeringViews();
    draftImages = []; imageDescriptions.clear(); renderImageDrafts();
    intakeAnswers.clear();
    positions.clear();
    questionDrafts.clear();
    applicationIoReviews.clear();
    for (const trace of agentTraces.values()) trace.dispose();
    agentTraces.clear();
    workingKey = null;
    setReference(null,{persist:false});
    clearMaterials({persist:false});
    statusLine('');
    syncRequirementActions();
    if (!keepComposer) form.reset();
    mountedProject=getProject() || '__startup__';draftVersion++;
    if(keepComposer){
      textarea.value=previous.text;topic.value=previous.topic;intent.value=previous.intent;
      extraMaterials=previous.materials;setReference(previous.reference,{persist:false});
      draftImages=previous.images;for(const[id,text]of Object.entries(previous.descriptions))imageDescriptions.set(id,text);
      for(const[hash,id]of previous.positions)positions.set(hash,id);
      for(const[hash,answers]of previous.intakeAnswers)intakeAnswers.set(hash,new Map(answers));
      for(const[hash,answers]of previous.questionDrafts ?? [])questionDrafts.set(hash,new Map(answers));
      renderMaterials();renderImageDrafts();persistDraft();
    }
    else void restoreDraft(mountedProject,projectContext,draftVersion);
    render();
  }

  function setTurns(records) {
    // Studio passes only an accepted project read. It supersedes older reads
    // owned by this mounted transcript without disturbing its live draft.
    conversationRead++;
    const scroll = log.scrollTop;
    turns = Array.isArray(records) ? records : [];
    render();
    log.scrollTop = scroll;
  }

  async function load() {
    const project = getProject();
    const context = projectContext;
    const read = ++conversationRead;
    const isCurrent = () => context === projectContext && project === getProject() && read === conversationRead;
    try {
      const view = project ? await api(endpoint(project)) : null;
      if (!isCurrent()) return;
      turns = view?.turns ?? [];
      render();
      log.scrollTop = log.scrollHeight;
    } catch (error) {
      if (isCurrent()) throw error;
    }
  }

  const pendingKey = project => `aisep.requirements.pending.${project}`;

  const pendingRequests=new Map();
  function savePending(project,request){
    pendingRequests.set(project,request);
    try{sessionStorage.setItem(pendingKey(project),JSON.stringify(request));}catch{ /* In-memory retry still works. */ }
  }
  function readPending(project){
    if(pendingRequests.has(project))return pendingRequests.get(project);
    try{return JSON.parse(sessionStorage.getItem(pendingKey(project)));}catch{return null;}
  }
  function forgetPending(project,request){
    if(readPending(project)?.requestId!==request.requestId)return;
    pendingRequests.delete(project);
    try{sessionStorage.removeItem(pendingKey(project));}catch{ /* Storage may be unavailable. */ }
  }
  async function recoverAnswer(project,request){
    const context=projectContext;
    try{await load();}catch(error){if(context===projectContext)statusLine(error.message,{resume:true});return null;}
    if(context!==projectContext || project!==getProject())return null;
    const prior=turns.find(turn=>turn.requestId===request.requestId);
    if(!prior)return false;
    if(prior.status==='running'){
      statusLine(getTranslation().locale==='zh-CN'?'回答已收到，正在分析。':'Answer received. Analysis in progress.',{resume:true});return null;
    }
    forgetPending(project,request);statusLine('');await refreshWorkbench();
    return prior.result?.unimplemented ? null : true;
  }
  async function resumePending() {
    const project = getProject();
    const body = project && readPending(project);
    if(!body || !allowRequirementAction() || activeSubmission || pendingQuestionSubmission)return false;
    if(!body.answers && typeof body.text==='string'){
      const attached=reference ?? (!dismissed ? visibleTrial : null);
      if(body.text!==textarea.value || JSON.stringify(body.reference??null)!==JSON.stringify(attached??null)){
        statusLine(getTranslation().locale==='zh-CN'?'草稿已修改，请核对后发送当前内容。':'Your draft changed. Review it and send the current version.');
        textarea.focus();
        return false;
      }
    }
    if(body.answers){
      const hash=body.intakeHash??body.questionnaireHash;
      const card=questionTurn(turns,getWorking?.());
      if(card && (card.result.intake?.hash??card.result.clarification?.questionnaireHash)===hash){
        const questions=(card.result.intake??card.result.clarification).questions;
        const current=answerBatch(questions,intakeAnswers.get(hash)??new Map());
        if(current.missing>=0 || JSON.stringify(body.answers)!==JSON.stringify(current.answers)){
          statusLine(getTranslation().locale==='zh-CN'?'草稿已修改，请核对后提交当前回答。':'Answers changed. Review and submit the current answers.');return false;
        }
      }
      const accepted=await recoverAnswer(project,body);
      if(accepted!==false)return accepted===true;
      const open=questionTurn(turns,getWorking?.());
      if(!open || (open.result.intake?.hash??open.result.clarification?.questionnaireHash)!==hash)return false;
    }
    return submit(body);
  }

  async function submit(fields) {
    if (activeSubmission || pendingQuestionSubmission) return;
    if(!isInteractionReady()){statusLine(getTranslation().locale==='zh-CN'?'正在读取项目进度，输入已保留。请稍后发送。':'Loading project progress. Your draft is kept. Please send it in a moment.');return false;}
    const phase=getInteractionPhase();
    if (previewOnly()&&phase!=='requirements'){
      statusLine(getTranslation().locale==='zh-CN'?'这条消息还没发送。点「新一轮需求」可以先试改动。':'Your message is saved. Choose New iteration to try a change.');return false;
    }
    if (previewOnly()&&phase==='requirements'){
      statusLine(getTranslation().locale==='zh-CN'?'这条修改需要完整分析。输入已保留，当前生成结束后可以再发送。':'This change needs a full review. Your draft is kept. Send it once generation finishes.');
      return false;
    }
    if (phase !== 'requirements' && fields.reference?.presentation) {
      statusLine('Start a new requirements discussion to change the prototype. Your feedback is kept in the composer.');
      return false;
    }
    if(phase!=='requirements' && (fields.requestId || !isEngineeringInput(phase,fields))){
      statusLine('Historical requirements cannot be changed in this phase. Start a new requirements discussion.');return false;
    }
    if(phase!=='requirements' && !sendEngineering){statusLine('Engineering conversation is unavailable. Try again shortly.');return false;}
    if(phase!=='requirements' && fields.materials?.length){
      statusLine('Start a new requirements discussion to submit source materials. Your attachments are kept in the composer.');return false;
    }
    if(phase==='requirements'){
      const problem=submissionSourceProblem(fields);
      if(problem){statusLine(problem);return false;}
    }
    const context = projectContext;
    const originalProject = getProject();
    const submission = {start:Date.now()};
    // The editor remains usable while the request is in flight. The previous
    // reply must never clear a subsequent draft, including a different attachment.
    const sentDraft=draftVersion;
    const unchanged=()=>draftVersion===sentDraft && (fields.text===undefined || textarea.value===fields.text);
    let completion = null;
    let completionContext = null;
    activeSubmission = submission;
    send.disabled = true;
    syncRequirementActions();
    const zh=getTranslation().locale==='zh-CN';
    statusLine(fields.intent === 'question' ? (zh?'正在准备回答…':'Preparing answer…') : (zh?'正在处理…':'Processing…'));
    try {
      if (sendEngineering && isEngineeringInput(getInteractionPhase(), fields)) {
        const images=fields.images ?? draftImages;
        const descriptions=fields.imageDescriptions ?? (await prepareRequirementImages(images,imageDescriptions)).imageDescriptions;
        if(activeSubmission!==submission || projectContext!==context || getProject()!==originalProject)return false;
        const accepted = await sendEngineering({text:fields.text ?? '',images,imageDescriptions:descriptions});
        if (accepted && activeSubmission === submission && unchanged()) { textarea.value = ''; draftImages = [];imageDescriptions.clear(); renderImageDrafts();statusLine('');persistDraft(); }
        return Boolean(accepted);
      }
      const project = originalProject || await createProject();
      // Creating the first project switches the composer to its new context.
      if (!originalProject && project === getProject() && projectContext === context + 1 && !activeSubmission) {
        activeSubmission = submission;
        send.disabled = true;
        statusLine(zh?'正在处理…':'Processing…');
      }
      if (activeSubmission !== submission) return false;
      const caseProfileId = !fields.requestId && !['adopt', 'confirm-intake', 'confirm-feedback'].includes(fields.intent) && getCaseProfileId ? await getCaseProfileId() : null;
      if (activeSubmission !== submission || project !== getProject()) return false;
      const request = fields.requestId ? fields : {requestId: `turn.${crypto.randomUUID()}`, ...fields, ...(caseProfileId ? {profileId: caseProfileId} : {})};
      savePending(project,request);
      completion = {projectId: project, workbenchRefreshed: false, request};
      completionContext = projectContext;
      if(canvas){startClock(request.requestId,'submitting',submission.start);statusLine('');}
      const pending = api(endpoint(project), {method: 'POST', body: request});
      if ((request.text||request.answers) && getProject() === project) {
        turns = [...turns.filter(turn=>turn.requestId!==request.requestId), {...request,createdAt:new Date(submission.start).toISOString(), status: 'running'}];
        render();
        log.scrollTop = log.scrollHeight;
      }
      const {turn} = await pending;
      if (activeSubmission !== submission) return true;
      // The elapsed clock ends when this browser receives the reply. Other
      // sessions can still show the separately recorded server duration.
      if(canvas&&turn.finishedAt)try{sessionStorage.setItem(`aisep.wait:${project}:${turn.requestId}:${turn.finishedAt}`,String(Math.max(0,Date.now()-submission.start)));}catch{}
      stopClock();
      statusLine(turn.status === 'blocked' && !turn.result?.unimplemented ? (zh?'请查看需要处理的问题。':'Action required') : '');
      await load();
      forgetPending(project,request);
      if (activeSubmission !== submission) return true;
      if (turn.result?.unimplemented) {
        // The reply is final for this attempt. Keep the original draft or open
        // card for editing without offering a second send of the same request.
        persistDraft();
        log.scrollTop=log.scrollHeight;
        return false;
      }
      if (turn.status === 'prototype' || turn.status === 'adopted') {
        await refreshWorkbench();
        completion.workbenchRefreshed = true;
      }
      if (activeSubmission !== submission) return true;
      log.scrollTop = log.scrollHeight;
      if (canvas && [...canvas.actions.children].some(item=>item.dataset.requestId===turn.requestId)) canvas.onDecision();
      if (unchanged() && fields.intent !== 'application-environment' && !(canvas && ['adopt','confirm-intake','confirm-feedback'].includes(fields.intent)) && !(fields.intent === 'confirm-feedback' && fields.scopeConfirmation)) {
        textarea.value = '';
        files.value = '';
        setReference(null,{persist:false});
        clearMaterials({persist:false});
        draftImages = []; renderImageDrafts();
        persistDraft();
      }
      return true;
    } catch (error) {
      if (activeSubmission === submission && (fields.answers || error.orchestrationAvailable === true)) await load().catch(() => {});
      if(activeSubmission===submission && fields.answers && completion){
        const accepted=turns.find(row=>row.requestId===completion.request.requestId && row.status!=='running');
        if(accepted){forgetPending(completion.projectId,completion.request);statusLine('');return !accepted.result?.unimplemented;}
      }
      if (activeSubmission === submission) {
        stopClock();turns=turns.filter(t=>t.status!=='running'||t.requestId!==completion?.request?.requestId);render();
        const zh=getTranslation().locale==='zh-CN';
        const message=fields.answers && error instanceof TypeError ? (zh?'暂时无法确认提交结果。回答已保留，请重试。':'Unable to confirm submission. Your answers are saved. Try again.') : error.message;
        statusLine(message,{resume:true});
      }
      return false;
    } finally {
      if (activeSubmission === submission) {
        stopClock();
        activeSubmission = null;
        send.disabled = false;
        syncRequirementActions();
        if (completion) {
          try { await onSubmissionComplete?.(completion); }
          catch (error) { if (projectContext===completionContext && activeSubmission===null && completion.projectId===getProject() && !statusSummary.textContent) statusLine(error.message); }
        }
      }
    }
  }

  let continueAnalysis=false;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if(previewTurn){statusLine(getTranslation().locale==='zh-CN'?'右侧有一份试用副本，请先采用或放弃。':'Apply or discard the trial copy on the right first.');return;}
    if(localDecision){
      // A new message can replace the question without discarding its source.
      const extra=textarea.value.trim();if(!extra)return;
      textarea.value=localDecision.source+'\n'+extra;localDecision=null;persistDraft();render();
    }
    const full=continueAnalysis;continueAnalysis=false;
    const text = textarea.value;
    if ((!text.trim() && !files.files.length && !extraMaterials.length && !draftImages.length) || activeSubmission) return;
    const context = projectContext;
    const selected=getInteractionPhase()==='requirements' && !dismissed && visibleTrial && !reference ? visibleTrial : null;
    if(selected && (!isCurrentReference?.(selected) || JSON.stringify(currentTrialReference?.())!==trialKey)){
      syncTrialReference();statusLine(getTranslation().locale==='zh-CN'?'选择已变化，请核对引用后再发送。':'Check the changed selection before sending.');return;
    }
    const explicit=reference?.presentation?.pageId?.startsWith('linked.') && intent.value==='feedback' && isCurrentReference?.(reference);
    if(!full&&localQuestion&&!reference&&!files.files.length&&!extraMaterials.length&&!draftImages.length&&!pendingQuestionSubmission&&
        getInteractionPhase()==='requirements'&&intent.value==='requirements'&&!questionTurn(turns,getWorking?.())){
      const question=localQuestion(text);
      if(question){
        localDecision={question,source:text,hash:'decision-'+crypto.randomUUID(),working:getWorkingHash()};
        textarea.value='';persistDraft();render();log.scrollTop=log.scrollHeight;return;
      }
    }
    if(!full&&previewLimit&&(!reference||explicit)&&!files.files.length&&!extraMaterials.length&&!draftImages.length&&
      !pendingQuestionSubmission&&(intent.value==='requirements'||explicit)&&getInteractionPhase()==='requirements'&&
      previewLimit(text,()=>{
        if(context===projectContext && textarea.value===text){textarea.value='';persistDraft();}
      },reference??selected,()=>{
        if(context!==projectContext||activeSubmission||textarea.value!==text)return;
        continueAnalysis=true;
        try{form.requestSubmit();}finally{continueAnalysis=false;}
      },Boolean(explicit)))return;
    try {
      const materials = await Promise.all([...files.files].map(async file => {
        if (!/\.(?:txt|md|markdown|csv|tsv)$/i.test(file.name) || file.size > 80000) throw new Error('Choose TXT, Markdown, CSV or TSV files up to 80 KB.');
        return {name: file.name, text: new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(await file.arrayBuffer())};
      }));
      if (context !== projectContext) return;
      const merged = [...materials, ...extraMaterials];
      const problem=materialProblem(merged);
      if(problem)throw new Error(problem);
      const attachments=await prepareRequirementImages(draftImages,imageDescriptions);
      if(selected && (dismissed || reference || JSON.stringify(currentTrialReference?.())!==JSON.stringify(selected))){
        statusLine(getTranslation().locale==='zh-CN'?'选择已变化，请核对引用后再发送。':'Check the changed selection before sending.');return;
      }
      if (context === projectContext) await submit({text, topic: topic.value.trim() || 'Project overview', intent:intent.value, materials: merged, reference:reference??selected,
        ...(attachments.images.length ? attachments : {})});
    } catch (error) {
      if (context === projectContext) statusLine(error.message);
    }
  });
  textarea.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  textarea.addEventListener('input',persistDraft);topic.addEventListener('input',persistDraft);
  intent.addEventListener('change',()=>{persistDraft();syncRequirementActions();});
  const selectionButton = root.querySelector('#hci-quote-selection');
  function updateSelection() {
    const selection = window.getSelection();
    const container = selection?.anchorNode?.parentElement;
    const quote = selection?.toString().trim().slice(0, 1000);
    if (selectionButton) selectionButton.disabled = !quote || !container?.closest('.hci-layout, .studio-layout');
  }
  document.addEventListener('selectionchange', updateSelection);
  selectionButton?.addEventListener('pointerdown', event => event.preventDefault());
  selectionButton?.addEventListener('click', () => {
    const selection = window.getSelection();
    const quote = selection?.toString().trim().slice(0, 1000);
    if (!quote) return;
    const source = selection.anchorNode?.parentElement?.closest('[data-message-id]');
    const working = getWorking?.();
    setReference({quote, ...(source ? {messageId: source.dataset.messageId} : {}), workingHash: getWorkingHash(),
      ...(working && getProject() ? {projectId: getProject(), workingRevision: working.revision} : {})});
    intent.value = 'question';
    textarea.focus();
  });
  render();
  void restoreDraft(mountedProject,projectContext,draftVersion);
  function focusSource(excerpt) {
    const turn = turns.find(item => item.text?.includes(excerpt) || item.materials?.some(material => material.text?.includes(excerpt)));
    if (!turn) return false;
    const entry = document.getElementById(`turn-${turn.requestId}`);
    entry?.querySelector('.requirement-message-detail')?.setAttribute('open', '');
    entry?.scrollIntoView({block: 'nearest'});
    return Boolean(entry);
  }
  function setEngineeringEvents(events,execution) {
    syncRequirementActions();
    let updated=false;
    for(const run of [execution?.activeRun,execution?.latestRun]){
      if(!run?.id||!run.inputHash||!run.developmentInputHash||engineeringRuns.get(run.id)?.inputHash===run.inputHash)continue;
      engineeringRuns.set(run.id,run);updated=true;
    }
    const next = Array.isArray(events) ? events : [];
    if (!updated && next.length === engineeringEvents.length && next.at(-1)?.seq === engineeringEvents.at(-1)?.seq) return;
    engineeringEvents = next; const scroll = log.scrollTop; renderEngineering(); log.scrollTop = scroll;
  }
  function appendReviewDraft(text){
    if(!text?.trim()||!allowRequirementAction()||activeSubmission||pendingQuestionSubmission||previewTurn||reference||
       mountedProject!==getProject()||intent.value!=='requirements')return false;
    return appendSuggestion(text);
  }
  function openSurfaceCard(card){
    if(card.projectId!==getProject()||card.working.hash!==getWorkingHash()||textarea.value!==card.original)return;
    localDecision={source:card.original,hash:card.questionnaireHash,working:card.working.hash,card};
    textarea.value='';persistDraft();render();log.scrollTop=log.scrollHeight;
  }
  return {openSurfaceCard,appendReviewDraft,beginPreview,load, setTurns, submit, setReference, changeTrialUser, syncTrialReference, appendFeedbackDraft, addMaterial, clearMaterials, resumePending, focusSource, resetProject, syncWorking, setEngineeringEvents,
    currentChoices:(project,working)=>mountedProject===project && getProject()===project && matchesWorking(working)
      ? currentIntakeChoices(turns,project,working).filter(text=>text!==delegation) : [],
    isSubmitting:()=>Boolean(activeSubmission || pendingQuestionSubmission),
    flushDraft:()=>mountedProject ? draftStorage.save(mountedProject,draftSnapshot()) : Promise.resolve(),
    getImages: () => structuredClone(draftImages), setImages(images,descriptions=null) {
      draftImages = structuredClone(images ?? []);
      if(descriptions){imageDescriptions.clear();for(const[id,text]of descriptions instanceof Map ? descriptions : Object.entries(descriptions))imageDescriptions.set(id,text);}
      renderImageDrafts();persistDraft();
    }, refreshTranslations: render};
}


function impactReason(reason) {
  if (typeof reason === 'string') return reason;
  return reason?.message || reason?.label || [reason?.direction, reason?.kind, reason?.from, reason?.to].filter(Boolean).join(' · ');
}
