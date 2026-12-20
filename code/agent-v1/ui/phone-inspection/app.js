import {createTranslator} from './i18n.js';
import {loadConversationDraft,saveConversationDraft} from '../shared/conversation-drafts.js';

const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
export function buildReviewPayload(projection,{checkId,decision,reason,result}={}) {
  const check=projection?.checks?.find(item=>item.checkId===checkId);
  if (!check?.currentJudgmentId || check.status!=='pending') fail('CURRENT_PENDING_JUDGMENT_REQUIRED','A current pending judgment is required.');
  if (!['confirm','amend','request_evidence'].includes(decision)) fail('INVALID_REVIEW_DECISION','Choose an explicit review decision.');
  if (typeof reason!=='string' || !reason.trim()) fail('REVIEW_REASON_REQUIRED','A human review reason is required.');
  if (decision==='amend' && !['Y','N','unknown'].includes(result)) fail('INVALID_JUDGMENT','Choose Y, N or unknown.');
  return {expectedRevision:projection.revision,checkId,expectedJudgmentId:check.currentJudgmentId,decision,reason:reason.trim(),
    ...(decision==='amend'?{amendedJudgment:{result,rationale:reason.trim()}}:{})};
}
export function buildImagePayload(projection,image) {
  if (!image?.dataUrl) fail('IMAGE_REQUIRED','An original image is required.');
  return {expectedRevision:projection.revision,evidenceMode:'replace',name:image.name,type:image.type,dataUrl:image.dataUrl,
    note:image.note ?? '',annotations:structuredClone(image.annotations ?? [])};
}
export const canExportReport=projection=>projection?.report?.ok===true && projection.report.status==='ready' && !projection.busy;
export const matchesInspectionContext=(state,context)=>state.current?.inspectionId===context.inspectionId && state.contextVersion===context.contextVersion;
export function applyInspectionProjection(state,projection,context,{requestSequence}={}) {
  if (!matchesInspectionContext(state,context) || projection?.inspectionId!==context.inspectionId
    || !Number.isSafeInteger(projection.revision) || projection.revision<0
    || (requestSequence!==undefined && requestSequence!==state.sequence)
    || (Number.isSafeInteger(state.current.revision) && projection.revision<state.current.revision)) return false;
  state.current=projection;
  return true;
}
export function savedReportLinks(projection) {
  return (projection.events ?? []).filter(event=>event.type==='report_exported' && Number.isSafeInteger(event.revision) && safeUrl(event.downloadUrl))
    .map(event=>({revision:event.revision,downloadUrl:event.downloadUrl,historical:event.revision!==projection.revision}));
}

const svgNamespace='http://www.w3.org/2000/svg';
const apiRoot='/api/phone-inspection';
function node(tag,className,text) {
  const result=document.createElement(tag);
  if (className) result.className=className;
  if (text!==undefined) result.textContent=String(text);
  return result;
}
function button(text,onClick,className='se-button') {
  const result=node('button',className,text);result.type='button';result.addEventListener('click',onClick);return result;
}
function safeUrl(value) {return typeof value==='string' && value.startsWith('/') && !value.startsWith('//') && !/[\\\p{Cc}]/u.test(value) ? value : null;}
function formatTime(value,locale) {
  const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleTimeString(locale==='en'?'en-GB':'zh-CN',{hour:'2-digit',minute:'2-digit'}):'';
}

async function start() {
  const {locale,t}=createTranslator(new URL(location.href).searchParams.get('lang'));
  document.documentElement.lang=locale==='en'?'en':'zh-CN';
  document.querySelectorAll('[data-i18n]').forEach(item=>{item.textContent=t(item.dataset.i18n);});
  document.querySelectorAll('[data-i18n-aria]').forEach(item=>{item.setAttribute('aria-label',t(item.dataset.i18nAria));item.title=t(item.dataset.i18nAria);});
  document.querySelectorAll('[data-i18n-placeholder]').forEach(item=>{item.placeholder=t(item.dataset.i18nPlaceholder);});
  const $=id=>document.getElementById(id);
  const ui={session:null,inspections:[],current:null,loading:false,sequence:0,contextVersion:0,busy:new Set(),drafts:new Map(),reviewForm:null,poll:null};
  const currentContext=()=>({inspectionId:ui.current?.inspectionId,contextVersion:ui.contextVersion});
  const draftKey=id=>'phone-inspection:'+id;
  const blankDraft=()=>({note:'',image:null,reviews:{}});
  const draft=()=>ui.drafts.get(ui.current?.inspectionId) ?? blankDraft();
  const errorElement=$('app-error');
  function showError(error,element=errorElement) {
    const code=typeof error==='string'?error:error?.code;
    const key={REVIEW_REASON_REQUIRED:'reviewReasonRequired',CURRENT_PENDING_JUDGMENT_REQUIRED:'pendingRequired',IMAGE_REQUIRED:'imageRequired',
      STALE_REVIEW_REVISION:'staleError',STALE_JUDGMENT:'staleError',REVIEW_SESSION_BUSY:'busyError',INSPECTION_BUSY:'busyError',
      CSRF_INVALID:'unauthorized',CSRF_REJECTED:'unauthorized',SESSION_REQUIRED:'unauthorized',LOCAL_SESSION_REQUIRED:'unauthorized',HUMAN_REVIEWER_REQUIRED:'unauthorized',FINAL_REPORT_BLOCKED:'reportFailure',
      CONVERSATION_DRAFT_STORAGE_FAILED:'storageError',CONVERSATION_IMAGE_INVALID:'imageInvalid'}[code];
    element.textContent=t(key ?? code ?? 'requestError');element.hidden=false;
  }
  const clearError=element=>{element.hidden=true;element.textContent='';};
  async function api(path='',body) {
    const response=await fetch(apiRoot+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers:body===undefined?{}:{'Content-Type':'application/json','X-CSRF-Token':ui.session?.csrfToken ?? ''},...(body===undefined?{}:{body:JSON.stringify(body)})});
    let data;try{data=await response.json();}catch{throw Object.assign(new Error('Invalid server response.'),{code:'requestError',status:response.status});}
    if (!response.ok) throw Object.assign(new Error(data.error?.message ?? data.message ?? 'Request failed.'),{code:data.error?.code ?? data.code ?? 'requestError',status:response.status});
    return data;
  }
  function persist(id=ui.current?.inspectionId) {
    if (!id || !ui.drafts.has(id)) return Promise.resolve();
    return saveConversationDraft(draftKey(id),ui.drafts.get(id)).catch(showError);
  }
  function updateDraft(patch) {
    const id=ui.current?.inspectionId;if (!id) return;
    ui.drafts.set(id,{...draft(),...patch});void persist(id);
  }
  function isBusy() {return !!ui.current && (ui.busy.has(ui.current.inspectionId) || ui.current.busy);}
  function checkLabel(checkId) {return checkId==='ecoatm.mechanical'?'ecoATM · '+t('mechanical'):checkId;}
  function statusLabel(status) {return t(status ?? 'missing');}
  function statusBadge(status) {
    const type=['confirmed','amended','ready'].includes(status)?'success':['invalidated','failed'].includes(status)?'danger':['pending','request_evidence'].includes(status)?'warning':'';
    return node('span','se-status'+(type?' se-status--'+type:''),statusLabel(status));
  }
  function resultBadge(result) {return node('span','result-value result-'+(result ?? 'unknown'),t(result ?? 'unknown'));}
  async function refreshList() {const data=await api();ui.inspections=data.inspections ?? [];renderSidebar();}
  function renderSidebar() {
    const list=$('inspection-list');list.replaceChildren();
    if (!ui.inspections.length) list.append(node('p','sidebar-empty',t('noInspections')));
    for (const inspection of ui.inspections) {
      const entry=button('',()=>selectInspection(inspection.inspectionId),'inspection-entry'+(ui.current?.inspectionId===inspection.inspectionId?' is-selected':''));
      entry.append(node('span','inspection-entry-symbol','▱'),node('span','inspection-entry-name',inspection.deviceId));
      entry.setAttribute('aria-current',ui.current?.inspectionId===inspection.inspectionId?'page':'false');list.append(entry);
    }
  }
  function planPoll() {
    clearTimeout(ui.poll);
    if (ui.current?.busy) ui.poll=setTimeout(()=>refreshCurrent().catch(showError),2000);
  }
  async function refreshCurrent() {
    if (ui.loading) return;
    if (!ui.current) return refreshList();
    const id=ui.current.inspectionId,sequence=++ui.sequence,context=currentContext();
    const data=await api('/'+encodeURIComponent(id));
    if (!applyInspectionProjection(ui,data,context,{requestSequence:sequence})) return;
    renderWorkspace();planPoll();
  }
  async function selectInspection(id) {
    const sequence=++ui.sequence;ui.contextVersion++;ui.loading=true;clearError(errorElement);
    if (ui.current) await persist();
    try {
      const [projection,saved]=await Promise.all([api('/'+encodeURIComponent(id)),ui.drafts.has(id)?Promise.resolve(ui.drafts.get(id)):loadConversationDraft(draftKey(id))]);
      if (sequence!==ui.sequence) return;
      ui.current=projection;ui.reviewForm=null;ui.drafts.set(id,saved ?? blankDraft());
      renderWorkspace();renderSidebar();planPoll();
      const url=new URL(location.href);url.searchParams.set('inspection',id);history.replaceState(null,'',url);
    } catch(error){if(sequence===ui.sequence)showError(error);} finally {if(sequence===ui.sequence)ui.loading=false;}
  }
  function newInspection() {
    if (ui.current) void persist();
    ui.sequence++;ui.contextVersion++;ui.loading=false;clearTimeout(ui.poll);ui.current=null;ui.reviewForm=null;renderWorkspace();renderSidebar();
    const url=new URL(location.href);url.searchParams.delete('inspection');history.replaceState(null,'',url);$('device-id').focus();
  }
  function message(role,title,at) {
    const article=node('article','message message-'+role);
    const header=node('header','message-heading');header.append(node('span','message-avatar',role==='user'?'↗':'G'),node('strong','',title),node('time','message-time',formatTime(at,locale)));
    article.append(header);return article;
  }
  function appendImage(parent,image,{compact=false}={}) {
    const url=safeUrl(image.url);if(!url)return;
    const link=node('a',compact?'evidence-thumb-link':'evidence-image-link');link.href=url;link.target='_blank';link.rel='noopener';link.setAttribute('aria-label',t('viewEvidence')+': '+image.name);
    const photo=node('img',compact?'evidence-thumb':'evidence-image');photo.src=url;photo.alt=image.name;photo.loading='lazy';link.append(photo);
    if(!compact && image.annotations?.length) {
      const overlay=document.createElementNS(svgNamespace,'svg');overlay.classList.add('evidence-overlay');overlay.setAttribute('aria-hidden','true');
      photo.addEventListener('load',()=>{
        const width=photo.naturalWidth,height=photo.naturalHeight;overlay.setAttribute('viewBox',`0 0 ${width} ${height}`);overlay.replaceChildren();
        for(const circle of image.annotations)if([circle.x,circle.y,circle.r].every(Number.isFinite)){
          const element=document.createElementNS(svgNamespace,'circle');element.setAttribute('cx',String(circle.x*width));element.setAttribute('cy',String(circle.y*height));element.setAttribute('r',String(circle.r*Math.min(width,height)));element.setAttribute('fill','none');element.setAttribute('stroke','#d02d46');element.setAttribute('stroke-width',String(Math.max(2,Math.min(width,height)/180)));overlay.append(element);
        }
      });link.append(overlay);
    }
    parent.append(link);
  }
  function detail(label,value) {const block=node('div','detail-row');block.append(node('span','detail-label',label),node('span','detail-value',value));return block;}
  function createObservations(observations) {
    const list=node('div','observation-list');
    for(const [field,observation] of Object.entries(observations ?? {})) {
      const row=node('details','observation-row'),summary=node('summary');summary.append(node('span','',t(field)),node('span','observation-status',t(observation.status ?? 'unknown')));row.append(summary);
      row.append(node('p','observation-coverage',t(observation.coverage ?? 'not_visible')));
      if(observation.explanation){if(locale==='zh')row.append(node('p','canonical-label',t('canonicalEvidence')));row.append(node('p','canonical-explanation',observation.explanation));}list.append(row);
    }
    return list;
  }
  function renderConversation() {
    const log=$('conversation'),nearBottom=log.scrollHeight-log.scrollTop-log.clientHeight<100,scroll=log.scrollTop;
    log.replaceChildren();const projection=ui.current;if(!projection)return;
    const images=new Map((projection.images ?? []).map(image=>[image.id,image]));
    const displayedImages=new Set(),events=projection.events ?? [];
    for(const event of events) {
      if(['image_uploaded','image_received','evidence_uploaded'].includes(event.type)) {
        const image=images.get(event.imageId ?? event.image?.id);if(!image)continue;displayedImages.add(image.id);
        const article=message('user',t('you'),event.at);appendImage(article,image);if(image.note)article.append(node('p','message-copy',image.note));
        const metadata=node('p','message-meta',image.name+(image.annotations?.length?' · '+image.annotations.length+' '+t('circles'):''));article.append(metadata);log.append(article);
      } else if(event.type==='agent_judgment_recorded') {
        const current=projection.checks?.find(check=>check.checkId===event.checkId),judgment=event.judgment ?? event.candidate?.judgment ?? (current?.currentJudgmentId===event.judgmentId?current.judgment:null);
        const article=message('agent',t('agent'),event.at);article.append(node('p','check-name',checkLabel(event.checkId)));
        const line=node('div','judgment-line');line.append(node('span','',t('judgment')));if(judgment)line.append(resultBadge(judgment.result));article.append(line);
        if(judgment?.rationale) {
          if(locale==='zh'){const source=node('details','canonical-source');source.append(node('summary','',t('canonicalEvidence')),node('p','message-copy',judgment.rationale));article.append(source);}
          else article.append(node('p','message-copy',judgment.rationale));
        }
        if(current?.currentJudgmentId!==event.judgmentId)article.append(statusBadge('superseded'));log.append(article);
      } else if(event.type==='human_review_applied') {
        const review=event.review ?? event;const article=message('user',t('reviewer'),event.at ?? review.reviewedAt);
        article.append(node('p','review-decision',t({confirm:'reviewConfirmed',amend:'reviewAmended',request_evidence:'reviewRequested'}[review.decision] ?? 'reviewer')));
        if(review.amendedJudgment)article.append(resultBadge(review.amendedJudgment.result));if(review.reason)article.append(node('p','message-copy',review.reason));log.append(article);
      } else if(['observation_failed','image_observation_failed','image_failed'].includes(event.type)) {
        const article=message('agent',t('agent'),event.at);article.append(node('p','field-error',t('failed')));
        if(event.failure?.code ?? event.code)article.append(node('p','message-meta',event.failure?.code ?? event.code));log.append(article);
      } else if(event.type==='evidence_invalidated') {
        const article=message('agent',t('agent'),event.at);article.append(node('p','message-copy',t('evidenceReplaced')));log.append(article);
      } else if(event.type==='report_exported') {
        const article=message('agent',t('agent'),event.at);article.append(node('p','message-copy',t('reportExported')));
        const report=savedReportLinks({revision:projection.revision,events:[event]})[0];
        if(report){const metadata=node('p','message-meta',t('revision')+' '+report.revision+' · '+t(report.historical?'historicalReport':'currentReport'));article.append(metadata);const link=node('a','download-link',t('downloadReport'));link.href=report.downloadUrl;link.download='';article.append(link);}
        log.append(article);
      }
    }
    for(const image of images.values())if(!displayedImages.has(image.id)) {
      const article=message('user',t('you'),image.createdAt ?? image.at);appendImage(article,image);if(image.note)article.append(node('p','message-copy',image.note));article.append(node('p','message-meta',image.name));
      if(image.status==='failed')article.append(node('p','field-error',t('failed')+(image.failure?.code?' · '+image.failure.code:'')));log.append(article);
    }
    if(!log.childElementCount) {const empty=node('div','conversation-empty');empty.append(node('span','empty-outline','▱'),node('p','',t('noImage')));log.append(empty);}
    if(isBusy()) {const article=message('agent',t('agent'));article.append(node('p','processing-label',t('processing')));log.append(article);}
    requestAnimationFrame(()=>{log.scrollTop=nearBottom?log.scrollHeight:scroll;});
  }
  function renderSummary() {
    const aside=$('inspection-summary');aside.replaceChildren();aside.append(node('h2','summary-title',t('currentResult')));
    if(!ui.current){aside.append(node('p','summary-empty',t('noSelection')));return;}
    const projection=ui.current;aside.append(detail(t('deviceId'),projection.deviceId),detail(t('revision'),projection.revision));
    const scope=node('section','summary-section');scope.append(node('h3','',t('checkScope')),node('p','scope-label',t('scope')));aside.append(scope);
    for(const check of projection.checks ?? []) {
      const section=node('section','summary-section');section.append(node('div','summary-check-name',checkLabel(check.checkId)),statusBadge(check.status));
      if(check.currentJudgmentId){const result=node('div','summary-result');result.append(resultBadge((check.effectiveJudgment ?? check.judgment)?.result));section.append(result,node('p','summary-result-label',t(check.effectiveJudgment?'effectiveResult':'judgment')));}
      if(check.observations){const observations=node('details','summary-details');observations.open=true;observations.append(node('summary','',t('observations')),createObservations(check.observations));section.append(observations);}
      if(check.ruleSetHash || check.sourceRefs?.length) {
        const provenance=node('details','summary-details');provenance.append(node('summary','',t('sourceReferences')));
        for(const ref of check.sourceRefs ?? [])provenance.append(node('p','source-reference',ref));
        if(check.ruleSetHash)provenance.append(node('p','source-reference',t('ruleVersion')+': '+check.ruleSetHash));section.append(provenance);
      }
      aside.append(section);
    }
    if(projection.images?.length) {
      const evidence=node('section','summary-section');evidence.append(node('h3','',t('originalEvidence')));const strip=node('div','evidence-strip');
      for(const image of projection.images)appendImage(strip,image,{compact:true});evidence.append(strip);aside.append(evidence);
    }
    const report=node('p','report-boundary');report.append(node('span','boundary-symbol',canExportReport(projection)?'✓':'◷'),node('span','',t(canExportReport(projection)?'reportReady':'reportBlocked')));aside.append(report);
  }
  function reviewDraftKey(check) {return check.checkId+':'+check.currentJudgmentId;}
  function renderWorkflow() {
    const host=$('workflow-host');host.replaceChildren();if(!ui.current)return;
    const checks=ui.current.checks ?? [],pending=checks.find(check=>check.status==='pending');
    if(pending) {
      const card=node('section','review-card');card.setAttribute('aria-label',t('humanRequired'));
      const header=node('div','review-card-heading');header.append(node('span','review-card-icon','✓'),node('strong','',t('humanRequired')),statusBadge(pending.status));card.append(header,node('p','review-card-description',t('humanReviewNotice')));
      const decisionRow=node('div','review-actions');
      for(const [decision,label]of[['confirm','confirm'],['amend','amend'],['request_evidence','requestEvidence']]) {
        const action=button(t(label),()=>{ui.reviewForm={checkId:pending.checkId,judgmentId:pending.currentJudgmentId,decision};renderWorkflow();},'se-button se-button--small'+(decision==='confirm'?' se-button--primary':''));action.disabled=isBusy();decisionRow.append(action);
      }
      card.append(decisionRow);
      if(ui.reviewForm?.judgmentId===pending.currentJudgmentId) {
        const key=reviewDraftKey(pending),saved=draft().reviews?.[key] ?? {},form=node('form','review-form');
        const decision=ui.reviewForm.decision;
        let select;
        if(decision==='amend') {const label=node('label','se-field');label.append(node('span','se-field__label',t('amendedResult')));select=node('select','se-select');select.name='result';for(const value of['Y','N','unknown']){const option=node('option','',t(value));option.value=value;select.append(option);}select.value=saved.result ?? pending.judgment?.result ?? 'unknown';label.append(select);form.append(label);}
        const reasonLabel=node('label','se-field');reasonLabel.append(node('span','se-field__label',t('reason')));const reason=node('textarea','se-textarea');reason.name='reason';reason.required=true;reason.maxLength=4000;reason.placeholder=t('reasonPlaceholder');reason.value=saved.reason ?? '';reasonLabel.append(reason);form.append(reasonLabel);
        const formError=node('p','field-error');formError.hidden=true;formError.setAttribute('role','alert');form.append(formError);
        const saveReview=()=>{const next={...(draft().reviews ?? {}),[key]:{reason:reason.value,result:select?.value ?? saved.result}};updateDraft({reviews:next});};reason.addEventListener('input',saveReview);select?.addEventListener('change',saveReview);
        const actions=node('div','review-form-actions'),submit=node('button','se-button se-button--primary se-button--small',t('submitReview'));submit.type='submit';submit.disabled=isBusy();actions.append(button(t('cancel'),()=>{ui.reviewForm=null;renderWorkflow();},'se-button se-button--quiet se-button--small'),submit);form.append(actions);
        form.addEventListener('submit',async event=>{event.preventDefault();saveReview();const context=currentContext();try{const payload=buildReviewPayload(ui.current,{checkId:pending.checkId,decision,reason:reason.value,result:select?.value});await mutate('/reviews',payload);if(matchesInspectionContext(ui,context)){ui.reviewForm=null;renderWorkflow();}}catch(error){if(matchesInspectionContext(ui,context)){showError(error);if(formError.isConnected)showError(error,formError);}}});card.append(form);
      }
      host.append(card);
    } else if(checks.some(check=>['request_evidence','invalidated'].includes(check.status))) {
      host.append(node('p','next-evidence-hint',t('moreEvidencePrompt')));
    }
    if(canExportReport(ui.current)) {
      const section=node('div','report-action');section.append(node('span','',t('reportReady')));
      const exportButton=button(t('exportReport'),async()=>{const context=currentContext();try{await mutate('/report',{expectedRevision:ui.current.revision},{report:true});}catch(error){if(matchesInspectionContext(ui,context))showError(error);}},'se-button se-button--small');exportButton.disabled=isBusy();section.append(exportButton);
      const currentReport=savedReportLinks(ui.current).findLast(report=>!report.historical);
      if(currentReport){const link=node('a','download-link',t('downloadReport'));link.href=currentReport.downloadUrl;link.download='';section.append(link);}host.append(section);
    }
  }
  function renderComposer() {
    if(!ui.current)return;const value=draft();$('composer-note').value=value.note ?? '';const attachment=$('composer-attachment');attachment.replaceChildren();attachment.hidden=!value.image;
    if(value.image) {
      const image=node('img','draft-image');image.src=value.image.dataUrl;image.alt=value.image.name;attachment.append(image);
      const label=node('div','attachment-label');label.append(node('span','attachment-name',value.image.name),node('span','attachment-meta',(value.image.annotations?.length ?? 0)+' '+t('circles')));attachment.append(label);
      attachment.append(button(t('annotate'),openAnnotation,'se-button se-button--small'),button('×',()=>{updateDraft({image:null});renderComposer();},'icon-button'));attachment.lastElementChild.setAttribute('aria-label',t('removeImage'));
    }
    $('attachment-policy').hidden=!value.image;
    const previous=ui.current.checks?.some(check=>check.currentJudgmentId);$('composer-context').textContent=t(isBusy()?'processing':value.image?(previous?'reassess':'firstImage'):'imageOnly');
    $('replacement-notice').hidden=!previous || !value.image;
    $('send-image').disabled=!value.image || isBusy() || ui.session?.capabilities?.modelAvailable===false;
    $('attach-image').disabled=isBusy();$('composer-note').disabled=isBusy();
  }
  function renderWorkspace() {
    $('landing').hidden=!!ui.current;$('workspace').hidden=!ui.current;
    $('header-context').textContent=ui.current?.deviceId ?? '';
    if(ui.current){$('device-heading').textContent=ui.current.deviceId;const state=isBusy()?'processing':canExportReport(ui.current)?'ready':ui.current.checks?.find(check=>check.currentJudgmentId)?.status ?? 'missing';$('inspection-state').replaceWith(Object.assign(statusBadge(state),{id:'inspection-state'}));renderConversation();renderWorkflow();renderComposer();}
    renderSummary();
  }
  async function mutate(suffix,payload,{report=false}={}) {
    const id=ui.current.inspectionId,context=currentContext();if(ui.loading || ui.busy.has(id))throw Object.assign(new Error('Inspection is busy.'),{code:'INSPECTION_BUSY'});
    // Reads started before the write cannot supersede its result when they arrive late.
    ui.sequence++;
    ui.busy.add(id);renderWorkspace();clearError(errorElement);
    try {
      const response=await api('/'+encodeURIComponent(id)+suffix,payload);
      if(matchesInspectionContext(ui,context)){
        // Also invalidate reads started while the server was processing the write.
        const sequence=++ui.sequence;
        if(applyInspectionProjection(ui,report?response.projection:response,context,{requestSequence:sequence})){renderWorkspace();planPoll();}
      }
      return response;
    } catch(error) {
      if(error.status===409 && matchesInspectionContext(ui,context))await refreshCurrent().catch(showError);
      throw error;
    } finally {ui.busy.delete(id);if(matchesInspectionContext(ui,context))renderWorkspace();}
  }
  $('create-form').addEventListener('submit',async event=>{
    event.preventDefault();const deviceId=$('device-id').value.trim();if(!deviceId)return;
    const contextVersion=ui.contextVersion;
    $('create-button').disabled=true;clearError($('create-error'));
    try{const projection=await api('',{deviceId});ui.inspections.unshift({inspectionId:projection.inspectionId,deviceId:projection.deviceId,createdAt:projection.createdAt});renderSidebar();if(ui.contextVersion===contextVersion && !ui.current){await selectInspection(projection.inspectionId);$('device-id').value='';}}
    catch(error){if(ui.contextVersion===contextVersion)showError(error,$('create-error'));}finally{$('create-button').disabled=false;}
  });
  $('new-inspection').addEventListener('click',newInspection);$('refresh').addEventListener('click',()=>Promise.all([refreshList(),refreshCurrent()]).catch(showError));
  $('toggle-sidebar').addEventListener('click',()=>togglePane('sidebar','inspection-sidebar','toggle-sidebar'));
  $('toggle-summary').addEventListener('click',()=>togglePane('summary','inspection-summary','toggle-summary'));
  function togglePane(name,id,buttonId) {const hidden=!$(id).hidden;$(id).hidden=hidden;$('app-layout').classList.toggle(name+'-hidden',hidden);$(buttonId).setAttribute('aria-expanded',String(!hidden));try{localStorage.setItem('aisep.phone-inspection.'+name,hidden?'hidden':'visible');}catch{/* Layout remains usable in memory. */}}
  for(const [name,id,buttonId]of[['sidebar','inspection-sidebar','toggle-sidebar'],['summary','inspection-summary','toggle-summary']])try{if(localStorage.getItem('aisep.phone-inspection.'+name)==='hidden')togglePane(name,id,buttonId);}catch{/* Use visible panes. */}
  $('composer-note').addEventListener('input',()=>updateDraft({note:$('composer-note').value}));
  $('attach-image').addEventListener('click',()=>$('image-input').click());
  $('image-input').addEventListener('change',async event=>{
    const file=event.target.files?.[0];event.target.value='';if(!file)return;const context=currentContext();
    if(!['image/png','image/jpeg','image/webp','image/gif'].includes(file.type) || file.size>5*1024*1024){showError('imageInvalid',$('composer-error'));return;}
    const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Image read failed.'));reader.readAsDataURL(file);}).catch(error=>{if(matchesInspectionContext(ui,context))showError(error,$('composer-error'));return null;});
    if(!dataUrl || !matchesInspectionContext(ui,context))return;
    updateDraft({image:{name:file.name,type:file.type,dataUrl,annotations:[]}});clearError($('composer-error'));renderComposer();
  });
  $('composer').addEventListener('submit',async event=>{
    event.preventDefault();const id=ui.current?.inspectionId;if(!id)return;
    const context=currentContext();
    const original=structuredClone(draft());if(!original.image){showError('imageRequired',$('composer-error'));return;}
    const image={...original.image,note:original.note};
    try{await mutate('/images',buildImagePayload(ui.current,image));const saved=ui.drafts.get(id);if(JSON.stringify(saved)===JSON.stringify(original)){ui.drafts.set(id,{...original,image:null,note:''});await persist(id);}if(matchesInspectionContext(ui,context)){clearError($('composer-error'));renderComposer();}}
    catch(error){if(matchesInspectionContext(ui,context))showError(error,$('composer-error'));}
  });
  let annotationOrigin=null,annotationId=null,returnFocus=null;
  function drawCircles(preview) {
    const image=$('annotation-image'),svg=$('annotation-overlay'),width=image.naturalWidth || 1,height=image.naturalHeight || 1;svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.replaceChildren();
    const circles=[...(draft().image?.annotations ?? []),...(preview?[preview]:[])];
    for(const circle of circles){const element=document.createElementNS(svgNamespace,'circle');element.setAttribute('cx',String(circle.x*width));element.setAttribute('cy',String(circle.y*height));element.setAttribute('r',String(circle.r*Math.min(width,height)));element.setAttribute('fill','none');element.setAttribute('stroke','#d02d46');element.setAttribute('stroke-width',String(Math.max(2,Math.min(width,height)/180)));svg.append(element);}
    $('undo-circle').disabled=!(draft().image?.annotations?.length);
  }
  function openAnnotation() {
    const image=draft().image;if(!image)return;returnFocus=document.activeElement;annotationId=ui.current.inspectionId;$('annotation-image').src=image.dataUrl;$('annotation-image').alt=image.name;$('annotation-image').onload=()=>drawCircles();$('annotation-dialog').showModal();drawCircles();
  }
  function saveCircle(circle) {if(ui.current?.inspectionId!==annotationId || !draft().image)return;const image={...draft().image,annotations:[...(draft().image.annotations ?? []),circle].slice(0,50)};updateDraft({image});drawCircles();renderComposer();}
  function closeAnnotation() {$('annotation-dialog').close();annotationOrigin=null;renderComposer();returnFocus?.focus();}
  $('close-annotation').addEventListener('click',closeAnnotation);$('done-annotation').addEventListener('click',closeAnnotation);$('annotation-dialog').addEventListener('cancel',()=>{annotationOrigin=null;requestAnimationFrame(()=>returnFocus?.focus());});
  $('undo-circle').addEventListener('click',()=>{const image=draft().image;if(image){updateDraft({image:{...image,annotations:image.annotations.slice(0,-1)}});drawCircles();renderComposer();}});
  $('add-circle').addEventListener('click',()=>saveCircle({x:Number($('circle-x').value)/100,y:Number($('circle-y').value)/100,r:Number($('circle-r').value)/100}));
  const stage=$('annotation-stage');
  const point=event=>{const bounds=$('annotation-image').getBoundingClientRect();return {x:Math.max(0,Math.min(1,(event.clientX-bounds.left)/bounds.width)),y:Math.max(0,Math.min(1,(event.clientY-bounds.top)/bounds.height)),bounds};};
  stage.addEventListener('pointerdown',event=>{if(event.button!==0)return;annotationOrigin=point(event);stage.setPointerCapture(event.pointerId);event.preventDefault();});
  stage.addEventListener('pointermove',event=>{if(!annotationOrigin)return;const cursor=point(event),bounds=annotationOrigin.bounds;drawCircles({x:annotationOrigin.x,y:annotationOrigin.y,r:Math.max(.01,Math.min(.5,Math.hypot((cursor.x-annotationOrigin.x)*bounds.width,(cursor.y-annotationOrigin.y)*bounds.height)/Math.min(bounds.width,bounds.height)))});});
  stage.addEventListener('pointerup',event=>{if(!annotationOrigin)return;const cursor=point(event),origin=annotationOrigin,bounds=origin.bounds;annotationOrigin=null;saveCircle({x:origin.x,y:origin.y,r:Math.max(.01,Math.min(.5,Math.hypot((cursor.x-origin.x)*bounds.width,(cursor.y-origin.y)*bounds.height)/Math.min(bounds.width,bounds.height)))});});
  stage.addEventListener('pointercancel',()=>{annotationOrigin=null;drawCircles();});
  window.addEventListener('beforeunload',()=>{void persist();});
  renderWorkspace();
  try{ui.session=await api('/session');$('operator-label').textContent=ui.session.reviewer?.label || t('localOperator');if(ui.session.capabilities?.modelAvailable===false)showError('modelUnavailable');await refreshList();const requested=new URL(location.href).searchParams.get('inspection');if(requested)await selectInspection(requested);}
  catch(error){showError(error);}
}

if(typeof document!=='undefined')void start();
